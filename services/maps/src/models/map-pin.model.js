const pool = require('../config/db');
const { placementShownToReaderSql } = require('./record-kinds');

// A pin = a point on a map + a location. The pin owns the marker (icon +
// zoom level), its visibility (lenses, campaigns, [start_year, end_year]
// lifetime) and its own chronology (maps.map_pin_versions: inside the
// lifetime a dated version may swap the icon/level or hide the pin).
//
// From the location only what the map needs to label and filter a marker is
// joined: the base name/types (location_name / location_types) and its DATED
// versions' name/types overrides (location_versions) — a NULL override means
// "keep the base". description / gm_note stay out: pins are read by any
// campaign member (LocationDrawer fetches the full location on click).
const PIN_SELECT = `
  p.*,
  l.name  AS location_name,
  l.types AS location_types,
  l.is_public AS location_is_public,
  COALESCE((
    SELECT json_agg(json_build_object(
             'start_year', v.start_year,
             'end_year', v.end_year,
             'name', v.name,
             'types', v.types
           ) ORDER BY v.start_year ASC)
    FROM maps.location_versions v
    WHERE v.location_id = l.id AND v.start_year IS NOT NULL
  ), '[]'::json) AS location_versions,
  COALESCE((
    SELECT json_agg(json_build_object(
             'id', pv.id,
             'start_year', pv.start_year,
             'end_year', pv.end_year,
             'marker_icon', pv.marker_icon,
             'marker_level', pv.marker_level,
             'is_hidden', pv.is_hidden
           ) ORDER BY pv.start_year ASC)
    FROM maps.map_pin_versions pv
    WHERE pv.pin_id = p.id
  ), '[]'::json) AS versions`;

const MapPinModel = {
  // Unfiltered by lens_ids/visible_campaign_ids — for the map owner/admin, who
  // sees every pin plus which campaigns each one belongs to.
  async listByMap(mapId) {
    const { rows } = await pool.query(
      `SELECT ${PIN_SELECT}
       FROM maps.map_pins p
       JOIN maps.locations l ON l.id = p.location_id
       WHERE p.map_id = $1
       ORDER BY p.created_at ASC`,
      [mapId]
    );
    return rows;
  },

  // For a regular reader (not the map owner/admin): a pin of a PUBLIC
  // location (or the reader's own) shows when it has no campaign restriction
  // or lists one of memberCampaignIds; a pin of a PRIVATE location shows only
  // when it lists one of memberCampaignIds (see placementShownToReaderSql).
  async listVisibleToPlayer(mapId, memberCampaignIds, userId) {
    const { rows } = await pool.query(
      `SELECT ${PIN_SELECT}
       FROM maps.map_pins p
       JOIN maps.locations l ON l.id = p.location_id
       WHERE p.map_id = $1
         AND ${placementShownToReaderSql('p', 'l', '$2', '$3')}
       ORDER BY p.created_at ASC`,
      [mapId, memberCampaignIds, userId]
    );
    return rows;
  },

  async findById(id, mapId) {
    const { rows } = await pool.query(
      `SELECT * FROM maps.map_pins WHERE id = $1 AND map_id = $2`,
      [id, mapId]
    );
    return rows[0] || null;
  },

  // The controller supplies concrete, validated values (defaults applied).
  async add(mapId, {
    locationId, x, y, minZoom, maxZoom, lensIds, visibleCampaignIds, startYear, endYear, markerIcon, markerLevel,
  }) {
    const { rows } = await pool.query(
      `INSERT INTO maps.map_pins
         (map_id, location_id, x_coordinate, y_coordinate, min_zoom, max_zoom, lens_ids, visible_campaign_ids,
          start_year, end_year, marker_icon, marker_level)
       VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], $8::uuid[], $9, $10, $11, $12)
       RETURNING *`,
      [mapId, locationId, x, y, minZoom, maxZoom, lensIds, visibleCampaignIds, startYear, endYear,
        markerIcon ?? null, markerLevel ?? null]
    );
    return rows[0];
  },

  // Scope by both pin id AND map_id (defensive, like map-lens).
  async update(id, mapId, {
    x, y, minZoom, maxZoom, lensIds, visibleCampaignIds, startYear, endYear, markerIcon, markerLevel,
  }) {
    const { rows } = await pool.query(
      `UPDATE maps.map_pins
       SET x_coordinate = $3, y_coordinate = $4, min_zoom = $5, max_zoom = $6,
           lens_ids = $7::uuid[], visible_campaign_ids = $8::uuid[],
           start_year = $9, end_year = $10, marker_icon = $11, marker_level = $12, updated_at = NOW()
       WHERE id = $1 AND map_id = $2
       RETURNING *`,
      [id, mapId, x, y, minZoom, maxZoom, lensIds, visibleCampaignIds, startYear, endYear,
        markerIcon ?? null, markerLevel ?? null]
    );
    return rows[0] || null;
  },

  async remove(id, mapId) {
    const { rowCount } = await pool.query(
      `DELETE FROM maps.map_pins WHERE id = $1 AND map_id = $2`,
      [id, mapId]
    );
    return rowCount > 0;
  },
};

module.exports = MapPinModel;
