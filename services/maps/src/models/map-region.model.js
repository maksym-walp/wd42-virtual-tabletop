const pool = require('../config/db');
const { placementShownToReaderSql } = require('./record-kinds');

// A region placed on a map: style (map-wide colour + fill opacity, with
// per-lens overrides in lens_styles), visibility (lenses, campaigns, lifetime,
// label) and its contours — one polygon set per REGION VERSION
// (maps.map_region_shapes), so borders can change with the region's history.
//
// Joined from the region: base name/types/flags and a compact list of ALL its
// versions (id + years + name/types overrides — description/gm_note stay out,
// the drawer fetches the full region on click).
const SELECT = `
  mr.*,
  g.name  AS region_name,
  g.types AS region_types,
  g.is_public AS region_is_public,
  g.created_by AS region_created_by,
  COALESCE((
    SELECT json_agg(json_build_object(
             'id', v.id,
             'start_year', v.start_year,
             'end_year', v.end_year,
             'name', v.name,
             'types', v.types
           ) ORDER BY v.start_year ASC NULLS FIRST)
    FROM maps.region_versions v
    WHERE v.region_id = g.id
  ), '[]'::json) AS region_versions,
  COALESCE((
    SELECT json_agg(json_build_object(
             'region_version_id', s.region_version_id,
             'polygons', s.polygons
           ))
    FROM maps.map_region_shapes s
    WHERE s.map_region_id = mr.id
  ), '[]'::json) AS shapes`;

const MapRegionModel = {
  async listByMap(mapId) {
    const { rows } = await pool.query(
      `SELECT ${SELECT}
       FROM maps.map_regions mr
       JOIN maps.regions g ON g.id = mr.region_id
       WHERE mr.map_id = $1
       ORDER BY mr.created_at ASC`,
      [mapId]
    );
    return rows;
  },

  // Same reader filter as MapPinModel.listVisibleToPlayer: a private
  // region's contour shows only to members of a listed campaign.
  async listVisibleToPlayer(mapId, memberCampaignIds, userId) {
    const { rows } = await pool.query(
      `SELECT ${SELECT}
       FROM maps.map_regions mr
       JOIN maps.regions g ON g.id = mr.region_id
       WHERE mr.map_id = $1
         AND ${placementShownToReaderSql('mr', 'g', '$2', '$3')}
       ORDER BY mr.created_at ASC`,
      [mapId, memberCampaignIds, userId]
    );
    return rows;
  },

  async findById(id, mapId) {
    const { rows } = await pool.query(
      `SELECT * FROM maps.map_regions WHERE id = $1 AND map_id = $2`,
      [id, mapId]
    );
    return rows[0] || null;
  },

  async findOneWithDetails(id, mapId) {
    const { rows } = await pool.query(
      `SELECT ${SELECT}
       FROM maps.map_regions mr
       JOIN maps.regions g ON g.id = mr.region_id
       WHERE mr.id = $1 AND mr.map_id = $2`,
      [id, mapId]
    );
    return rows[0] || null;
  },

  // -> the new row, or null when the region is already on this map.
  async add(mapId, f) {
    const { rows } = await pool.query(
      `INSERT INTO maps.map_regions
         (map_id, region_id, color, fill_opacity, lens_styles, lens_ids, visible_campaign_ids,
          start_year, end_year, show_label)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::uuid[], $7::uuid[], $8, $9, $10)
       ON CONFLICT (map_id, region_id) DO NOTHING
       RETURNING *`,
      [mapId, f.regionId, f.color, f.fillOpacity, JSON.stringify(f.lensStyles), f.lensIds, f.visibleCampaignIds,
        f.startYear, f.endYear, f.showLabel]
    );
    return rows[0] || null;
  },

  async update(id, mapId, f) {
    const { rows } = await pool.query(
      `UPDATE maps.map_regions
       SET color = $3, fill_opacity = $4, lens_styles = $5::jsonb, lens_ids = $6::uuid[],
           visible_campaign_ids = $7::uuid[], start_year = $8, end_year = $9, show_label = $10,
           updated_at = NOW()
       WHERE id = $1 AND map_id = $2
       RETURNING *`,
      [id, mapId, f.color, f.fillOpacity, JSON.stringify(f.lensStyles), f.lensIds, f.visibleCampaignIds,
        f.startYear, f.endYear, f.showLabel]
    );
    return rows[0] || null;
  },

  async remove(id, mapId) {
    const { rowCount } = await pool.query(
      `DELETE FROM maps.map_regions WHERE id = $1 AND map_id = $2`,
      [id, mapId]
    );
    return rowCount > 0;
  },

  // Upsert the contour of one region version on this placement.
  async setShape(mapRegionId, regionVersionId, polygons) {
    const { rows } = await pool.query(
      `INSERT INTO maps.map_region_shapes (map_region_id, region_version_id, polygons)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (map_region_id, region_version_id)
       DO UPDATE SET polygons = EXCLUDED.polygons, updated_at = NOW()
       RETURNING map_region_id, region_version_id, polygons`,
      [mapRegionId, regionVersionId, JSON.stringify(polygons)]
    );
    return rows[0];
  },

  async removeShape(mapRegionId, regionVersionId) {
    const { rowCount } = await pool.query(
      `DELETE FROM maps.map_region_shapes WHERE map_region_id = $1 AND region_version_id = $2`,
      [mapRegionId, regionVersionId]
    );
    return rowCount > 0;
  },
};

module.exports = MapRegionModel;
