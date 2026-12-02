const pool = require('../config/db');
const { KINDS } = require('./record-kinds');

const COLUMNS = 'id, start_year, end_year, description, gm_note, image_url, name, types, created_at, updated_at';

// Chronological versions of a record's lore (locations / regions). Every write
// is scoped by the record FK as well as id (defensive) so a guessed version id
// can't touch another record's row. name / types are nullable overrides — NULL
// inherits the base row. end_year is the year the version stops applying
// (NULL = open-ended). The version with start_year NULL is the base one.
function createRecordVersionModel(kindKey) {
  const { versionsTable: VT, fk: FK } = KINDS[kindKey];

  return {
    async listByRecord(recordId) {
      const { rows } = await pool.query(
        `SELECT ${FK}, ${COLUMNS}
         FROM ${VT}
         WHERE ${FK} = $1
         ORDER BY start_year ASC NULLS LAST`,
        [recordId]
      );
      return rows;
    },

    async findById(id, recordId) {
      const { rows } = await pool.query(
        `SELECT ${FK}, ${COLUMNS} FROM ${VT} WHERE id = $1 AND ${FK} = $2`,
        [id, recordId]
      );
      return rows[0] || null;
    },

    async countByRecord(recordId) {
      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS count FROM ${VT} WHERE ${FK} = $1`,
        [recordId]
      );
      return rows[0].count;
    },

    async add(recordId, { startYear, endYear, description, gmNote, imageUrl, name, types }) {
      const { rows } = await pool.query(
        `INSERT INTO ${VT}
           (${FK}, start_year, end_year, description, gm_note, image_url, name, types)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${FK}, ${COLUMNS}`,
        [recordId, startYear ?? null, endYear ?? null, description ?? null, gmNote ?? null, imageUrl ?? null,
          name ?? null, types ?? null]
      );
      return rows[0];
    },

    async update(id, recordId, { startYear, endYear, description, gmNote, imageUrl, name, types }) {
      const { rows } = await pool.query(
        `UPDATE ${VT}
         SET start_year = $3, end_year = $4, description = $5, gm_note = $6, image_url = $7,
             name = $8, types = $9, updated_at = NOW()
         WHERE id = $1 AND ${FK} = $2
         RETURNING ${FK}, ${COLUMNS}`,
        [id, recordId, startYear ?? null, endYear ?? null, description ?? null, gmNote ?? null, imageUrl ?? null,
          name ?? null, types ?? null]
      );
      return rows[0] || null;
    },

    async remove(id, recordId) {
      const { rowCount } = await pool.query(
        `DELETE FROM ${VT} WHERE id = $1 AND ${FK} = $2`,
        [id, recordId]
      );
      return rowCount > 0;
    },
  };
}

module.exports = { createRecordVersionModel };
