const LocationModel = require('../models/location.model');
const LocationVersionModel = require('../models/location-version.model');
const { createRecordController } = require('./record.controller');
const { readVersionFields } = require('./record-fields');

// Locations — the lore half of a map place (versions, types, description,
// gm_note, image, public/canonical). Icon and zoom level belong to the pin.
const LocationController = createRecordController('location', {
  Model: LocationModel,
  VersionModel: LocationVersionModel,
});

module.exports = LocationController;
module.exports.readVersionFields = readVersionFields;
