const pool = require('../config/db');
const { deleteWithTrash } = require('../utils/trash');
const { serializeImageCrop } = require('../utils/image-crop');
const { CATALOG_UNION, findKindById } = require('./catalog.model');

// Колекція збирає спорядження будь-якого виду (набір «стартове спорядження»
// цілком може містити і меч, і кірасу, і мотузку), тож звʼязка вказує на одну
// з чотирьох таблиць каталогу: item_id + item_kind, який каже, на яку саме.
const itemFields = `jsonb_build_object(
    'id', i.id, 'name', i.name, 'type', i.type,
    'damage_die', i.damage_die, 'defense_value', i.defense_value,
    'description', i.description, 'is_public', i.is_public,
    'price', i.price, 'image_url', i.image_url, 'thumbnail_url', i.thumbnail_url, 'image_crop', i.image_crop,
    'weapon_type', i.weapon_type, 'weapon_grip', i.weapon_grip,
    'armor_weight', i.armor_weight,
    'creator', i.creator, 'rarity', i.rarity, 'is_artifact', i.is_artifact
  )`;

const itemsSelect = `COALESCE(
    (SELECT jsonb_agg(${itemFields} ORDER BY i.name)
     FROM equipment.collection_items ci
     JOIN ${CATALOG_UNION} i ON i.id = ci.item_id AND i.type = ci.item_kind
     WHERE ci.collection_id = c.id),
    '[]'::jsonb
  ) AS items`;

// Canonical = the explicit is_canonical flag only (set on create by a GM/admin
// or via the canonical toggle). It used to also include "author is a
// GM/admin", which made those records impossible to un-mark — see
// migration 83.
const IS_CANONICAL_EXPR = 'c.is_canonical';

