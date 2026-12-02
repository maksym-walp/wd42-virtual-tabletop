const { KINDS } = require('../models/record-kinds');
const {
  canCreate, canWriteRecord, canSeeRecordDirectly, canManageCanonical, isAdmin, serializeRecord,
} = require('./access');
const { readBaseFields, readVersionFields } = require('./record-fields');
const { importTypes } = require('../utils/types');

// Fields that only exist on the server's copy — stripped from an export so the
// file is a clean "template" that round-trips through import.
const EXPORT_OMIT = ['id', 'created_by', 'created_at', 'updated_at', 'owner_username', 'is_owner'];
function sanitizeForExport(record) {
  const clean = { ...record };
  for (const f of EXPORT_OMIT) delete clean[f];
  // Keep gm_note (export is owner-only), drop the per-version id.
  clean.versions = (record.versions || []).map(({ id, ...rest }) => rest);
  return clean;
}

const importYear = (raw) => (raw != null && raw !== '' && Number.isInteger(Number(raw)) ? Number(raw) : null);

// CRUD + import/export + canonical for one lore record kind (locations,
// regions). `extraDetail(record, req)` adds kind-specific fields to GET /:id.
function createRecordController(kindKey, { Model, VersionModel, extraDetail }) {
  const k = KINDS[kindKey];
  const responseKey = kindKey; // { location } / { region }
  const listKey = `${kindKey}s`;

  return {
    // The catalog: own + public (admin: all), ?scope=mine|canonical|user, ?search=.
    async list(req, res) {
      const rows = await Model.listVisible(req.user.sub, isAdmin(req.user), {
        scope: req.query.scope, search: req.query.search,
      });
      res.json({ [listKey]: rows.map((r) => serializeRecord(r, r.versions, canWriteRecord(r, req.user))) });
    },

    // Distinct type keys of the visible catalog (type picker suggestions).
    async types(req, res) {
      const types = await Model.distinctTypes(req.user.sub, isAdmin(req.user));
      res.json({ types });
    },

    // Whole own library as a JSON array, ready to feed back into POST /import.
    // ?id= exports exactly one record (still an array). The file carries
    // gm_note, so only the owner or an admin may export a record.
    async export(req, res) {
      if (req.query.id) {
        const record = await Model.findByIdWithVersions(req.query.id);
        if (!record) return res.status(404).json({ message: k.notFound });
        if (!canWriteRecord(record, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });
        return res.json([sanitizeForExport(record)]);
      }
      const records = await Model.listByOwner(req.user.sub);
      res.json(records.map(sanitizeForExport));
    },

    // GM/admin only — bulk import of previously exported JSON (upsert by id or
    // name, see record.model bulkImport). Unknown legacy fields (e.g. the old
    // marker_icon / marker_level on locations) are ignored.
    async import(req, res) {
      if (!canCreate(req.user)) return res.status(403).json({ message: k.createForbidden });
      if (!Array.isArray(req.body)) return res.status(400).json({ message: k.importNotArray });
      const { created, updated } = await Model.bulkImport(req.user.sub, req.body, {
        isAdmin: isAdmin(req.user),
        toBase: (record) => ({
          name: typeof record.name === 'string' ? record.name.trim().slice(0, 200) : '',
          types: importTypes(record.types),
          isPublic: record.is_public === true,
          // GM/admin imports are canonical unless the file says otherwise
          // (same as canonicalOnCreate).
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
      });
      res.status(201).json({ imported: created + updated, created, updated });
    },

    // Creates the record plus its base (undated) version from the flattened body.
    async create(req, res) {
      if (!canCreate(req.user)) return res.status(403).json({ message: k.createForbidden });
      const base = readBaseFields(req.body, req.user);
      if (base.error) return res.status(400).json({ message: base.error });
      const version = readVersionFields(req.body);
      if (version.error) return res.status(400).json({ message: version.error });

      const record = await Model.create({ createdBy: req.user.sub, ...base.value });
      // The first version IS the base version — name/types overrides live on
      // the record row, so they're never set here.
      const v = await VersionModel.add(record.id, {
        ...version.value, name: null, types: null,
      });
      res.status(201).json({ [responseKey]: serializeRecord(record, [v], true) });
    },

    // Owner/admin see everything (incl. gm_note); others may read a public
    // record or one placed on a map they can read, never seeing gm_note.
    async getOne(req, res) {
      const record = await Model.findByIdWithVersions(req.params.id);
      if (!record) return res.status(404).json({ message: k.notFound });

      const elevated = canWriteRecord(record, req.user);
      const readable = canSeeRecordDirectly(record, req.user)
        || await Model.isPlacedOnReadableMap(record.id, req.user.sub);
      if (!readable) return res.status(403).json({ message: 'Доступ заборонено' });

      const admin = isAdmin(req.user);
      const [parents, maps, extra] = await Promise.all([
        Model.listParents(record.id, req.user.sub, admin),
        Model.listMaps(record.id, req.user.sub, admin),
        extraDetail ? extraDetail(record, req) : {},
      ]);
      res.json({
        [responseKey]: {
          ...serializeRecord(record, record.versions, elevated),
          is_owner: record.created_by === req.user.sub,
          parents,
          maps,
          ...extra,
        },
      });
    },

    // Base fields only — the lore is managed through the versions endpoints.
    async update(req, res) {
      const existing = await Model.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: k.notFound });
      if (!canWriteRecord(existing, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

      const base = readBaseFields(req.body, req.user, existing);
      if (base.error) return res.status(400).json({ message: base.error });

      const record = await Model.update(existing.id, base.value);
      res.json({ [responseKey]: record });
    },

    // GM/admin who may write the record: toggle the canonical flag.
    async setCanonical(req, res) {
      if (!canManageCanonical(req.user)) return res.status(403).json({ message: 'Доступ заборонено' });
      const existing = await Model.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: k.notFound });
      if (!canWriteRecord(existing, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });
      if (typeof req.body.is_canonical !== 'boolean') {
        return res.status(400).json({ message: 'is_canonical має бути булевим' });
      }
      const record = await Model.setCanonical(existing.id, req.body.is_canonical);
      res.json({ [responseKey]: record });
    },

    async remove(req, res) {
      const existing = await Model.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: k.notFound });
      if (!canWriteRecord(existing, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

      await Model.remove(existing.id);
      res.status(204).send();
    },

    // Admin-only: reassign the owner without changing anything else.
    async setOwner(req, res) {
      if (!isAdmin(req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

      const { owner_username } = req.body;
      if (!owner_username || !owner_username.trim()) {
        return res.status(400).json({ message: 'owner_username є обовʼязковим' });
      }

      const updated = await Model.setOwner(req.params.id, owner_username.trim());
      if (!updated) {
        return res.status(404).json({ message: 'Запис не знайдено або користувача з таким іменем не існує' });
      }
      res.json({ [responseKey]: updated });
    },
  };
}

// Version CRUD for one record kind.
function createRecordVersionController(kindKey, { Model, VersionModel }) {
  const k = KINDS[kindKey];

  // Loads the record and runs the write gate, or writes the response and
  // returns null.
  async function authorize(req, res) {
    const record = await Model.findById(req.params.id);
    if (!record) { res.status(404).json({ message: k.notFound }); return null; }
    if (!canWriteRecord(record, req.user)) { res.status(403).json({ message: 'Доступ заборонено' }); return null; }
    return record;
  }

  return {
    async add(req, res) {
      const record = await authorize(req, res);
      if (!record) return;
      const fields = readVersionFields(req.body);
      if (fields.error) return res.status(400).json({ message: fields.error });

      try {
        const version = await VersionModel.add(record.id, fields.value);
        res.status(201).json({ version });
      } catch (err) {
        if (err.code === '23505') return res.status(409).json({ message: k.versionConflict });
        throw err;
      }
    },

    async update(req, res) {
      const record = await authorize(req, res);
      if (!record) return;
      const fields = readVersionFields(req.body);
      if (fields.error) return res.status(400).json({ message: fields.error });

      try {
        const version = await VersionModel.update(req.params.versionId, record.id, fields.value);
        if (!version) return res.status(404).json({ message: k.versionNotFound });
        res.json({ version });
      } catch (err) {
        if (err.code === '23505') return res.status(409).json({ message: k.versionConflict });
        throw err;
      }
    },

    // Refuse to remove a record's last version — it must always have one.
    async remove(req, res) {
      const record = await authorize(req, res);
      if (!record) return;

      const count = await VersionModel.countByRecord(record.id);
      if (count <= 1) return res.status(400).json({ message: k.lastVersion });

      const removed = await VersionModel.remove(req.params.versionId, record.id);
      if (!removed) return res.status(404).json({ message: k.versionNotFound });
      res.status(204).send();
    },
  };
}

module.exports = { createRecordController, createRecordVersionController, sanitizeForExport };
