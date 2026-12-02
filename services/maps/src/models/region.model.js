const pool = require('../config/db');
const { createRecordModel } = require('./record.model');
const { recordVisibleSql } = require('./record-kinds');

// Regions: same lore shape as locations (record.model.js), plus nesting —
// a region contains locations and other regions (maps.region_members) — and
// placements on maps with per-version contours (map-region.model.js).
const RegionModel = createRecordModel('region');

// Direct members of a region, visible to the user, as
// [{ membership_id, kind: 'location'|'region', id, name, types }].
RegionModel.listMembers = async function listMembers(regionId, userId, isAdmin) {
  const { rows } = await pool.query(
    `SELECT rm.id AS membership_id, 'location' AS kind, l.id, l.name, l.types
       FROM maps.region_members rm
       JOIN maps.locations l ON l.id = rm.member_location_id
      WHERE rm.region_id = $1 AND ${recordVisibleSql('location', 'l', '$2', '$3')}
     UNION ALL
     SELECT rm.id AS membership_id, 'region' AS kind, g.id, g.name, g.types
       FROM maps.region_members rm
       JOIN maps.regions g ON g.id = rm.member_region_id
      WHERE rm.region_id = $1 AND ${recordVisibleSql('region', 'g', '$2', '$3')}
     ORDER BY kind DESC, name ASC`,
    [regionId, userId, isAdmin]
  );
  return rows;
};

// True when `candidateId` is `regionId` itself or nested (at any depth)
// inside it — adding `regionId` as a member of `candidateId` would then make
// a cycle.
RegionModel.isDescendantOrSelf = async function isDescendantOrSelf(regionId, candidateId) {
  if (regionId === candidateId) return true;
  const { rows } = await pool.query(
    `WITH RECURSIVE sub(id) AS (
       SELECT member_region_id FROM maps.region_members
        WHERE region_id = $1 AND member_region_id IS NOT NULL
       UNION
       SELECT rm.member_region_id FROM maps.region_members rm
         JOIN sub ON rm.region_id = sub.id
        WHERE rm.member_region_id IS NOT NULL
     )
     SELECT 1 FROM sub WHERE id = $2 LIMIT 1`,
    [regionId, candidateId]
  );
  return rows.length > 0;
};

RegionModel.addMember = async function addMember(regionId, { locationId = null, regionId: memberRegionId = null }) {
  const { rows } = await pool.query(
    `INSERT INTO maps.region_members (region_id, member_location_id, member_region_id)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [regionId, locationId, memberRegionId]
  );
  return rows[0] || null;
};

RegionModel.removeMember = async function removeMember(regionId, membershipId) {
  const { rowCount } = await pool.query(
    `DELETE FROM maps.region_members WHERE id = $1 AND region_id = $2`,
    [membershipId, regionId]
  );
  return rowCount > 0;
};

module.exports = RegionModel;
