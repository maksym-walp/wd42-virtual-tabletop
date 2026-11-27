jest.mock('../../config/db');

const pool = require('../../config/db');
const { createCatalogModel, findKindById, UnionModel } = require('../catalog.model');

const ItemModel = createCatalogModel('item');
const WeaponModel = createCatalogModel('weapon');
const ArmorModel = createCatalogModel('armor');
const ArtifactModel = createCatalogModel('artifact');
const PotionModel = createCatalogModel('potion');

function mockClient() {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  pool.connect.mockResolvedValue(client);
  return client;
}

beforeEach(() => {
  jest.clearAllMocks();
  pool.query.mockResolvedValue({ rows: [] });
});

describe('per-kind tables', () => {
  it('queries the table that belongs to the kind, never a shared one', async () => {
    await ItemModel.findAll('u1', {});
    await WeaponModel.findAll('u1', {});
    await ArmorModel.findAll('u1', {});

    const [items, weapons, armor] = pool.query.mock.calls.map(([sql]) => sql);
    expect(items).toMatch(/FROM equipment\.items i/);
    expect(weapons).toMatch(/FROM equipment\.weapons i/);
    expect(armor).toMatch(/FROM equipment\.armor i/);
  });

  // The `type` column is gone — the table is the type — but consumers (sheet
  // rows, catalog cards, collection entries) still read `type` off the row.
  it('projects the kind onto returned rows even though no column holds it', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1', name: 'Меч' }] });
    await expect(WeaponModel.findAll('u1', {})).resolves.toEqual([{ id: 'w1', name: 'Меч', type: 'weapon' }]);

    pool.query.mockResolvedValue({ rows: [{ id: 'a1', name: 'Кіраса' }] });
    await expect(ArmorModel.findById('a1', 'u1')).resolves.toEqual({ id: 'a1', name: 'Кіраса', type: 'armor' });
  });

  it('returns null from findById when nothing is visible, rather than a bare type stub', async () => {
    await expect(ItemModel.findById('missing', 'u1')).resolves.toBeNull();
  });
});

