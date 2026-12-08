import { useEffect, useState } from 'react';
import { Trash2, Plus, ChevronDown, ChevronRight } from 'lucide-react';
import campaignApi from '../../api/campaigns';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Field, { inputClass } from '../ui/Field';
import Sheet from '../ui/Sheet';
import SmartTextarea from '../ui/SmartTextarea';
import SmartTextReader from '../SmartTextReader';

// ================================================================
// Попередні сесії: записи майстра про минулі сесії. Живуть під календарем
// на Столі; version змінюється на real-time подію 'sessions' — тоді список
// перезапитується. Локації, події й НІПи — ті самі rich-text поля, що й опис:
// у них вставляються посилання-чипи на записи сайту.
// ================================================================

// session_date приходить як ISO-рядок (DATE → UTC-північ); показуємо лише день.
const formatDate = (value) => {
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : String(value);
};

const LINK_FIELDS = [
  { key: 'visited_locations', label: 'Відвідані локації', hint: 'Посилання на локації — кнопка «Запис» або @' },
  { key: 'related_events', label: 'Пов’язані події', hint: 'Події хронології — кнопка «Запис» або @' },
  { key: 'npcs', label: 'НІПи', hint: 'Персонажі майстра — кнопка «Запис» або @' },
];

// Арки впорядковуються за найранішою датою своїх сесій (без сесій — за часом створення);
// сесії без арки йдуть окремо в кінці, як і раніше.
const byDate = (a, b) => {
  if (!a.session_date !== !b.session_date) return a.session_date ? -1 : 1;
  return String(a.session_date ?? '').localeCompare(String(b.session_date ?? ''))
    || String(a.created_at).localeCompare(String(b.created_at));
};

function groupRecords(records) {
  const arcs = records.filter((r) => r.kind === 'arc');
  const arcIds = new Set(arcs.map((a) => a.id));
  const sessions = records.filter((r) => r.kind !== 'arc').sort(byDate);
  const firstDate = (arc) => sessions.find((s) => s.arc_id === arc.id)?.session_date ?? null;
  const groups = arcs
    .map((arc) => ({ arc, sessions: sessions.filter((s) => s.arc_id === arc.id) }))
    .sort((a, b) => byDate(
      { session_date: firstDate(a.arc), created_at: a.arc.created_at },
      { session_date: firstDate(b.arc), created_at: b.arc.created_at },
    ));
  const loose = sessions.filter((s) => !s.arc_id || !arcIds.has(s.arc_id));
  return { groups, loose };
}

export default function SessionsPanel({ campaignId, isGm, version }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sheetSession, setSheetSession] = useState(null); // null=closed, {}=нова, {...}=перегляд/редагування
  const [openArcs, setOpenArcs] = useState({}); // id → true/false; якщо не задано — розгорнута лише остання арка

  useEffect(() => {
    let alive = true;
    campaignApi.listSessions(campaignId)
      .then((rows) => { if (alive) setSessions(rows); })
      .catch(() => { if (alive) setError('Не вдалось завантажити сесії'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [campaignId, version]);

  const refresh = () => campaignApi.listSessions(campaignId).then(setSessions);

  const handleDeleted = (sessionId) => {
    setSheetSession(null);
    // Сесії видаленої арки лишаються — просто без арки.
    setSessions((prev) => prev
      .filter((s) => s.id !== sessionId)
      .map((s) => (s.arc_id === sessionId ? { ...s, arc_id: null } : s)));
  };

  const { groups, loose } = groupRecords(sessions);
  const lastArcId = groups.length ? groups[groups.length - 1].arc.id : null;
  const isOpen = (id) => openArcs[id] ?? id === lastArcId;
  const toggleArc = (id) => setOpenArcs((prev) => ({ ...prev, [id]: !isOpen(id) }));
  const arcs = groups.map((g) => g.arc);

  const sessionButton = (s) => (
    <button
      type="button"
      onClick={() => setSheetSession(s)}
      className="w-full rounded-lg border border-border px-3 py-2 text-left hover:border-accent/50"
    >
      <p className="truncate text-sm text-text">{s.title}</p>
      {s.session_date && <p className="text-xs text-text-dim">{formatDate(s.session_date)}</p>}
    </button>
  );

  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="m-0 font-display text-base text-text">Попередні сесії</h3>
        {isGm && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSheetSession({ kind: 'arc' })}
              className="rounded px-1.5 py-0.5 text-xs text-text-dim hover:text-accent"
            >
              + Арка
            </button>
            <button
              type="button"
              onClick={() => setSheetSession({})}
              aria-label="Додати сесію"
              className="p-1 text-text-dim hover:text-accent"
            >
              <Plus size={16} />
            </button>
          </div>
        )}
      </div>

      {error && <p className="mb-2 text-xs text-danger">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Завантаження...</p>
      ) : sessions.length === 0 ? (
        <p className="text-sm text-text-dim">
          {isGm ? 'Додайте запис про минулу сесію.' : 'Майстер ще не додав записів про сесії.'}
        </p>
      ) : (
        <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
          {groups.map(({ arc, sessions: arcSessions }) => (
            <li key={arc.id}>
              <div className="flex items-center rounded-lg border border-border hover:border-accent/50">
                <button
                  type="button"
                  onClick={() => toggleArc(arc.id)}
                  aria-expanded={isOpen(arc.id)}
                  aria-label={isOpen(arc.id) ? 'Згорнути арку' : 'Розгорнути арку'}
                  className="p-2 text-text-dim hover:text-accent"
                >
                  {isOpen(arc.id) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>
                <button
                  type="button"
                  onClick={() => setSheetSession(arc)}
                  className="min-w-0 flex-1 py-2 pr-3 text-left"
                >
                  <p className="truncate text-sm font-semibold text-text">{arc.title}</p>
                  <p className="text-xs text-text-dim">{arcSessions.length} сес.</p>
                </button>
              </div>
              {isOpen(arc.id) && (
                <ul className="mt-2 ml-3 flex flex-col gap-2 border-l border-border pl-3">
                  {arcSessions.length === 0 && <li className="text-xs text-text-dim">У цій арці ще немає сесій.</li>}
                  {arcSessions.map((s) => <li key={s.id}>{sessionButton(s)}</li>)}
                </ul>
              )}
            </li>
          ))}
          {loose.map((s) => <li key={s.id}>{sessionButton(s)}</li>)}
        </ul>
      )}

      <SessionSheet
        session={sheetSession}
        isGm={isGm}
        campaignId={campaignId}
        arcs={arcs}
        onClose={() => setSheetSession(null)}
        onSaved={() => { setSheetSession(null); refresh(); }}
        onDeleted={handleDeleted}
      />
    </Card>
  );
}

