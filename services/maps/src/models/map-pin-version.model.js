const pool = require('../config/db');

const COLUMNS = 'id, pin_id, start_year, end_year, marker_icon, marker_level, is_hidden, created_at, updated_at';

// A pin's own chronology: inside the pin's lifetime, a dated version (start_year
// required, end_year NULL = open-ended) may override the icon / level (NULL =
// keep the pin's) or hide the pin for those years. Writes are scoped by pin_id
// as well as id (defensive).
const MapPinVersionModel = {
  async add(pinId, { startYear, endYear, markerIcon, markerLevel, isHidden }) {
    const { rows } = await pool.query(
      `INSERT INTO maps.map_pin_versions (pin_id, start_year, end_year, marker_icon, marker_level, is_hidden)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${COLUMNS}`,
      [pinId, startYear, endYear ?? null, markerIcon ?? null, markerLevel ?? null, !!isHidden]
    );
    return rows[0];
  },

  async update(id, pinId, { startYear, endYear, markerIcon, markerLevel, isHidden }) {
    const { rows } = await pool.query(
      `UPDATE maps.map_pin_versions
       SET start_year = $3, end_year = $4, marker_icon = $5, marker_level = $6, is_hidden = $7, updated_at = NOW()
       WHERE id = $1 AND pin_id = $2
       RETURNING ${COLUMNS}`,
      [id, pinId, startYear, endYear ?? null, markerIcon ?? null, markerLevel ?? null, !!isHidden]
    );
    return rows[0] || null;
  },

  async remove(id, pinId) {
    const { rowCount } = await pool.query(
      `DELETE FROM maps.map_pin_versions WHERE id = $1 AND pin_id = $2`,
      [id, pinId]
    );
    return rowCount > 0;
  },
};

module.exports = MapPinVersionModel;
