import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import compendiumApi from '../api/compendium';
import chronologyApi from '../api/chronology';
import Tooltip from '../components/ui/Tooltip';
import { equivalentDatesText } from '../utils/chronologySync';
import { makeTimeline } from '../utils/chronologyEras';
import { totalDaysSinceEpoch } from '../utils/chronologyMath';
import { ATTRIBUTE_LABELS, GENDER_OPTIONS } from '../constants/compendium';
import { STAT_BLOCK_KINDS } from '../constants/statBlocks';
import { dieFormula } from '../constants/dice';
import { recordView, removeView } from '../utils/recentlyViewed';
import { ageOnCalendarDate } from '../utils/chronologyMath';
import Button from '../components/ui/Button';
import ChangeOwnerControl from '../components/ChangeOwnerControl';
import RollButton from '../components/RollButton';
import SmartTextReader from '../components/SmartTextReader';
import { useAuth } from '../context/AuthContext';
import ShareButton from '../components/ShareButton';
import ExportRecordButton from '../components/ExportRecordButton';
import CroppedImage from '../components/ui/CroppedImage';
import NpcFactionsSection from '../components/npcs/NpcFactionsSection';
import NpcRelationshipsSection from '../components/npcs/NpcRelationshipsSection';
import NpcEventsSection from '../components/npcs/NpcEventsSection';

const ATTRIBUTE_KEYS = Object.keys(ATTRIBUTE_LABELS);

