const pool = require('../config/db');

// combatants has no campaign_id column of its own — every write scoped by
// campaign is joined through combat_scenes, so a guessed combatant id can
// never touch a row that belongs to another campaign's scene.
const CombatantModel = {
  async listByScene(sceneId) {
    const { rows } = await pool.query(
      `SELECT * FROM campaigns.combatants
       WHERE combat_scene_id = $1
       ORDER BY initiative DESC NULLS LAST, created_at`,
      [sceneId]
    );
    return rows;
  },

  async add(sceneId, {
    character_id, name, passive_defense, active_defense, health,
    initiative, notes, description, is_hidden, max_health, temp_hp,
    attack_die, damage_die,
  }) {
    const { rows } = await pool.query(
      `INSERT INTO campaigns.combatants (
         combat_scene_id, character_id, name, passive_defense, active_defense,
         health, initiative, notes, description, is_hidden, max_health, temp_hp,
         attack_die, damage_die
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        sceneId, character_id ?? null, name,
        passive_defense ?? null, active_defense ?? null, health ?? null,
        initiative ?? null, notes ?? null, description ?? null, is_hidden ?? false,
        max_health ?? null, temp_hp ?? null, attack_die ?? null, damage_die ?? null,
      ]
    );
    return rows[0];
  },

  // Clones N independent combatant rows from one compendium entry (e.g. 3
  // Goblins), each with its own id/name and the same pre-computed starting
  // stats — all-or-nothing via a transaction, since a partial clone would
  // leave a confusing half-added group in the tracker.
  async addMany(sceneId, combatantsData) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = [];
      for (const data of combatantsData) {
        const { rows } = await client.query(
          `INSERT INTO campaigns.combatants (
             combat_scene_id, compendium_entry_id, name, passive_defense, active_defense,
             health, initiative, notes, description, is_hidden, max_health, temp_hp
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING *`,
          [
            sceneId, data.compendium_entry_id ?? null, data.name,
            data.passive_defense ?? null, data.active_defense ?? null, data.health ?? null,
            data.initiative ?? null, data.notes ?? null, data.description ?? null, data.is_hidden ?? false,
            data.max_health ?? null, data.temp_hp ?? null,
          ]
        );
        inserted.push(rows[0]);
      }
      await client.query('COMMIT');
      return inserted;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async update(id, campaignId, {
    name, passive_defense, active_defense, health,
    initiative, notes, description, is_hidden, max_health, temp_hp,
    reaction_reserved, actions_used, actions_log, attack_die, damage_die,
    heroism_active, assisted_round,
  } = {}) {
    const { rows } = await pool.query(
      `UPDATE campaigns.combatants c
       SET name            = COALESCE($3, c.name),
           passive_defense = COALESCE($4, c.passive_defense),
           active_defense  = COALESCE($5, c.active_defense),
           health          = COALESCE($6, c.health),
           initiative      = COALESCE($7, c.initiative),
           notes           = COALESCE($8, c.notes),
           description     = COALESCE($9, c.description),
           is_hidden       = COALESCE($10, c.is_hidden),
           max_health      = COALESCE($11, c.max_health),
           temp_hp         = COALESCE($12, c.temp_hp),
           reaction_reserved = COALESCE($13, c.reaction_reserved),
           actions_used    = COALESCE($14, c.actions_used),
           actions_log     = COALESCE($15, c.actions_log),
           attack_die      = COALESCE($16, c.attack_die),
           damage_die      = COALESCE($17, c.damage_die),
           heroism_active  = COALESCE($18, c.heroism_active),
           assisted_round  = COALESCE($19, c.assisted_round),
           updated_at      = NOW()
       FROM campaigns.combat_scenes s
       WHERE c.id = $1 AND c.combat_scene_id = s.id AND s.campaign_id = $2
       RETURNING c.*`,
      [
        id, campaignId, name ?? null, passive_defense ?? null, active_defense ?? null,
        health ?? null, initiative ?? null, notes ?? null, description ?? null,
        is_hidden ?? null, max_health ?? null, temp_hp ?? null,
        reaction_reserved ?? null, actions_used ?? null, actions_log ?? null,
        attack_die ?? null, damage_die ?? null,
        heroism_active ?? null, assisted_round ?? null,
      ]
    );
    return rows[0] || null;
  },

  // Чи належить цей комбатант персонажу, яким володіє userId — саме на
  // цій перевірці тримається дозвіл гравцю правити ХП/ініціативу/захист
  // лише свого рядка (combatants не має власної campaign_id, тож заодно
  // скоупимо через combat_scenes, як і в інших методах цієї моделі).
  async isOwnedByUser(combatantId, campaignId, userId) {
    const { rows } = await pool.query(
      `SELECT 1
       FROM campaigns.combatants c
       JOIN campaigns.combat_scenes s ON s.id = c.combat_scene_id
       JOIN character_sheet.characters ch ON ch.id = c.character_id
       WHERE c.id = $1 AND s.campaign_id = $2 AND ch.user_id = $3
       LIMIT 1`,
      [combatantId, campaignId, userId]
    );
    return rows.length > 0;
  },

  // Зворотний бік двосторонньої синхронізації ХП: лист персонажа не знає,
  // у якій кампанії/сцені персонаж зараз б'ється, тож оновлюємо ВСІ його
  // комбатантів одразу (character_id, без прив'язки до конкретної кампанії).
  async updateHpByCharacterId(characterId, { health, temp_hp }) {
    const { rows } = await pool.query(
      `UPDATE campaigns.combatants
       SET health = COALESCE($2, health), temp_hp = COALESCE($3, temp_hp), updated_at = NOW()
       WHERE character_id = $1
       RETURNING *`,
      [characterId, health ?? null, temp_hp ?? null]
    );
    return rows;
  },

  async remove(id, campaignId) {
    const { rows, rowCount } = await pool.query(
      `DELETE FROM campaigns.combatants c
       USING campaigns.combat_scenes s
       WHERE c.id = $1 AND c.combat_scene_id = s.id AND s.campaign_id = $2
       RETURNING c.compendium_entry_id`,
      [id, campaignId]
    );
    await CombatantModel.purgeTemporaryCreatures((rows || []).map((r) => r.compendium_entry_id));
    return rowCount > 0;
  },

  // Істоти, зібрані вручну для сцени й не збережені в бестіарій (is_temporary,
  // міграція 138), живуть лише поки є комбатант, що на них посилається.
  async purgeTemporaryCreatures(entryIds) {
    const ids = [...new Set((entryIds || []).filter(Boolean))];
    if (!ids.length) return;
    await pool.query(
      `DELETE FROM bestiary.creatures cr
       WHERE cr.is_temporary AND cr.id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM campaigns.combatants c WHERE c.compendium_entry_id = cr.id)`,
      [ids]
    ).catch(() => {});
  },

  // Хто діє наступним: найвища ініціатива серед тих, хто ще не походив
  // цього раунду (NULL-ініціатива — в кінці черги). НІП без здоровʼя
  // вибув; персонаж із 0 ХП лишається в черзі — йому кидати рятівні.
  async findNextToAct(sceneId) {
    const { rows } = await pool.query(
      `SELECT * FROM campaigns.combatants
       WHERE combat_scene_id = $1 AND has_acted_this_round = false
         AND NOT (character_id IS NULL AND COALESCE(health, 1) <= 0)
       ORDER BY initiative DESC NULLS LAST
       LIMIT 1`,
      [sceneId]
    );
    return rows[0] || null;
  },

  // З початком ходу комбатанта спливає його активний захист (ухилення діє
  // лише до початку наступного ходу, 4.5.1), а трекер дій, реакція і журнал
  // повторень починаються з чистого аркуша (4.2, 4.5, 4.10). Пройдисвіт, що
  // лишив дію на реакцію й не скористався нею, отримує +1 ініціативи (4.5):
  // праворуч у SET стоять ще старі значення рядка.
  async markActed(id) {
    const { rows } = await pool.query(
      `UPDATE campaigns.combatants c
       SET has_acted_this_round = true,
           initiative = CASE WHEN c.reaction_reserved AND EXISTS (
                          SELECT 1 FROM character_sheet.characters ch
                          WHERE ch.id = c.character_id AND ch.archetype = 'rogue')
                        THEN c.initiative + 1 ELSE c.initiative END,
           active_defense = 0, reaction_reserved = false, reaction_used = false,
           actions_used = 0, actions_log = '{}',
           updated_at = NOW()
       WHERE c.id = $1
       RETURNING c.*`,
      [id]
    );
    return rows[0] || null;
  },

  // Витрата дії: лічильник, тип для правила повторення (4.10) і набір типів
  // за бій (7.3.1). cost = 0 — героїчна дія: вона не списує звичайних дій і
  // повторенням не вважається, але її тип для вдачі зараховується.
  async spendAction(id, actionType, cost = 1) {
    const { rows } = await pool.query(
      `UPDATE campaigns.combatants
       SET actions_used = actions_used + $3,
           actions_log = CASE WHEN $3 > 0 THEN array_append(actions_log, $2) ELSE actions_log END,
           -- 'maneuver:<id>' у журналі повторень, а для вдачі — просто 'maneuver'.
           action_types_used = CASE WHEN split_part($2, ':', 1) = ANY(action_types_used) OR $2 = 'other'
                                    THEN action_types_used
                                    ELSE array_append(action_types_used, split_part($2, ':', 1)) END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, actionType, cost]
    );
    return rows[0] || null;
  },

  // Реакція (4.5): потрібна залишена дія, а в 1-му раунді той, хто ще не
  // ходив, має одну безкоштовну. Одна між двома ходами. Коштує −1
  // ініціативи всім, крім пройдисвітів. activeDefense — результат ухилення.
  // null — реагувати не можна.
  async consumeReaction(id, activeDefense = null) {
    const { rows } = await pool.query(
      `UPDATE campaigns.combatants c
       SET reaction_used = true, reaction_reserved = false,
           active_defense = COALESCE($2, c.active_defense),
           initiative = CASE WHEN EXISTS (
                          SELECT 1 FROM character_sheet.characters ch
                          WHERE ch.id = c.character_id AND ch.archetype = 'rogue')
                        THEN c.initiative ELSE c.initiative - 1 END,
           action_types_used = CASE WHEN 'reaction' = ANY(c.action_types_used)
                                    THEN c.action_types_used
                                    ELSE array_append(c.action_types_used, 'reaction') END,
           updated_at = NOW()
       FROM campaigns.combat_scenes s
       WHERE c.id = $1 AND s.id = c.combat_scene_id AND c.reaction_used = false
         AND (c.reaction_reserved OR (s.round_number = 1 AND c.has_acted_this_round = false))
       RETURNING c.*`,
      [id, activeDefense === null ? null : Math.max(0, Math.trunc(Number(activeDefense) || 0))]
    );
    return rows[0] || null;
  },

  async findInCampaign(id, campaignId) {
    const { rows } = await pool.query(
      `SELECT c.* FROM campaigns.combatants c
       JOIN campaigns.combat_scenes s ON s.id = c.combat_scene_id
       WHERE c.id = $1 AND s.campaign_id = $2`,
      [id, campaignId]
    );
    return rows[0] || null;
  },
};

module.exports = CombatantModel;
