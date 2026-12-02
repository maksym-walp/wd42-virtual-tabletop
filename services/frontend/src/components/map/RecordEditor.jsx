import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, Clock } from 'lucide-react';
import Sheet from '../ui/Sheet';
import Button from '../ui/Button';
import Field from '../ui/Field';
import { locationsApi, regionsApi } from '../../api/maps';
import { COLLECTION_DOMAINS } from '../../collectionsDomains';
import CollectionMembershipPicker from '../CollectionMembershipPicker';
import RecordFields from './RecordFields';
import RecordVersionFields from './RecordVersionFields';

const API = { location: locationsApi, region: regionsApi };
const TEXT = {
  location: { create: 'Нова локація', edit: 'Редагувати локацію', del: 'Видалити локацію разом з усіма її мітками?' },
  region: { create: 'Новий регіон', edit: 'Редагувати регіон', del: 'Видалити регіон разом з його контурами на всіх мапах?' },
};

const emptyBase = () => ({ name: '', types: [], is_public: false, is_canonical: true });
const emptyVersion = (key) => ({
  _key: key, id: null, start_year: null, end_year: null, description: '', gm_note: '', image_url: null,
  name: null, types: null,
});

const toYear = (raw) => (raw === '' || raw == null ? null : Number(raw));

// Normalizes a version row for the API.
function versionPayload(v) {
  return {
    start_year: toYear(v.start_year),
    end_year: toYear(v.end_year),
    description: v.description || null,
    gm_note: v.gm_note || null,
    image_url: v.image_url || null,
    name: v.name || null,
    types: v.types == null ? null : v.types,
  };
}

