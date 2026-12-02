import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, MapPin, Hexagon } from 'lucide-react';
import { locationsApi, regionsApi } from '../api/maps';
import { useAuth } from '../context/AuthContext';
import useViewMode from '../hooks/useViewMode';
import { resolveRecordVersion } from '../constants/maps';
import { downloadJsonFile } from '../utils/downloadJson';
import { buildLocationImportTemplate, buildRegionImportTemplate } from '../utils/locationImportTemplate';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import EmptyState from '../components/ui/EmptyState';
import DataTable from '../components/ui/DataTable';
import ExportImportActions from '../components/ExportImportActions';
import ScopeFilter from '../components/ScopeFilter';
import CanonBadge from '../components/CanonBadge';
import RecordEditor from '../components/map/RecordEditor';
import { htmlToPreviewText } from '../utils/richText';
import MapsTabs from '../components/map/MapsTabs';
import useHoverPreview from '../hooks/useHoverPreview';
import CatalogLayout, {
  SidebarViewCount, SidebarSearch, SidebarSection,
} from '../components/catalog/CatalogLayout';
import { CatalogPreview, SimplePreview } from '../components/catalog/previews';

const KIND = {
  location: {
    api: locationsApi, Icon: MapPin, emoji: '📍', viewKey: 'locations',
    create: 'Створити локацію', empty: 'Ще немає локацій',
    emptyHint: 'Створіть локацію — потім її можна ставити мітками на будь-яку вашу мапу.',
    forms: ['локація', 'локації', 'локацій'], exportFile: 'locations_export.json',
    importNotArray: 'Файл має містити масив локацій', imported: 'Імпортовано локацій',
    template: buildLocationImportTemplate, href: (id) => `/locations/${id}`,
  },
  region: {
    api: regionsApi, Icon: Hexagon, emoji: '🗺', viewKey: 'regions',
    create: 'Створити регіон', empty: 'Ще немає регіонів',
    emptyHint: 'Створіть регіон — потім обведіть його контур на будь-якій вашій мапі.',
    forms: ['регіон', 'регіони', 'регіонів'], exportFile: 'regions_export.json',
    importNotArray: 'Файл має містити масив регіонів', imported: 'Імпортовано регіонів',
    template: buildRegionImportTemplate, href: (id) => `/regions/${id}`,
  },
};

function snippet(text, n = 90) {
  if (!text) return '—';
  const plain = htmlToPreviewText(text);
  return plain.length > n ? `${plain.slice(0, n)}…` : plain;
}

// The base version's text/image is what the library card/table shows.
const baseVersion = (rec) => resolveRecordVersion(rec.versions, null);

