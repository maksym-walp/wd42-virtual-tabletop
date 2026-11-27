const pool = require('../config/db');
const { deleteWithTrash } = require('../utils/trash');
const { serializeImageCrop } = require('../utils/image-crop');
const { serializeHitModifiers } = require('../utils/hit-modifiers');
const { POTION_TIERS, POTION_SIZES, POTION_EFFECTS } = require('../constants/potions');

// Каталог спорядження живе у чотирьох таблицях — по одній на вид
// (39-equipment-split-tables.sql; артефакти приєднались як четвертий вид у
// 51-merge-artifacts-into-equipment.sql, повернувшись з окремого сервісу).
// Спільні колонки однакові всюди, решта є лише в тієї таблиці, якій вони
// справді потрібні. Колонки `type` більше немає: вид визначає таблиця, а в
// API він і далі віддається як `type`, бо на нього дивляться і лист
// персонажа, і картки каталогу.
// Зброя й обладунок можуть бути унікальним артефактом (міграція 130): це той
// самий рядок з прапорцем і полями артефакта, а не окремий запис в
// equipment.artifacts — id лишається один для листа персонажа й колекцій.
const ARTIFACT_FLAG_COLUMNS = ['is_artifact', 'creator', 'rarity'];

const KINDS = {
  item: {
    table: 'equipment.items',
    label: 'Предмет',
    columns: [],
    sortExpr: {},
    filters: {},
  },
  weapon: {
    table: 'equipment.weapons',
    label: 'Зброю',
    // skill — навичка, що кидається зі зброєю; modifiers — власні
    // модифікатори влучання (міграція 129).
    columns: ['damage_die', 'weapon_type', 'weapon_grip', 'skill', 'modifiers', ...ARTIFACT_FLAG_COLUMNS],
    artifactFlag: true,
    sortExpr: {
      damage_die: "NULLIF(regexp_replace(i.damage_die, '[^0-9]', '', 'g'), '')::int",
    },
    filters: { weapon_type: 'i.weapon_type', skill: 'i.skill', damage_die: 'i.damage_die', weapon_grip: 'i.weapon_grip' },
  },
  armor: {
    table: 'equipment.armor',
    label: 'Обладунок',
    columns: ['defense_value', 'armor_weight', ...ARTIFACT_FLAG_COLUMNS],
    artifactFlag: true,
    sortExpr: { defense_value: 'i.defense_value' },
    filters: { armor_weight: 'i.armor_weight' },
  },
  artifact: {
    table: 'equipment.artifacts',
    label: 'Артефакт',
    columns: ['creator', 'rarity'],
    sortExpr: { rarity: "array_position(ARRAY['common','uncommon','rare','legendary'], i.rarity)" },
    filters: { rarity: 'i.rarity', creator: 'i.creator' },
  },
  // Зілля (міграція 110): heal_die і portions — згенеровані з рівня й
  // розміру колонки, тож у запис не потрапляють; defaults — значення для
  // NOT NULL-колонок, коли поле не передали (переїзд виду, імпорт).
  potion: {
    table: 'equipment.potions',
    label: 'Зілля',
    columns: ['effect', 'potion_tier', 'potion_size'],
    defaults: { effect: 'healing', potion_tier: 'tincture', potion_size: 'ampoule' },
    allowed: {
      effect: POTION_EFFECTS.map((e) => e.key),
      potion_tier: POTION_TIERS.map((t) => t.key),
      potion_size: POTION_SIZES.map((s) => s.key),
    },
    sortExpr: { heal_die: 'i.heal_die', portions: 'i.portions' },
    filters: { potion_tier: 'i.potion_tier', potion_size: 'i.potion_size', effect: 'i.effect' },
  },
};

const COMMON_COLUMNS = ['name', 'description', 'is_public', 'price', 'image_url', 'thumbnail_url', 'image_crop'];
const COMMON_SORT_EXPR = { name: 'i.name', price: 'i.price' };

function buildOrderBy(sortExpr, sort, dir) {
  const expr = sortExpr[sort] || COMMON_SORT_EXPR.name;
  const direction = dir === 'desc' ? 'DESC' : 'ASC';
  if (expr === COMMON_SORT_EXPR.name) return `i.name ${direction}`;
  return `${expr} ${direction} NULLS LAST, i.name ASC`;
}

// Canonical = the explicit is_canonical flag only (set on create by a GM/admin
// or via the canonical toggle). It used to also include "author is a
// GM/admin", which made those records impossible to un-mark — see
// migration 83.
const IS_CANONICAL_EXPR = 'i.is_canonical';

