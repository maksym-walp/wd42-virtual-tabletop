const pool = require('../config/db');
const { KINDS, placedOnReadableMapSql, recordVisibleSql } = require('./record-kinds');

const VERSION_FIELDS = 'id, start_year, end_year, description, gm_note, image_url, name, types';

// Locations and regions (see record-kinds.js) — one model shape per kind.
// Records are owned by created_by. Their time-varying lore (description,
// gm_note, image, name/types overrides) lives on the versions table — the base
// row holds identity + default types + is_public/is_canonical. gm_note
// stripping from non-owner responses is the controller's job
// (access.serializeRecord).
function createRecordModel(kindKey) {
  const k = KINDS[kindKey];
  const T = k.table;
  const VT = k.versionsTable;
  const FK = k.fk;

  const VERSIONS_AGG = `
    COALESCE((
      SELECT json_agg(v ORDER BY v.start_year ASC NULLS LAST)
      FROM (
        SELECT ${VERSION_FIELDS}
        FROM ${VT}
        WHERE ${FK} = r.id
      ) v
    ), '[]'::json) AS versions`;

  return {
    kind: kindKey,

    async create({ createdBy, name, types, isPublic, isCanonical }) {
      const { rows } = await pool.query(
        `INSERT INTO ${T} (created_by, name, types, is_public, is_canonical)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [createdBy, name, types ?? [], isPublic ?? false, isCanonical ?? false]
      );
      return rows[0];
    },

    async findById(id) {
      const { rows } = await pool.query(`SELECT * FROM ${T} WHERE id = $1`, [id]);
      return rows[0] || null;
    },

    async findByIdWithVersions(id) {
      const { rows } = await pool.query(
        `SELECT r.*, ou.username AS owner_username, ${VERSIONS_AGG}
         FROM ${T} r
         LEFT JOIN auth.users ou ON ou.id = r.created_by
         WHERE r.id = $1`,
        [id]
      );
      return rows[0] || null;
    },

    // Several records with all their versions in one query (map export).
    async findManyWithVersions(ids) {
      if (!ids.length) return [];
      const { rows } = await pool.query(
        `SELECT r.*, ou.username AS owner_username, ${VERSIONS_AGG}
         FROM ${T} r
         LEFT JOIN auth.users ou ON ou.id = r.created_by
         WHERE r.id = ANY($1::uuid[])`,
        [ids]
      );
      return rows;
    },

    // The owner's own records (export of the whole library).
    async listByOwner(userId) {
      const { rows } = await pool.query(
        `SELECT r.*, ${VERSIONS_AGG}
         FROM ${T} r
         WHERE r.created_by = $1
         ORDER BY r.created_at DESC`,
        [userId]
      );
      return rows;
    },

    // The browsable catalog: own + public (admin: all). scope narrows it:
    // 'mine' — own only; 'canonical' / 'user' — by is_canonical. search
    // matches the base name or any version's name override.
    async listVisible(userId, isAdmin, { scope, search } = {}) {
      const params = [userId, isAdmin];
      const where = ['($2::bool OR r.created_by = $1 OR r.is_public = true)'];
      if (scope === 'mine') where.push('r.created_by = $1');
      if (scope === 'canonical') where.push('r.is_canonical = true');
      if (scope === 'user') where.push('r.is_canonical = false');
      if (search && String(search).trim()) {
        params.push(`%${String(search).trim()}%`);
        where.push(`(r.name ILIKE $${params.length}
          OR EXISTS (SELECT 1 FROM ${VT} sv WHERE sv.${FK} = r.id AND sv.name ILIKE $${params.length}))`);
      }
      const { rows } = await pool.query(
        `SELECT r.*, (r.created_by = $1) AS is_owner, ou.username AS owner_username, ${VERSIONS_AGG}
         FROM ${T} r
         LEFT JOIN auth.users ou ON ou.id = r.created_by
         WHERE ${where.join(' AND ')}
         ORDER BY r.name ASC`,
        params
      );
      return rows;
    },

    // True if the record is placed on at least one map the user may read
    // (their own or a public one) — gates reads of someone else's private
    // record reached through a shared map.
    async isPlacedOnReadableMap(id, userId) {
      const { rows } = await pool.query(
        `SELECT 1 FROM ${T} r WHERE r.id = $1 AND ${placedOnReadableMapSql(kindKey, 'r', '$2')} LIMIT 1`,
        [id, userId]
      );
      return rows.length > 0;
    },

    // Full read check in one query (see record-kinds.js).
    async isVisibleTo(id, userId, isAdmin) {
      const { rows } = await pool.query(
        `SELECT 1 FROM ${T} r WHERE r.id = $1 AND ${recordVisibleSql(kindKey, 'r', '$2', '$3')}`,
        [id, userId, isAdmin]
      );
      return rows.length > 0;
    },

    // Distinct type keys across the user's visible records — base types and
    // every version override — for the type picker's suggestions.
    async distinctTypes(userId, isAdmin) {
      const { rows } = await pool.query(
        `SELECT DISTINCT t AS type FROM (
           SELECT unnest(r.types) AS t FROM ${T} r
           WHERE ($2::bool OR r.created_by = $1 OR r.is_public = true)
           UNION ALL
           SELECT unnest(v.types) AS t FROM ${VT} v
           JOIN ${T} r ON r.id = v.${FK}
           WHERE v.types IS NOT NULL AND ($2::bool OR r.created_by = $1 OR r.is_public = true)
         ) s
         WHERE t IS NOT NULL AND t <> ''
         ORDER BY 1`,
        [userId, isAdmin]
      );
      return rows.map((r) => r.type);
    },

    // Regions directly containing this record (region_members), visible to
    // the user.
    async listParents(id, userId, isAdmin) {
      const col = kindKey === 'location' ? 'member_location_id' : 'member_region_id';
      const { rows } = await pool.query(
        `SELECT rm.id AS membership_id, g.id, g.name, g.types, g.is_public, g.is_canonical
         FROM maps.region_members rm
         JOIN maps.regions g ON g.id = rm.region_id
         WHERE rm.${col} = $1 AND ${recordVisibleSql('region', 'g', '$2', '$3')}
         ORDER BY g.name ASC`,
        [id, userId, isAdmin]
      );
      return rows;
    },

    // Readable maps this record is placed on (pins / region contours):
    // [{ map_id, map_name, placement_id }], one row per placement.
    async listMaps(id, userId, isAdmin) {
      const { rows } = await pool.query(
        `SELECT m.id AS map_id, m.name AS map_name, pl.id AS placement_id
           FROM ${k.placementTable} pl
           JOIN maps.maps m ON m.id = pl.map_id
          WHERE pl.${FK} = $1 AND ($3::bool OR m.created_by = $2 OR m.is_public = true)
          ORDER BY m.name ASC`,
        [id, userId, isAdmin]
      );
      return rows;
    },

    async update(id, { name, types, isPublic, isCanonical }) {
      const { rows } = await pool.query(
        `UPDATE ${T}
         SET name = $2, types = $3, is_public = $4, is_canonical = $5, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id, name, types ?? [], isPublic ?? false, isCanonical ?? false]
      );
      return rows[0] || null;
    },

    async setCanonical(id, isCanonical) {
      const { rows } = await pool.query(
        `UPDATE ${T} SET is_canonical = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, !!isCanonical]
      );
      return rows[0] || null;
    },

    async remove(id) {
      const { rowCount } = await pool.query(`DELETE FROM ${T} WHERE id = $1`, [id]);
      return rowCount > 0;
    },

    // Reassigns ownership to the user with the given username. Null if the
    // record or the username doesn't exist. Version history is untouched.
    async setOwner(id, ownerUsername) {
      const { rows } = await pool.query(
        `UPDATE ${T}
         SET created_by = (SELECT id FROM auth.users WHERE username = $2), updated_at = NOW()
         WHERE id = $1 AND EXISTS (SELECT 1 FROM auth.users WHERE username = $2)
         RETURNING *`,
        [id, ownerUsername]
      );
      return rows[0] || null;
    },

    // Bulk import of previously exported records. image_url is dropped on
    // every version — images from a foreign export don't live on this disk.
    // A record with no versions still gets one empty base version. All-or-
    // nothing: the whole batch runs in one transaction.
    //
    // Upsert: a record whose "id" or "name" (case-insensitive) matches one
    // this importer may already write to (own, or any if isAdmin) updates it
    // in place — base fields plus a full replace of its versions — instead of
    // creating a duplicate.
    async bulkImport(userId, records, { toBase, toVersion, isAdmin = false }) {
      const client = await pool.connect();
      let created = 0;
      let updated = 0;
      const ids = [];
      try {
        await client.query('BEGIN');
        const { rows: existingRows } = await client.query(
          `SELECT id, name FROM ${T} WHERE ($2::bool OR created_by = $1)`,
          [userId, isAdmin]
        );
        const byId = new Map(existingRows.map((r) => [r.id, r]));
        const byName = new Map(existingRows.map((r) => [r.name.trim().toLowerCase(), r]));

        for (const record of records) {
          if (!record || typeof record !== 'object') continue;
          const base = toBase(record);
          if (!base.name) continue;

          const match = (record.id && byId.get(record.id)) || byName.get(base.name.trim().toLowerCase());
          let recordId;
          if (match) {
            await client.query(
              `UPDATE ${T} SET name=$2, types=$3, is_public=$4, is_canonical=$5, updated_at=NOW() WHERE id=$1`,
              [match.id, base.name, base.types, base.isPublic, base.isCanonical]
            );
            await client.query(`DELETE FROM ${VT} WHERE ${FK} = $1`, [match.id]);
            recordId = match.id;
            updated += 1;
          } else {
            const { rows } = await client.query(
              `INSERT INTO ${T} (created_by, name, types, is_public, is_canonical)
               VALUES ($1, $2, $3, $4, $5) RETURNING id`,
              [userId, base.name, base.types, base.isPublic, base.isCanonical]
            );
            recordId = rows[0].id;
            created += 1;
          }
          ids.push(recordId);

          const versions = Array.isArray(record.versions) && record.versions.length
            ? record.versions
            : [{}];
          const seenYears = new Set();
          let baseSeen = false;
          for (const rawVersion of versions) {
            const v = toVersion(rawVersion || {});
            // Duplicate years / a second base would violate the unique
            // indexes and abort the whole batch — keep the first one.
            if (v.startYear === null) { if (baseSeen) continue; baseSeen = true; }
            else { if (seenYears.has(v.startYear)) continue; seenYears.add(v.startYear); }
            await client.query(
              `INSERT INTO ${VT}
                 (${FK}, start_year, end_year, description, gm_note, image_url, name, types)
               VALUES ($1, $2, $3, $4, $5, NULL, $6, $7)`,
              [recordId, v.startYear, v.endYear, v.description, v.gmNote, v.name, v.types]
            );
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return { created, updated, ids };
    },
  };
}

module.exports = { createRecordModel };