describe('findAll sorting', () => {
  it('defaults to sorting by name ascending when sort/dir are omitted', async () => {
    await ItemModel.findAll('u1', {});
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.name ASC/);
  });

  it('falls back to name for an unrecognized sort value', async () => {
    await ItemModel.findAll('u1', { sort: "'; DROP TABLE items; --" });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.name ASC/);
  });

  it('sorts by price descending when requested', async () => {
    await ItemModel.findAll('u1', { sort: 'price', dir: 'desc' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.price DESC NULLS LAST, i\.name ASC/);
  });

  it('ignores an unrecognized dir value and falls back to ASC', async () => {
    await ItemModel.findAll('u1', { sort: 'price', dir: 'sideways' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.price ASC NULLS LAST, i\.name ASC/);
  });

  it('sorts damage_die numerically, not alphabetically', async () => {
    await WeaponModel.findAll('u1', { sort: 'damage_die', dir: 'asc' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/regexp_replace\(i\.damage_die/);
  });

  it('sorts armor by defense_value', async () => {
    await ArmorModel.findAll('u1', { sort: 'defense_value' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.defense_value ASC NULLS LAST, i\.name ASC/);
  });

  // Each kind only knows its own sort keys; another kind's key is not a column
  // in its table, so it must degrade to the default instead of erroring.
  it('ignores a sort key belonging to a different kind', async () => {
    await ArmorModel.findAll('u1', { sort: 'damage_die' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.name ASC/);
  });
});

describe('findAll dynamic filter builder', () => {
  it('has only the ownership condition when no filters are given', async () => {
    await ItemModel.findAll('u1', {});
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/WHERE \(i\.user_id = \$1 OR i\.is_public = true\)/);
    expect(params).toEqual(['u1']);
  });

  it('adds a parameterized condition per active filter, in order', async () => {
    await WeaponModel.findAll('u1', { weapon_type: 'melee', search: 'sword' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/i\.weapon_type = \$2/);
    expect(sql).toMatch(/i\.name ILIKE \$3/);
    expect(params).toEqual(['u1', 'melee', '%sword%']);
  });

  it('applies the armor-only filter on the armor table', async () => {
    await ArmorModel.findAll('u1', { armor_weight: 'light' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/i\.armor_weight = \$2/);
    expect(params).toEqual(['u1', 'light']);
  });

  it('ignores a filter belonging to a different kind', async () => {
    await ItemModel.findAll('u1', { weapon_type: 'melee', armor_weight: 'light' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).not.toMatch(/weapon_type|armor_weight/);
    expect(params).toEqual(['u1']);
  });
});

describe('canonical/user split', () => {
  // Canonical = the explicit is_canonical flag only — not the author's role
  // (that made GM/admin records impossible to un-mark).
  const CANONICAL_EXPR = 'i.is_canonical';

  it('projects is_canonical from the explicit flag in findAll', async () => {
    await WeaponModel.findAll('u1', {});
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/LEFT JOIN auth\.users cu ON cu\.id = i\.user_id/);
    expect(sql).toContain(`${CANONICAL_EXPR} AS is_canonical`);
  });

  it('projects is_canonical in findById too', async () => {
    await WeaponModel.findById('w1', 'u1');
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/LEFT JOIN auth\.users cu ON cu\.id = i\.user_id/);
    expect(sql).toContain(`${CANONICAL_EXPR} AS is_canonical`);
  });

  it('restricts to canonical rows when scope=canonical', async () => {
    await ItemModel.findAll('u1', { scope: 'canonical' });
    const [sql] = pool.query.mock.calls[0];
    // Appears once in the SELECT projection and once as a WHERE condition.
    expect(sql.split(CANONICAL_EXPR).length - 1).toBe(2);
  });

  it('restricts to non-canonical rows when scope=user', async () => {
    await ItemModel.findAll('u1', { scope: 'user' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toContain(`NOT ${CANONICAL_EXPR}`);
  });

  it('adds no scope condition when scope is omitted', async () => {
    await ItemModel.findAll('u1', {});
    const [sql] = pool.query.mock.calls[0];
    // Only the SELECT projection references the canonical expression; no WHERE condition is added.
    expect(sql.split(CANONICAL_EXPR).length - 1).toBe(1);
  });
});

describe('create / update column sets', () => {
  it('writes only the columns its own table has', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1' }] });
    await WeaponModel.create('u1', {
      name: 'Меч', price: 40, image_url: 'https://x/y.png', thumbnail_url: 'https://x/y_thumb.webp',
      weapon_type: 'melee', weapon_grip: 'one_handed',
      // Поля іншого виду — не колонки цієї таблиці, тож мають бути відкинуті.
      defense_value: 3, armor_weight: 'heavy',
    });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.weapons \(user_id, is_canonical, name, description, is_public, price, image_url, thumbnail_url, image_crop, damage_die, weapon_type, weapon_grip, skill, modifiers, is_artifact, creator, rarity\)/);
    expect(params).toEqual(['u1', false, 'Меч', null, false, 40, 'https://x/y.png', 'https://x/y_thumb.webp', null, null, 'melee', 'one_handed', null, '[]', false, null, null]);
  });

  it('defaults is_public to false and every other unset column to NULL', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'i1' }] });
    await ItemModel.create('u1', { name: 'Мотузка' });
    const [, params] = pool.query.mock.calls[0];
    expect(params).toEqual(['u1', false, 'Мотузка', null, false, null, null, null, null]);
  });

  it('updates the armor-only columns, leaving the id/owner/admin params first', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'a1' }] });
    await ArmorModel.update('a1', 'u1', { name: 'Кіраса', defense_value: 3, armor_weight: 'heavy' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/armor_weight=\$12, is_artifact=\$13, creator=\$14, rarity=\$15, updated_at=NOW\(\)/);
    expect(params).toEqual(['a1', 'u1', false, 'Кіраса', null, false, null, null, null, null, 3, 'heavy', false, null, null]);
  });

  it('tags the created row with its kind', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'a1', name: 'Кіраса' }] });
    await expect(ArmorModel.create('u1', { name: 'Кіраса' })).resolves.toEqual({ id: 'a1', name: 'Кіраса', type: 'armor' });
  });
});