// Reverse reference into another catalog service's schema — same Postgres
// instance/connection (see services/character-sheet's equipment CATALOG union
// for precedent), so a plain cross-schema subquery is fine. Only used on the
// single-entry detail fetch (findById), not findAll, since it's an
// EXISTS-over-jsonb scan per row and the list view doesn't need it. Respects
// the same visibility rule as spellbook's own queries so a spell private to
// someone else never leaks through an entry's "used in" list.
const usedInSpellsSelect = `COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('id', sp.id, 'name', sp.name) ORDER BY sp.name)
     FROM spellbook.spells sp
     WHERE (EXISTS (
       SELECT 1 FROM jsonb_array_elements(sp.components) c
       WHERE (c->>'item_id')::uuid = i.id
     ) OR EXISTS (
       -- компоненти додаткових форм заклинання (spellbook.spells.forms)
       SELECT 1 FROM jsonb_array_elements(sp.forms) lv,
                     jsonb_array_elements(COALESCE(lv->'components', '[]'::jsonb)) c
       WHERE (c->>'item_id')::uuid = i.id
     )) AND (sp.user_id = $2 OR sp.is_public = true)),
    '[]'::jsonb
  ) AS used_in_spells`;

// Спільні колонки чотирьох таблиць у фіксованому порядку — основа для UNION,
// де відсутні для конкретного виду поля добиваються NULL-ами, щоб усі чотири
// гілки мали однакову форму рядка.
const UNION_COMMON = 'id, user_id, name, description, is_public, is_canonical, price, image_url, thumbnail_url, image_crop, created_at, updated_at';

// Читальний зріз через усі чотири таблиці: ним живуть спільні списки (пікер
// предметів у листі персонажа, реагенти в заклинаннях) і перехід за голим
// id (/equipment/:id у фронтенді, посилання з заклинань), де вид наперед
// невідомий.
const CATALOG_UNION = `(
        SELECT ${UNION_COMMON}, 'item'::varchar AS type, false AS is_artifact,
               NULL::varchar AS damage_die, NULL::varchar AS weapon_type,
               NULL::varchar[] AS weapon_grip, NULL::varchar AS skill, NULL::jsonb AS modifiers,
               NULL::smallint AS defense_value, NULL::varchar AS armor_weight,
               NULL::varchar AS creator, NULL::varchar AS rarity,
               NULL::varchar AS effect, NULL::varchar AS potion_tier, NULL::varchar AS potion_size,
               NULL::smallint AS heal_die, NULL::smallint AS portions
        FROM equipment.items
        UNION ALL
        SELECT ${UNION_COMMON}, 'weapon'::varchar, is_artifact,
               damage_die, weapon_type, weapon_grip, skill, modifiers,
               NULL::smallint, NULL::varchar,
               creator, rarity,
               NULL::varchar, NULL::varchar, NULL::varchar, NULL::smallint, NULL::smallint
        FROM equipment.weapons
        UNION ALL
        SELECT ${UNION_COMMON}, 'armor'::varchar, is_artifact,
               NULL::varchar, NULL::varchar, NULL::varchar[], NULL::varchar, NULL::jsonb,
               defense_value, armor_weight,
               creator, rarity,
               NULL::varchar, NULL::varchar, NULL::varchar, NULL::smallint, NULL::smallint
        FROM equipment.armor
        UNION ALL
        SELECT ${UNION_COMMON}, 'artifact'::varchar, true,
               NULL::varchar, NULL::varchar, NULL::varchar[], NULL::varchar, NULL::jsonb,
               NULL::smallint, NULL::varchar,
               creator, rarity,
               NULL::varchar, NULL::varchar, NULL::varchar, NULL::smallint, NULL::smallint
        FROM equipment.artifacts
        UNION ALL
        SELECT ${UNION_COMMON}, 'potion'::varchar, false,
               NULL::varchar, NULL::varchar, NULL::varchar[], NULL::varchar, NULL::jsonb,
               NULL::smallint, NULL::varchar,
               NULL::varchar, NULL::varchar,
               effect, potion_tier, potion_size, heal_die, portions
        FROM equipment.potions
      )`;

// Вид не зберігається колонкою, тож дописуємо його до відповіді тут — по
// таблиці, з якої прийшов рядок.
const withType = (rows, kind) => rows.map((row) => ({ ...row, type: kind }));

