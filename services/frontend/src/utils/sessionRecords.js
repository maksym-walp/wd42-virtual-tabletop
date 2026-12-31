// Спільне для панелі «Попередні сесії» та її експорту: поля, дати, порядок.

// session_date приходить як ISO-рядок (DATE → UTC-північ); показуємо лише день.
export const formatDate = (value) => {
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return y && m && d ? `${d}.${m}.${y}` : String(value);
};

export const LINK_FIELDS = [
  { key: 'visited_locations', label: 'Відвідані локації', hint: 'Посилання на локації — кнопка «Запис» або @' },
  { key: 'related_events', label: 'Пов’язані події', hint: 'Події хронології — кнопка «Запис» або @' },
  { key: 'npcs', label: 'НІПи', hint: 'Персонажі майстра — кнопка «Запис» або @' },
];

// Арки впорядковуються за найранішою датою своїх сесій (без сесій — за часом створення);
// сесії без арки йдуть окремо в кінці.
const byDate = (a, b) => {
  if (!a.session_date !== !b.session_date) return a.session_date ? -1 : 1;
  return String(a.session_date ?? '').localeCompare(String(b.session_date ?? ''))
    || String(a.created_at).localeCompare(String(b.created_at));
};

export function groupRecords(records) {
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
