const LocationController = require('../controllers/location.controller');
const LocationVersionController = require('../controllers/location-version.controller');
const { createRelationController } = require('../controllers/relation.controller');
const { createRecordRouter } = require('./record.routes');

module.exports = createRecordRouter({
  controller: LocationController,
  versionController: LocationVersionController,
  relationController: createRelationController('location'),
});