// The browsable catalog of lore records (`kind` 'location' | 'region'):
// own + public (admin: all), filterable by source and searchable. Clicking a
// record opens its page; GMs create / import / export here.
export default function RecordLibrary({ kind = 'location' }) {
  const k = KIND[kind];
  const navigate = useNavigate();
  const [hovered, bindPreview, setHovered] = useHoverPreview();
  const { user } = useAuth();
  const canCreate = user?.role === 'game_master' || user?.role === 'admin';
  const [mode, setMode] = useViewMode(k.viewKey);

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [scope, setScope] = useState('');
  const [search, setSearch] = useState('');

  const load = () => k.api.list({ scope: scope || undefined })
    .then(setRecords)
    .catch(() => setError('Не вдалось завантажити записи'))
    .finally(() => setLoading(false));

  useEffect(() => { setLoading(true); load(); }, [kind, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return records;
    return records.filter((r) => r.name.toLowerCase().includes(q)
      || (r.types || []).some((t) => t.toLowerCase().includes(q))
      || (r.versions || []).some((v) => v.name && v.name.toLowerCase().includes(q)));
  }, [records, search]);

  const columns = useMemo(() => [
    { key: 'name', label: 'Назва', render: (r) => (
      <span className="inline-flex items-center gap-1.5"><k.Icon size={14} className="text-text-dim" /> {r.name} {r.is_canonical && <CanonBadge />}</span>
    ) },
    { key: 'types', label: 'Типи', render: (r) => (r.types?.length ? r.types.join(', ') : '—') },
    { key: 'description', label: 'Опис', render: (r) => snippet(baseVersion(r)?.description) },
  ], [k]);

  const open = (r) => navigate(k.href(r.id));

  const handleExport = async () => {
    try {
      downloadJsonFile(await k.api.exportAll(), k.exportFile);
    } catch {
      alert('Не вдалося експортувати');
    }
  };

  const handleImport = async (data) => {
    if (!Array.isArray(data)) { alert(k.importNotArray); return; }
    try {
      const { imported } = await k.api.importMany(data);
      alert(`${k.imported}: ${imported}`);
      setLoading(true);
      load();
    } catch (err) {
      alert(err.response?.data?.message || 'Не вдалося імпортувати');
    }
  };

  const hoveredBase = hovered && baseVersion(hovered);

  const sidebar = (
    <>
      <MapsTabs sidebar />

      {canCreate && (
        <div className="flex items-center gap-2">
          <Button className="flex-1" onClick={() => setCreating(true)}>
            <Plus size={15} /> {k.create}
          </Button>
          <ExportImportActions onExport={handleExport} onImport={handleImport} onTemplate={k.template} />
        </div>
      )}

      <SidebarSearch value={search} onChange={setSearch} placeholder="Пошук за назвою чи типом..." />

      <SidebarSection label="Джерело">
        <ScopeFilter scope={scope} onChange={setScope} size="sm" />
      </SidebarSection>

      <SidebarViewCount view={mode} onViewChange={setMode} count={shown.length} forms={k.forms} />
    </>
  );

  return (
    <CatalogLayout
      sidebar={sidebar}
      preview={
        <CatalogPreview item={hovered}>
          {hovered && (
            <SimplePreview
              image={hoveredBase?.image_url}
              badges={hovered.types}
              title={hovered.name}
              subtitle={hovered.versions?.length > 1 ? `${hovered.versions.length} хронологічні версії` : null}
              description={hoveredBase?.description}
            />
          )}
        </CatalogPreview>
      }
    >
      {error && <p className="mb-4 text-sm text-danger">{error}</p>}

      {loading ? (
        <p className="py-12 text-center text-text-dim">Завантаження...</p>
      ) : shown.length === 0 ? (
        <EmptyState icon={k.emoji} title={k.empty}>
          {canCreate ? k.emptyHint : 'Записів поки немає.'}
        </EmptyState>
      ) : mode === 'cards' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {shown.map((r) => {
            const base = baseVersion(r);
            return (
              <Card key={r.id} className="cursor-pointer hover:border-accent/50" onClick={() => open(r)} {...bindPreview(r)}>
                <div className="flex items-start gap-3">
                  {base?.image_url && (
                    <img src={base.image_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded border border-border object-cover" />
                  )}
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-1.5 truncate font-display text-base text-text">
                      <k.Icon size={15} className="shrink-0 text-text-dim" /> {r.name}
                      {r.is_canonical && <CanonBadge />}
                    </h3>
                    {r.types?.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {r.types.map((t) => (
                          <Badge key={t} className="border border-border text-text-muted">{t}</Badge>
                        ))}
                      </span>
                    )}
                    {base?.description && <p className="mt-2 line-clamp-2 text-sm text-text-dim">{htmlToPreviewText(base.description)}</p>}
                    <p className="mt-1 text-xs text-text-dim">
                      {r.versions?.length > 1 ? `${r.versions.length} хронологічні версії` : ''}
                      {!r.is_owner && r.owner_username ? `${r.versions?.length > 1 ? ' · ' : ''}${r.owner_username}` : ''}
                    </p>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <DataTable items={shown} columns={columns} getKey={(r) => r.id} onRowClick={open} onRowHover={setHovered} />
      )}

      {creating && (
        <RecordEditor
          kind={kind}
          record={null}
          onClose={() => setCreating(false)}
          onSaved={(newId) => { setCreating(false); if (newId) navigate(k.href(newId)); }}
        />
      )}
    </CatalogLayout>
  );
}