function SessionSheet({ session, isGm, campaignId, arcs, onClose, onSaved, onDeleted }) {
  const isNew = !!session && !session.id;
  const isArc = session?.kind === 'arc';
  const [arcId, setArcId] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [date, setDate] = useState('');
  const [links, setLinks] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!session) return;
    setTitle(session.title ?? '');
    setContent(session.content ?? '');
    setDate(session.session_date ? String(session.session_date).slice(0, 10) : '');
    setArcId(session.arc_id ?? '');
    setLinks(Object.fromEntries(LINK_FIELDS.map((f) => [f.key, session[f.key] ?? ''])));
    setError('');
  }, [session]);

  if (!session) return null;

  const handleSave = async () => {
    if (!title.trim()) { setError('Вкажіть назву'); return; }
    setSaving(true);
    setError('');
    try {
      const payload = {
        title: title.trim(), content, ...links,
        ...(isArc ? { kind: 'arc' } : { session_date: date || null, arc_id: arcId || null }),
      };
      if (isNew) await campaignApi.addSession(campaignId, payload);
      else await campaignApi.updateSession(campaignId, session.id, payload);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при збереженні');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(isArc
      ? `Видалити арку "${session.title}"? Її сесії залишаться без арки.`
      : `Видалити запис "${session.title}"?`)) return;
    try {
      await campaignApi.removeSession(campaignId, session.id);
      onDeleted(session.id);
    } catch {
      setError('Не вдалось видалити запис');
    }
  };

  return (
    <Sheet open onClose={onClose} title={isNew ? (isArc ? 'Нова арка' : 'Нова сесія') : (isGm ? (isArc ? 'Редагувати арку' : 'Редагувати сесію') : session.title)}>
      {isGm ? (
        <div className="flex flex-col gap-4">
          <Field label="Назва">
            <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </Field>
          {!isArc && (
            <Field label="Дата сесії (необовʼязково)">
              <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          )}
          {!isArc && arcs.length > 0 && (
            <Field label="Арка (необовʼязково)">
              <select className={inputClass} value={arcId} onChange={(e) => setArcId(e.target.value)}>
                <option value="">Без арки</option>
                {arcs.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
            </Field>
          )}
          <SmartTextarea label="Опис / нотатки" rows={6} value={content} onChange={(e) => setContent(e.target.value)} />
          {LINK_FIELDS.map((f) => (
            <SmartTextarea key={f.key} label={f.label} hint={f.hint} rows={2} value={links[f.key] ?? ''}
              onChange={(e) => setLinks((prev) => ({ ...prev, [f.key]: e.target.value }))} />
          ))}
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            {!isNew && (
              <Button variant="danger" size="sm" onClick={handleDelete}>
                <Trash2 size={14} /> Видалити
              </Button>
            )}
            <Button onClick={handleSave} disabled={saving} className="ml-auto">
              {saving ? 'Збереження...' : 'Зберегти'}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          {!isArc && session.session_date && <p className="mb-2 text-xs text-text-dim">{formatDate(session.session_date)}</p>}
          {session.content ? (
            <SmartTextReader text={session.content} className="text-sm text-text" />
          ) : (
            <p className="text-sm text-text-dim">Без опису.</p>
          )}
          {LINK_FIELDS.filter((f) => session[f.key]).map((f) => (
            <div key={f.key} className="mt-4">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-dim">{f.label}</p>
              <SmartTextReader text={session[f.key]} className="text-sm text-text" />
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
