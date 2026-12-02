import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Trash2 } from 'lucide-react';
import { locationsApi, regionsApi } from '../../api/maps';
import { inputClass } from '../ui/Field';
import Button from '../ui/Button';
import RecordPicker from './RecordPicker';
import { RECORD_KIND_LABEL, recordHref } from './recordLinks';

const API = { location: locationsApi, region: regionsApi };

// "Повʼязані" on a location / region: directed links "target is <label> for
// this record" (Арден — «столиця» on the Kingdom page), the target being
// another location or region. Outgoing links are editable by the record's
// writer; incoming ones (other records pointing here) are read-only.
// `compact` (drawer): read-only list, no editing.
export default function RecordRelationsSection({ kind, recordId, canEdit = false, compact = false }) {
  const api = API[kind];
  const [data, setData] = useState({ outgoing: [], incoming: [] });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const reload = () => api.listRelations(recordId).then(setData).catch(() => setData({ outgoing: [], incoming: [] }));
  useEffect(() => { reload(); }, [kind, recordId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (action) => {
    setError('');
    try {
      await action();
      await reload();
      return true;
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося зберегти');
      return false;
    }
  };

  const { outgoing, incoming } = data;
  if (!outgoing.length && !incoming.length && (!canEdit || compact)) return null;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Повʼязані</p>
      {outgoing.length === 0 && !adding && <p className="text-sm text-text-dim">Звʼязків не вказано</p>}
      <ul className="flex flex-col gap-1.5">
        {outgoing.map((r) => (
          <RelationRow
            key={r.id}
            relation={r}
            canEdit={canEdit && !compact}
            onSave={(patch) => run(() => api.updateRelation(recordId, r.id, patch))}
            onRemove={() => run(() => api.removeRelation(recordId, r.id))}
          />
        ))}
      </ul>

      {canEdit && !compact && (adding ? (
        <AddRelationForm
          excludeId={recordId}
          taken={new Set(outgoing.map((r) => r.target_id))}
          onCancel={() => setAdding(false)}
          onSubmit={async (payload) => {
            if (await run(() => api.addRelation(recordId, payload))) setAdding(false);
          }}
        />
      ) : (
        <button type="button" className="self-start text-sm text-accent" onClick={() => setAdding(true)}>+ Додати звʼязок</button>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}

      {incoming.length > 0 && (
        <div className="mt-2">
          <span className="mb-1 block text-[0.7rem] font-semibold uppercase tracking-wide text-text-dim">Згадується у звʼязках</span>
          <ul className="flex flex-col gap-1">
            {incoming.map((r) => (
              <li key={r.id} className="text-sm text-text">
                <span className="text-text-dim">для </span>
                <Link to={recordHref(r.source_type, r.source.id)} className="text-accent hover:underline">{r.source.name}</Link>
                <span className="text-text-dim"> — </span>{r.label}
                {r.note && <span className="text-text-dim"> ({r.note})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function RelationRow({ relation: r, canEdit, onSave, onRemove }) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(r.label);
  const [note, setNote] = useState(r.note || '');

  const save = async (e) => {
    e.preventDefault();
    if (!label.trim()) return;
    if (await onSave({ label: label.trim(), note: note.trim() || null })) setEditing(false);
  };

  if (editing) {
    return (
      <li className="rounded-md border border-border bg-bg p-3">
        <form onSubmit={save} className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-text">{r.target?.name}</span>
          <input className={inputClass} value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder="Чим є для цього запису (столиця, межує з…)" required />
          <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Нотатка (необовʼязково)" />
          <div className="flex gap-2">
            <Button type="submit" size="sm">Зберегти</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Скасувати</Button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-bg px-3 py-2">
      <div className="min-w-0 flex-1 text-sm">
        <Link to={recordHref(r.target_type, r.target_id)} className="text-accent hover:underline">{r.target?.name}</Link>
        <span className="ml-1.5 rounded border border-border px-1 py-0.5 text-[0.65rem] text-text-dim">{RECORD_KIND_LABEL[r.target_type]}</span>
        <span className="text-text-dim"> — </span>{r.label}
        {r.note && <span className="text-text-dim"> ({r.note})</span>}
      </div>
      {canEdit && (
        <>
          <button type="button" onClick={() => setEditing(true)} className="p-1 text-text-dim hover:text-accent" aria-label="Редагувати звʼязок"><Pencil size={14} /></button>
          <button type="button" onClick={onRemove} className="p-1 text-text-dim hover:text-danger" aria-label="Видалити звʼязок"><Trash2 size={14} /></button>
        </>
      )}
    </li>
  );
}

function AddRelationForm({ excludeId, taken, onSubmit, onCancel }) {
  const [targetType, setTargetType] = useState('location');
  const [targetId, setTargetId] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');

  const tabClass = (active) => `flex-1 rounded-lg border px-3 py-1 text-sm font-semibold ${
    active ? 'border-gold/60 bg-gold/10 text-gold' : 'border-border text-text-dim'
  }`;

  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border bg-bg p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!targetId || !label.trim()) return;
        onSubmit({ targetType, targetId, label: label.trim(), note: note.trim() || null });
      }}
    >
      <div className="flex gap-2">
        <button type="button" className={tabClass(targetType === 'location')} onClick={() => { setTargetType('location'); setTargetId(''); }}>Локація</button>
        <button type="button" className={tabClass(targetType === 'region')} onClick={() => { setTargetType('region'); setTargetId(''); }}>Регіон</button>
      </div>
      <RecordPicker kind={targetType} value={targetId} onChange={setTargetId} excludeIds={[excludeId, ...taken]} />
      <input className={inputClass} value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder="Чим є для цього запису (столиця, межує з…)" required />
      <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Нотатка (необовʼязково)" />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!targetId || !label.trim()}>Додати</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Скасувати</Button>
      </div>
    </form>
  );
}