describe('delete', () => {
  it('unlinks the entry from collections in the same statement, since the FK no longer cascades', async () => {
    const client = mockClient();
    client.query.mockResolvedValueOnce({ rows: [] })           // BEGIN
      .mockResolvedValueOnce({ rows: [] })                     // childQueries snapshot
      .mockResolvedValueOnce({ rows: [{ id: 'w1' }] })         // the delete itself
      .mockResolvedValue({ rows: [] });                        // trash insert + COMMIT

    await expect(WeaponModel.delete('w1', 'u1')).resolves.toBe(true);

    const deleteSql = client.query.mock.calls.map(([sql]) => sql).find((sql) => /DELETE FROM equipment\.weapons/.test(sql));
    expect(deleteSql).toMatch(/DELETE FROM equipment\.collection_items WHERE item_id = \$1/);
  });

  it('files the row under its own table name in trash, not a shared one', async () => {
    const client = mockClient();
    client.query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'a1' }] })
      .mockResolvedValue({ rows: [] });

    await ArmorModel.delete('a1', 'u1');

    const trashCall = client.query.mock.calls.find(([sql]) => /trash\.deleted_records/.test(sql));
    expect(trashCall[1].slice(0, 3)).toEqual(['equipment', 'armor', 'a1']);
  });

  it('reports failure when the entry is not owned', async () => {
    const client = mockClient();
    client.query.mockResolvedValue({ rows: [] });
    await expect(ItemModel.delete('i1', 'someone-else')).resolves.toBe(false);
  });
});

