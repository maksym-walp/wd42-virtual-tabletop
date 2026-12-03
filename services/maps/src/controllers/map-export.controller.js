const MapPinModel = require('../models/map-pin.model');
const MapRegionModel = require('../models/map-region.model');
const MapLensModel = require('../models/map-lens.model');
const LocationModel = require('../models/location.model');
const RegionModel = require('../models/region.model');
const CollectionModel = require('../models/collection.model');
const MapExportModel = require('../models/map-export.model');
const {
  canReadMap, canWriteMap, canWriteRecord, isAdmin, loadMapOr404, memberCampaignIdsForMap,
} = require('./access');
const { isUuid } = require('../utils/ids');
const { buildMapExport } = require('../utils/map-export');

// GET /:mapId/export?year=&lens_id=&aspect=
// One self-describing JSON for AI tools: every version of every location /
// region / pin the viewer may see, plus derived spatial facts for the state at
// `year` on `lens_id` (the state the client draws on the overview image).
// Visibility is exactly the pins/regions endpoints': the map owner/admin sees
// everything, others only what is shown to them; gm_note only for a record's
// owner/admin.
const MapExportController = {
  async export(req, res) {
    const map = await loadMapOr404(req.params.mapId, res);
    if (!map) return;
    if (!canReadMap(map, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const rawYear = req.query.year;
    let year = null;
    if (rawYear !== undefined && rawYear !== '') {
      year = Number(rawYear);
      if (!Number.isInteger(year)) return res.status(400).json({ message: 'year має бути цілим числом' });
    }
    const lensId = req.query.lens_id || null;
    if (lensId !== null && !isUuid(lensId)) return res.status(400).json({ message: 'lens_id має бути UUID' });
    const aspect = req.query.aspect !== undefined ? Number(req.query.aspect) : null;
    if (aspect !== null && (!Number.isFinite(aspect) || aspect <= 0 || aspect > 100)) {
      return res.status(400).json({ message: 'aspect має бути додатним числом' });
    }

    const admin = isAdmin(req.user);
    const isMapWriter = canWriteMap(map, req.user);
    const lenses = await MapLensModel.listByMap(map.id);
    if (lensId && !lenses.some((l) => l.id === lensId)) {
      return res.status(400).json({ message: 'lens_id має бути шаром цієї мапи' });
    }

    let pins; let placements;
    if (isMapWriter) {
      [pins, placements] = await Promise.all([MapPinModel.listByMap(map.id), MapRegionModel.listByMap(map.id)]);
    } else {
      const memberCampaignIds = await memberCampaignIdsForMap(map.id, req.user.sub);
      [pins, placements] = await Promise.all([
        MapPinModel.listVisibleToPlayer(map.id, memberCampaignIds, req.user.sub),
        MapRegionModel.listVisibleToPlayer(map.id, memberCampaignIds, req.user.sub),
      ]);
    }

    const locationIds = [...new Set(pins.map((p) => p.location_id))];
    const regionIds = [...new Set(placements.map((p) => p.region_id))];
    const [locationRows, regionRows] = await Promise.all([
      LocationModel.findManyWithVersions(locationIds),
      RegionModel.findManyWithVersions(regionIds),
    ]);
    const [locRel, regRel, regMembers, locParents, regParents, collections] = await Promise.all([
      MapExportModel.relationsBySource('location', locationIds, req.user.sub, admin),
      MapExportModel.relationsBySource('region', regionIds, req.user.sub, admin),
      MapExportModel.membersByRegion(regionIds, req.user.sub, admin),
      MapExportModel.parentsOf('location', locationIds, req.user.sub, admin),
      MapExportModel.parentsOf('region', regionIds, req.user.sub, admin),
      CollectionModel.findAll(req.user.sub, admin, {}),
    ]);

    const data = buildMapExport({
      map,
      lenses,
      pins,
      placements,
      locations: new Map(locationRows.map((r) => [r.id, r])),
      regions: new Map(regionRows.map((r) => [r.id, r])),
      canSeeGmNote: (rec) => canWriteRecord(rec, req.user),
      isMapWriter,
      collections,
      relations: { location: locRel, region: regRel },
      members: regMembers,
      parents: { location: locParents, region: regParents },
      view: { year, lensId, aspect },
      now: new Date().toISOString(),
    });
    res.json(data);
  },
};

module.exports = MapExportController;
