const CollectionModel = require('../models/collection.model');
const LocationModel = require('../models/location.model');
const RegionModel = require('../models/region.model');
const { isAdmin, canCreate, canManageCanonical, canonicalOnCreate, canSeeRecordDirectly } = require('./access');
const { sanitizeForExport } = require('./record.controller');
const { importTypes } = require('../utils/types');
const { isAllowedImageUrl } = require('../utils/image-url');
const { isUuid } = require('../utils/ids');

const MODELS = { location: LocationModel, region: RegionModel };

function canWriteCollection(collection, user) {
  return collection.created_by === user.sub || isAdmin(user);
}

// -> { value } (model fields) or { error }. `existing` keeps omitted values.
function readCollectionFields(body, user, existing = null) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { error: 'name є обовʼязковим' };
  if (name.length > 200) return { error: 'Назва задовга (максимум 200 символів)' };
  const imageUrl = body.image_url || null;
  if (imageUrl && !isAllowedImageUrl(imageUrl)) return { error: 'Некоректне посилання на зображення' };
  let isCanonical;
  if (!existing) isCanonical = canonicalOnCreate(user, body);
  else if (typeof body.is_canonical === 'boolean' && canManageCanonical(user)) isCanonical = body.is_canonical;
  else isCanonical = existing.is_canonical;
  return {
    value: {
      name,
      description: typeof body.description === 'string' ? body.description : null,
      isPublic: typeof body.is_public === 'boolean' ? body.is_public : (existing?.is_public ?? false),
      isCanonical,
      imageUrl,
      imageCrop: body.image_crop ?? null,
    },
  };
}

const importYear = (raw) => (raw != null && raw !== '' && Number.isInteger(Number(raw)) ? Number(raw) : null);

