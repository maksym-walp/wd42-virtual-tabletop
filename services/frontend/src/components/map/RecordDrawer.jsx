import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { X, Share2, Check, Pencil, Clock, ExternalLink, MapPin, Hexagon } from 'lucide-react';
import { locationsApi, regionsApi } from '../../api/maps';
import { resolveRecordVersion } from '../../constants/maps';
import { useAuth } from '../../context/AuthContext';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Lightbox from '../ui/Lightbox';
import SmartTextReader from '../SmartTextReader';
import CanonBadge from '../CanonBadge';
import RecordEditor from './RecordEditor';
import RecordParents from './RecordParents';
import RecordRelationsSection from './RecordRelationsSection';
import { recordHref } from './recordLinks';

const API = { location: locationsApi, region: regionsApi };
const LABEL = { location: 'Локація', region: 'Регіон' };

// Side panel (right rail on desktop, bottom sheet on mobile) showing a lore
// record opened from the map — a location (via its pin) or a region (via its
// contour). gm_note comes from the server only for the record's owner/admin,
// who may also edit the record here. `mapActions` are the map-side controls
// (edit pin / region placement, contour…) the page passes for the map owner.
// `year` is the map's current in-fiction year — it selects the version shown.
export default function RecordDrawer({ kind = 'location', recordId, year, knownTypes, mapActions, onRecordUpdated, onClose }) {
  const { user } = useAuth();
  const api = API[kind];
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [lightbox, setLightbox] = useState(false);

  const load = () => api.get(recordId)
    .then((r) => { setRecord(r); return r; })
    .catch(() => { setError('Не вдалось завантажити запис'); return null; });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setRecord(null);
    setEditing(false);
    api.get(recordId)
      .then((r) => { if (alive) setRecord(r); })
      .catch(() => { if (alive) setError('Не вдалось завантажити запис'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [kind, recordId]); // eslint-disable-line react-hooks/exhaustive-deps

  const version = useMemo(() => resolveRecordVersion(record?.versions, year), [record, year]);
  const datedCount = (record?.versions || []).filter((v) => v.start_year != null).length;
  const displayName = version?.name || record?.name || LABEL[kind];
  const displayTypes = (version && version.types != null) ? version.types : (record?.types || []);
  const canEditRecord = Boolean(record) && (record.is_owner || user?.role === 'admin');
  const Icon = kind === 'region' ? Hexagon : MapPin;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — no-op */ }
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={displayName}
      className="fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] flex-col overflow-y-auto rounded-t-2xl border-t border-border bg-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-96 sm:rounded-none sm:border-l sm:border-t-0"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="m-0 font-display text-xl text-text">
          {loading ? 'Завантаження…' : displayName}
        </h2>
        <div className="flex shrink-0 items-center gap-1">
          <Link to={recordHref(kind, recordId)} aria-label="Відкрити сторінку" title="Відкрити сторінку" className="rounded-full p-2 text-text-dim hover:bg-surface-hover hover:text-accent">
            <ExternalLink size={18} />
          </Link>
          <button onClick={copyLink} aria-label="Скопіювати посилання" title="Скопіювати посилання" className="rounded-full p-2 text-text-dim hover:bg-surface-hover hover:text-accent">
            {copied ? <Check size={18} /> : <Share2 size={18} />}
          </button>
          <button onClick={onClose} aria-label="Закрити" className="rounded-full p-2 text-text-dim hover:bg-surface-hover">
            <X size={18} />
          </button>
        </div>
      </div>

      {error && <p className="mb-2 text-sm text-danger">{error}</p>}

      {record && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="inline-flex items-center gap-1.5 border border-border text-text-muted">
              <Icon size={13} />
              {displayTypes.length ? displayTypes.join(' · ') : LABEL[kind]}
            </Badge>
            {record.is_canonical && <CanonBadge />}
            {year != null && datedCount > 0 && (
              <span className="inline-flex items-center gap-1 text-xs text-text-dim">
                <Clock size={12} /> Стан на {year} р.
              </span>
            )}
          </div>

          <RecordParents parents={record.parents} />

          {version?.image_url && (
            <button type="button" onClick={() => setLightbox(true)} className="block w-full">
              <img src={version.image_url} alt="" loading="lazy" className="h-48 w-full rounded-lg border border-border object-cover" />
            </button>
          )}

          {version?.description && (
            <SmartTextReader text={version.description} className="text-sm leading-relaxed text-text" />
          )}

          {version?.gm_note && (
            <div className="rounded-lg border border-gold/50 bg-gold/10 p-3">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gold">Нотатка майстра</p>
              <SmartTextReader text={version.gm_note} className="text-sm leading-relaxed text-text" />
            </div>
          )}

          {!version?.description && !version?.image_url && !version?.gm_note && (
            <p className="text-sm text-text-dim">Опис відсутній.</p>
          )}

          {kind === 'region' && (record.members || []).length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Містить</p>
              <ul className="flex flex-wrap gap-1.5">
                {record.members.map((m) => (
                  <li key={m.membership_id}>
                    <Link to={recordHref(m.kind, m.id)} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-sm text-accent hover:bg-surface-hover">
                      {m.kind === 'region' ? <Hexagon size={12} /> : <MapPin size={12} />} {m.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <RecordRelationsSection kind={kind} recordId={record.id} compact />

          {(canEditRecord || mapActions) && (
            <div className="mt-1 flex flex-wrap gap-2 border-t border-border pt-3">
              {canEditRecord && (
                <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                  <Pencil size={14} /> {kind === 'region' ? 'Редагувати регіон' : 'Редагувати локацію'}
                </Button>
              )}
              {mapActions}
            </div>
          )}
        </div>
      )}

      {lightbox && version?.image_url && (
        <Lightbox images={[version.image_url]} index={0} onClose={() => setLightbox(false)} />
      )}

      {editing && (
        <RecordEditor
          kind={kind}
          record={record}
          knownTypes={knownTypes}
          onClose={() => setEditing(false)}
          onSaved={async (savedId) => {
            setEditing(false);
            if (!savedId) { onRecordUpdated?.(null); onClose(); return; }
            const fresh = await load();
            onRecordUpdated?.(fresh);
          }}
        />
      )}
    </div>
  );
}
