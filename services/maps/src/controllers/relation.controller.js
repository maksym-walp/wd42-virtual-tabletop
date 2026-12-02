const RelationModel = require('../models/relation.model');
const LocationModel = require('../models/location.model');
const RegionModel = require('../models/region.model');
const { KINDS } = require('../models/record-kinds');
const { canWriteRecord, canSeeRecordDirectly, isAdmin } = require('./access');
const { isUuid } = require('../utils/ids');

const MODELS = { location: LocationModel, region: RegionModel };

// -> { label, note } or { error }.
function readLabelNote(body) {
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!label) return { error: 'label є обовʼязковим' };
  if (label.length > 100) return { error: 'label задовгий (максимум 100 символів)' };
  if (body.note != null && typeof body.note !== 'string') return { error: 'note має бути рядком' };
  return { label, note: body.note ? body.note : null };
}

// "Related" records for one source kind, mounted under /locations/:id/relations
// and /regions/:id/relations. Read: anyone who can read the source record;
// write: the source record's owner/admin. Targets must be directly visible to
// the writer (own / public / admin).
function createRelationController(kind) {
  const Model = MODELS[kind];
  const { notFound } = KINDS[kind];

  async function loadSource(req, res, { write }) {
    const record = await Model.findById(req.params.id);
    if (!record) { res.status(404).json({ message: notFound }); return null; }
    if (write) {
      if (!canWriteRecord(record, req.user)) { res.status(403).json({ message: 'Доступ заборонено' }); return null; }
    } else if (!canSeeRecordDirectly(record, req.user)
      && !await Model.isPlacedOnReadableMap(record.id, req.user.sub)) {
      res.status(403).json({ message: 'Доступ заборонено' });
      return null;
    }
    return record;
  }

  return {
    async list(req, res) {
      const record = await loadSource(req, res, { write: false });
      if (!record) return;
      const admin = isAdmin(req.user);
      const [outgoing, incoming] = await Promise.all([
        RelationModel.listOutgoing(kind, record.id, req.user.sub, admin),
        RelationModel.listIncoming(kind, record.id, req.user.sub, admin),
      ]);
      res.json({ outgoing, incoming });
    },

    async add(req, res) {
      const record = await loadSource(req, res, { write: true });
      if (!record) return;
      const { target_type: targetType, target_id: targetId } = req.body;
      if (!MODELS[targetType]) return res.status(400).json({ message: "target_type має бути 'location' або 'region'" });
      if (!isUuid(targetId)) return res.status(400).json({ message: 'target_id має бути UUID' });
      if (targetType === kind && targetId === record.id) {
        return res.status(400).json({ message: 'Не можна повʼязати запис із самим собою' });
      }
      const fields = readLabelNote(req.body);
      if (fields.error) return res.status(400).json({ message: fields.error });

      const target = await MODELS[targetType].findById(targetId);
      if (!target || !canSeeRecordDirectly(target, req.user)) {
        return res.status(404).json({ message: 'Ціль не знайдено або немає доступу' });
      }
      const relation = await RelationModel.add({
        sourceKind: kind, sourceId: record.id, targetKind: targetType, targetId,
        label: fields.label, note: fields.note, createdBy: req.user.sub,
      });
      if (!relation) return res.status(409).json({ message: 'Звʼязок із цим записом уже є' });
      res.status(201).json({ relation });
    },

    async update(req, res) {
      const record = await loadSource(req, res, { write: true });
      if (!record) return;
      const fields = readLabelNote(req.body);
      if (fields.error) return res.status(400).json({ message: fields.error });
      const relation = await RelationModel.update(kind, record.id, req.params.relationId, fields);
      if (!relation) return res.status(404).json({ message: 'Звʼязок не знайдено' });
      res.json({ relation });
    },

    async remove(req, res) {
      const record = await loadSource(req, res, { write: true });
      if (!record) return;
      const removed = await RelationModel.remove(kind, record.id, req.params.relationId);
      if (!removed) return res.status(404).json({ message: 'Звʼязок не знайдено' });
      res.status(204).send();
    },
  };
}

module.exports = { createRelationController };
