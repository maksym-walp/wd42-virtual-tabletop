const pool = require('../config/db');
const { recordVisibleSql } = require('./record-kinds');

// Batch reads for the map export (one query per concern instead of one per
// record). Every read applies the same record visibility rule as the API
// (recordVisibleSql), so the export never carries a record the viewer could
// not open.
const COL = { location: 'location_id', region: 'region_id' };

// Outgoing "related" links of the given records:
// Map sourceId -> [{ id, target_type, target_id, target_name, label, note }].
async function relationsBySource(kind, ids, userId, isAdmin) {
  const out = new Map();
  if (!ids.length) return out;
  const src = `source_${COL[kind]}`;
  const { rows } = await pool.query(
    `SELECT rr.${src} AS source_id, rr.id, rr.label, rr.note, 'location' AS target_type, l.id AS target_id, l.name AS target_name
       FROM maps.record_relations rr
       JOIN maps.locations l ON l.id = rr.target_location_id
      WHERE rr.${src} = ANY($1::uuid[]) AND ${recordVisibleSql('location', 'l', '$2', '$3')}
     UNION ALL
     SELECT rr.${src}, rr.id, rr.label, rr.note, 'region', g.id, g.name
       FROM maps.record_relations rr
       JOIN maps.regions g ON g.id = rr.target_region_id
      WHERE rr.${src} = ANY($1::uuid[]) AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY label ASC`,
    [ids, userId, isAdmin]
  );
  for (const r of rows) {
    if (!out.has(r.source_id)) out.set(r.source_id, []);
    out.get(r.source_id).push({
      target_type: r.target_type, target_id: r.target_id, target_name: r.target_name, label: r.label, note: r.note,
    });
  }
  return out;
}

// Visible direct members of the given regions:
// Map regionId -> [{ kind, id, name }].
async function membersByRegion(regionIds, userId, isAdmin) {
  const out = new Map();
  if (!regionIds.length) return out;
  const { rows } = await pool.query(
    `SELECT rm.region_id, 'location' AS kind, l.id, l.name
       FROM maps.region_members rm
       JOIN maps.locations l ON l.id = rm.member_location_id
      WHERE rm.region_id = ANY($1::uuid[]) AND ${recordVisibleSql('location', 'l', '$2', '$3')}
     UNION ALL
     SELECT rm.region_id, 'region', g.id, g.name
       FROM maps.region_members rm
       JOIN maps.regions g ON g.id = rm.member_region_id
      WHERE rm.region_id = ANY($1::uuid[]) AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY name ASC`,
    [regionIds, userId, isAdmin]
  );
  for (const r of rows) {
    if (!out.has(r.region_id)) out.set(r.region_id, []);
    out.get(r.region_id).push({ kind: r.kind, id: r.id, name: r.name });
  }
  return out;
}

// Visible regions directly containing the given records:
// Map recordId -> [{ id, name }].
async function parentsOf(kind, ids, userId, isAdmin) {
  const out = new Map();
  if (!ids.length) return out;
  const col = kind === 'location' ? 'member_location_id' : 'member_region_id';
  const { rows } = await pool.query(
    `SELECT rm.${col} AS member_id, g.id, g.name
       FROM maps.region_members rm
       JOIN maps.regions g ON g.id = rm.region_id
      WHERE rm.${col} = ANY($1::uuid[]) AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY g.name ASC`,
    [ids, userId, isAdmin]
  );
  for (const r of rows) {
    if (!out.has(r.member_id)) out.set(r.member_id, []);
    out.get(r.member_id).push({ id: r.id, name: r.name });
  }
  return out;
}

module.exports = { relationsBySource, membersByRegion, parentsOf };
