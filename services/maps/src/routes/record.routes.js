const express = require('express');
const requireAuth = require('../middleware/auth.middleware');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// One router shape for both lore record kinds (/locations, /regions).
function createRecordRouter({ controller, versionController, relationController, extra }) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/', wrap(controller.list));
  router.post('/', wrap(controller.create));

  // Fixed paths must stand before GET /:id — otherwise "export" / "types"
  // would be taken for an id.
  router.get('/export', wrap(controller.export));
  router.post('/import', wrap(controller.import));
  router.get('/types', wrap(controller.types));

  router.get('/:id', wrap(controller.getOne));
  router.patch('/:id', wrap(controller.update));
  router.patch('/:id/owner', wrap(controller.setOwner));
  router.patch('/:id/canonical', wrap(controller.setCanonical));
  router.delete('/:id', wrap(controller.remove));

  // Chronological versions of the record's lore.
  router.post('/:id/versions', wrap(versionController.add));
  router.patch('/:id/versions/:versionId', wrap(versionController.update));
  router.delete('/:id/versions/:versionId', wrap(versionController.remove));

  // "Related" records.
  router.get('/:id/relations', wrap(relationController.list));
  router.post('/:id/relations', wrap(relationController.add));
  router.patch('/:id/relations/:relationId', wrap(relationController.update));
  router.delete('/:id/relations/:relationId', wrap(relationController.remove));

  if (extra) extra(router, wrap);
  return router;
}

module.exports = { createRecordRouter };
