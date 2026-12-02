const pool = require('../config/db');
const { recordVisibleSql } = require('./record-kinds');

// Named bundles of this service's lore records — locations AND regions in one
// collection (collection_items carries exactly one of location_id /
// region_id). Same shape and permission rules as the npcs/bestiary
// collections, plus is_canonical (like equipment/spellbook) and map_id: a
// map's own auto-collection, which the service fills itself with every
// location pinned / region placed on that map.
//
// Read: owner, public, admin — and the auto-collection of a map the user can
// read. Items are filtered to the records the viewer may read.

const ITEMS_SELECT = `COALESCE((
    SELECT jsonb_agg(it ORDER BY it.name)
    FROM (
      SELECT ci.id AS item_row_id, 'location' AS kind, l.id, l.name, l.types, l.is_public, l.is_canonical
        FROM maps.collection_items ci
        JOIN maps.locations l ON l.id = ci.location_id
       WHERE ci.collection_id = c.id AND ${recordVisibleSql('location', 'l', '$1', '$2')}
      UNION ALL
      SELECT ci.id, 'region', g.id, g.name, g.types, g.is_public, g.is_canonical
        FROM maps.collection_items ci
        JOIN maps.regions g ON g.id = ci.region_id
       WHERE ci.collection_id = c.id AND ${recordVisibleSql('region', 'g', '$1', '$2')}
    ) it
  ), '[]'::jsonb) AS items`;

// $1 = user id, $2 = is admin.
const VISIBLE = `($2::bool OR c.created_by = $1 OR c.is_public = true
  OR (c.map_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM maps.maps cm WHERE cm.id = c.map_id AND (cm.created_by = $1 OR cm.is_public = true))))`;

const BASE_SELECT = `c.*, (c.created_by = $1) AS is_owner, ou.username AS owner_username,
  cmap.name AS map_name, ${ITEMS_SELECT}`;
const FROM = `maps.collections c
  LEFT JOIN auth.users ou ON ou.id = c.created_by
  LEFT JOIN maps.maps cmap ON cmap.id = c.map_id`;

function cropJson(imageUrl, crop) {
  return imageUrl && crop ? JSON.stringify(crop) : null;
}

