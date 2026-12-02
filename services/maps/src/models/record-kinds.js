// The two lore record kinds of this service — locations and regions — share
// one shape (base row: name, types, is_public, is_canonical; chronological
// versions: years, description, gm_note, image, name/types overrides), so
// their models/controllers are built per kind from these fixed literals.
//
// A record is readable by: an admin, its owner, anyone when is_public, and
// anyone who can read a map it is placed on (a pin for a location, a contour
// for a region) — so clicking a marker on a shared map works for a private
// record too. gm_note stays owner/admin-only regardless.
const KINDS = {
  location: {
    key: 'location',
    table: 'maps.locations',
    versionsTable: 'maps.location_versions',
    fk: 'location_id',
    placementTable: 'maps.map_pins',
    notFound: 'Локацію не знайдено',
    createForbidden: 'Лише майстер гри або адміністратор може створювати локації',
    versionConflict: 'Для цього року вже є версія локації',
    versionNotFound: 'Версію локації не знайдено',
    lastVersion: 'Не можна видалити єдину версію локації',
    importNotArray: 'Очікується масив локацій',
  },
  region: {
    key: 'region',
    table: 'maps.regions',
    versionsTable: 'maps.region_versions',
    fk: 'region_id',
    placementTable: 'maps.map_regions',
    notFound: 'Регіон не знайдено',
    createForbidden: 'Лише майстер гри або адміністратор може створювати регіони',
    versionConflict: 'Для цього року вже є версія регіону',
    versionNotFound: 'Версію регіону не знайдено',
    lastVersion: 'Не можна видалити єдину версію регіону',
    importNotArray: 'Очікується масив регіонів',
  },
};

// SQL predicate: "record `alias` of `kind` is placed on a map the user can
// read". `u` is the user-id placeholder (e.g. '$2').
function placedOnReadableMapSql(kind, alias, u) {
  const k = KINDS[kind];
  return `EXISTS (
    SELECT 1 FROM ${k.placementTable} pl
    JOIN maps.maps pm ON pm.id = pl.map_id
    WHERE pl.${k.fk} = ${alias}.id AND (pm.created_by = ${u} OR pm.is_public = true)
  )`;
}

// SQL predicate: full read visibility of record `alias` (see header). `u` /
// `admin` are placeholders for the user id and the is-admin boolean.
function recordVisibleSql(kind, alias, u, admin) {
  return `(${admin}::bool OR ${alias}.created_by = ${u} OR ${alias}.is_public = true
    OR ${placedOnReadableMapSql(kind, alias, u)})`;
}

module.exports = { KINDS, placedOnReadableMapSql, recordVisibleSql };
