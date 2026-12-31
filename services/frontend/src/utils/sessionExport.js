import { ENTITY_KINDS, entityHref, parseEntityHref } from '../components/entity/entityRegistry';
import { fetchEntity } from '../components/entity/entityCache';
import { natureLabels, SPELL_COMPLEXITIES, formatDuration as formatSpellDuration } from '../constants/spellbook';
import { EQUIPMENT_TYPES, weaponSkillLabel } from '../constants/equipment';
import { ARCHETYPES } from '../constants/characterSheet';
import { raceLabel } from './characterRace';
import { eventDateRangeLabel } from './chronologyEvent';
import { downloadBlob, downloadJsonFile } from './downloadJson';
import { formatDate, groupRecords, LINK_FIELDS } from './sessionRecords';

// Експорт «Попередніх сесій» у Markdown або JSON. Усе рахується в браузері,
// тож у файл потрапляє лише те, що бачить сам користувач.

const TEXT_FIELDS = ['content', ...LINK_FIELDS.map((f) => f.key)];
// Нотатки майстра не виносимо у файл, яким можуть поділитися з гравцями.
const PRIVATE_KEYS = ['private_notes'];
// Службові вкладення запису (календар із місяцями в події).
const SERVICE_KEYS = ['calendar', 'months'];

const parseHtml = (html) => new DOMParser().parseFromString(html || '', 'text/html').body;
const absolute = (href) => (href.startsWith('/') ? `${window.location.origin}${href}` : href);