const CollectionController = {
  // ?search=, ?scope=mine|canonical|user, ?map_id= (a map's auto-collection).
  async list(req, res) {
    const mapId = isUuid(req.query.map_id) ? req.query.map_id : undefined;
    const collections = await CollectionModel.findAll(req.user.sub, isAdmin(req.user), {
      search: req.query.search, scope: req.query.scope, mapId,
    });
    res.json({ collections });
  },

  async getOne(req, res) {
    const collection = await CollectionModel.findById(req.params.id, req.user.sub, isAdmin(req.user));
    if (!collection) return res.status(404).json({ message: 'Колекцію не знайдено' });
    res.json({ collection });
  },

  async getPublic(req, res) {
    const collection = await CollectionModel.findPublicById(req.params.id);
    if (!collection) return res.status(404).json({ message: 'Колекцію не знайдено або вона приватна' });
    res.json({ collection });
  },

  // The collection plus its full records (location/region export format,
  // each tagged with `kind`). Records the viewer may only read through a
  // map (not own/public) are skipped, and gm_note only travels for own ones.
  async export(req, res) {
    const collection = await CollectionModel.findById(req.params.id, req.user.sub, isAdmin(req.user));
    if (!collection) return res.status(404).json({ message: 'Колекцію не знайдено' });
    const records = await Promise.all((collection.items || []).map(async (item) => {
      const record = await MODELS[item.kind].findByIdWithVersions(item.id);
      if (!record || !canSeeRecordDirectly(record, req.user)) return null;
      const own = record.created_by === req.user.sub || isAdmin(req.user);
      const clean = sanitizeForExport(record);
      if (!own) clean.versions = clean.versions.map(({ gm_note, ...rest }) => rest);
      return { kind: item.kind, ...clean };
    }));
    const { items, map_id, map_name, ...rest } = collection;
    const header = sanitizeForExport({ ...rest, versions: [] });
    delete header.versions;
    res.json({ ...header, items: records.filter(Boolean) });
  },

  // Import of exported collections (one object or an array). Anyone may
  // import a collection; nested `items` (each { kind, ...record }) only a
  // GM/admin — for others they're counted in items_skipped. Upsert by id or
  // name for both the collection and its records; a matched collection's
  // membership is fully replaced by the file's items.
  async import(req, res) {
    const payload = Array.isArray(req.body) ? req.body : [req.body];
    if (!payload.length) return res.status(400).json({ message: 'Очікується обʼєкт колекції або непорожній масив' });
    for (const data of payload) {
      if (!data || typeof data !== 'object' || Array.isArray(data) || !data.name) {
        return res.status(400).json({ message: 'Кожна колекція має бути обʼєктом із полем name' });
      }
      if (data.items != null && !Array.isArray(data.items)) {
        return res.status(400).json({ message: `Колекція «${data.name}»: items має бути масивом` });
      }
    }

    const admin = isAdmin(req.user);
    const canImportItems = canCreate(req.user);
    const existing = await CollectionModel.findAll(req.user.sub, admin, {});
    const writable = existing.filter((c) => canWriteCollection(c, req.user));
    const byId = new Map(writable.map((c) => [c.id, c]));
    const byName = new Map(writable.map((c) => [c.name.trim().toLowerCase(), c]));

    const importOpts = {
      isAdmin: admin,
      toBase: (record) => ({
        name: typeof record.name === 'string' ? record.name.trim().slice(0, 200) : '',
        types: importTypes(record.types),
        isPublic: record.is_public === true,
        isCanonical: canManageCanonical(req.user) && record.is_canonical !== false,
      }),
      toVersion: (v) => ({
        startYear: importYear(v.start_year),
        endYear: importYear(v.end_year),
        description: typeof v.description === 'string' ? v.description : null,
        gmNote: typeof v.gm_note === 'string' ? v.gm_note : null,
        name: (typeof v.name === 'string' && v.name.trim()) ? v.name.trim().slice(0, 200) : null,
        types: Array.isArray(v.types) ? importTypes(v.types) : null,
      }),
    };

    const collections = [];
    let importedItems = 0;
    let itemsSkipped = 0;
    for (const data of payload) {
      const match = (data.id && byId.get(data.id)) || byName.get(String(data.name).trim().toLowerCase());
      const fields = readCollectionFields({ ...data, image_url: match?.image_url, image_crop: match?.image_crop },
        req.user, match || null);
      if (fields.error) return res.status(400).json({ message: `Колекція «${data.name}»: ${fields.error}` });
      const collection = match
        ? await CollectionModel.update(match.id, fields.value)
        : await CollectionModel.create(req.user.sub, fields.value);

      const rawItems = data.items ?? [];
      if (!canImportItems) {
        itemsSkipped += rawItems.length;
      } else if (rawItems.length) {
        try {
          const locs = rawItems.filter((i) => i && i.kind !== 'region');
          const regs = rawItems.filter((i) => i && i.kind === 'region');
          const l = locs.length ? await LocationModel.bulkImport(req.user.sub, locs, importOpts) : { ids: [] };
          const r = regs.length ? await RegionModel.bulkImport(req.user.sub, regs, importOpts) : { ids: [] };
          if (match) {
            for (const item of match.items || []) await CollectionModel.removeItem(collection.id, item.id);
          }
          for (const id of l.ids) await CollectionModel.addItem(collection.id, 'location', id);
          for (const id of r.ids) await CollectionModel.addItem(collection.id, 'region', id);
          importedItems += l.ids.length + r.ids.length;
        } catch (err) {
          if (!match) await CollectionModel.remove(collection.id);
          throw err;
        }
      }
      collections.push(collection);
    }

    res.status(201).json({ collections, imported_items: importedItems, items_skipped: itemsSkipped });
  },

  async create(req, res) {
    const fields = readCollectionFields(req.body, req.user);
    if (fields.error) return res.status(400).json({ message: fields.error });
    const collection = await CollectionModel.create(req.user.sub, fields.value);
    res.status(201).json({ collection });
  },

  async update(req, res) {
    const existing = await CollectionModel.findRaw(req.params.id);
    if (!existing || !canWriteCollection(existing, req.user)) {
      return res.status(404).json({ message: 'Колекцію не знайдено або недостатньо прав' });
    }
    const fields = readCollectionFields(req.body, req.user, existing);
    if (fields.error) return res.status(400).json({ message: fields.error });
    const collection = await CollectionModel.update(existing.id, fields.value);
    res.json({ collection });
  },

  async setCanonical(req, res) {
    if (!canManageCanonical(req.user)) return res.status(403).json({ message: 'Доступ заборонено' });
    const existing = await CollectionModel.findRaw(req.params.id);
    if (!existing || !canWriteCollection(existing, req.user)) {
      return res.status(404).json({ message: 'Колекцію не знайдено або недостатньо прав' });
    }
    if (typeof req.body.is_canonical !== 'boolean') {
      return res.status(400).json({ message: 'is_canonical має бути булевим' });
    }
    const collection = await CollectionModel.setCanonical(existing.id, req.body.is_canonical);
    res.json({ collection });
  },

  async remove(req, res) {
    const existing = await CollectionModel.findRaw(req.params.id);
    if (!existing || !canWriteCollection(existing, req.user)) {
      return res.status(404).json({ message: 'Колекцію не знайдено або недостатньо прав' });
    }
    await CollectionModel.remove(existing.id);
    res.json({ message: 'Видалено' });
  },

  // POST /:id/items { item_id, item_type? } — item_type ('location'|'region')
  // is optional: without it the id is looked up among locations, then regions.
  // The collection's writer may add any record they can see directly.
  async addItem(req, res) {
    const existing = await CollectionModel.findRaw(req.params.id);
    if (!existing || !canWriteCollection(existing, req.user)) {
      return res.status(404).json({ message: 'Колекцію або запис не знайдено' });
    }
    const itemId = req.body.item_id;
    if (!isUuid(itemId)) return res.status(400).json({ message: 'item_id є обовʼязковим' });
    const kinds = req.body.item_type ? [req.body.item_type] : ['location', 'region'];
    for (const kind of kinds) {
      const Model = MODELS[kind];
      if (!Model) return res.status(400).json({ message: "item_type має бути 'location' або 'region'" });
      const record = await Model.findById(itemId);
      if (record) {
        if (!canSeeRecordDirectly(record, req.user)) break;
        const item = await CollectionModel.addItem(existing.id, kind, itemId);
        return res.status(201).json({ item });
      }
    }
    res.status(404).json({ message: 'Колекцію або запис не знайдено' });
  },

  async removeItem(req, res) {
    const existing = await CollectionModel.findRaw(req.params.id);
    if (!existing || !canWriteCollection(existing, req.user)) {
      return res.status(404).json({ message: 'Не знайдено' });
    }
    const removed = await CollectionModel.removeItem(existing.id, req.params.entryId);
    if (!removed) return res.status(404).json({ message: 'Не знайдено' });
    res.json({ message: 'Видалено' });
  },

  async setOwner(req, res) {
    if (!isAdmin(req.user)) return res.status(403).json({ message: 'Доступ заборонено' });
    const { owner_username: ownerUsername } = req.body;
    if (!ownerUsername) return res.status(400).json({ message: 'owner_username є обовʼязковим' });
    const collection = await CollectionModel.setOwner(req.params.id, ownerUsername);
    if (!collection) return res.status(404).json({ message: 'Запис не знайдено або користувача з таким іменем не існує' });
    res.json({ collection });
  },
};

module.exports = CollectionController;