const CollectionModel = {
  async findAll(userId, { search, scope } = {}, isAdmin = false) {
    const params = [userId];
    const conditions = [isAdmin ? 'TRUE' : '(c.user_id = $1 OR c.is_public = true)'];
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`c.name ILIKE $${params.length}`);
    }
    if (scope === 'canonical') conditions.push(IS_CANONICAL_EXPR);
    else if (scope === 'user') conditions.push(`NOT ${IS_CANONICAL_EXPR}`);
    const { rows } = await pool.query(
      `SELECT c.*, (c.user_id = $1) AS is_owner,
              ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username, ${itemsSelect}
       FROM equipment.collections c
       LEFT JOIN auth.users cu ON cu.id = c.user_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY c.name ASC`,
      params
    );
    return rows;
  },

  async findById(id, userId, isAdmin = false) {
    const visibility = isAdmin ? 'TRUE' : '(c.user_id = $2 OR c.is_public = true)';
    const { rows } = await pool.query(
      `SELECT c.*, (c.user_id = $2) AS is_owner,
              ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username, ${itemsSelect}
       FROM equipment.collections c
       LEFT JOIN auth.users cu ON cu.id = c.user_id
       WHERE c.id = $1 AND ${visibility}`,
      [id, userId]
    );
    return rows[0] || null;
  },

  async findPublicById(id) {
    const { rows } = await pool.query(
      `SELECT c.*, false AS is_owner,
              ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username, ${itemsSelect}
       FROM equipment.collections c
       LEFT JOIN auth.users cu ON cu.id = c.user_id
       WHERE c.id = $1 AND c.is_public = true`,
      [id]
    );
    return rows[0] || null;
  },

  async create(userId, data) {
    const { name, description, is_public, image_url, image_crop, is_canonical } = data;
    const { rows } = await pool.query(
      `INSERT INTO equipment.collections
         (user_id, name, description, is_public, image_url, is_canonical, image_crop)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       RETURNING *`,
      [userId, name, description ?? null, is_public ?? false, image_url ?? null, is_canonical ?? false,
        serializeImageCrop(image_url ? image_crop : null)]
    );
    return rows[0];
  },

  async update(id, userId, data, isAdmin = false) {
    const { name, description, is_public, image_url, image_crop } = data;
    const { rows } = await pool.query(
      `UPDATE equipment.collections
       SET name=$3, description=$4, is_public=$5, image_url=$6, image_crop=$8::jsonb, updated_at=NOW()
       WHERE id=$1 AND (user_id=$2 OR $7 = true)
       RETURNING *`,
      [id, userId, name, description ?? null, is_public ?? false, image_url ?? null, isAdmin,
        serializeImageCrop(image_url ? image_crop : null)]
    );
    return rows[0] || null;
  },

  async delete(id, userId, isAdmin = false) {
    const record = await deleteWithTrash(pool, {
      schemaName: 'equipment',
      tableName: 'collections',
      deleteQuery: `DELETE FROM equipment.collections WHERE id = $1 AND (user_id = $2 OR $3 = true) RETURNING *`,
      deleteParams: [id, userId, isAdmin],
      childQueries: [
        { key: 'collection_items', sql: `SELECT * FROM equipment.collection_items WHERE collection_id = $1`, params: [id] },
      ],
      deletedBy: userId,
    });
    return !!record;
  },

  // GM/admin only — flags a collection canonical regardless of who owns it.
  async setCanonical(id, isCanonical) {
    const { rows } = await pool.query(
      `UPDATE equipment.collections SET is_canonical=$2, updated_at=NOW() WHERE id=$1 RETURNING *`,
      [id, isCanonical]
    );
    return rows[0] || null;
  },

  // Admin only — reassign owner by username; EXISTS guards against a typo'd
  // username silently no-oping instead of erroring.
  async setOwner(id, ownerUsername) {
    const { rows } = await pool.query(
      `UPDATE equipment.collections
       SET user_id = (SELECT id FROM auth.users WHERE username = $2), updated_at = NOW()
       WHERE id = $1 AND EXISTS (SELECT 1 FROM auth.users WHERE username = $2)
       RETURNING *`,
      [id, ownerUsername]
    );
    return rows[0] || null;
  },

  // Only the collection owner (or admin) can add items, and only items they
  // can see (own or public, or anything if admin) — mirrors the
  // character-sheet add-item visibility guard. Вид визначається тут, з тієї
  // таблиці, у якій знайшовся id, — клієнту не треба його передавати.
  async addItem(collectionId, userId, itemId, isAdmin = false) {
    const owns = await pool.query(
      `SELECT 1 FROM equipment.collections WHERE id = $1 AND (user_id = $2 OR $3 = true)`,
      [collectionId, userId, isAdmin]
    );
    if (!owns.rows.length) return null;

    const kind = await findKindById(itemId, userId, isAdmin);
    if (!kind) return null;

    const { rows } = await pool.query(
      `INSERT INTO equipment.collection_items (collection_id, item_id, item_kind)
       VALUES ($1, $2, $3)
       ON CONFLICT (collection_id, item_id) DO NOTHING
       RETURNING *`,
      [collectionId, itemId, kind]
    );
    return rows[0] || { collection_id: collectionId, item_id: itemId, item_kind: kind };
  },

  // Імпорт колекції: items — [{ id, type }] щойно створених імпортером
  // записів (collection_items зберігає і вид запису), тож перевірки
  // видимості/власності, як в addItem, не потрібні.
  async addItemsUnchecked(collectionId, items) {
    if (!items.length) return 0;
    const { rowCount } = await pool.query(
      `INSERT INTO equipment.collection_items (collection_id, item_id, item_kind)
       SELECT $1, t.id, t.kind
       FROM UNNEST($2::uuid[], $3::text[]) AS t(id, kind)
       ON CONFLICT (collection_id, item_id) DO NOTHING`,
      [collectionId, items.map((i) => i.id), items.map((i) => i.type)]
    );
    return rowCount;
  },

  // Прибирання колекції, створеної імпортом, якщо вкладені записи не
  // вдалося імпортувати — без кошика, бо користувач її ще не бачив.
  async discard(id) {
    await pool.query(`DELETE FROM equipment.collections WHERE id = $1`, [id]);
  },

  // Повна заміна складу колекції (той самий "весь-обʼєкт-перезаписується"
  // прийом, що й у setParticipants/import локацій) — для імпорту: файл
  // описує склад колекції цілком, тож записи, яких у ньому більше немає,
  // прибираються з колекції (самі предмети не видаляються). items — те саме
  // [{ id, type }], що й addItemsUnchecked.
  async replaceItems(collectionId, items) {
    await pool.query(`DELETE FROM equipment.collection_items WHERE collection_id = $1`, [collectionId]);
    await CollectionModel.addItemsUnchecked(collectionId, items);
  },

  async removeItem(collectionId, userId, itemId, isAdmin = false) {
    const { rowCount } = await pool.query(
      `DELETE FROM equipment.collection_items ci
       USING equipment.collections c
       WHERE ci.collection_id = c.id AND c.id = $1 AND (c.user_id = $2 OR $4 = true) AND ci.item_id = $3`,
      [collectionId, userId, itemId, isAdmin]
    );
    return rowCount > 0;
  },
};

module.exports = CollectionModel;
