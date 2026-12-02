const MapModel = require('../models/map.model');
const MapLensModel = require('../models/map-lens.model');
const CampaignMembershipModel = require('../models/campaign-membership.model');

// Standalone maps: no campaign coupling. Access is owner + public + role-based,
// mirroring the artifacts/spellbook catalog pattern (created_by + is_public).

const CANONICAL_ROLES = ['game_master', 'admin'];

function isAdmin(user) {
  return user.role === 'admin';
}

// Only game masters and admins may create maps, locations and regions.
function canCreate(user) {
  return user.role === 'game_master' || isAdmin(user);
}

// Map read: owner, public, or admin. Map write: owner or admin.
function canReadMap(map, user) {
  return map.created_by === user.sub || map.is_public || isAdmin(user);
}
function canWriteMap(map, user) {
  return map.created_by === user.sub || isAdmin(user);
}

// Record (location / region) write AND gm_note visibility: owner or admin.
function canWriteRecord(record, user) {
  return record.created_by === user.sub || isAdmin(user);
}
// Kept under the old name — pins/versions code reads naturally with it.
const canWriteLocation = canWriteRecord;

// The cheap part of record read access (no DB): owner, admin, or public. The
// "placed on a readable map" part needs a query (Model.isPlacedOnReadableMap).
function canSeeRecordDirectly(record, user) {
  return canWriteRecord(record, user) || record.is_public === true;
}

// is_canonical may be set/toggled only by a GM/admin (same rule as equipment's
// requireCanonicalManager) who may also write the row.
function canManageCanonical(user) {
  return CANONICAL_ROLES.includes(user?.role);
}

// is_canonical for a newly created record: only a GM/admin may set it, and for
// them it defaults to on (the create form shows a pre-ticked checkbox).
function canonicalOnCreate(user, body) {
  return canManageCanonical(user) && body?.is_canonical !== false;
}

// Returns the row untouched for elevated viewers; otherwise omits gm_note.
function stripGmNote(row, elevated) {
  if (elevated) return row;
  const { gm_note, ...rest } = row;
  return rest;
}

// Shapes a record response: the base row plus its chronological `versions`,
// gm_note stripped from every version for non-owner/non-admin viewers.
function serializeRecord(base, versions, elevated) {
  const { versions: _drop, ...rest } = base;
  return { ...rest, versions: (versions || []).map((v) => stripGmNote(v, elevated)) };
}
const serializeLocation = serializeRecord;

// Loads a map or answers 404 itself and returns null.
// Usage: `const map = await loadMapOr404(mapId, res); if (!map) return;`
async function loadMapOr404(mapId, res) {
  const map = await MapModel.findById(mapId);
  if (!map) { res.status(404).json({ message: 'Мапу не знайдено' }); return null; }
  return map;
}

// Loads a lens scoped to its map, or answers 404 and returns null. map_lenses is
// same-schema, so lens-belongs-to-map IS checkable here (unlike cross-service
// ids). Usage: `const lens = await loadLensOr404(lensId, mapId, res); if (!lens) return;`
async function loadLensOr404(lensId, mapId, res) {
  const lens = await MapLensModel.findById(lensId, mapId);
  if (!lens) { res.status(404).json({ message: 'Шар не знайдено' }); return null; }
  return lens;
}

// Every campaign this map is linked to that the user is a member (GM or
// player) of — the pin reader's "current campaigns" context, derived
// server-side so it doesn't depend on the client naming the right
// campaign_id (refresh, a bare map link, a shared link all work the same).
async function memberCampaignIdsForMap(mapId, userId) {
  return CampaignMembershipModel.memberCampaignIdsForMap(mapId, userId);
}

// lens_ids are same-schema (unlike visible_campaign_ids), so they CAN be
// validated to actually belong to this map, not just be UUID-shaped.
async function assertLensesBelongToMap(lensIds, mapId) {
  if (!lensIds.length) return {};
  const lenses = await MapLensModel.listByMap(mapId);
  const ownLensIds = new Set(lenses.map((l) => l.id));
  const unknown = lensIds.filter((id) => !ownLensIds.has(id));
  if (unknown.length > 0) return { error: 'lens_ids має містити лише шари цієї мапи' };
  return {};
}

module.exports = {
  CANONICAL_ROLES,
  isAdmin,
  canCreate,
  canReadMap,
  canWriteMap,
  canWriteRecord,
  canWriteLocation,
  canSeeRecordDirectly,
  canManageCanonical,
  canonicalOnCreate,
  stripGmNote,
  serializeRecord,
  serializeLocation,
  loadMapOr404,
  loadLensOr404,
  memberCampaignIdsForMap,
  assertLensesBelongToMap,
};