describe('update across kinds', () => {
  // Switching an entry's kind in the form moves the row between tables rather
  // than updating a column, since the kind IS the table now.
  it('moves the row, keeping its id, owner and created_at, when it lives in another table', async () => {
    pool.query.mockResolvedValue({ rows: [] }); // не знайшлось у власній таблиці
    const client = mockClient();
    client.query
      .mockResolvedValueOnce({ rows: [] })                                                     // BEGIN
      .mockResolvedValueOnce({ rows: [{ id: 'x1', user_id: 'owner', created_at: 'ts', is_canonical: true }] }) // DELETE з equipment.items
      .mockResolvedValueOnce({ rows: [{ id: 'x1', name: 'Меч' }] })                            // INSERT у equipment.weapons
      .mockResolvedValue({ rows: [] });                                                        // relink + COMMIT

    const moved = await WeaponModel.update('x1', 'owner', { name: 'Меч', damage_die: 'd8' });

    const insert = client.query.mock.calls.find(([sql]) => /INSERT INTO equipment\.weapons/.test(sql));
    expect(insert[0]).toMatch(/\(id, user_id, created_at, is_canonical, name, description, is_public, price, image_url, thumbnail_url, image_crop, damage_die, weapon_type, weapon_grip, skill, modifiers, is_artifact, creator, rarity\)/);
    expect(insert[1].slice(0, 4)).toEqual(['x1', 'owner', 'ts', true]);
    expect(moved).toEqual({ id: 'x1', name: 'Меч', type: 'weapon' });
  });

  it('repoints the collection links at the new kind', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const client = mockClient();
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'x1', user_id: 'owner', created_at: 'ts' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'x1' }] })
      .mockResolvedValue({ rows: [] });

    await WeaponModel.update('x1', 'owner', { name: 'Меч' });

    const relink = client.query.mock.calls.find(([sql]) => /UPDATE equipment\.collection_items/.test(sql));
    expect(relink[1]).toEqual(['x1', 'weapon']);
  });

  it('rolls back and reports not-found when the id exists in no other table either', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const client = mockClient();
    client.query.mockResolvedValue({ rows: [] });

    await expect(WeaponModel.update('ghost', 'u1', { name: 'X' })).resolves.toBeNull();
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });

  it('never touches the connection when the plain update already matched', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1', name: 'Меч' }] });

    await expect(WeaponModel.update('w1', 'u1', { name: 'Меч' })).resolves.toEqual({ id: 'w1', name: 'Меч', type: 'weapon' });
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('findKindById', () => {
  it('probes all four tables and reports where the id lives', async () => {
    pool.query.mockResolvedValue({ rows: [{ kind: 'armor' }] });

    await expect(findKindById('a1', 'u1')).resolves.toBe('armor');
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/FROM equipment\.items/);
    expect(sql).toMatch(/FROM equipment\.weapons/);
    expect(sql).toMatch(/FROM equipment\.armor/);
    expect(sql).toMatch(/FROM equipment\.artifacts/);
    expect(params).toEqual(['a1', 'u1']);
  });

  it('respects visibility, returning null for someone elseʼs private entry', async () => {
    await expect(findKindById('a1', 'u1')).resolves.toBeNull();
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/\(user_id = \$2 OR is_public = true\)/);
  });

  it('drops the visibility filter for admins', async () => {
    await findKindById('a1', 'u1', true);
    const [sql] = pool.query.mock.calls[0];
    expect(sql).not.toMatch(/is_public = true/);
  });

  // Regression: for admins, `visibility` becomes the literal 'TRUE' — no $2
  // left anywhere in the query text — so a params array still carrying userId
  // makes pg's bind step reject the query outright ("bind message supplies 2
  // parameters, but prepared statement requires 1"), not just ignore the
  // extra value. Caught in prod via CollectionModel.addItem as admin.
  it('sends only one param for admins, since $2 no longer appears anywhere in the query', async () => {
    await findKindById('a1', 'u1', true);
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).not.toMatch(/\$2/);
    expect(params).toEqual(['a1']);
  });
});

describe('UnionModel', () => {
  it('reads all four tables at once, tagging each arm with its kind', async () => {
    await UnionModel.findAll('u1', {});
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/'item'::varchar AS type[\s\S]*FROM equipment\.items/);
    expect(sql).toMatch(/'weapon'::varchar[\s\S]*FROM equipment\.weapons/);
    expect(sql).toMatch(/'armor'::varchar[\s\S]*FROM equipment\.armor/);
    expect(sql).toMatch(/'artifact'::varchar[\s\S]*FROM equipment\.artifacts/);
  });

  it('only offers the sort keys every kind shares', async () => {
    await UnionModel.findAll('u1', { sort: 'damage_die' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.name ASC/);
  });

  it('resolves a bare id without knowing its kind, and lists the spells using it', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'x1', type: 'weapon' }] });

    await expect(UnionModel.findById('x1', 'u1')).resolves.toEqual({ id: 'x1', type: 'weapon' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/AS used_in_spells/);
  });

  it('applies a LIMIT when one is requested, appended after ORDER BY', async () => {
    await UnionModel.findAll('u1', { limit: 200 });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/ORDER BY i\.name ASC LIMIT \$2/);
    expect(params).toEqual(['u1', 200]);
  });
});