// Shared create/edit sheet for a lore record — `kind` 'location' | 'region'.
// `record` is either null (new) or a full record with `.versions`. Renders
// the base fields once, a list of chronological versions, and the user's own
// map collections the record belongs to. `knownTypes` feeds the type picker.
export default function RecordEditor({ kind = 'location', record, knownTypes, onClose, onSaved }) {
  const api = API[kind];
  const t = TEXT[kind];
  const isEdit = Boolean(record?.id);
  const keySeq = useRef(1);
  const collectionsDomain = COLLECTION_DOMAINS.maps;

  const [base, setBase] = useState(() => (isEdit
    ? {
      name: record.name || '', types: record.types || [],
      is_public: !!record.is_public, is_canonical: record.is_canonical !== false,
    }
    : emptyBase()));

  const [versions, setVersions] = useState(() => {
    if (isEdit && record.versions?.length) {
      return record.versions.map((v) => ({
        _key: keySeq.current++, id: v.id,
        start_year: v.start_year ?? null, end_year: v.end_year ?? null,
        description: v.description || '', gm_note: v.gm_note || '', image_url: v.image_url || null,
        name: v.name || null, types: v.types ?? null,
      }));
    }
    return [emptyVersion(keySeq.current++)];
  });

  const originalIds = useMemo(
    () => (isEdit ? (record.versions || []).map((v) => v.id) : []),
    [isEdit, record],
  );

  // Types suggestions: the caller's (map) list, else the visible catalog's.
  const [catalogTypes, setCatalogTypes] = useState([]);
  useEffect(() => {
    if (knownTypes) return;
    api.types().then(setCatalogTypes).catch(() => {});
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const typeSuggestions = knownTypes || catalogTypes;

  // Own (non-map) collections + which of them hold this record.
  const [collections, setCollections] = useState([]);
  const [collectionIds, setCollectionIds] = useState([]);
  const initialCollectionIds = useRef([]);
  useEffect(() => {
    collectionsDomain.collectionsApi.getAll({ scope: 'mine' }).then((all) => {
      const own = all.filter((c) => c.is_owner);
      setCollections(own);
      if (isEdit) {
        const ids = own.filter((c) => (c.items || []).some((i) => i.id === record.id)).map((c) => c.id);
        initialCollectionIds.current = ids;
        setCollectionIds(ids);
      }
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const setVersion = (key, next) => setVersions((prev) => prev.map((v) => (v._key === key ? { ...next, _key: key } : v)));
  const addVersion = () => setVersions((prev) => [...prev, emptyVersion(keySeq.current++)]);
  const removeVersion = (key) => setVersions((prev) => prev.filter((v) => v._key !== key));

  const save = async () => {
    if (!base.name.trim()) { setError('Вкажіть назву'); return; }
    for (const v of versions) {
      const s = toYear(v.start_year); const e = toYear(v.end_year);
      if ((v.start_year !== '' && v.start_year != null && !Number.isInteger(s))
        || (v.end_year !== '' && v.end_year != null && !Number.isInteger(e))) {
        setError('Рік має бути цілим числом'); return;
      }
      if (s != null && e != null && s > e) { setError('Рік завершення раніше за рік початку'); return; }
    }
    setError('');
    setSaving(true);
    try {
      const baseFields = {
        name: base.name.trim(),
        types: base.types || [],
        is_public: !!base.is_public,
        is_canonical: base.is_canonical !== false,
      };

      let recordId = record?.id;
      if (isEdit) {
        await api.update(recordId, baseFields);
      } else {
        // Create carries the first version's fields flattened.
        const created = await api.create({ ...baseFields, ...versionPayload(versions[0]) });
        recordId = created.id;
      }

      const startIdx = isEdit ? 0 : 1;
      for (let i = startIdx; i < versions.length; i += 1) {
        const v = versions[i];
        if (v.id) await api.updateVersion(recordId, v.id, versionPayload(v));
        else await api.addVersion(recordId, versionPayload(v));
      }

      if (isEdit) {
        const keptIds = new Set(versions.filter((v) => v.id).map((v) => v.id));
        for (const id of originalIds) {
          if (!keptIds.has(id)) await api.removeVersion(recordId, id);
        }
      }

      const before = initialCollectionIds.current;
      await Promise.all([
        ...collectionIds.filter((cid) => !before.includes(cid))
          .map((cid) => collectionsDomain.collectionsApi.addItem(cid, 'item_id', recordId)),
        ...before.filter((cid) => !collectionIds.includes(cid))
          .map((cid) => collectionsDomain.collectionsApi.removeItem(cid, recordId)),
      ]);

      onSaved(recordId);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось зберегти');
      setSaving(false);
    }
  };

  const del = async () => {
    if (!confirm(t.del)) return;
    setSaving(true);
    try {
      await api.remove(record.id);
      onSaved(null);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось видалити');
      setSaving(false);
    }
  };

  // Map auto-collections are filled by the service itself — not offered here.
  const pickable = collections.filter((c) => !c.map_id);

  return (
    <Sheet open onClose={onClose} title={isEdit ? t.edit : t.create} size="xl">
      <div className="flex flex-col gap-4">
        <RecordFields value={base} onChange={setBase} knownTypes={typeSuggestions} />

        <Field label="Колекції" hint="Автоколекції мап поповнюються самі.">
          <CollectionMembershipPicker
            collections={pickable}
            basePath="/maps"
            value={collectionIds}
            onChange={setCollectionIds}
          />
        </Field>

        <div className="flex flex-col gap-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Хронологічні версії</p>
          {versions.map((v) => {
            const isBase = v.start_year == null || v.start_year === '';
            return (
              <div key={v._key} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-text-muted">
                    <Clock size={13} /> {isBase ? 'Базова версія' : `Від ${v.start_year} р.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeVersion(v._key)}
                    disabled={versions.length <= 1}
                    aria-label="Видалити версію"
                    className="p-1 text-text-dim hover:text-danger disabled:opacity-40"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <RecordVersionFields
                  kind={kind}
                  value={v}
                  onChange={(next) => setVersion(v._key, next)}
                  knownTypes={typeSuggestions}
                />
              </div>
            );
          })}
          <Button type="button" variant="ghost" size="sm" onClick={addVersion} className="self-start">
            <Plus size={14} /> Додати версію
          </Button>
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-danger">{error}</p>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button onClick={save} disabled={saving}>{saving ? 'Збереження…' : 'Зберегти'}</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
        {isEdit && (
          <Button variant="danger" size="sm" onClick={del} disabled={saving}>
            <Trash2 size={14} /> Видалити
          </Button>
        )}
      </div>
    </Sheet>
  );
}
