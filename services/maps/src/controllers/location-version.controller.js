const LocationModel = require('../models/location.model');
const LocationVersionModel = require('../models/location-version.model');
const { createRecordVersionController } = require('./record.controller');

module.exports = createRecordVersionController('location', {
  Model: LocationModel,
  VersionModel: LocationVersionModel,
});
