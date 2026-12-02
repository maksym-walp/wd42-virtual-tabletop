const pool = require('../config/db');
const { recordVisibleSql } = require('./record-kinds');

// Directed "related" links between lore records ("target is `label` for the
// source", e.g. Rivertown — «столиця» on the Kingdom page). Each side is
// exactly one of a location / a region (maps.record_relations).

const COL = { location: 'location_id', region: 'region_id' };

// Outgoing links of a record, with targets the viewer may read.
async function listOutgoing(kind, id, userId, isAdmin) {
  const src = `source_${COL[kind]}`;
  const { rows } = await pool.query(
    `SELECT rr.id, rr.label, rr.note, 'location' AS target_type, l.id AS target_id,
            json_build_object('id', l.id, 'name', l.name, 'types', l.types) AS target
       FROM maps.record_relations rr
       JOIN maps.locations l ON l.id = rr.target_location_id
      WHERE rr.${src} = $1 AND ${recordVisibleSql('location', 'l', '$2', '$3')}
     UNION ALL
     SELECT rr.id, rr.label, rr.note, 'region', g.id,
            json_build_object('id', g.id, 'name', g.name, 'types', g.types)
       FROM maps.record_relations rr
       JOIN maps.regions g ON g.id = rr.target_region_id
      WHERE rr.${src} = $1 AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY label ASC`,
    [id, userId, isAdmin]
  );
  return rows;
}

// Incoming links (this record is the target), with sources the viewer may read.
async function listIncoming(kind, id, userId, isAdmin) {
  const tgt = `target_${COL[kind]}`;
  const { rows } = await pool.query(
    `SELECT rr.id, rr.label, rr.note, 'location' AS source_type, l.id AS source_id,
            json_build_object('id', l.id, 'name', l.name, 'types', l.types) AS source
       FROM maps.record_relations rr
       JOIN maps.locations l ON l.id = rr.source_location_id
      WHERE rr.${tgt} = $1 AND ${recordVisibleSql('location', 'l', '$2', '$3')}
     UNION ALL
     SELECT rr.id, rr.label, rr.note, 'region', g.id,
            json_build_object('id', g.id, 'name', g.name, 'types', g.types)
       FROM maps.record_relations rr
       JOIN maps.regions g ON g.id = rr.source_region_id
      WHERE rr.${tgt} = $1 AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY label ASC`,
    [id, userId, isAdmin]
  );
  return rows;
}

// -> the new row, or null when a link to this target already exists.
async function add({ sourceKind, sourceId, targetKind, targetId, label, note, createdBy }) {
  const { rows } = await pool.query(
    `INSERT INTO maps.record_relations
       (source_${COL[sourceKind]}, target_${COL[targetKind]}, label, note, created_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [sourceId, targetId, label, note ?? null, createdBy]
  );
  return rows[0] || null;
}

async function update(kind, sourceId, relationId, { label, note }) {
  const { rows } = await pool.query(
    `UPDATE maps.record_relations SET label = $3, note = $4, updated_at = NOW()
     WHERE id = $1 AND source_${COL[kind]} = $2
     RETURNING *`,
    [relationId, sourceId, label, note ?? null]
  );
  return rows[0] || null;
}

async function remove(kind, sourceId, relationId) {
  const { rowCount } = await pool.query(
    `DELETE FROM maps.record_relations WHERE id = $1 AND source_${COL[kind]} = $2`,
    [relationId, sourceId]
  );
  return rowCount > 0;
}

module.exports = { listOutgoing, listIncoming, add, update, remove };