// Shared by НІПи (/npcs/:id) and Бестіарій (/bestiary/:id). NPCs additionally
// carry a biography (birth/death), private notes, and the faction /
// relationship / event blocks, which live in their own components.
export default function StatBlockView({ kind: kindKey }) {
  const kind = STAT_BLOCK_KINDS[kindKey];
  const isNpc = kindKey === 'npc';
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [entry, setEntry] = useState(null);
  const [species, setSpecies] = useState(null);
  const [subspecies, setSubspecies] = useState(null);
  const [race, setRace] = useState(null);
  const [people, setPeople] = useState(null);
  // Календарі дат народження/смерті та їхні місяці, за id календаря.
  const [calendars, setCalendars] = useState({});
  const [allCalendars, setAllCalendars] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [spells, setSpells] = useState([]);
  const [abilities, setAbilities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // Скидання: з одного НІПа на інший тепер переходять за посиланнями
    // звʼязків, і дані попереднього не мають просвічувати.
    setCalendars({});
    setSpecies(null); setSubspecies(null); setRace(null); setPeople(null);
    setEquipment([]); setSpells([]); setAbilities([]);
    kind.api.get(id)
      .then((e) => {
        if (cancelled) return;
        setEntry(e);
        recordView({ type: kindKey, id, name: e.name, href: `${kind.basePath}/${id}`, image_url: e.image_url, image_crop: e.image_crop });
        if (e.species_id) compendiumApi.getSpecies(e.species_id).then(setSpecies).catch(() => {});
        if (e.subspecies_id) compendiumApi.getSubspecies(e.subspecies_id).then(setSubspecies).catch(() => {});
        if (e.race_id) compendiumApi.getRace(e.race_id).then(setRace).catch(() => {});
        if (e.people_id) compendiumApi.getPeople(e.people_id).then(setPeople).catch(() => {});
        // Усі календарі — для підказки «яка це дата в інших календарях».
        if (e.birth_calendar_id || e.death_calendar_id) {
          chronologyApi.list().then((list) => { if (!cancelled) setAllCalendars(list); }).catch(() => {});
        }
        new Set([e.birth_calendar_id, e.death_calendar_id].filter(Boolean)).forEach((calendarId) => {
          Promise.all([chronologyApi.getOne(calendarId), chronologyApi.listMonths(calendarId)])
            .then(([calendar, months]) => {
              if (!cancelled) setCalendars((c) => ({ ...c, [calendarId]: { calendar, months } }));
            })
            .catch(() => {});
        });
        kind.api.listEquipment(id).then(setEquipment).catch(() => {});
        kind.api.listSpells(id).then(setSpells).catch(() => {});
        kind.api.listAbilities(id).then(setAbilities).catch(() => {});
      })
      .catch(() => { if (!cancelled) navigate(kind.basePath, { replace: true }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, kindKey]);

  // NPC health is rolled once and persisted (npcs.npcs.rolled_health)
  // — this is what campaigns pulls when cloning the NPC into a combat scene.
  // Creatures keep the old behaviour: the roll button next to their health
  // formula is a plain, ephemeral RollButton (see below), nothing stored.
  const handleRollHealth = async (total) => {
    try {
      const updated = await kind.api.updateHealth(id, total);
      setEntry(updated);
    } catch {
      // network/validation error — entry keeps showing its last known value
    }
  };

  const handleDelete = async () => {
    if (!confirm('Видалити цей запис?')) return;
    setDeleting(true);
    try {
      await kind.api.remove(id);
      removeView(kindKey, id);
      navigate(kind.basePath);
    } catch {
      setDeleting(false);
    }
  };

  const handleSetOwner = async (ownerUsername) => {
    setEntry(await kind.api.setOwner(id, ownerUsername));
  };

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;
  if (!entry) return null;

  const isAdmin = user?.role === 'admin';
  const canEdit = entry.is_owner || isAdmin;
  const birth = calendars[entry.birth_calendar_id];
  const death = calendars[entry.death_calendar_id];
  const isDead = Boolean(entry.death_calendar_id && entry.death_year != null);
  // Вік від дати народження рахується наживо — з поточною датою календаря
  // (default_year/month) живий персонаж «старішає»; для померлого — на дату
  // смерті (якщо вона в тому ж календарі). Збережений age — запасний варіант.
  const ageUntil = isDead
    ? (entry.death_calendar_id === entry.birth_calendar_id
      ? { year: entry.death_year, monthId: entry.death_month_id, day: entry.death_day }
      : null)
    : (birth && { year: birth.calendar.default_year, monthId: birth.calendar.default_month_id });
  const computedAge = birth && ageUntil
    ? ageOnCalendarDate(birth.months, { year: entry.birth_year, monthId: entry.birth_month_id, day: entry.birth_day }, ageUntil)
    : null;
  const age = computedAge ?? entry.age;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-24 sm:px-6 md:pb-8">
      <Link to={kind.basePath} className="mb-4 inline-flex items-center gap-1.5 text-sm text-text-dim">
        <ArrowLeft size={15} /> {kind.listTitle}
      </Link>

      {/* Макет як у заклинань: ліворуч — лор (зображення, назва, опис,
          біографія, зв'язки), праворуч — механіка (атрибути, здоров'я,
          навички, спорядження, заклинання, вміння). На мобільному — одна колонка. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-6">
        <div className="overflow-hidden rounded-lg border border-border bg-surface lg:sticky lg:top-4 lg:self-start">
          {entry.image_url && (
            <div className={`${isNpc ? 'aspect-[3/4]' : 'aspect-[16/9]'} w-full overflow-hidden bg-bg`}>
              <CroppedImage src={entry.image_url} crop={entry.image_crop} alt={entry.name} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface-hover px-4 py-2.5">
            <span className="rounded border border-border px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-text-dim">
              {kind.label}
            </span>
            {isDead && (
              <span className="rounded border border-danger/40 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-danger">
                Помер(ла)
              </span>
            )}
            {species && <Link to={`/compendium/species/${species.id}`} className="text-xs text-text-dim hover:text-accent">{species.name}</Link>}
            {subspecies && <span className="text-xs text-text-dim">· {subspecies.name}</span>}
            {race && <Link to={`/compendium/races/${race.id}`} className="text-xs text-text-dim hover:text-accent">{race.name}</Link>}
            {people && <span className="text-xs text-text-dim">· {people.name}</span>}
            {entry.is_public && <span className="ml-auto text-xs italic text-text-dim">публічний</span>}
          </div>

          <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-4">
            <h1 className="font-display text-3xl text-accent">{entry.name}</h1>
            <div className="mt-1 flex shrink-0 items-center">
              <ExportRecordButton url={`${kind.apiBase}/${id}/export`} filename={`${kindKey}_${id}.json`} />
              <ShareButton />
            </div>
          </div>

          {isNpc ? (
            (entry.description || entry.motivation || entry.backstory) && (
              <Section title="Опис">
                <div className="flex flex-col gap-3">
                  {entry.description && (
                    <SmartTextReader text={entry.description} className="text-[0.95rem] leading-relaxed text-text" />
                  )}
                  {entry.motivation && (
                    <Subfield label="Мотивація">
                      <SmartTextReader text={entry.motivation} className="text-[0.95rem] leading-relaxed text-text" />
                    </Subfield>
                  )}
                  {entry.backstory && (
                    <Subfield label="Передісторія">
                      <SmartTextReader text={entry.backstory} className="text-[0.95rem] italic leading-relaxed text-text-dim" />
                    </Subfield>
                  )}
                </div>
              </Section>
            )
          ) : (
            (entry.description || entry.history) && (
              <Section title="Опис">
                <div className="flex flex-col gap-3">
                  {entry.description && (
                    <SmartTextReader text={entry.description} className="text-[0.95rem] leading-relaxed text-text" />
                  )}
                  {entry.history && (
                    <Subfield label="Походження">
                      <SmartTextReader text={entry.history} className="text-[0.95rem] italic leading-relaxed text-text-dim" />
                    </Subfield>
                  )}
                </div>
              </Section>
            )
          )}

          {isNpc && (age != null || entry.gender || entry.birth_calendar_id || isDead) && (
            <Section title="Біографія">
              <div className="flex flex-col gap-2 text-sm text-text">
                {age != null && (
                  <p><span className="text-text-dim">{isDead ? 'Вік на момент смерті:' : 'Вік:'}</span> {age}</p>
                )}
                {entry.gender && <p><span className="text-text-dim">Стать:</span> {GENDER_OPTIONS[entry.gender] || entry.gender}</p>}
                {entry.birth_calendar_id && (
                  <CalendarDateLine
                    label="Дата народження" data={birth} allCalendars={allCalendars}
                    date={{ year: entry.birth_year, monthId: entry.birth_month_id, day: entry.birth_day }}
                  />
                )}
                {entry.death_calendar_id && (
                  <CalendarDateLine
                    label="Дата смерті" data={death} allCalendars={allCalendars}
                    date={{ year: entry.death_year, monthId: entry.death_month_id, day: entry.death_day }}
                  />
                )}
              </div>
            </Section>
          )}

          {isNpc && entry.private_notes && (
            <Section title="Приватні нотатки">
              <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Бачиш лише ти та майстри гри</p>
              <SmartTextReader text={entry.private_notes} className="mt-2 text-[0.95rem] leading-relaxed text-text" />
            </Section>
          )}

          {isAdmin && (
            <div className="flex gap-3 border-t border-border px-5 py-4">
              <ChangeOwnerControl onSubmit={handleSetOwner} />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 self-start">
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-5">
            {ATTRIBUTE_KEYS.map((key) => (
              <SheetStat key={key} label={ATTRIBUTE_LABELS[key]} value={entry[key]} />
            ))}
          </div>

          {entry.health && (
            <div className="flex items-center justify-between border-b border-border bg-surface px-5 py-2.5">
              <span className="text-xs font-bold uppercase tracking-wide text-text-dim">Здоров'я</span>
              {isNpc ? (
                <div className="flex items-center gap-3">
                  {entry.health.rolled != null && (
                    <span className="text-sm font-semibold text-text">{entry.health.rolled}</span>
                  )}
                  {canEdit ? (
                    <RollButton
                      formula={entry.health.formula}
                      title={`Кинути ${entry.health.formula}`}
                      onResult={(result) => handleRollHealth(result.total)}
                    >
                      {entry.health.rolled != null ? `Перекинути (${entry.health.formula})` : entry.health.formula}
                    </RollButton>
                  ) : entry.health.rolled == null && (
                    <span className="text-sm italic text-text-dim">не кинуто</span>
                  )}
                </div>
              ) : (
                <RollButton formula={entry.health.formula} title={`Кинути ${entry.health.formula}`}>
                  {entry.health.formula}
                </RollButton>
              )}
            </div>
          )}

          <div>
            <div className="bg-bg px-5 py-2">
              <span className="text-xs font-bold uppercase tracking-wide text-text-dim">Навички</span>
            </div>
            <div className="px-5 py-3.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                {(entry.skills || []).map((skill) => (
                  <div key={skill.key} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-text-dim">{skill.label}</span>
                    <RollButton formula={dieFormula(skill.dice)} title={`Кинути ${skill.dice}`}>{skill.dice}</RollButton>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {equipment.length > 0 && (
            <Section title="Спорядження">
              <ul className="flex flex-col gap-1.5">
                {equipment.map((e) => (
                  <li key={e.equipment_id} className="text-sm text-text">
                    {e.equipment ? <Link to={`/equipment/${e.equipment.id}`} className="text-accent hover:underline">{e.equipment.name}</Link> : '(невідомо)'}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {spells.length > 0 && (
            <Section title="Заклинання">
              <ul className="flex flex-col gap-1.5">
                {spells.map((s) => (
                  <li key={s.spell_id} className="text-sm text-text">
                    {s.spell ? <Link to={`/spellbook/${s.spell.id}`} className="text-accent hover:underline">{s.spell.name}</Link> : '(невідомо)'}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {abilities.length > 0 && (
            <Section title="Вміння">
              <ul className="flex flex-col gap-1.5">
                {abilities.map((a) => (
                  <li key={a.ability_id} className="text-sm text-text">
                    {a.ability ? <Link to={`/abilities/${a.ability.id}`} className="text-accent hover:underline">{a.ability.name}</Link> : '(невідомо)'}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {canEdit && (
            <div className="flex gap-3 border-t border-border px-5 py-4">
              <Button variant="ghost" to={`${kind.basePath}/${id}/edit`}>Редагувати</Button>
              <Button variant="danger" onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Видалення...' : 'Видалити'}
              </Button>
            </div>
          )}
        </div>

        {/* Фракції, зв'язки й події НІПа — окремі картки під механікою; порожні
            (для того, хто не може їх редагувати) не показуються взагалі. */}
        {isNpc && <NpcFactionsSection npcId={id} Section={CardSection} />}
        {isNpc && <NpcRelationshipsSection npcId={id} canEdit={canEdit} Section={CardSection} />}
        {isNpc && <NpcEventsSection npcId={id} Section={CardSection} />}
        </div>
      </div>
    </div>
  );
}

// "14 Квітня 120 (Календар Півночі)" — the month name comes from that
// calendar's months, loaded alongside it.
function CalendarDateLine({ label, data, date, allCalendars }) {
  const month = data?.months.find((m) => m.id === date.monthId);
  // Календар з ерами: повна дата — у його локальному відліку (рік ери, а не безперервний).
  let eraText = '';
  if (data && date.year !== '' && date.year != null && date.day && month) {
    const tl = makeTimeline({ ...data.calendar, months: data.months });
    if (tl.hasEras) eraText = tl.format(totalDaysSinceEpoch(data.months, Number(date.year), data.months.indexOf(month), Number(date.day)));
  }
  // Та сама дата в інших синхронізованих календарях — підказка при наведенні.
  const source = allCalendars.find((c) => c.id === data?.calendar.id);
  const hint = source && date.year !== '' && date.year != null && date.monthId && date.day
    ? equivalentDatesText(allCalendars, source, { year: Number(date.year), monthId: date.monthId, day: Number(date.day) })
    : '';
  return (
    <p>
      <span className="text-text-dim">{label}:</span>{' '}
      <Tooltip text={hint}>
        <span className={hint ? 'cursor-help underline decoration-dotted underline-offset-2' : undefined}>
          {eraText || [date.day, month?.name, date.year].filter((v) => v != null && v !== '').join(' ')}
        </span>
      </Tooltip>
      {data && <span className="text-text-dim"> ({data.calendar.name})</span>}
    </p>
  );
}

function SheetStat({ label, value }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-3 py-2">
      <span className="text-[0.65rem] font-semibold uppercase tracking-wide text-text-dim">{label}</span>
      <span className="text-sm font-semibold text-text">{value ?? '—'}</span>
    </div>
  );
}

function Subfield({ label, children }) {
  return (
    <div>
      <span className="mb-1 block text-[0.7rem] font-semibold uppercase tracking-wide text-text-dim">{label}</span>
      {children}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="border-t border-border">
      <div className="bg-bg px-5 py-2">
        <span className="text-xs font-bold uppercase tracking-wide text-text-dim">{title}</span>
      </div>
      <div className="px-5 py-3.5">{children}</div>
    </div>
  );
}

function CardSection({ title, children }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="border-b border-border bg-surface-hover px-5 py-2.5">
        <span className="text-xs font-bold uppercase tracking-wide text-text-dim">{title}</span>
      </div>
      <div className="px-5 py-3.5">{children}</div>
    </div>
  );
}