describe('UnionModel.bulkImport', () => {
  it('groups records by type and issues one multi-row INSERT per table', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });

    const imported = await UnionModel.bulkImport('importer', [
      { id: 'old-1', type: 'weapon', name: 'Меч', weapon_type: 'melee' },
      { id: 'old-2', type: 'armor', name: 'Кіраса', defense_value: 3 },
    ]);

    expect(pool.query).toHaveBeenCalledTimes(2);
    const [weaponSql, weaponParams] = pool.query.mock.calls.find(([sql]) => sql.includes('equipment.weapons'));
    expect(weaponSql).toMatch(/INSERT INTO equipment\.weapons \(user_id, is_canonical, name, description, is_public, price, image_url, thumbnail_url, image_crop, damage_die, weapon_type, weapon_grip, skill, modifiers, is_artifact, creator, rarity\) VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10, \$11, \$12, \$13, \$14, \$15, \$16, \$17\)/);
    expect(weaponParams).toEqual(['importer', false, 'Меч', null, false, null, null, null, null, null, 'melee', null, null, '[]', false, null, null]);

    const [armorSql] = pool.query.mock.calls.find(([sql]) => sql.includes('equipment.armor'));
    expect(armorSql).toMatch(/INSERT INTO equipment\.armor/);

    expect(imported).toBe(2); // one row inserted per kind-grouped INSERT
  });

  it('batches multiple records of the same kind into a single multi-row VALUES list', async () => {
    pool.query.mockResolvedValue({ rowCount: 2 });

    const imported = await UnionModel.bulkImport('importer', [
      { type: 'item', name: 'Мотузка' },
      { type: 'item', name: 'Смолоскип' },
    ]);

    expect(pool.query).toHaveBeenCalledTimes(1);
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9\), \(\$10, \$11, \$12, \$13, \$14, \$15, \$16, \$17, \$18\)/);
    expect(imported).toBe(2);
  });

  it('keeps a valid artifact rarity and resets an unknown one to NULL instead of failing the CHECK', async () => {
    pool.query.mockResolvedValue({ rowCount: 2 });
    await UnionModel.bulkImport('importer', [
      { type: 'artifact', name: 'Клинок долі', creator: 'Хтось', rarity: 'legendary' },
      { type: 'artifact', name: 'Амулет', creator: null, rarity: 'epic' },
    ]);

    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.artifacts/);
    // creator, rarity — останні дві колонки кожного рядка (по 11 значень)
    expect(params.slice(9, 11)).toEqual(['Хтось', 'legendary']);
    expect(params.slice(20, 22)).toEqual([null, null]);
  });

  it('forces user_id to the importer, regardless of any user_id in the record', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await UnionModel.bulkImport('importer', [{ type: 'item', name: 'Мотузка', user_id: 'someone-else' }]);
    const [, params] = pool.query.mock.calls[0];
    expect(params[0]).toBe('importer');
  });

  it('nulls out image_url and thumbnail_url even when the record carries them', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await UnionModel.bulkImport('importer', [
      { type: 'item', name: 'Мотузка', image_url: '/uploads/items/x.png', thumbnail_url: '/uploads/items/x_thumb.webp' },
    ]);
    const [, params] = pool.query.mock.calls[0];
    expect(params).not.toContain('/uploads/items/x.png');
    expect(params).not.toContain('/uploads/items/x_thumb.webp');
  });

  it('ignores the id field — INSERT never mentions it as a column', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await UnionModel.bulkImport('importer', [{ id: 'old-id', type: 'item', name: 'Мотузка' }]);
    const [sql] = pool.query.mock.calls[0];
    expect(sql).not.toMatch(/\bid\b,/);
  });

  it('skips records with an unknown or missing type, without querying for them', async () => {
    const imported = await UnionModel.bulkImport('importer', [
      { type: 'not-a-kind', name: 'Ghost' },
      { name: 'No type at all' },
    ]);
    expect(pool.query).not.toHaveBeenCalled();
    expect(imported).toBe(0);
  });

  it('returns 0 for an empty record list', async () => {
    await expect(UnionModel.bulkImport('importer', [])).resolves.toBe(0);
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('UnionModel.importMany', () => {
  it('returns { id, type } in input order even though inserts are grouped by kind', async () => {
    pool.query.mockImplementation(async (sql) => {
      if (sql.includes('equipment.weapons')) return { rows: [{ id: 'w1' }, { id: 'w2' }] };
      return { rows: [{ id: 'i1' }] };
    });

    const created = await UnionModel.importMany('importer', [
      { type: 'weapon', name: 'Меч' },
      { type: 'item', name: 'Мотузка' },
      { type: 'weapon', name: 'Лук' },
      { type: 'nope', name: 'Ghost' },
    ]);

    expect(created).toEqual([
      { id: 'w1', type: 'weapon' }, { id: 'i1', type: 'item' }, { id: 'w2', type: 'weapon' },
    ]);
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(pool.query.mock.calls.every(([sql]) => / RETURNING id$/.test(sql))).toBe(true);
  });
});

describe('artifact kind', () => {
  it('queries the artifacts-plus-flagged-gear union and sorts rarity by its in-world scale', async () => {
    await ArtifactModel.findAll('u1', { sort: 'rarity' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/FROM equipment\.artifacts\s+UNION ALL/);
    expect(sql).toMatch(/\) i\s/);
    expect(sql).toMatch(/array_position\(ARRAY\['common','uncommon','rare','legendary'\], i\.rarity\)/);
  });

  it('filters by rarity and creator', async () => {
    await ArtifactModel.findAll('u1', { rarity: 'rare', creator: 'Хтось' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/i\.rarity = \$2/);
    expect(sql).toMatch(/i\.creator = \$3/);
    expect(params).toEqual(['u1', 'rare', 'Хтось']);
  });

  it('replaces the ownership clause with the community rail conditions when scope=community', async () => {
    await ArtifactModel.findAll('u1', { scope: 'community' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/WHERE i\.is_public = true AND i\.user_id <> \$1 AND NOT/);
    expect(params).toEqual(['u1']);
  });

  it('applies a LIMIT when one is requested', async () => {
    await ArtifactModel.findAll('u1', { limit: 12 });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/LIMIT \$2/);
    expect(params).toEqual(['u1', 12]);
  });

  it('tags rows created in equipment.artifacts with kind artifact', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'art1' }] });
    await expect(ArtifactModel.create('u1', { name: 'Клинок долі', creator: 'Хтось', rarity: 'legendary' }))
      .resolves.toEqual({ id: 'art1', type: 'artifact' });
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.artifacts/);
  });
});

