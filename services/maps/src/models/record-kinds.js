// The two lore record kinds of this service — locations and regions — share
// one shape (base row: name, types, is_public, is_canonical; chronological
// versions: years, description, gm_note, image, name/types overrides), so
// their models/controllers are built per kind from these fixed literals.
//
// A record is readable by: an admin, its owner, anyone when is_public, and —
// for a PRIVATE record — anyone to whom one of its placements (a pin for a
// location, a contour for a region) is actually shown: the map's owner, or a
// reader of a public map whose campaign (linked to that map) is listed in the
// placement's visible_campaign_ids. A private record's placement with no
// campaigns listed is shown to nobody but the map owner. gm_note stays
// owner/admin-only regardless.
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

// SQL: the campaigns linked to map `mapExpr` (campaigns.campaign_maps) that
// user `u` is a member of — the GM, or the owner of an attached character
// (same rule as CampaignMembershipModel.memberCampaignIdsForMap).
function memberCampaignsOfMapSql(mapExpr, u) {
  return `ARRAY(
    SELECT cm.campaign_id
    FROM campaigns.campaign_maps cm
    JOIN campaigns.campaigns cp ON cp.id = cm.campaign_id
    LEFT JOIN campaigns.campaign_characters cc ON cc.campaign_id = cp.id
    LEFT JOIN character_sheet.characters c ON c.id = cc.character_id
    WHERE cm.map_id = ${mapExpr} AND (cp.gm_id = ${u} OR c.user_id = ${u})
  )`;
}

// SQL predicate: "a placement of PRIVATE record `alias` of `kind` is shown to
// the user" — on a map they own, or on a public map with a placement listing
// one of their campaigns linked to that map. `u` is the user-id placeholder
// (e.g. '$2').
function placedOnReadableMapSql(kind, alias, u) {
  const k = KINDS[kind];
  return `EXISTS (
    SELECT 1 FROM ${k.placementTable} pl
    JOIN maps.maps pm ON pm.id = pl.map_id
    WHERE pl.${k.fk} = ${alias}.id
      AND (pm.created_by = ${u}
        OR (pm.is_public = true AND pl.visible_campaign_ids && ${memberCampaignsOfMapSql('pm.id', u)}))
  )`;
}

// SQL predicate for a map READER (not its owner/admin): is placement `pl`
// of record `rec` shown to them? `campaigns` is the placeholder of their
// member campaigns on this map, `u` of their user id.
//   - public record (or their own): no campaign restriction, or one of
//     their campaigns listed;
//   - private record: only when one of their campaigns is listed.
function placementShownToReaderSql(pl, rec, campaigns, u) {
  return `(${pl}.visible_campaign_ids && ${campaigns}::uuid[]
    OR ((${rec}.is_public = true OR ${rec}.created_by = ${u}) AND array_length(${pl}.visible_campaign_ids, 1) IS NULL))`;
}

// SQL predicate: full read visibility of record `alias` (see header). `u` /
// `admin` are placeholders for the user id and the is-admin boolean.
function recordVisibleSql(kind, alias, u, admin) {
  return `(${admin}::bool OR ${alias}.created_by = ${u} OR ${alias}.is_public = true
    OR ${placedOnReadableMapSql(kind, alias, u)})`;
}

module.exports = { KINDS, placedOnReadableMapSql, recordVisibleSql, placementShownToReaderSql };
