const { createRecordModel } = require('./record.model');

// Locations: the lore half of "a place on a map" (the pin is the other half —
// see map-pin.model.js). Shared shape with regions — see record.model.js.
module.exports = createRecordModel('location');