describe('potion kind', () => {
  it('queries equipment.potions and filters by tier and size', async () => {
    await PotionModel.findAll('u1', { potion_tier: 'balm', potion_size: 'flask', sort: 'heal_die' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/FROM equipment\.potions i/);
    expect(sql).toMatch(/i\.potion_tier = \$2/);
    expect(sql).toMatch(/i\.potion_size = \$3/);
    expect(sql).toMatch(/ORDER BY i\.heal_die ASC/);
    expect(params).toEqual(['u1', 'balm', 'flask']);
  });

  it('never writes the generated heal_die/portions columns and fills NOT NULL defaults', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'p1' }] });
    await expect(PotionModel.create('u1', { name: 'Зілля' })).resolves.toEqual({ id: 'p1', type: 'potion' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.potions/);
    expect(sql).not.toMatch(/heal_die|portions/);
    expect(params.slice(-3)).toEqual(['healing', 'tincture', 'ampoule']);
  });

  it('resets unknown imported tier/size to defaults', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await UnionModel.bulkImport('u1', [{ type: 'potion', name: 'Х', potion_tier: 'mega', potion_size: 'flask', effect: 'healing' }]);
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.potions/);
    expect(params.slice(-3)).toEqual(['healing', 'tincture', 'flask']);
  });

  it('is part of the union read model and kind lookup', async () => {
    await UnionModel.findAll('u1', {});
    expect(pool.query.mock.calls[0][0]).toMatch(/'potion'::varchar[\s\S]*FROM equipment\.potions/);
    pool.query.mockResolvedValueOnce({ rows: [{ kind: 'potion' }] });
    await expect(findKindById('p1', 'u1')).resolves.toBe('potion');
    expect(pool.query.mock.calls[1][0]).toMatch(/SELECT 'potion' FROM equipment\.potions/);
  });
});