// У якій із чотирьох таблиць лежить цей id (і чи взагалі видно його користувачу).
async function findKindById(id, userId, isAdmin = false) {
  const visibility = isAdmin ? 'TRUE' : '(user_id = $2 OR is_public = true)';
  // Для адміна visibility — літерал без $2, тож і params мусить нести лише
  // $1 — інакше Postgres відповідає protocol-помилкою ("bind message
  // supplies 2 parameters, but prepared statement requires 1"), а не просто
  // ігнорує зайвий параметр.
  const params = isAdmin ? [id] : [id, userId];
  const { rows } = await pool.query(
    `SELECT 'item' AS kind FROM equipment.items WHERE id = $1 AND ${visibility}
     UNION ALL
     SELECT 'weapon' FROM equipment.weapons WHERE id = $1 AND ${visibility}
     UNION ALL
     SELECT 'armor' FROM equipment.armor WHERE id = $1 AND ${visibility}
     UNION ALL
     SELECT 'artifact' FROM equipment.artifacts WHERE id = $1 AND ${visibility}
     UNION ALL
     SELECT 'potion' FROM equipment.potions WHERE id = $1 AND ${visibility}
     LIMIT 1`,
    params
  );
  return rows[0]?.kind || null;
}

// Форма редагування дозволяє перемкнути вид уже створеного спорядження, а
// види тепер лежать у різних таблицях — тож це переїзд рядка, а не UPDATE.
// Id зберігається (на нього посилаються листи персонажів і компоненти
// заклинань), як і власник із created_at; звʼязки з колекціями лишаються на
// місці, їм лише оновлюється item_kind.
async function moveKind(targetKind, id, userId, data, isAdmin = false) {
  const target = KINDS[targetKind];
  const sources = Object.entries(KINDS).filter(([kind]) => kind !== targetKind);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    let source = null;
    for (const [, cfg] of sources) {
      const { rows } = await client.query(
        `DELETE FROM ${cfg.table} WHERE id = $1 AND (user_id = $2 OR $3 = true) RETURNING *`,
        [id, userId, isAdmin]
      );
      if (rows.length) { source = rows[0]; break; }
    }
    if (!source) {
      await client.query('ROLLBACK');
      return null;
    }

    const columns = [...COMMON_COLUMNS, ...target.columns];
    const values = columns.map((column) => normalize(column, data, target));
    const placeholders = columns.map((_, idx) => `$${idx + 5}`);

    const { rows } = await client.query(
      `INSERT INTO ${target.table} (id, user_id, created_at, is_canonical, ${columns.join(', ')})
       VALUES ($1, $2, $3, $4, ${placeholders.join(', ')})
       RETURNING *`,
      [id, source.user_id, source.created_at, source.is_canonical, ...values]
    );

    await client.query(
      `UPDATE equipment.collection_items SET item_kind = $2 WHERE item_id = $1`,
      [id, targetKind]
    );

    await client.query('COMMIT');
    return { ...rows[0], type: targetKind };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function normalize(column, data, kindConfig = null) {
  if (column === 'is_public') return data.is_public ?? false;
  if (kindConfig?.defaults && column in kindConfig.defaults) return data[column] || kindConfig.defaults[column];
  // Кадр без зображення не має сенсу — і рядок JSON для jsonb-колонки.
  if (column === 'image_crop') return serializeImageCrop(data.image_url ? data.image_crop : null);
  // Модифікатори зброї — jsonb, NOT NULL: «немає» це [], а не NULL.
  if (column === 'modifiers') return serializeHitModifiers(data.modifiers);
  // До міграції 129 навичка зброї називалась modifier — старі файли
  // експорту/імпорту й клієнти ще можуть слати її під цим ключем.
  if (column === 'skill') return data.skill ?? data.modifier ?? null;
  // Прапорець артефакта (зброя/обладунок, міграція 130): творець і рідкість
  // мають сенс лише разом із ним — без прапорця не зберігаємо.
  if (column === 'is_artifact') return data.is_artifact === true;
  if (kindConfig?.artifactFlag && (column === 'creator' || column === 'rarity') && data.is_artifact !== true) return null;
  return data[column] ?? null;
}

function createCatalogModel(kind) {
  const { table, columns, sortExpr, filters } = KINDS[kind];
  // Перелік артефактів — не одна таблиця: до equipment.artifacts додаються
  // зброя й обладунок із прапорцем is_artifact (міграція 130). Рядки тоді
  // лишають свій справжній `type` (weapon/armor), за яким фронтенд веде на
  // сторінку самого запису. Читання одного запису й запис — як завжди, у
  // власній таблиці виду.
  const isArtifactList = kind === 'artifact';
  const listSource = isArtifactList ? CATALOG_UNION : table;
  const writeColumns = [...COMMON_COLUMNS, ...columns];
  const allSortExpr = { ...COMMON_SORT_EXPR, ...sortExpr };

  return {
    kind,
    label: KINDS[kind].label,

    async findAll(userId, query = {}, isAdmin = false) {
      const params = [userId];
      // scope=community = public entries authored by other, non-canonical
      // users (used by the Dashboard's "Творіння спільноти" rail) — replaces
      // the default ownership clause instead of appending to it.
      const conditions = query.scope === 'community'
        ? ['i.is_public = true', 'i.user_id <> $1', `NOT ${IS_CANONICAL_EXPR}`]
        : [isAdmin ? 'TRUE' : '(i.user_id = $1 OR i.is_public = true)'];
      if (isArtifactList) conditions.push('i.is_artifact');

      if (query.scope === 'canonical') conditions.push(IS_CANONICAL_EXPR);
      else if (query.scope === 'user') conditions.push(`NOT ${IS_CANONICAL_EXPR}`);

      for (const [param, column] of Object.entries(filters)) {
        if (!query[param]) continue;
        params.push(query[param]);
        // weapon_grip is the one array column (a weapon can have several
        // grips) — filtering means "has this grip among possibly several",
        // i.e. containment, not equality.
        conditions.push(param === 'weapon_grip' ? `$${params.length} = ANY(${column})` : `${column} = $${params.length}`);
      }
      if (query.search) {
        params.push(`%${query.search}%`);
        conditions.push(`i.name ILIKE $${params.length}`);
      }

      let limitClause = '';
      if (query.limit) {
        params.push(query.limit);
        limitClause = ` LIMIT $${params.length}`;
      }

      const { rows } = await pool.query(
        `SELECT i.*, (i.user_id = $1) AS is_owner,
                ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username
         FROM ${listSource} i
         LEFT JOIN auth.users cu ON cu.id = i.user_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY ${buildOrderBy(allSortExpr, query.sort, query.dir)}${limitClause}`,
        params
      );
      return isArtifactList ? rows : withType(rows, kind);
    },

    async findById(id, userId, isAdmin = false) {
      const visibility = isAdmin ? 'TRUE' : '(i.user_id = $2 OR i.is_public = true)';
      const { rows } = await pool.query(
        `SELECT i.*, (i.user_id = $2) AS is_owner,
                ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username,
                ${usedInSpellsSelect}
         FROM ${table} i
         LEFT JOIN auth.users cu ON cu.id = i.user_id
         WHERE i.id = $1 AND ${visibility}`,
        [id, userId]
      );
      return rows[0] ? { ...rows[0], type: kind } : null;
    },

    async create(userId, data) {
      const values = writeColumns.map((column) => normalize(column, data, KINDS[kind]));
      const placeholders = writeColumns.map((_, idx) => `$${idx + 3}`);
      const { rows } = await pool.query(
        `INSERT INTO ${table} (user_id, is_canonical, ${writeColumns.join(', ')})
         VALUES ($1, $2, ${placeholders.join(', ')})
         RETURNING *`,
        [userId, data.is_canonical ?? false, ...values]
      );
      return { ...rows[0], type: kind };
    },

    async update(id, userId, data, isAdmin = false) {
      const assignments = writeColumns.map((column, idx) => `${column}=$${idx + 4}`);
      const values = writeColumns.map((column) => normalize(column, data, KINDS[kind]));
      const { rows } = await pool.query(
        `UPDATE ${table}
         SET ${assignments.join(', ')}, updated_at=NOW()
         WHERE id=$1 AND (user_id=$2 OR $3 = true)
         RETURNING *`,
        [id, userId, isAdmin, ...values]
      );
      if (rows[0]) return { ...rows[0], type: kind };
      // Рядка тут немає — можливо, в формі перемкнули вид спорядження, і він
      // досі лежить у таблиці попереднього виду.
      return moveKind(kind, id, userId, data, isAdmin);
    },

    async delete(id, userId, isAdmin = false) {
      const record = await deleteWithTrash(pool, {
        schemaName: 'equipment',
        tableName: table.split('.')[1],
        // Звʼязки з колекціями більше не мають FK на каталог (item_id вказує
        // на одну з чотирьох таблиць), тож каскаду немає — прибираємо їх самі.
        // CTE виконується завжди, але вся операція в транзакції, яку
        // deleteWithTrash відкочує, якщо основний DELETE нічого не зачепив.
        deleteQuery: `WITH unlinked AS (
                        DELETE FROM equipment.collection_items WHERE item_id = $1
                      )
                      DELETE FROM ${table} WHERE id = $1 AND (user_id = $2 OR $3 = true) RETURNING *`,
        deleteParams: [id, userId, isAdmin],
        childQueries: [
          { key: 'collection_items', sql: `SELECT * FROM equipment.collection_items WHERE item_id = $1`, params: [id] },
        ],
        deletedBy: userId,
      });
      return !!record;
    },

    // GM/admin only — flags an entry canonical regardless of who owns it.
    async setCanonical(id, isCanonical) {
      const { rows } = await pool.query(
        `UPDATE ${table} SET is_canonical=$2, updated_at=NOW() WHERE id=$1 RETURNING *`,
        [id, isCanonical]
      );
      return rows[0] ? { ...rows[0], type: kind } : null;
    },

    // Admin only — reassign owner by username; EXISTS guards against a typo'd
    // username silently no-oping instead of erroring.
    async setOwner(id, ownerUsername) {
      const { rows } = await pool.query(
        `UPDATE ${table}
         SET user_id = (SELECT id FROM auth.users WHERE username = $2), updated_at = NOW()
         WHERE id = $1 AND EXISTS (SELECT 1 FROM auth.users WHERE username = $2)
         RETURNING *`,
        [id, ownerUsername]
      );
      return rows[0] ? { ...rows[0], type: kind } : null;
    },
  };
}

// Допустимі типи зброї та особливості (weapon_grip) редагуються з
// адмін-панелі й живуть у admin.site_configs — той самий Postgres, той самий
// довірений доступ до чужої схеми, що й auth.users/spellbook.spells вище,
// тож звичайний cross-schema SELECT, без HTTP-виклику іншого сервіса.
async function getWeaponOptions() {
  const { rows } = await pool.query(
    `SELECT key, value FROM admin.site_configs WHERE key IN ('weapon_types', 'weapon_grips')`
  );
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    weapon_types: byKey.weapon_types || [],
    weapon_grips: byKey.weapon_grips || [],
  };
}

