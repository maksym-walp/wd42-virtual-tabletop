const RegionModel = require('../models/region.model');
const RegionVersionModel = require('../models/region-version.model');
const { createRecordVersionController } = require('./record.controller');

module.exports = createRecordVersionController('region', {
  Model: RegionModel,
  VersionModel: RegionVersionModel,
});
