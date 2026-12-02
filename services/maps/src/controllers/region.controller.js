const RegionModel = require('../models/region.model');
const RegionVersionModel = require('../models/region-version.model');
const LocationModel = require('../models/location.model');
const { createRecordController } = require('./record.controller');
const { canWriteRecord, canSeeRecordDirectly, isAdmin } = require('./access');
const { isUuid } = require('../utils/ids');

// Regions — same lore record shape as locations, plus nesting: a region
// contains locations and other regions (country -> provinces).
const RegionController = createRecordController('region', {
  Model: RegionModel,
  VersionModel: RegionVersionModel,
  extraDetail: async (region, req) => ({
    members: await RegionModel.listMembers(region.id, req.user.sub, isAdmin(req.user)),
  }),
});

// POST /regions/:id/members { member_type: 'location'|'region', member_id }.
// The region's writer may nest any record they can see directly (own, public,
// or any as admin); a region may not (transitively) contain itself.
RegionController.addMember = async function addMember(req, res) {
  const region = await RegionModel.findById(req.params.id);
  if (!region) return res.status(404).json({ message: 'Регіон не знайдено' });
  if (!canWriteRecord(region, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

  const { member_type: type, member_id: memberId } = req.body;
  if (!['location', 'region'].includes(type)) {
    return res.status(400).json({ message: "member_type має бути 'location' або 'region'" });
  }
  if (!isUuid(memberId)) return res.status(400).json({ message: 'member_id має бути UUID' });

  const MemberModel = type === 'location' ? LocationModel : RegionModel;
  const member = await MemberModel.findById(memberId);
  if (!member || !canSeeRecordDirectly(member, req.user)) {
    return res.status(404).json({ message: 'Запис не знайдено або немає доступу' });
  }
  if (type === 'region' && await RegionModel.isDescendantOrSelf(memberId, region.id)) {
    return res.status(400).json({ message: 'Регіон не може містити сам себе (зокрема через вкладені регіони)' });
  }

  const membership = await RegionModel.addMember(region.id, type === 'location'
    ? { locationId: memberId }
    : { regionId: memberId });
  if (!membership) return res.status(409).json({ message: 'Цей запис уже входить до регіону' });
  res.status(201).json({ membership });
};

// DELETE /regions/:id/members/:membershipId
RegionController.removeMember = async function removeMember(req, res) {
  const region = await RegionModel.findById(req.params.id);
  if (!region) return res.status(404).json({ message: 'Регіон не знайдено' });
  if (!canWriteRecord(region, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

  const removed = await RegionModel.removeMember(region.id, req.params.membershipId);
  if (!removed) return res.status(404).json({ message: 'Не знайдено' });
  res.status(204).send();
};

module.exports = RegionController;