const CollectionModel = {
  async findAll(userId, isAdmin, { search, scope, mapId } = {}) {
    const params = [userId, isAdmin];
    const where = [VISIBLE];
    if (search) {
      params.push(`%${search}%`);
      where.push(`c.name ILIKE $${params.length}`);
    }
    if (scope === 'mine') where.push('c.created_by = $1');
    if (scope === 'canonical') where.push('c.is_canonical = true');
    if (scope === 'user') where.push('c.is_canonical = false');
    if (mapId) {
      params.push(mapId);
      where.push(`c.map_id = $${params.length}`);
    }
    const { rows } = await pool.query(
      `SELECT ${BASE_SELECT} FROM ${FROM}
       WHERE ${where.join(' AND ')}
       ORDER BY (c.map_id IS NULL), c.name ASC`,
      params
    );
    return rows;
  },

  async findById(id, userId, isAdmin) {
    const { rows } = await pool.query(
      `SELECT ${BASE_SELECT} FROM ${FROM} WHERE c.id = $3 AND ${VISIBLE}`,
      [userId, isAdmin, id]
    );
    return rows[0] || null;
  },

  // Unauthenticated share link: only a public collection, and only its
  // public records.
  async findPublicById(id) {
    const { rows } = await pool.query(
      `SELECT c.*, false AS is_owner, ou.username AS owner_username, cmap.name AS map_name,
              COALESCE((
                SELECT jsonb_agg(it ORDER BY it.name) FROM (
                  SELECT ci.id AS item_row_id, 'location' AS kind, l.id, l.name, l.types, l.is_public, l.is_canonical
                    FROM maps.collection_items ci JOIN maps.locations l ON l.id = ci.location_id
                   WHERE ci.collection_id = c.id AND l.is_public = true
                  UNION ALL
                  SELECT ci.id, 'region', g.id, g.name, g.types, g.is_public, g.is_canonical
                    FROM maps.collection_items ci JOIN maps.regions g ON g.id = ci.region_id
                   WHERE ci.collection_id = c.id AND g.is_public = true
                ) it
              ), '[]'::jsonb) AS items
       FROM ${FROM}
       WHERE c.id = $1 AND c.is_public = true`,
      [id]
    );
    return rows[0] || null;
  },

  async findRaw(id) {
    const { rows } = await pool.query(`SELECT * FROM maps.collections WHERE id = $1`, [id]);
    return rows[0] || null;
  },

  async create(userId, { name, description, isPublic, isCanonical, imageUrl, imageCrop, mapId = null }) {
    const { rows } = await pool.query(
      `INSERT INTO maps.collections (created_by, name, description, is_public, is_canonical, image_url, image_crop, map_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING *`,
      [userId, name, description ?? null, !!isPublic, !!isCanonical, imageUrl ?? null,
        cropJson(imageUrl, imageCrop), mapId]
    );
    return rows[0];
  },

  async update(id, { name, description, isPublic, isCanonical, imageUrl, imageCrop }) {
    const { rows } = await pool.query(
      `UPDATE maps.collections
       SET name = $2, description = $3, is_public = $4, is_canonical = $5, image_url = $6, image_crop = $7::jsonb,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, name, description ?? null, !!isPublic, !!isCanonical, imageUrl ?? null, cropJson(imageUrl, imageCrop)]
    );
    return rows[0] || null;
  },

  async setCanonical(id, isCanonical) {
    const { rows } = await pool.query(
      `UPDATE maps.collections SET is_canonical = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id, !!isCanonical]
    );
    return rows[0] || null;
  },

  async remove(id) {
    const { rowCount } = await pool.query(`DELETE FROM maps.collections WHERE id = $1`, [id]);
    return rowCount > 0;
  },

  // -> the inserted row, or an "already there" stub.
  async addItem(collectionId, kind, recordId) {
    const col = kind === 'location' ? 'location_id' : 'region_id';
    const { rows } = await pool.query(
      `INSERT INTO maps.collection_items (collection_id, ${col})
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [collectionId, recordId]
    );
    return rows[0] || { collection_id: collectionId, [col]: recordId };
  },

  // `recordId` is the location/region id (unique across both tables in practice:
  // UUIDs) — the generic CollectionView removes by item id.
  async removeItem(collectionId, recordId) {
    const { rowCount } = await pool.query(
      `DELETE FROM maps.collection_items
       WHERE collection_id = $1 AND (location_id = $2 OR region_id = $2)`,
      [collectionId, recordId]
    );
    return rowCount > 0;
  },

  // The map's auto-collection, created on first need (named after the map,
  // owned by the map owner, public when the map is).
  async ensureForMap(map) {
    const existing = await pool.query(`SELECT * FROM maps.collections WHERE map_id = $1`, [map.id]);
    if (existing.rows[0]) return existing.rows[0];
    const { rows } = await pool.query(
      `INSERT INTO maps.collections (created_by, name, is_public, map_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (map_id) DO UPDATE SET map_id = EXCLUDED.map_id
       RETURNING *`,
      [map.created_by, map.name, !!map.is_public, map.id]
    );
    return rows[0];
  },

  // Adds a record to the map's auto-collection (idempotent).
  async addToMapCollection(map, kind, recordId) {
    const collection = await this.ensureForMap(map);
    return this.addItem(collection.id, kind, recordId);
  },

  async setOwner(id, ownerUsername) {
    const { rows } = await pool.query(
      `UPDATE maps.collections
       SET created_by = (SELECT id FROM auth.users WHERE username = $2), updated_at = NOW()
       WHERE id = $1 AND EXISTS (SELECT 1 FROM auth.users WHERE username = $2)
       RETURNING *`,
      [id, ownerUsername]
    );
    return rows[0] || null;
  },
};

module.exports = CollectionModel;
