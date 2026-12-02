const RegionController = require('../controllers/region.controller');
const RegionVersionController = require('../controllers/region-version.controller');
const { createRelationController } = require('../controllers/relation.controller');
const { createRecordRouter } = require('./record.routes');

module.exports = createRecordRouter({
  controller: RegionController,
  versionController: RegionVersionController,
  relationController: createRelationController('region'),
  extra: (router, wrap) => {
    // Nesting: a region contains locations and other regions.
    router.post('/:id/members', wrap(RegionController.addMember));
    router.delete('/:id/members/:membershipId', wrap(RegionController.removeMember));
  },
});