describe('weapon skill and hit modifiers', () => {
  it('keeps only valid hit modifiers, forcing the attack target', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1' }] });
    await WeaponModel.create('u1', {
      name: 'Меч', skill: 'strength',
      modifiers: [
        { id: 'a', target: 'initiative', mode: 'bonus', value: 2, situational: false, note: '' },
        { id: 'b', mode: 'adv', situational: true, note: 'проти звірів' },
        { id: 'c', mode: 'bonus', value: 0 },
        { id: 'd', mode: 'bogus' },
      ],
    });
    const [, params] = pool.query.mock.calls[0];
    expect(params[params.length - 5]).toBe('strength');
    expect(JSON.parse(params[params.length - 4])).toEqual([
      { id: 'a', target: 'attack', mode: 'bonus', value: 2, situational: false, note: '' },
      { id: 'b', target: 'attack', mode: 'adv', value: 0, situational: true, note: 'проти звірів' },
    ]);
  });

  it('still accepts the pre-129 `modifier` key as the weapon skill', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1' }] });
    await WeaponModel.create('u1', { name: 'Меч', modifier: 'universal' });
    const [, params] = pool.query.mock.calls[0];
    expect(params[params.length - 5]).toBe('universal');
  });
});

describe('artifact flag on weapons and armor', () => {
  it('stores creator and rarity only when the record is flagged as an artifact', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1' }] });
    await WeaponModel.create('u1', { name: 'Ексалібур', is_artifact: true, creator: 'Мерлін', rarity: 'legendary' });
    let [, params] = pool.query.mock.calls[0];
    expect(params.slice(-3)).toEqual([true, 'Мерлін', 'legendary']);

    pool.query.mockClear();
    await WeaponModel.create('u1', { name: 'Звичайний меч', creator: 'Кіт', rarity: 'rare' });
    [, params] = pool.query.mock.calls[0];
    expect(params.slice(-3)).toEqual([false, null, null]);
  });

  it('writes the artifact columns for armor too', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'a1' }] });
    await ArmorModel.create('u1', { name: 'Кіраса', is_artifact: true, creator: 'Гном', rarity: 'rare' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO equipment\.armor \(.*defense_value, armor_weight, is_artifact, creator, rarity\)/);
    expect(params.slice(-3)).toEqual([true, 'Гном', 'rare']);
  });

  it('lists artifacts from the union, restricted to flagged rows, keeping each row\'s own type', async () => {
    pool.query.mockResolvedValue({ rows: [{ id: 'w1', type: 'weapon' }, { id: 'x1', type: 'artifact' }] });
    const rows = await ArtifactModel.findAll('u1', { rarity: 'rare' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/FROM \(\s*SELECT .*equipment\.weapons/s);
    expect(sql).toMatch(/i\.is_artifact/);
    expect(params).toEqual(['u1', 'rare']);
    expect(rows.map((r) => r.type)).toEqual(['weapon', 'artifact']);
  });

  it('drops the artifact fields of an unflagged weapon on import', async () => {
    pool.query.mockResolvedValue({ rowCount: 1 });
    await UnionModel.bulkImport('importer', [
      { type: 'weapon', name: 'Меч', rarity: 'rare', creator: 'X' },
      { type: 'armor', name: 'Щит', is_artifact: true, rarity: 'bogus', creator: 'Y' },
    ]);
    const weapon = pool.query.mock.calls.find(([sql]) => sql.includes('equipment.weapons'))[1];
    const armor = pool.query.mock.calls.find(([sql]) => sql.includes('equipment.armor'))[1];
    expect(weapon.slice(-3)).toEqual([false, null, null]);
    expect(armor.slice(-3)).toEqual([true, 'Y', null]);
  });
});