// Спільний список/деталь через усі чотири таблиці — для тих, кому вид наперед
// невідомий або неважливий.
// Записи для імпорту групуються за `type` разом із початковим індексом, щоб
// importMany міг повернути id у порядку вхідних даних.
function groupByKind(records) {
  const grouped = new Map();
  (records || []).forEach((record, index) => {
    if (!record || !KINDS[record.type]) return;
    if (!grouped.has(record.type)) grouped.set(record.type, []);
    grouped.get(record.type).push({ record, index });
  });
  return grouped;
}

const RARITY_VALUES = ['common', 'uncommon', 'rare', 'legendary'];

// 'universal' + ключі 20 навичок (міграція 53 / 129) — CHECK на weapons.skill.
const WEAPON_SKILLS = [
  'universal',
  'evasion', 'acrobatics', 'stealth', 'sleight_of_hand',
  'strength', 'immunity', 'magic_sense', 'endurance',
  'history', 'nature', 'erudition', 'mysticism',
  'intuition', 'spellcasting', 'cleverness', 'perception',
  'will', 'deception', 'artistry', 'persuasion',
];

// Значення з файлу імпорту не довірені: CHECK на колонці rarity завалив би
// увесь багаторядковий INSERT через один кривий запис, тож невідому рідкість
// скидаємо в NULL (запис імпортується, рідкість можна виправити вручну).
function normalizeImported(column, row, kindConfig = null) {
  if (column === 'rarity') {
    if (kindConfig?.artifactFlag && row.is_artifact !== true) return null;
    return RARITY_VALUES.includes(row.rarity) ? row.rarity : null;
  }
  if (column === 'skill') {
    const skill = row.skill ?? row.modifier;
    return WEAPON_SKILLS.includes(skill) ? skill : null;
  }
  // Невідомий рівень/розмір/ефект зілля — значення за замовчуванням.
  const allowed = kindConfig?.allowed?.[column];
  if (allowed && !allowed.includes(row[column])) return kindConfig.defaults[column];
  return normalize(column, row, kindConfig);
}

