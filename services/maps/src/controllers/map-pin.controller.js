const MapPinModel = require('../models/map-pin.model');
const MapPinVersionModel = require('../models/map-pin-version.model');
const LocationModel = require('../models/location.model');
const CollectionModel = require('../models/collection.model');
const {
  canReadMap, canWriteMap, canSeeRecordDirectly, loadMapOr404, memberCampaignIdsForMap, assertLensesBelongToMap,
} = require('./access');
const { parseYear, parseYearRange } = require('../utils/year');
const { readIdArray } = require('../utils/ids');
const { readMarker } = require('../utils/marker');

const DEFAULT_MIN_ZOOM = 0;
const DEFAULT_MAX_ZOOM = 100;

// Normalized coordinate: a finite number in [0, 1].
function isValidCoord(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

// Returns the zoom int, `fallback` when omitted, or NaN when malformed.
function normalizeZoom(v, fallback) {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return NaN;
  return v;
}

function readCoords(body) {
  const { x_coordinate, y_coordinate, min_zoom, max_zoom } = body;
  if (!isValidCoord(x_coordinate) || !isValidCoord(y_coordinate)) {
    return { error: 'Координати мають бути числом у межах 0..1' };
  }
  const minZoom = normalizeZoom(min_zoom, DEFAULT_MIN_ZOOM);
  const maxZoom = normalizeZoom(max_zoom, DEFAULT_MAX_ZOOM);
  if (Number.isNaN(minZoom) || Number.isNaN(maxZoom) || minZoom > maxZoom) {
    return { error: 'Некоректний діапазон zoom (min_zoom <= max_zoom, цілі >= 0)' };
  }
  return { value: { x: x_coordinate, y: y_coordinate, minZoom, maxZoom } };
}

// Everything a pin create/update body carries besides location_id.
// -> { value } or { error }.
async function readPinFields(body, mapId) {
  const coords = readCoords(body);
  if (coords.error) return coords;
  const lensIds = readIdArray(body.lens_ids, 'lens_ids');
  if (lensIds.error) return lensIds;
  const visibleCampaignIds = readIdArray(body.visible_campaign_ids, 'visible_campaign_ids');
  if (visibleCampaignIds.error) return visibleCampaignIds;
  const years = parseYearRange(body);
  if (years.error) return years;
  const marker = readMarker(body);
  if (marker.error) return marker;
  const lensCheck = await assertLensesBelongToMap(lensIds.value, mapId);
  if (lensCheck.error) return lensCheck;
  return {
    value: {
      ...coords.value,
      lensIds: lensIds.value,
      visibleCampaignIds: visibleCampaignIds.value,
      startYear: years.startYear,
      endYear: years.endYear,
      markerIcon: marker.icon,
      markerLevel: marker.level,
    },
  };
}

// A pin version: start_year required, the rest optional overrides.
function readPinVersionFields(body) {
  const start = parseYear(body.start_year);
  if (start.error) return { error: start.error };
  if (start.value === null) return { error: 'Рік початку версії мітки є обовʼязковим' };
  const end = parseYear(body.end_year);
  if (end.error) return { error: end.error };
  if (end.value !== null && start.value > end.value) {
    return { error: 'Рік завершення не може бути раніше за рік початку' };
  }
  const marker = readMarker(body);
  if (marker.error) return { error: marker.error };
  if (body.is_hidden !== undefined && typeof body.is_hidden !== 'boolean') {
    return { error: 'is_hidden має бути булевим' };
  }
  return {
    value: {
      startYear: start.value,
      endYear: end.value,
      markerIcon: marker.icon,
      markerLevel: marker.level,
      isHidden: body.is_hidden === true,
    },
  };
}

// Loads map + pin with the write gate, or answers and returns null.
async function loadWritablePin(req, res) {
  const map = await loadMapOr404(req.params.mapId, res);
  if (!map) return null;
  if (!canWriteMap(map, req.user)) { res.status(403).json({ message: 'Доступ заборонено' }); return null; }
  const pin = await MapPinModel.findById(req.params.pinId, map.id);
  if (!pin) { res.status(404).json({ message: 'Мітку не знайдено' }); return null; }
  return { map, pin };
}

const MapPinController = {
  async list(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canReadMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    // The map owner/admin ("GM" for a standalone map) sees every pin
    // unfiltered, including its full visible_campaign_ids. Anyone else sees a
    // public location's pin when it has no campaign restriction or lists a
    // campaign (linked to this map) they're a member of, and a PRIVATE
    // location's pin only in the latter case — membership is computed
    // server-side so it's the same on a refresh or a shared link.
    if (canWriteMap(map, req.user)) {
      const pins = await MapPinModel.listByMap(map.id);
      return res.json({ pins });
    }

    const memberCampaignIds = await memberCampaignIdsForMap(map.id, req.user.sub);
    const pins = await MapPinModel.listVisibleToPlayer(map.id, memberCampaignIds, req.user.sub);
    res.json({ pins });
  },

  async add(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canWriteMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const { location_id } = req.body;
    if (!location_id) return res.status(400).json({ message: 'location_id є обовʼязковим' });

    const fields = await readPinFields(req.body, map.id);
    if (fields.error) return res.status(400).json({ message: fields.error });

    // Any location the user can see directly (own, public, or any as admin)
    // may be pinned.
    const location = await LocationModel.findById(location_id);
    if (!location || !canSeeRecordDirectly(location, req.user)) {
      return res.status(400).json({ message: 'Локацію не знайдено або немає доступу' });
    }

    const pin = await MapPinModel.add(map.id, { locationId: location.id, ...fields.value });
    // Every location on a map lands in the map's own collection.
    await CollectionModel.addToMapCollection(map, 'location', location.id);
    res.status(201).json({ pin: { ...pin, versions: [] } });
  },

  async update(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canWriteMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const fields = await readPinFields(req.body, map.id);
    if (fields.error) return res.status(400).json({ message: fields.error });

    const pin = await MapPinModel.update(req.params.pinId, map.id, fields.value);
    if (!pin) return res.status(404).json({ message: 'Мітку не знайдено' });
    res.json({ pin });
  },

  async remove(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canWriteMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const removed = await MapPinModel.remove(req.params.pinId, map.id);
    if (!removed) return res.status(404).json({ message: 'Мітку не знайдено' });
    res.status(204).send();
  },

  // --- the pin's own chronology -------------------------------------------

  async addVersion(req, res) {
    const loaded = await loadWritablePin(req, res);
    if (!loaded) return;
    const fields = readPinVersionFields(req.body);
    if (fields.error) return res.status(400).json({ message: fields.error });
    try {
      const version = await MapPinVersionModel.add(loaded.pin.id, fields.value);
      res.status(201).json({ version });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ message: 'Для цього року вже є версія мітки' });
      throw err;
    }
  },

  async updateVersion(req, res) {
    const loaded = await loadWritablePin(req, res);
    if (!loaded) return;
    const fields = readPinVersionFields(req.body);
    if (fields.error) return res.status(400).json({ message: fields.error });
    try {
      const version = await MapPinVersionModel.update(req.params.versionId, loaded.pin.id, fields.value);
      if (!version) return res.status(404).json({ message: 'Версію мітки не знайдено' });
      res.json({ version });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ message: 'Для цього року вже є версія мітки' });
      throw err;
    }
  },

  async removeVersion(req, res) {
    const loaded = await loadWritablePin(req, res);
    if (!loaded) return;
    const removed = await MapPinVersionModel.remove(req.params.versionId, loaded.pin.id);
    if (!removed) return res.status(404).json({ message: 'Версію мітки не знайдено' });
    res.status(204).send();
  },
};

module.exports = MapPinController;
module.exports.readPinVersionFields = readPinVersionFields;
