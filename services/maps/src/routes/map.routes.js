const express = require('express');
const requireAuth = require('../middleware/auth.middleware');
const MapController = require('../controllers/map.controller');
const MapLensController = require('../controllers/map-lens.controller');
const MapLensVersionController = require('../controllers/map-lens-version.controller');
const MapPinController = require('../controllers/map-pin.controller');
const MapRegionController = require('../controllers/map-region.controller');
const MapExportController = require('../controllers/map-export.controller');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.use(requireAuth);

// Maps (standalone)
router.get('/', wrap(MapController.list));
router.post('/', wrap(MapController.create));
router.get('/:id', wrap(MapController.getOne));
router.patch('/:id', wrap(MapController.update));
router.patch('/:id/owner', wrap(MapController.setOwner));
router.delete('/:id', wrap(MapController.remove));

// Export for AI tools: one JSON with all versions + derived spatial facts
router.get('/:mapId/export', wrap(MapExportController.export));

// Lenses (image layers of a map)
router.get('/:mapId/lenses', wrap(MapLensController.list));
router.post('/:mapId/lenses', wrap(MapLensController.add));
router.patch('/:mapId/lenses/:lensId', wrap(MapLensController.update));
router.delete('/:mapId/lenses/:lensId', wrap(MapLensController.remove));

// Dated image versions of a lens (the timeline)
router.post('/:mapId/lenses/:lensId/versions', wrap(MapLensVersionController.add));
router.patch('/:mapId/lenses/:lensId/versions/:versionId', wrap(MapLensVersionController.update));
router.delete('/:mapId/lenses/:lensId/versions/:versionId', wrap(MapLensVersionController.remove));

// Pins (a location placed on a map)
router.get('/:mapId/pins', wrap(MapPinController.list));
router.post('/:mapId/pins', wrap(MapPinController.add));
router.patch('/:mapId/pins/:pinId', wrap(MapPinController.update));
router.delete('/:mapId/pins/:pinId', wrap(MapPinController.remove));

// A pin's own chronology (icon/level swaps, hidden years)
router.post('/:mapId/pins/:pinId/versions', wrap(MapPinController.addVersion));
router.patch('/:mapId/pins/:pinId/versions/:versionId', wrap(MapPinController.updateVersion));
router.delete('/:mapId/pins/:pinId/versions/:versionId', wrap(MapPinController.removeVersion));

// Regions placed on the map (style + per-region-version contours)
router.get('/:mapId/regions', wrap(MapRegionController.list));
router.post('/:mapId/regions', wrap(MapRegionController.add));
router.patch('/:mapId/regions/:mapRegionId', wrap(MapRegionController.update));
router.delete('/:mapId/regions/:mapRegionId', wrap(MapRegionController.remove));
router.put('/:mapId/regions/:mapRegionId/shapes/:regionVersionId', wrap(MapRegionController.setShape));
router.delete('/:mapId/regions/:mapRegionId/shapes/:regionVersionId', wrap(MapRegionController.removeShape));

module.exports = router;