function nodeToMarkdown(node) {
  if (node.nodeType === 3) return node.textContent.replace(/([\\`*_[\]])/g, '\\$1');
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();
  if (tag === 'br') return '\n';
  if (node.getAttribute('data-type') === 'dice-roll') return node.getAttribute('data-formula') || node.textContent;
  const inner = [...node.childNodes].map(nodeToMarkdown).join('');
  if (tag === 'strong' || tag === 'b') return inner.trim() ? `**${inner}**` : inner;
  if (tag === 'em' || tag === 'i') return inner.trim() ? `*${inner}*` : inner;
  if (tag === 'a') {
    const href = node.getAttribute('href');
    return href ? `[${inner || href}](${absolute(href)})` : inner;
  }
  if (tag === 'p' || tag === 'div') return `${inner}\n\n`;
  return inner;
}

export const htmlToMarkdown = (html) => [...parseHtml(html).childNodes]
  .map(nodeToMarkdown).join('').replace(/\n{3,}/g, '\n\n').trim();

// Прямі згадки з текстових полів записів, без дублів.
function collectMentions(records) {
  const found = new Map();
  for (const record of records) {
    for (const field of TEXT_FIELDS) {
      for (const a of parseHtml(record[field]).querySelectorAll('a[href]')) {
        const kind = a.getAttribute('data-kind');
        const id = a.getAttribute('data-id');
        const parsed = a.getAttribute('data-type') === 'entity-link' && ENTITY_KINDS[kind] && id
          ? { kind, id, form: a.getAttribute('data-form') || null }
          : parseEntityHref(a.getAttribute('href'));
        if (!parsed) continue;
        const key = `${parsed.kind}:${parsed.id}:${parsed.form ?? ''}`;
        if (!found.has(key)) found.set(key, { ...parsed, label: a.textContent || '' });
      }
    }
  }
  return [...found.values()];
}

const withoutKeys = (data, keys) => Object.fromEntries(Object.entries(data).filter(([k]) => !keys.includes(k)));

async function loadMention({ kind, id, form, label }) {
  const def = ENTITY_KINDS[kind];
  const base = { kind, kind_label: def.label, id, form, name: label || def.label, url: absolute(entityHref(kind, id, form)) };
  try {
    const raw = await fetchEntity(kind, id);
    const data = form && def.withForm ? def.withForm(raw, form) : raw;
    const name = data.form_label ? `${data.name} — ${data.form_label}` : data.name;
    return { ...base, name: name || base.name, available: true, data };
  } catch {
    return { ...base, available: false };
  }
}

// Основні поля запису для Markdown: [підпис, значення] + описи.
function describe(kind, data) {
  switch (kind) {
    case 'spell':
      return {
        facts: [
          ['Природа', natureLabels(data.nature)],
          ['Складність', SPELL_COMPLEXITIES[data.complexity]?.label],
          ['Енергія', data.energy_cost],
          ['Дії', data.action_time && `${data.action_time}/3`],
          ['Тривалість', formatSpellDuration(data.duration_value, data.duration_unit)],
          ['Дальність', data.range_desc],
        ],
        texts: [['Опис', data.narrative_desc], ['Механіка', data.mechanical_desc]],
      };
    case 'equipment':
    case 'artifact':
      return {
        facts: [
          ['Тип', EQUIPMENT_TYPES[data.type]?.label],
          ['Шкода', data.damage_die],
          ['Навичка', data.skill && weaponSkillLabel(data.skill)],
          ['Захист', data.defense_value],
          ['Ціна', data.price],
        ],
        texts: [['Опис', data.description]],
      };
    case 'ability':
      return {
        facts: [['Маневр', data.is_maneuver ? 'так' : null]],
        texts: [['Опис', data.narrative_desc], ['Механіка', data.mechanical_desc]],
      };
    case 'npc':
    case 'creature':
      return {
        facts: [['Вік', data.age], ['Стать', data.gender]],
        texts: [['Опис', data.description], ['Мотивація', data.motivation], ['Передісторія', data.backstory ?? data.history]],
      };
    case 'character':
      return {
        facts: [['Архетип', ARCHETYPES[data.archetype]?.label], ['Раса', raceLabel(data)], ['Гравець', data.owner_username]],
        texts: [],
      };
    case 'location':
    case 'region':
      return {
        facts: [['Типи', data.types?.join(', ')], ['Входить до', data.parents?.map((p) => p.name).join(', ')]],
        texts: [['Опис', data.version?.description]],
      };
    case 'event':
      return {
        facts: [
          ['Календар', data.calendar?.name],
          ['Дата', eventDateRangeLabel(data, data.months, data.calendar?.current_era_name, data.calendar?.previous_era_name)],
          ['Місце', data.place],
        ],
        texts: [['Опис', data.description]],
      };
    default:
      return { facts: [], texts: [['Опис', data.description]] };
  }
}

function recordMarkdown(record, level) {
  const parts = [`${'#'.repeat(level)} ${record.title}`];
  if (record.session_date) parts.push(`*${formatDate(record.session_date)}*`);
  const content = htmlToMarkdown(record.content);
  if (content) parts.push(content);
  for (const field of LINK_FIELDS) {
    const text = htmlToMarkdown(record[field.key]);
    if (text) parts.push(`**${field.label}**`, text);
  }
  return parts.join('\n\n');
}

function mentionMarkdown(m) {
  const parts = [`### ${m.name}`, `*${m.kind_label}* · [відкрити](${m.url})`];
  if (!m.available) return [...parts, 'Запис недоступний.'].join('\n\n');
  const { facts, texts } = describe(m.kind, m.data);
  const lines = facts.filter(([, v]) => v != null && v !== '').map(([k, v]) => `- ${k}: ${v}`);
  if (lines.length) parts.push(lines.join('\n'));
  for (const [label, html] of texts) {
    const text = htmlToMarkdown(html);
    if (text) parts.push(`**${label}**`, text);
  }
  return parts.join('\n\n');
}

function buildMarkdown(title, { groups, loose }, linked) {
  const parts = [`# ${title}`];
  for (const { arc, sessions } of groups) {
    parts.push(recordMarkdown(arc, 2), ...sessions.map((s) => recordMarkdown(s, 3)));
  }
  if (loose.length) {
    if (groups.length) parts.push('## Сесії без арки');
    parts.push(...loose.map((s) => recordMarkdown(s, groups.length ? 3 : 2)));
  }
  if (linked?.length) parts.push('## Згадані записи', ...linked.map(mentionMarkdown));
  return `${parts.join('\n\n')}\n`;
}

const slug = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'export';

const jsonRecord = ({ kind, title, session_date, ...record }) => ({
  kind: kind || 'session',
  title,
  ...(session_date ? { session_date: String(session_date).slice(0, 10) } : {}),
  ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, record[f] ?? null])),
});

// target: null — усі записи; арка — вона з її сесіями; сесія — лише вона.
export async function exportSessions({ records, target, format, extended }) {
  let scope;
  if (!target) scope = records;
  else if (target.kind === 'arc') scope = records.filter((r) => r.id === target.id || r.arc_id === target.id);
  else scope = records.filter((r) => r.id === target.id);

  // Одна сесія зі своєю аркою не тягне: без арки в scope вона йде в loose.
  const grouped = groupRecords(scope);
  const linked = extended ? await Promise.all(collectMentions(scope).map(loadMention)) : null;
  const title = 'Попередні сесії';
  const filename = slug(target ? target.title : title);

  if (format === 'json') {
    downloadJsonFile({
      title,
      arcs: grouped.groups.map(({ arc, sessions }) => ({ ...jsonRecord(arc), sessions: sessions.map(jsonRecord) })),
      sessions: grouped.loose.map(jsonRecord),
      ...(linked ? {
        linked: linked.map(({ data, ...m }) => (data
          ? { ...m, data: withoutKeys(data, [...PRIVATE_KEYS, ...SERVICE_KEYS]) }
          : m)),
      } : {}),
    }, `${filename}.json`);
    return;
  }
  downloadBlob(
    new Blob([buildMarkdown(title, grouped, linked)], { type: 'text/markdown;charset=utf-8' }),
    `${filename}.md`,
  );
}