// Один багаторядковий INSERT у таблицю виду: [sql, values].
function buildKindInsert(userId, kind, rows, isCanonical) {
  const { table, columns } = KINDS[kind];
  const writeColumns = ['user_id', 'is_canonical', ...COMMON_COLUMNS, ...columns];

  const values = [];
  const tuples = rows.map((row) => {
    const start = values.length;
    values.push(
      userId,
      isCanonical,
      ...COMMON_COLUMNS.map((column) => (
        column === 'image_url' || column === 'thumbnail_url' || column === 'image_crop' ? null : normalize(column, row)
      )),
      ...columns.map((column) => normalizeImported(column, row, KINDS[kind]))
    );
    return `(${writeColumns.map((_, idx) => `$${start + idx + 1}`).join(', ')})`;
  });

  return [`INSERT INTO ${table} (${writeColumns.join(', ')}) VALUES ${tuples.join(', ')}`, values];
}

const UnionModel = {
  async findAll(userId, { search, scope, sort, dir, limit } = {}, isAdmin = false) {
    const params = [userId];
    const conditions = scope === 'community'
      ? ['i.is_public = true', 'i.user_id <> $1', `NOT ${IS_CANONICAL_EXPR}`]
      : [isAdmin ? 'TRUE' : '(i.user_id = $1 OR i.is_public = true)'];

    if (scope === 'canonical') conditions.push(IS_CANONICAL_EXPR);
    else if (scope === 'user') conditions.push(`NOT ${IS_CANONICAL_EXPR}`);
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`i.name ILIKE $${params.length}`);
    }

    let limitClause = '';
    if (limit) {
      params.push(limit);
      limitClause = ` LIMIT $${params.length}`;
    }

    const { rows } = await pool.query(
      `SELECT i.*, (i.user_id = $1) AS is_owner,
              ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username
       FROM ${CATALOG_UNION} i
       LEFT JOIN auth.users cu ON cu.id = i.user_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${buildOrderBy(COMMON_SORT_EXPR, sort, dir)}${limitClause}`,
      params
    );
    return rows;
  },

  async findById(id, userId, isAdmin = false) {
    const visibility = isAdmin ? 'TRUE' : '(i.user_id = $2 OR i.is_public = true)';
    const { rows } = await pool.query(
      `SELECT i.*, (i.user_id = $2) AS is_owner,
              ${IS_CANONICAL_EXPR} AS is_canonical, cu.username AS owner_username,
              ${usedInSpellsSelect}
       FROM ${CATALOG_UNION} i
       LEFT JOIN auth.users cu ON cu.id = i.user_id
       WHERE i.id = $1 AND ${visibility}`,
      [id, userId]
    );
    return rows[0] || null;
  },

  // Імпорт зі /export: записи групуються за `type` (по одному bulk INSERT на
  // таблицю виду, замість запиту на рядок), id ігнорується — нові рядки
  // отримують власні id, user_id примусово стає імпортером, а image_url/
  // thumbnail_url скидаються в NULL, бо зображення з чужого експорту тут не
  // лежать на диску. Рядки з невідомим/відсутнім `type` пропускаються.
  // is_canonical — з ролі імпортера, а не з файлу.
  async bulkImport(userId, records, isCanonical = false) {
    let imported = 0;
    for (const [kind, rows] of groupByKind(records)) {
      const { rowCount } = await pool.query(...buildKindInsert(userId, kind, rows.map((r) => r.record), isCanonical));
      imported += rowCount;
    }
    return imported;
  },

  // Те саме, що bulkImport, але повертає [{ id, type }] у порядку вхідних
  // даних (пропущені записи — з невідомим type — у результат не потрапляють).
  // Потрібно імпорту колекцій: collection_items зберігає і id, і вид запису.
  async importMany(userId, records, isCanonical = false) {
    const created = [];
    for (const [kind, rows] of groupByKind(records)) {
      const [sql, values] = buildKindInsert(userId, kind, rows.map((r) => r.record), isCanonical);
      const { rows: inserted } = await pool.query(`${sql} RETURNING id`, values);
      inserted.forEach((row, i) => created.push({ index: rows[i].index, id: row.id, type: kind }));
    }
    return created.sort((x, y) => x.index - y.index).map(({ id, type }) => ({ id, type }));
  },
};

module.exports = {
  KINDS,
  CATALOG_UNION,
  createCatalogModel,
  findKindById,
  UnionModel,
  getWeaponOptions,
  normalize,
};
