const MapRegionModel = require('../models/map-region.model');
const RegionModel = require('../models/region.model');
const RegionVersionModel = require('../models/region-version.model');
const CollectionModel = require('../models/collection.model');
const {
  canReadMap, canWriteMap, canSeeRecordDirectly, loadMapOr404, memberCampaignIdsForMap, assertLensesBelongToMap,
} = require('./access');
const { parseYearRange } = require('../utils/year');
const { readIdArray, isUuid } = require('../utils/ids');
const { readPolygons } = require('../utils/polygons');

const COLOR_RE = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const DEFAULT_COLOR = '#d4af37';
const DEFAULT_OPACITY = 0.25;

function isOpacity(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

// { lensId: { color?, fill_opacity?, hidden? } } — keys must be this map's
// lenses; empty overrides are dropped. -> { value } or { error }.
async function readLensStyles(raw, mapId) {
  if (raw === undefined || raw === null) return { value: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'lens_styles має бути обʼєктом' };
  const clean = {};
  for (const [lensId, style] of Object.entries(raw)) {
    if (!isUuid(lensId)) return { error: 'lens_styles: ключі мають бути UUID шарів' };
    if (!style || typeof style !== 'object' || Array.isArray(style)) return { error: 'lens_styles: некоректний стиль' };
    const s = {};
    if (style.color != null && style.color !== '') {
      if (!COLOR_RE.test(style.color)) return { error: 'lens_styles: некоректний колір' };
      s.color = style.color;
    }
    if (style.fill_opacity != null && style.fill_opacity !== '') {
      if (!isOpacity(style.fill_opacity)) return { error: 'lens_styles: прозорість має бути числом 0..1' };
      s.fill_opacity = style.fill_opacity;
    }
    if (style.hidden === true) s.hidden = true;
    if (Object.keys(s).length) clean[lensId] = s;
  }
  const check = await assertLensesBelongToMap(Object.keys(clean), mapId);
  if (check.error) return { error: 'lens_styles має містити лише шари цієї мапи' };
  return { value: clean };
}

// Placement fields; omitted ones fall back to `existing` (PATCH merges) or the
// defaults (POST). -> { value } or { error }.
async function readPlacementFields(body, mapId, existing = null) {
  const pick = (key, fallback) => (body[key] !== undefined ? body[key] : (existing ? existing[key] : fallback));

  const color = pick('color', DEFAULT_COLOR);
  if (typeof color !== 'string' || !COLOR_RE.test(color)) return { error: 'Некоректний колір (очікується #rrggbb)' };
  const fillOpacity = Number(pick('fill_opacity', DEFAULT_OPACITY));
  if (!isOpacity(fillOpacity)) return { error: 'Прозорість заливки має бути числом 0..1' };

  const lensIds = readIdArray(pick('lens_ids', []), 'lens_ids');
  if (lensIds.error) return lensIds;
  const lensCheck = await assertLensesBelongToMap(lensIds.value, mapId);
  if (lensCheck.error) return lensCheck;
  const visibleCampaignIds = readIdArray(pick('visible_campaign_ids', []), 'visible_campaign_ids');
  if (visibleCampaignIds.error) return visibleCampaignIds;
  const lensStyles = await readLensStyles(pick('lens_styles', {}), mapId);
  if (lensStyles.error) return lensStyles;

  const years = parseYearRange({
    start_year: pick('start_year', null),
    end_year: pick('end_year', null),
  });
  if (years.error) return years;

  const showLabel = pick('show_label', true);
  if (typeof showLabel !== 'boolean') return { error: 'show_label має бути булевим' };

  return {
    value: {
      color,
      fillOpacity,
      lensIds: lensIds.value,
      visibleCampaignIds: visibleCampaignIds.value,
      lensStyles: lensStyles.value,
      startYear: years.startYear,
      endYear: years.endYear,
      showLabel,
    },
  };
}

async function loadWritablePlacement(req, res) {
  const map = await loadMapOr404(req.params.mapId, res);
  if (!map) return null;
  if (!canWriteMap(map, req.user)) { res.status(403).json({ message: 'Доступ заборонено' }); return null; }
  const placement = await MapRegionModel.findById(req.params.mapRegionId, map.id);
  if (!placement) { res.status(404).json({ message: 'Регіон на мапі не знайдено' }); return null; }
  return { map, placement };
}

const MapRegionController = {
  // Same visibility split as pins: owner/admin see all, others only
  // unrestricted placements + those of campaigns they're a member of.
  async list(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canReadMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    if (canWriteMap(map, req.user)) {
      return res.json({ regions: await MapRegionModel.listByMap(map.id) });
    }
    const memberCampaignIds = await memberCampaignIdsForMap(map.id, req.user.sub);
    res.json({ regions: await MapRegionModel.listVisibleToPlayer(map.id, memberCampaignIds, req.user.sub) });
  },

  async add(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canWriteMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const { region_id: regionId } = req.body;
    if (!isUuid(regionId)) return res.status(400).json({ message: 'region_id є обовʼязковим' });
    const region = await RegionModel.findById(regionId);
    if (!region || !canSeeRecordDirectly(region, req.user)) {
      return res.status(400).json({ message: 'Регіон не знайдено або немає доступу' });
    }

    const fields = await readPlacementFields(req.body, map.id);
    if (fields.error) return res.status(400).json({ message: fields.error });

    const created = await MapRegionModel.add(map.id, { regionId: region.id, ...fields.value });
    if (!created) return res.status(409).json({ message: 'Цей регіон уже є на мапі' });
    await CollectionModel.addToMapCollection(map, 'region', region.id);
    res.status(201).json({ region: await MapRegionModel.findOneWithDetails(created.id, map.id) });
  },

  // Partial update: omitted fields keep their values.
  async update(req, res) {
    const loaded = await loadWritablePlacement(req, res);
    if (!loaded) return;
    const fields = await readPlacementFields(req.body, loaded.map.id, loaded.placement);
    if (fields.error) return res.status(400).json({ message: fields.error });
    await MapRegionModel.update(loaded.placement.id, loaded.map.id, fields.value);
    res.json({ region: await MapRegionModel.findOneWithDetails(loaded.placement.id, loaded.map.id) });
  },

  async remove(req, res) {
    const loaded = await loadWritablePlacement(req, res);
    if (!loaded) return;
    await MapRegionModel.remove(loaded.placement.id, loaded.map.id);
    res.status(204).send();
  },

  // PUT /:mapId/regions/:mapRegionId/shapes/:regionVersionId { polygons }
  async setShape(req, res) {
    const loaded = await loadWritablePlacement(req, res);
    if (!loaded) return;
    const version = await RegionVersionModel.findById(req.params.regionVersionId, loaded.placement.region_id);
    if (!version) return res.status(404).json({ message: 'Версію регіону не знайдено' });
    const polygons = readPolygons(req.body.polygons);
    if (polygons.error) return res.status(400).json({ message: polygons.error });
    if (!polygons.value.length) {
      await MapRegionModel.removeShape(loaded.placement.id, version.id);
      return res.status(204).send();
    }
    const shape = await MapRegionModel.setShape(loaded.placement.id, version.id, polygons.value);
    res.json({ shape });
  },

  async removeShape(req, res) {
    const loaded = await loadWritablePlacement(req, res);
    if (!loaded) return;
    const removed = await MapRegionModel.removeShape(loaded.placement.id, req.params.regionVersionId);
    if (!removed) return res.status(404).json({ message: 'Контур не знайдено' });
    res.status(204).send();
  },
};

module.exports = MapRegionController;
module.exports.readPlacementFields = readPlacementFields;
