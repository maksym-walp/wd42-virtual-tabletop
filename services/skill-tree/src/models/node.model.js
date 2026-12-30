const pool = require('../config/db');
const NodeGrantModel = require('./node-grant.model');
const { sanitizeComplexity } = require('./spell-access');
const { sanitizeModifiers } = require('./node-modifier');
const { sanitizeCastSkillOptions } = require('./node-cast-skill');
const { sanitizeInspirationGrants } = require('./node-inspiration');

// Every node carries its linked catalog entries / collections (see
// node-grant.model.js) as a `grants` array, aggregated in one shot so the
// editor and the character sheet don't need an N+1 fetch.
const GRANTS_AGG = `COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'item_kind', g.item_kind, 'item_id', g.item_id, 'mode', g.mode, 'form_key', g.form_key
           ) ORDER BY g.created_at ASC)
    FROM skill_tree.node_grants g WHERE g.node_id = n.id
  ), '[]'::jsonb) AS grants`;

const NodeModel = {
  async findAll({ archetype } = {}) {
    const conditions = [];
    const params = [];

    if (archetype) {
      params.push(archetype);
      conditions.push(`n.archetype = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT n.*, ${GRANTS_AGG} FROM skill_tree.nodes n ${where} ORDER BY n.created_at ASC`,
      params
    );
    return rows;
  },

  async findById(id) {
    const { rows } = await pool.query(
      `SELECT n.*, ${GRANTS_AGG} FROM skill_tree.nodes n WHERE n.id = $1`,
      [id]
    );
    return rows[0] || null;
  },

  async create({
    title, description, icon, cost, pos_x, pos_y, narrative_condition, effect, archetype, require_both, is_root, grants,
    unlocks_complexity, modifiers, cast_skill_options, luck_max_bonus, defense_bonus, inspiration_grants,
  }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO skill_tree.nodes
           (title, description, icon, cost, pos_x, pos_y, narrative_condition, effect, archetype, require_both, is_root,
            unlocks_complexity, modifiers, cast_skill_options, luck_max_bonus, defense_bonus, inspiration_grants)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         RETURNING id`,
        [
          title, description ?? null, icon ?? null, cost ?? 0, pos_x ?? 0, pos_y ?? 0,
          narrative_condition ?? [], effect ?? [],
          archetype ?? '', require_both ?? false, is_root ?? false,
          sanitizeComplexity(unlocks_complexity),
          JSON.stringify(sanitizeModifiers(modifiers)),
          JSON.stringify(sanitizeCastSkillOptions(cast_skill_options)),
          luck_max_bonus ?? 0, defense_bonus ?? 0,
          JSON.stringify(sanitizeInspirationGrants(inspiration_grants)),
        ]
      );
      await NodeGrantModel.replaceForNode(client, rows[0].id, grants);
      await client.query('COMMIT');
      return this.findById(rows[0].id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  // Масове редагування кількох вузлів одним рухом (однією транзакцією).
  // Числові поля (cost / luck_max_bonus / defense_bonus) перезаписуються
  // новим значенням, навіть якщо у вузлів були різні; null — поле не чіпати.
  // `appendEffect` дописується НОВИМ пунктом у кінець effect[] кожного вузла —
  // існуючі ефекти, описи, назви й наративні умови не змінюються.
  // Повертає оновлені вузли; кидає 400, якщо ціна 0 лишила б вузол без
  // жодного способу відкриття (немає наративної умови).
  async bulkUpdate(ids, { cost = null, luck_max_bonus = null, defense_bonus = null, appendEffect = null }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (cost === 0) {
        const { rows } = await client.query(
          `SELECT title FROM skill_tree.nodes
            WHERE id = ANY($1::uuid[]) AND cardinality(narrative_condition) = 0`,
          [ids]
        );
        if (rows.length) {
          const err = new Error(
            `Ціна 0 залишить без способу відкриття (немає наративної умови): ${rows.map((r) => r.title).join(', ')}`
          );
          err.statusCode = 400;
          throw err;
        }
      }
      const { rows } = await client.query(
        `UPDATE skill_tree.nodes
            SET cost           = COALESCE($2::int, cost),
                -- як у формі вузла: без ціни лишається тільки наратив, «обидва» втрачає сенс
                require_both   = CASE WHEN $2::int = 0 THEN false ELSE require_both END,
                luck_max_bonus = COALESCE($3::smallint, luck_max_bonus),
                defense_bonus  = COALESCE($4::smallint, defense_bonus),
                effect         = CASE WHEN $5::text IS NULL THEN effect ELSE array_append(effect, $5::text) END,
                updated_at     = NOW()
          WHERE id = ANY($1::uuid[])
          RETURNING id`,
        [ids, cost, luck_max_bonus, defense_bonus, appendEffect]
      );
      await client.query('COMMIT');
      if (!rows.length) return [];
      const { rows: nodes } = await pool.query(
        `SELECT n.*, ${GRANTS_AGG} FROM skill_tree.nodes n WHERE n.id = ANY($1::uuid[]) ORDER BY n.created_at ASC`,
        [rows.map((r) => r.id)]
      );
      return nodes;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async update(id, {
    title, description, icon, cost, pos_x, pos_y, narrative_condition, effect, archetype, require_both, is_root, grants,
    unlocks_complexity, modifiers, cast_skill_options, luck_max_bonus, defense_bonus, inspiration_grants,
  }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE skill_tree.nodes
         SET title=$2, description=$3, icon=$4, cost=$5, pos_x=$6, pos_y=$7,
             narrative_condition=$8, effect=$9, archetype=$10,
             require_both=$11, is_root=$12,
             -- like grants: only touched when the caller sent the key
             unlocks_complexity = CASE WHEN $13 THEN $14 ELSE unlocks_complexity END,
             modifiers          = CASE WHEN $15 THEN $16::jsonb ELSE modifiers END,
             cast_skill_options = CASE WHEN $17 THEN $18::jsonb ELSE cast_skill_options END,
             luck_max_bonus     = $19,
             defense_bonus      = $20,
             inspiration_grants = CASE WHEN $21 THEN $22::jsonb ELSE inspiration_grants END,
             updated_at=NOW()
         WHERE id=$1
         RETURNING id`,
        [
          id, title, description ?? null, icon ?? null, cost ?? 0, pos_x ?? 0, pos_y ?? 0,
          narrative_condition ?? [], effect ?? [],
          archetype ?? '', require_both ?? false, is_root ?? false,
          unlocks_complexity !== undefined, sanitizeComplexity(unlocks_complexity),
          modifiers !== undefined, JSON.stringify(sanitizeModifiers(modifiers)),
          cast_skill_options !== undefined, JSON.stringify(sanitizeCastSkillOptions(cast_skill_options)),
          luck_max_bonus ?? 0, defense_bonus ?? 0,
          inspiration_grants !== undefined, JSON.stringify(sanitizeInspirationGrants(inspiration_grants)),
        ]
      );
      if (!rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }
      // Only touch grants when the caller sent the key — a plain field edit
      // (e.g. drag-reorder PATCH) omits it and must leave links intact.
      if (grants !== undefined) {
        await NodeGrantModel.replaceForNode(client, id, grants);
      }
      await client.query('COMMIT');
      return this.findById(id);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async delete(id) {
    const { rowCount } = await pool.query(
      `DELETE FROM skill_tree.nodes WHERE id = $1`,
      [id]
    );
    return rowCount > 0;
  },
};

module.exports = NodeModel;
