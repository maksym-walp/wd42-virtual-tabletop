import { useEffect, useMemo, useState } from 'react';
import { Search, MapPin, Hexagon } from 'lucide-react';
import { locationsApi, regionsApi } from '../../api/maps';
import { COLLECTION_DOMAINS } from '../../collectionsDomains';
import { inputClass } from '../ui/Field';

const API = { location: locationsApi, region: regionsApi };
const ALL = '__all';

// Picks one existing location / region (`kind`) for a map: first a
// collection (this map's own auto-collection by default, "all available", or
// any other visible collection), then a search over that set, then the record.
// value: the chosen record id ('' = none). `excludeIds` hides records already
// used (e.g. regions already on this map).
export default function RecordPicker({ kind = 'location', mapId, value, onChange, excludeIds = [] }) {
  const [collections, setCollections] = useState([]);
  const [collectionId, setCollectionId] = useState(null); // null until loaded
  const [records, setRecords] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      COLLECTION_DOMAINS.maps.collectionsApi.getAll().catch(() => []),
      API[kind].list().catch(() => []),
    ]).then(([cols, recs]) => {
      if (cancelled) return;
      setCollections(cols);
      setRecords(recs);
      const own = cols.find((c) => c.map_id === mapId && (c.items || []).some((i) => i.kind === kind));
      setCollectionId(own ? own.id : ALL);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [kind, mapId]);

  const relevantCollections = useMemo(
    () => collections.filter((c) => (c.items || []).some((i) => i.kind === kind)),
    [collections, kind],
  );

  const list = useMemo(() => {
    let pool = records;
    if (collectionId && collectionId !== ALL) {
      const col = collections.find((c) => c.id === collectionId);
      const ids = new Set((col?.items || []).filter((i) => i.kind === kind).map((i) => i.id));
      // Records of the collection the viewer can see in the catalog; items
      // visible only through the collection still show (by their item data).
      const byId = new Map(records.map((r) => [r.id, r]));
      pool = [...ids].map((id) => byId.get(id) || (col.items.find((i) => i.id === id)));
    }
    const q = search.trim().toLowerCase();
    const exclude = new Set(excludeIds);
    return pool
      .filter(Boolean)
      .filter((r) => !exclude.has(r.id))
      .filter((r) => !q
        || r.name.toLowerCase().includes(q)
        || (r.types || []).some((t) => t.toLowerCase().includes(q))
        || (r.versions || []).some((v) => v.name && v.name.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  }, [records, collections, collectionId, search, kind, excludeIds]);

  const Icon = kind === 'region' ? Hexagon : MapPin;

  if (loading) return <p className="text-sm text-text-dim">Завантаження…</p>;

  return (
    <div className="flex flex-col gap-2">
      <select
        className={inputClass}
        value={collectionId || ALL}
        onChange={(e) => { setCollectionId(e.target.value); onChange(''); }}
        aria-label="Колекція"
      >
        <option value={ALL}>Усі доступні</option>
        {relevantCollections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.map_id === mapId ? `Колекція цієї мапи — ${c.name}` : c.name}
            {c.map_id && c.map_id !== mapId ? ' (мапа)' : ''}
          </option>
        ))}
      </select>

      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" />
        <input
          className={`${inputClass} pl-9`}
          placeholder="Пошук за назвою чи типом…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
        {list.length === 0 && <p className="px-3 py-3 text-sm text-text-dim">Нічого не знайдено</p>}
        {list.map((r) => (
          <label
            key={r.id}
            className={`flex cursor-pointer items-center gap-2.5 border-b border-border px-3 py-2 last:border-b-0 hover:bg-surface-hover ${value === r.id ? 'bg-gold/10' : ''}`}
          >
            <input
              type="radio"
              name={`record-picker-${kind}`}
              checked={value === r.id}
              onChange={() => onChange(r.id)}
              className="h-4 w-4 accent-accent"
            />
            <Icon size={14} className="shrink-0 text-text-dim" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm text-text">{r.name}</span>
              {(r.types || []).length > 0 && (
                <span className="truncate text-xs text-text-dim">{r.types.join(' · ')}</span>
              )}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
