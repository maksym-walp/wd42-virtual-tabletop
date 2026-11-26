const NodeModel = require('../models/node.model');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BULK_IDS = 500;
// Поля, які масове редагування перезаписує. Межі — SMALLINT для бонусів.
const BULK_INT_FIELDS = {
  cost:           { min: 0, max: 100000 },
  luck_max_bonus: { min: -32768, max: 32767 },
  defense_bonus:  { min: -32768, max: 32767 },
};

const NodeController = {
  async list(req, res) {
    const { archetype } = req.query;
    const nodes = await NodeModel.findAll({ archetype });
    res.json({ nodes });
  },

  async create(req, res) {
    const node = await NodeModel.create(req.body);
    res.status(201).json({ node });
  },

  async update(req, res) {
    const node = await NodeModel.update(req.params.id, req.body);
    if (!node) return res.status(404).json({ message: 'Вузол не знайдено' });
    res.json({ node });
  },

  // PATCH /nodes/bulk — { ids: [], set: { cost?, luck_max_bonus?, defense_bonus? }, append_effect? }
  // Лише поля зі `set` перезаписуються; append_effect додає новий пункт ефекту.
  async bulkUpdate(req, res) {
    const { ids, set = {}, append_effect: appendEffectRaw } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BULK_IDS
        || !ids.every((id) => typeof id === 'string' && UUID_RE.test(id))) {
      return res.status(400).json({ message: 'Оберіть хоча б один вузол' });
    }
    if (typeof set !== 'object' || set === null || Array.isArray(set)) {
      return res.status(400).json({ message: 'Невірний формат змін' });
    }

    const patch = {};
    for (const [field, { min, max }] of Object.entries(BULK_INT_FIELDS)) {
      if (set[field] === undefined || set[field] === null) continue;
      const v = set[field];
      if (!Number.isInteger(v) || v < min || v > max) {
        return res.status(400).json({ message: `Невірне значення поля ${field}` });
      }
      patch[field] = v;
    }
    if (appendEffectRaw !== undefined && appendEffectRaw !== null) {
      if (typeof appendEffectRaw !== 'string' || !appendEffectRaw.trim()) {
        return res.status(400).json({ message: 'Новий ефект порожній' });
      }
      patch.appendEffect = appendEffectRaw;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ message: 'Немає змін для застосування' });
    }

    const nodes = await NodeModel.bulkUpdate([...new Set(ids)], patch);
    res.json({ nodes });
  },

  async remove(req, res) {
    const deleted = await NodeModel.delete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Вузол не знайдено' });
    res.json({ message: 'Видалено' });
  },
};

module.exports = NodeController;
