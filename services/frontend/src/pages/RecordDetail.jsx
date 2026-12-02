import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Clock, Pencil, MapPin, Hexagon, Map as MapIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { locationsApi, regionsApi } from '../api/maps';
import { resolveRecordVersion } from '../constants/maps';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import SmartTextReader from '../components/SmartTextReader';
import ChangeOwnerControl from '../components/ChangeOwnerControl';
import ShareButton from '../components/ShareButton';
import ExportRecordButton from '../components/ExportRecordButton';
import CanonBadge from '../components/CanonBadge';
import CanonicalSwitch from '../components/CanonicalSwitch';
import RecordEditor from '../components/map/RecordEditor';
import RecordParents from '../components/map/RecordParents';
import RecordRelationsSection from '../components/map/RecordRelationsSection';
import RegionMembersSection from '../components/map/RegionMembersSection';

const KIND = {
  location: { api: locationsApi, label: 'Локація', back: '/maps/locations', backLabel: 'Локації', Icon: MapPin, path: 'locations', mapParam: 'location' },
  region: { api: regionsApi, label: 'Регіон', back: '/maps/regions', backLabel: 'Регіони', Icon: Hexagon, path: 'regions', mapParam: 'region' },
};

// Standalone page of a lore record (`kind` 'location' | 'region') — what an
// entity link, a chronology event or a collection opens. Shows the chosen
// chronological version (base by default), the regions it belongs to, a
// region's nested records, related records and the maps it is placed on.
export default function RecordDetail({ kind = 'location' }) {
  const k = KIND[kind];
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const canCanon = isAdmin || user?.role === 'game_master';

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [versionId, setVersionId] = useState(null);

  const load = () => k.api.get(id)
    .then((r) => { setRecord(r); return r; })
    .catch(() => setError('Не вдалось завантажити запис — можливо, він недоступний вам'));

  useEffect(() => {
    setLoading(true);
    setError('');
    setRecord(null);
    setVersionId(null);
    load().finally(() => setLoading(false));
  }, [kind, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;

  const canEdit = Boolean(record) && (record.is_owner || isAdmin);
  const versions = record?.versions || [];
  const version = (versionId && versions.find((v) => v.id === versionId)) || resolveRecordVersion(versions, null);
  const displayName = version?.name || record?.name || k.label;
  const displayTypes = (version && version.types != null) ? version.types : (record?.types || []);
  const dated = versions.filter((v) => v.start_year != null).sort((a, b) => a.start_year - b.start_year);

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <Link to={k.back} className="mb-4 inline-flex items-center gap-1.5 text-sm text-text-dim">
        <ArrowLeft size={15} /> {k.backLabel}
      </Link>

      {error && <p className="text-sm text-danger">{error}</p>}

      {record && (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          {version?.image_url && (
            <img src={version.image_url} alt="" loading="lazy" className="h-56 w-full object-cover" />
          )}
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl text-text">{displayName}</h1>
              {canEdit && <ExportRecordButton url={`/api/maps/${k.path}/export?id=${id}`} filename={`${kind}_${id}.json`} />}
              <ShareButton />
              <Badge className="inline-flex items-center gap-1.5 border border-border text-text-muted">
                <k.Icon size={13} />
                {displayTypes.length ? displayTypes.join(' · ') : k.label}
              </Badge>
              {record.is_canonical && <CanonBadge />}
              {!record.is_public && <span className="text-xs text-text-dim">приватний</span>}
            </div>

            <RecordParents parents={record.parents} />

            {dated.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Clock size={13} className="text-text-dim" />
                {[resolveRecordVersion(versions, null), ...dated]
                  .filter((v, i, arr) => v && arr.indexOf(v) === i)
                  .map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVersionId(v.id)}
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${version?.id === v.id ? 'border-gold/60 bg-gold/10 text-gold' : 'border-border text-text-dim hover:text-text'}`}
                    >
                      {v.start_year == null ? 'Базова' : `${v.start_year}${v.end_year != null ? `–${v.end_year}` : '+'}`}
                    </button>
                  ))}
              </div>
            )}

            {version?.description ? (
              <SmartTextReader text={version.description} className="text-sm leading-relaxed text-text" />
            ) : (
              <p className="text-sm text-text-dim">Опис відсутній.</p>
            )}

            {version?.gm_note && (
              <div className="rounded-lg border border-gold/50 bg-gold/10 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gold">Нотатка майстра</p>
                <SmartTextReader text={version.gm_note} className="text-sm leading-relaxed text-text" />
              </div>
            )}

            {kind === 'region' && (
              <RegionMembersSection region={record} canEdit={canEdit} onChanged={load} />
            )}

            <RecordRelationsSection kind={kind} recordId={record.id} canEdit={canEdit} />

            {(record.maps || []).length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">На мапах</p>
                <div className="flex flex-wrap gap-1.5">
                  {[...new Map(record.maps.map((m) => [m.map_id, m])).values()].map((m) => (
                    <Link
                      key={m.map_id}
                      to={`/maps/${m.map_id}?${k.mapParam}=${record.id}`}
                      className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-sm text-accent hover:bg-surface-hover"
                    >
                      <MapIcon size={12} /> {m.map_name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {(canEdit || isAdmin) && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {canEdit && (
                  <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                    <Pencil size={14} /> Редагувати
                  </Button>
                )}
                {canEdit && canCanon && (
                  <CanonicalSwitch
                    className="ml-auto"
                    checked={!!record.is_canonical}
                    onChange={async (v) => {
                      const saved = await k.api.setCanonical(record.id, v);
                      setRecord((prev) => ({ ...prev, is_canonical: saved.is_canonical }));
                    }}
                  />
                )}
                {isAdmin && (
                  <div className="w-full">
                    <ChangeOwnerControl onSubmit={async (u) => { await k.api.setOwner(id, u); await load(); }} />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {editing && (
        <RecordEditor
          kind={kind}
          record={record}
          onClose={() => setEditing(false)}
          onSaved={async (savedId) => {
            setEditing(false);
            if (!savedId) { navigate(k.back); return; }
            await load();
          }}
        />
      )}
    </div>
  );
}
