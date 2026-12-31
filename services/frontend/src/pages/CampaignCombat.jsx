import { useEffect, useState, useRef, useCallback } from 'react';
import { Eye, EyeOff, Trash2, Plus, Minus, Upload, User, Heart, Tag, FileText, Footprints, Dices, Swords, Skull, Sparkles, Flame, Zap } from 'lucide-react';
import campaignApi from '../api/campaigns';
import characterApi from '../api/characterSheet';
import npcsApi from '../api/npcs';
import bestiaryApi from '../api/bestiary';
import equipmentApi from '../api/equipment';
import spellbookApi from '../api/spellbook';
import abilitiesApi from '../api/abilities';
import { ATTRIBUTE_LABELS, HEALTH_DICE } from '../constants/compendium';
import { STAT_BLOCK_KINDS } from '../constants/statBlocks';
import CatalogAttachPicker from '../components/compendium/CatalogAttachPicker';
import mediaApi, { MAX_UPLOAD_BYTES, ACCEPTED_IMAGE_TYPES } from '../api/media';
import { computeMaxHp, computePassiveDefense } from '../utils/characterCombatStats';
import { buildRollFormula, mergeRollModes, shiftRank } from '../utils/rollProfile';
import { combatantProfile, combatantWeapons } from '../utils/combatantProfile';
import { repeatAttackDisadvantage } from '../utils/actionRepeat';
import { SKILL_TARGETS, modifierLabel } from '../constants/nodeModifiers';
import CombatCastSheet from '../components/CombatCastSheet';
import ManeuverSheet from '../components/combat/ManeuverSheet';
import { INSPIRATION_LABEL } from '../constants/inspiration';
import TurnBar from '../components/combat/TurnBar';
import useRollDecision from '../components/combat/useRollDecision';
import {
  attackCost, canReact, combatEffects, heroicAvailable, isDown, naturalD20,
} from '../utils/combatState';
import { effectChips, chipClass } from '../utils/effectChips';
import { formatCheck } from '../components/character/RestControls';
import { useDice } from '../context/DiceContext';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Field, { inputClass } from '../components/ui/Field';
import EmptyState from '../components/ui/EmptyState';
import IntInput from '../components/ui/IntInput';
import Sheet from '../components/ui/Sheet';
import RollButton from '../components/RollButton';

// Filenames matching a column key (e.g. assets/combat-icons/health.svg) are
// picked up automatically — no code change needed once custom art is dropped
// into that folder. Falls back to the built-in Lucide/hand-drawn icon below.
function imagesByKey(globResult) {
  const map = {};
  for (const [path, url] of Object.entries(globResult)) {
    const key = path.match(/([^/]+)\.[a-z]+$/i)?.[1];
    if (key) map[key] = url;
  }
  return map;
}

const customColumnIcons = imagesByKey(
  import.meta.glob('../assets/combat-icons/*.{png,svg}', { eager: true, import: 'default' })
);

const POLL_INTERVAL_MS = 30000;

// Компактні числові поля в рядках таблиці комбатантів. Не перевикористовує
// inputClass (той зроблений під повнорозмірні форми, з py-2.5/min-h-11) —
// раніше тут дописувались "py-1 w-16" ПІСЛЯ inputClass сподіваючись
// перебити його, але Tailwind вирішує конфлікт порядком класів у
// згенерованому CSS, а не порядком у className, тож py-2.5 з inputClass
// мовчки перемагав: поле лишалось високим і майже без горизонтального
// місця під цифри, а в тісному flex-ряду ще й стискалось (без shrink-0)
// до кількох пікселів — значення реально зберігалось, просто його не було
// видно. Тому власний, самодостатній набір класів без цього конфлікту.
const compactInputClass =
  'shrink-0 rounded-lg border border-border bg-bg px-1.5 py-1 text-sm text-text ' +
  'focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30';

// Ухилення та ініціатива тут не вводяться — їх кидають кубиком у бою, а
// кубики беруться з рівнів характеристик. Здоровʼя порожнє = розрахувати з
// Тілобудови; тимчасові ХП нового НІПа завжди 0.
const ATTRIBUTE_KEYS = Object.keys(ATTRIBUTE_LABELS);
const EMPTY_NPC_FORM = {
  name: '', passive_defense: 0, defense_bonus: 0, auto_defense: true, health_die: '', health: '', max_health: '',
  dexterity: 3, body: 3, intelligence: 3, wisdom: 3, charisma: 3,
  notes: '', description: '',
};
const ATTRIBUTE_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8];

// Гравці для NPC, де is_hidden === false, все одно не бачать точних чисел —
// рядок лишається (ім'я/опис для атмосфери), але цифри й нотатки затерті на
// фронті. NPC з is_hidden === true бекенд і так уже урізає до card-даних;
// тут ми просто не рендеримо такий рядок гравцю взагалі.
function filterForPlayers(combatants) {
  return combatants
    .filter((c) => c.character_id || !c.is_hidden)
    .map((c) => {
      if (c.character_id) return c;
      const { passive_defense, active_defense, health, initiative, notes, temp_hp, max_health, ...rest } = c;
      return rest;
    });
}

// "45+10/60" якщо є тимчасові ХП, інакше просто "55/60" (або "55", якщо
// максимальне ХП невідоме — типово для NPC, яким GM його не вказав).
function formatHp(health, tempHp, maxHealth) {
  if (health == null) return '—';
  const current = tempHp ? `${health}+${tempHp}` : `${health}`;
  return maxHealth != null ? `${current}/${maxHealth}` : current;
}

// "Розумне" ХП: голе число ("40") — абсолютне встановлення поточного ХП;
// "+5" — лікування (з обмеженням максимальним ХП, якщо воно відоме);
// "-5" — шкода, що спершу знімається з тимчасових ХП, а залишок — з поточних.
function applyHpInput(raw, { health, temp_hp, max_health }) {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const n = parseInt(trimmed, 10);
  if (Number.isNaN(n)) return null;

  const curHealth = health ?? 0;
  const curTemp = temp_hp ?? 0;
  const isDelta = trimmed[0] === '+' || trimmed[0] === '-';

  if (!isDelta) {
    const clamped = max_health != null ? Math.min(n, max_health) : n;
    return { health: Math.max(0, clamped), temp_hp: curTemp };
  }

  if (n > 0) {
    const healed = curHealth + n;
    const clamped = max_health != null ? Math.min(healed, max_health) : healed;
    return { health: Math.max(0, clamped), temp_hp: curTemp };
  }

  const damage = -n;
  const fromTemp = Math.min(curTemp, damage);
  const remaining = damage - fromTemp;
  return { health: Math.max(0, curHealth - remaining), temp_hp: curTemp - fromTemp };
}

// Ініціатива: кубик за рівнем Спритності (4.1); без нього — d20 з профілю.
async function initiativeFormula(combatant, sheet) {
  const profile = await combatantProfile(combatant, sheet, 'initiative');
  return buildRollFormula({ ...profile, withD20: !profile.die }) ?? '1d4';
}

// ================================================================
// Іконки заголовків таблиці. Lucide не має "нагрудника" чи "щита з
// ухиленою стрілою" — тому це власні SVG у тому ж стилі (24x24,
// stroke=currentColor), щоб виглядали як частина того самого набору іконок.
// ================================================================

function ChestplateIcon({ size = 16, className = '', ...props }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} {...props}
    >
      <path d="M12 2 8 4v3L4 9v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-4-2V4l-4-2Z" />
      <path d="M12 9v11" />
      <path d="M9 13h6" />
    </svg>
  );
}

// Щит, повз який пролітає стріла (ухилення) — на відміну від нагрудника
// (статичний захист броні), це про активне уникнення удару.
function DodgeShieldIcon({ size = 16, className = '', ...props }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} {...props}
    >
      <path d="M9 2 3 4.5v6c0 5 2.6 8 6 9.5 1-.44 1.93-.98 2.76-1.62" />
      <path d="M11 21 22 10" />
      <path d="M22 16v-6h-6" />
    </svg>
  );
}

// Сліди від кроків (порядок ходу) із маленьким "№" у кутку.
function InitiativeIcon({ size = 16, className = '', ...props }) {
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size }} {...props}>
      <Footprints size={size} />
      <span className="absolute -bottom-1 -right-1 rounded-full bg-surface-hover px-0.5 text-[8px] font-bold leading-none text-text-dim">
        №
      </span>
    </span>
  );
}

// Заголовки колонок таблиці комбатантів: іконка + title-тултип. "Опис"
// бачить лише майстер (players.description column is dropped entirely).
const COLUMN_HEADERS = [
  { key: 'name', label: "Ім'я", Icon: User },
  { key: 'passive_defense', label: 'Пасивний захист', Icon: ChestplateIcon },
  { key: 'active_defense', label: 'Ухилення', Icon: DodgeShieldIcon },
  { key: 'health', label: "Здоров'я", Icon: Heart },
  { key: 'initiative', label: 'Ініціатива', Icon: InitiativeIcon },
  { key: 'actions', label: 'Дії', Icon: Footprints },
  { key: 'notes', label: 'Примітки', Icon: Tag },
  { key: 'description', label: 'Опис', Icon: FileText, gmOnly: true },
];

export default function CombatTab({ campaignId, isGm, characters, version }) {
  const [scene, setScene] = useState(null);
  const [combatants, setCombatants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Ефекти станів персонажів-комбатантів (GET /api/characters/effects):
  // модифікатор ініціативи, дії, реакції, героїчні дії.
  const [effectsById, setEffectsById] = useState({});
  const [endSummary, setEndSummary] = useState(null);
  // Журнал бою: кожен автоматичний кидок пояснює себе тому, кого він
  // стосується — навіть якщо кидав хтось інший за іншим екраном.
  const [log, setLog] = useState([]);
  const { roll: rollDice } = useDice();

  const load = useCallback(() => (
    campaignApi.getCombat(campaignId)
      .then((data) => { setScene(data.scene); setCombatants(data.combatants); setLog(data.log ?? []); })
      .catch(() => setError('Не вдалось завантажити бойову сцену'))
  ), [campaignId]);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  // Хід, раунд і ХП доходять миттєво через real-time подію 'combat'
  // (CampaignDetail → useCampaignEvents змінює version). Рідке опитування
  // лишається запасним шляхом на випадок розірваного стріму.
  useEffect(() => { if (version) load(); }, [version, load]);

  const characterIdsKey = [...new Set(combatants.map((c) => c.character_id).filter(Boolean))].sort().join(',');
  useEffect(() => {
    if (!characterIdsKey) { setEffectsById({}); return; }
    let alive = true;
    characterApi.getEffects(characterIdsKey.split(','))
      .then((byId) => { if (alive) setEffectsById(byId); })
      .catch(() => {});
    return () => { alive = false; };
  }, [characterIdsKey, version]);

  useEffect(() => {
    const tick = () => { if (!document.hidden) load(); };
    const interval = setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load]);

  if (loading) return <p className="text-sm text-text-dim">Завантаження...</p>;

  if (!scene) {
    return isGm ? (
      <NoSceneYetGm campaignId={campaignId} onCreated={load} />
    ) : (
      <EmptyState icon="⚔" title="Бій ще не почався">
        Майстер ще не створив бойову сцену.
      </EmptyState>
    );
  }

  const visible = isGm ? combatants : filterForPlayers(combatants);
  // Поточний комбатант уже позначений як «походив» (це робиться на початку
  // ходу), але поки його хід триває, він стоїть першим, а не в наступному раунді.
  const isTurn = (c) => c.id === scene.current_combatant_id;
  const notActed = [...visible.filter(isTurn), ...visible.filter((c) => !isTurn(c) && !c.has_acted_this_round)];
  const acted = visible.filter((c) => !isTurn(c) && c.has_acted_this_round);

  // Чиї це персонажі — визначає, чи бачить гравець "розумне" поле ХП і
  // кубики ініціативи/захисту для конкретного рядка (лише для своїх).
  const myCharacterIds = new Set(characters.filter((c) => c.is_mine).map((c) => c.character_id));

  const currentId = scene.current_combatant_id ?? null;
  const current = visible.find((c) => c.id === currentId) ?? null;
  const withoutInitiative = combatants.filter((c) => c.initiative == null);

  // Кидає ініціативу всім, у кого її ще немає, по черзі — кожен кидок
  // потрапляє в історію кубиків і журнал бою.
  const handleRollAll = async () => {
    setBusy(true);
    setError('');
    try {
      for (const combatant of withoutInitiative) {
        const sheet = combatant.character_id ? effectsById[combatant.character_id] : null;
        const formula = await initiativeFormula(combatant, sheet);
        const result = await rollDice(formula);
        await campaignApi.updateCombatant(campaignId, combatant.id, { initiative: result.total });
        await campaignApi.addCombatLogEntry(campaignId, {
          combatant_id: combatant.id, kind: 'initiative', payload: { formula, total: result.total },
        }).catch(() => {});
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося кинути ініціативу');
    } finally {
      await load();
      setBusy(false);
    }
  };

  const handleNextTurn = async () => {
    setBusy(true);
    setError('');
    try {
      await campaignApi.nextTurn(campaignId);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при переході до наступного ходу');
    } finally {
      setBusy(false);
    }
  };

  const handleNextRound = async () => {
    setBusy(true);
    setError('');
    try {
      await campaignApi.nextRound(campaignId);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при переході до наступного раунду');
    } finally {
      setBusy(false);
    }
  };

  // Завершення бою: кожен розпочатий раунд — година таймера діяльності
  // персонажам-учасникам (повторне натискання годин не додає).
  const handleEndCombat = async () => {
    if (!window.confirm(`Завершити бій? Кожен персонаж-учасник отримає ${scene.round_number} год таймера діяльності (за розпочаті раунди).`)) return;
    setBusy(true);
    setError('');
    try {
      const summary = await campaignApi.endCombat(campaignId);
      setEndSummary(summary);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося завершити бій');
    } finally {
      setBusy(false);
    }
  };

  const handleNewScene = async () => {
    setBusy(true);
    setError('');
    try {
      await campaignApi.createCombatScene(campaignId, {});
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при створенні сцени');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteScene = async () => {
    if (!window.confirm('Видалити цю бойову сцену разом з усіма комбатантами?')) return;
    setBusy(true);
    setError('');
    try {
      await campaignApi.removeCombatScene(campaignId, scene.id);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при видаленні сцени');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 font-display text-lg text-text">
            Раунд {scene.round_number}
            {scene.ended_at && <span className="ml-2 font-sans text-sm text-text-dim">· бій завершено</span>}
          </p>
          {isGm && (
            <div className="flex flex-wrap gap-2">
              {scene.ended_at ? (
                <Button size="sm" onClick={handleNewScene} disabled={busy}>Почати новий бій</Button>
              ) : (
                <>
                  {withoutInitiative.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={handleRollAll} disabled={busy}>
                      <Dices size={14} /> Ініціатива всім
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={handleNextTurn} disabled={busy || notActed.length === 0}>
                    Наступний хід &gt;
                  </Button>
                  <Button size="sm" onClick={handleNextRound} disabled={busy}>
                    Наступний раунд &gt;&gt;
                  </Button>
                  <Button size="sm" variant="danger" onClick={handleEndCombat} disabled={busy}>
                    Завершити бій
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={handleDeleteScene} disabled={busy} aria-label="Видалити сцену">
                <Trash2 size={15} />
              </Button>
            </div>
          )}
        </div>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      </Card>

      {isGm && (
        <AddCombatantBar
          campaignId={campaignId}
          sceneId={scene.id}
          characters={characters}
          combatants={combatants}
          onAdded={load}
        />
      )}

      {!scene.ended_at && combatants.length > 0 && (
        <TurnBar
          key={currentId ?? 'none'}
          campaignId={campaignId}
          scene={scene}
          combatant={current}
          sheet={current?.character_id ? effectsById[current.character_id] : null}
          isGm={isGm}
          isMine={!!current?.character_id && myCharacterIds.has(current.character_id)}
          combatants={visible}
          effectsById={effectsById}
          onChanged={load}
        />
      )}

      <CombatantsTable
        onError={setError}
        round={scene.round_number}
        currentId={currentId}
        notActed={notActed}
        acted={acted}
        isGm={isGm}
        campaignId={campaignId}
        onChanged={load}
        myCharacterIds={myCharacterIds}
        effectsById={effectsById}
        combatants={visible}
      />

      <CombatLog entries={log} />

      {endSummary && <EndCombatSummary summary={endSummary} onClose={() => setEndSummary(null)} />}

      <SceneImage campaignId={campaignId} scene={scene} isGm={isGm} onChanged={load} />
    </div>
  );
}

// ================================================================
// Журнал бою: кожен автоматичний кидок пояснює себе — що кинули, проти
// чого порівняли і що з цього вийшло. Це єдиний спосіб для гравця, по
// якому щойно вдарили, побачити, чому в нього зникло здоровʼя: кидав
// хтось інший, за іншим екраном.
//
// Записи про прихованих комбатантів бекенд гравцям не віддає взагалі.
// ================================================================

const LOG_KIND_LABEL = {
  attack: 'Атака', dodge: 'Ухилення', initiative: 'Ініціатива',
  death_save: 'Рятівний кидок', damage: 'Шкода',
};

// Підсумок по цілі в записах чарування й маневру.
const outcomeDetails = (p) => [
  p.difficulty != null ? `складність ${p.difficulty}` : null,
  p.actor_roll ? `кидок ${p.actor_roll.total}` : null,
  p.target_roll ? `кидок цілі ${p.target_roll.total}` : null,
  p.hit?.total_defense != null ? `${p.actor_roll ? 'проти захисту' : `влучання ${p.hit.total} проти захисту`} ${p.hit.total_defense}` : null,
  p.dodge ? `ухилення ${p.dodge.rolled}` : null,
  p.damage?.hp_damage != null ? `шкода ${p.damage.hp_damage} ХП` : null,
].filter(Boolean).join('; ');

const ACTION_LABEL = {
  move: 'переміщення', interact: 'взаємодія з оточенням', help: 'допомога союзнику',
  maneuver: 'маневр', other: 'інша дія',
};

// Записи без кидка: дія, допомога, героїзм, вдача й натхнення.
function logText(entry, p) {
  if (entry.kind === 'action') {
    return `${ACTION_LABEL[p.type] ?? p.type}${p.heroic ? ' (героїчна дія)' : ` · ${p.cost} д.`}`;
  }
  if (entry.kind === 'assist') {
    return `допомагає ${entry.target_name || '—'}: маркер ${p.death_scale}${p.awake ? ' — отямився' : ''}`;
  }
  if (entry.kind === 'heroism') return p.finish ? 'героїзм минув — знову непритомність' : 'Передсмертний героїзм!';
  if (entry.kind === 'luck') {
    return p.source === 'luck' ? `вдача: на d20 було ${p.from}, перекид ${p.rolled}, лишилося ${Math.max(p.from, p.rolled)}`
      : `${(INSPIRATION_LABEL[p.kind] ?? '').toLowerCase()} натхнення +${p.rolled}`.trim();
  }
  if (entry.kind === 'dodge' && p.reaction) return 'реакція';
  return null;
}

function CombatLog({ entries = [] }) {
  const [open, setOpen] = useState(true);
  if (!entries.length) return null;

  return (
    <Card className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="font-display text-sm text-text">Журнал бою</span>
        <span className="text-xs text-text-dim">{open ? 'згорнути' : `${entries.length} записів`}</span>
      </button>

      {open && (
        <ul className="mt-2 flex max-h-72 flex-col gap-1.5 overflow-y-auto text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="border-b border-bg pb-1.5 last:border-0">
              <LogLine entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LogLine({ entry }) {
  const p = entry.payload || {};
  const actor = entry.actor_name || '—';

  if (entry.kind === 'attack') {
    const hit = p.hit || {};
    return (
      <div className="flex flex-col">
        <span className="text-text">
          <strong>{actor}</strong> атакує <strong>{entry.target_name || '—'}</strong>
          {p.weapon?.name ? ` (${p.weapon.name})` : ''}
          {': '}
          <span className={hit.hit ? 'font-semibold text-sage' : 'font-semibold text-danger'}>
            {hit.hit ? 'влучив' : 'промах'}
          </span>
        </span>
        <span className="text-xs text-text-dim">
          влучання {hit.total} проти захисту {hit.total_defense}
          {p.dodge ? ` (ухилення ${p.dodge.rolled})` : ''}
          {hit.wear > 0 ? `; захист ${hit.passive_before} → ${hit.passive_after}` : ''}
          {hit.hit ? `; шкода ${p.damage?.damage ?? 0} − ${p.damage?.absorbed ?? 0} = ${p.damage?.hp_damage ?? 0} ХП` : ''}
        </span>
        {p.sheet?.massive && <span className="text-xs font-semibold text-danger">масивна шкода — падіння з провалом</span>}
        {p.sheet?.trauma_suggested && <span className="text-xs font-semibold text-gold">можлива Травма</span>}
      </div>
    );
  }

  if (entry.kind === 'cast' || entry.kind === 'maneuver') {
    const cast = entry.kind === 'cast';
    const ok = cast ? p.hit?.hit : p.success;
    return (
      <div className="flex flex-col">
        <span className="text-text">
          <strong>{actor}</strong> {cast ? 'чарує' : 'виконує'} «{(cast ? p.spell?.name : p.ability?.name) ?? '—'}»
          {entry.target_name ? <> на <strong>{entry.target_name}</strong></> : null}
          {': '}
          <span className={ok ? 'font-semibold text-sage' : 'font-semibold text-danger'}>
            {cast ? (ok ? 'влучив' : 'промах') : (ok ? 'вдалося' : 'не вдалося')}
          </span>
          {p.heroic ? ' (героїчна дія)' : ''}
        </span>
        <span className="text-xs text-text-dim">{outcomeDetails(p)}</span>
        {p.sheet?.massive && <span className="text-xs font-semibold text-danger">масивна шкода — падіння з провалом</span>}
        {p.sheet?.trauma_suggested && <span className="text-xs font-semibold text-gold">можлива Травма</span>}
      </div>
    );
  }

  if (entry.kind === 'inspiration') {
    return (
      <span className="text-text">
        <strong>{actor}</strong> дає {(INSPIRATION_LABEL[p.kind] ?? '').toLowerCase()} натхнення {p.die} —{' '}
        <strong>{entry.target_name || '—'}</strong>
      </span>
    );
  }

  if (entry.kind === 'death_save') {
    return (
      <div className="flex flex-col">
        <span className="text-text">
          <strong>{actor}</strong> — рятівний кидок від смерті:{' '}
          <span className={p.success ? 'font-semibold text-sage' : 'font-semibold text-danger'}>
            {p.total} — {p.success ? 'успіх' : 'провал'}
          </span>
        </span>
        <span className="text-xs text-text-dim">
          маркер {p.death_scale}
          {p.awake ? ' — отямився' : ''}{p.dead ? ' — помер' : ''}
        </span>
      </div>
    );
  }

  const text = logText(entry, p);
  if (text) return <span className="text-text"><strong>{actor}</strong> — {text}</span>;

  return (
    <div className="flex flex-col">
      <span className="text-text">
        <strong>{actor}</strong> — {(LOG_KIND_LABEL[entry.kind] ?? entry.kind).toLowerCase()}: {p.total ?? '—'}
      </span>
      {p.formula && <span className="text-xs text-text-dim">{p.formula}</span>}
    </div>
  );
}

function EndCombatSummary({ summary, onClose }) {
  const applied = summary.results.filter((r) => !r.skipped);
  return (
    <Sheet open onClose={onClose} title="Бій завершено">
      {summary.already_ended ? (
        <p className="text-sm text-text-dim">Бій уже було завершено — години таймера повторно не додано.</p>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-text">
            Розпочатих раундів: <b>{summary.hours}</b> → по {summary.hours} год таймера діяльності.
          </p>
          {applied.length === 0 && <p className="text-text-dim">Персонажів гравців у бою не було.</p>}
          <ul className="flex flex-col gap-2">
            {applied.map((r) => (
              <li key={r.character_id}>
                <b className="text-text">{r.name}</b>: +{r.hours_added} год (разом {r.timer.hours})
                {r.fatigue_after > r.fatigue_before && <span className="text-danger"> · Втома {r.fatigue_before} → {r.fatigue_after}</span>}
                {r.checks.length > 0 && (
                  <ul className="pl-3 text-xs text-text-dim">
                    {r.checks.map((c, i) => <li key={i}>{formatCheck(c)}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button className="mt-4 w-full" onClick={onClose}>Зрозуміло</Button>
    </Sheet>
  );
}

// Бейджі ефектів станів біля персонажа-комбатанта (лише бойові).
const COMBAT_CHIP_KEYS = new Set(['dead', 'unconscious', 'initiative', 'actions', 'reactions', 'heroic']);

function CombatEffectBadges({ effects, combatant, sheet }) {
  const chips = effectChips(effects).filter((chip) => COMBAT_CHIP_KEYS.has(chip.key));
  const scale = effects?.unconscious ? sheet?.death_scale : null;
  const heroism = !!combatant?.heroism_active;
  if (!chips.length && scale == null && !heroism) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {chips.map((chip) => <span key={chip.key} className={chipClass(chip.tone)}>{chip.text}</span>)}
      {scale != null && (
        <span className={chipClass('danger')}>Шкала смерті {scale > 0 ? `+${scale}` : scale} (−3…+3)</span>
      )}
      {heroism && <span className={chipClass('danger')}>Героїзм: атакувати лише реакцією</span>}
    </div>
  );
}

function NoSceneYetGm({ campaignId, onCreated }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async () => {
    setCreating(true);
    setError('');
    try {
      await campaignApi.createCombatScene(campaignId, {});
      await onCreated();
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при створенні сцени');
      setCreating(false);
    }
  };

  return (
    <EmptyState
      icon="⚔"
      title="Бойової сцени ще немає"
      action={<Button onClick={handleCreate} disabled={creating}>{creating ? 'Створення...' : 'Почати бій'}</Button>}
    >
      {error || 'Створіть сцену, щоб додавати комбатантів і вести облік раундів.'}
    </EmptyState>
  );
}

// ================================================================
// Таблиця комбатантів: завжди відсортована за спаданням ініціативи
// (бекенд віддає вже в такому порядку), розбита на "ще не діяли" /
// роздільник / "вже походили цього раунду".
// ================================================================

function CombatantsTable({ notActed, acted, isGm, campaignId, onChanged, myCharacterIds, effectsById = {}, combatants = [], round, currentId, onError }) {
  if (notActed.length === 0 && acted.length === 0) {
    return (
      <EmptyState title="У бою ще немає комбатантів">
        {isGm ? 'Додайте гравців або NPC вище.' : 'Майстер ще не додав комбатантів.'}
      </EmptyState>
    );
  }

  const colCount = isGm ? 9 : 7;

  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border bg-surface-hover text-left text-xs uppercase tracking-wide text-text-dim">
            {COLUMN_HEADERS.filter((col) => isGm || !col.gmOnly).map(({ key, label }) => (
              <th key={key} className="px-3 py-2 font-semibold">{label}</th>
            ))}
            {isGm && <th className="px-3 py-2 font-semibold">Дії</th>}
          </tr>
        </thead>
        <tbody>
          {notActed.map((c) => (
            <CombatantRow
              key={c.id} combatant={c} isGm={isGm} campaignId={campaignId} onChanged={onChanged}
              isMine={!!c.character_id && myCharacterIds.has(c.character_id)}
              sheet={c.character_id ? effectsById[c.character_id] : null}
              targets={combatants}
              effectsById={effectsById} round={round} isCurrent={c.id === currentId} onError={onError}
            />
          ))}
          {acted.length > 0 && (
            <tr>
              <td colSpan={colCount} className="border-y border-dashed border-border bg-surface-hover/50 px-3 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-text-dim">
                --- Наступний раунд ---
              </td>
            </tr>
          )}
          {acted.map((c) => (
            <CombatantRow
              key={c.id} combatant={c} isGm={isGm} campaignId={campaignId} onChanged={onChanged} dimmed
              isMine={!!c.character_id && myCharacterIds.has(c.character_id)}
              sheet={c.character_id ? effectsById[c.character_id] : null}
              targets={combatants}
              effectsById={effectsById} round={round} isCurrent={c.id === currentId} onError={onError}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ================================================================
// Атака просто з таблиці: обрати зброю й ціль, решту система робить сама.
//
// Кубики кидаються тут, через dice-roller, щоб гравець бачив розбивку і
// кидок потрапив у його історію. Порівняння з захистом, зношування й
// поглинання рахує бекенд (campaigns/src/utils/attack.js), наслідки для
// листа персонажа — character-sheet. Сюди повертається повний розбір, який
// і показується гравцеві.
// ================================================================

function AttackSheet({ attacker, targets, campaignId, sheet, effectsById, round, isGm, onClose, onDone }) {
  const { roll: rollDice, rolling } = useDice();
  const [weapons, setWeapons] = useState([]);
  const [weaponId, setWeaponId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [skillKey, setSkillKey] = useState('');
  const [chosen, setChosen] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [heroic, setHeroic] = useState(false);
  const [dodgeOn, setDodgeOn] = useState(true);
  const decision = useRollDecision({ campaignId, combatant: attacker, sheet });

  useEffect(() => {
    let alive = true;
    combatantWeapons(attacker, sheet)
      .then((list) => { if (!alive) return; setWeapons(list); setWeaponId(list[0]?.equipment_id ?? ''); })
      .catch(() => {});
    return () => { alive = false; };
  }, [attacker, sheet]);

  const weapon = weapons.find((w) => w.equipment_id === weaponId) ?? null;
  // «Універсальна» зброя (і та, якій навичку не проставили) лишає вибір
  // навички гравцеві — як і вузол, що дозволяє бити вищою з двох навичок.
  const needsSkillChoice = !weapon || !weapon.skill || weapon.skill === 'universal';
  const usedSkill = needsSkillChoice ? skillKey : weapon.skill;

  const attackProfile = sheet?.roll_profiles?.attack ?? null;
  // Власні модифікатори влучання зброї (equipment.weapons.modifiers): звичайні
  // діють самі при кожній атаці цією зброєю, ситуативні — перемикачем нижче,
  // поруч із ситуативними модифікаторами дерева.
  const weaponMods = (weapon?.modifiers ?? []).map((m) => ({ ...m, source: weapon.name, fromWeapon: true }));
  const weaponFixed = weaponMods.filter((m) => !m.situational);
  const situational = [
    ...(attackProfile?.situational ?? []),
    ...weaponMods.filter((m) => m.situational),
  ];

  const target = targets.find((t) => t.id === targetId) ?? null;
  const targetSheet = target?.character_id ? effectsById[target.character_id] : null;
  const targetDown = !!target && isDown(target, targetSheet);
  const mayDodge = !!target && canReact(target, targetSheet, round);
  // Героїчна дія не списує звичайних і повторенням не вважається (4.11).
  const cost = attackCost(sheet);
  const left = (combatEffects(attacker, sheet)?.actions_per_turn ?? 3) - (attacker.actions_used ?? 0);
  const overspent = !heroic && cost > left;

  const canAttack = !!targetId && (!needsSkillChoice || !!skillKey) && !busy && !rolling
    && (!overspent || isGm);

  const handleAttack = async () => {
    setError('');
    setBusy(true);
    try {
      // Режим влучання: профіль дерева й станів + перешкода за неосвоєну
      // зброю (4.2) + перешкода за повторення тієї самої дії (4.10).
      const factors = [];
      const notes = [];
      if (attackProfile?.mode && attackProfile.mode !== 'normal') factors.push(attackProfile.mode);
      if (weapon && weapon.mastered === false) { factors.push('dis'); notes.push('неосвоєна зброя'); }
      const repeats = (attacker.actions_log ?? []).filter((a) => a === 'attack').length;
      const repeatPenalty = heroic ? null : repeatAttackDisadvantage(repeats, sheet?.archetype);
      if (repeatPenalty) { factors.push(repeatPenalty); notes.push('повторення дії'); }
      const skillProfile = usedSkill ? await combatantProfile(attacker, sheet, usedSkill) : null;
      if (skillProfile?.mode && skillProfile.mode !== 'normal') factors.push(skillProfile.mode);

      // Усе, що вішається на кидок поверх профілів: модифікатори зброї, що
      // діють завжди, і ті ситуативні, які гравець увімкнув. Режими йдуть у
      // спільне злиття (1.1.4), плоский бонус додається, ранг зсуває кубик.
      const applied = [...weaponFixed, ...chosen];
      let hitDie = skillProfile?.die ?? null;
      let flat = 0;
      for (const mod of applied) {
        if (mod.mode === 'bonus') flat += mod.value;
        else if (mod.mode === 'rank_up' || mod.mode === 'rank_down') hitDie = shiftRank(hitDie, mod);
        else factors.push(mod.mode);
      }
      for (const mod of applied.filter((m) => m.fromWeapon)) {
        notes.push(`${mod.source}: ${modifierLabel({ ...mod, target: 'attack' })}`);
      }

      // По непритомному — з перевагою (5.3.4). Під час Передсмертного
      // героїзму перевага на все й жодних штрафів (5.4).
      if (targetDown) { factors.push('adv'); notes.push('непритомна ціль'); }
      if (attacker.heroism_active) notes.length = 0;
      const mode = attacker.heroism_active ? 'adv' : mergeRollModes(factors);
      const bonus = (attackProfile?.bonus ?? 0) + (skillProfile?.bonus ?? 0) + flat;

      const hitFormula = buildRollFormula({ die: hitDie, mode, bonus, withD20: true });
      const hit = await decision.ask(await rollDice(hitFormula));
      notes.push(...hit.notes);

      // Ціль тримала реакцію — кидаємо за неї ухилення (лише кубик, 4.5.1).
      let dodge = null;
      if (mayDodge && dodgeOn) {
        const dodgeProfile = await combatantProfile(target, targetSheet, 'evasion');
        const dodgeFormula = buildRollFormula({ ...dodgeProfile, withD20: false });
        if (dodgeFormula) {
          const dodgeRoll = await rollDice(dodgeFormula);
          dodge = { total: dodgeRoll.total, formula: dodgeFormula };
        }
      }

      // Шкода: M кубиків зброї, де M — Майстерність із дерева (4.4.3).
      const count = sheet?.roll_profiles?.damage_dice?.count ?? 1;
      const die = weapon?.damage_die ?? attacker.damage_die ?? 'd4';
      const damageFormula = `${count}${die}`;
      const damageRoll = await rollDice(damageFormula);

      const payload = await campaignApi.combatAttack(campaignId, {
        attacker_id: attacker.id,
        target_id: targetId,
        hit: { total: hit.total, natural: hit.natural, formula: hitFormula },
        dodge,
        heroic,
        action_cost: cost,
        damage: { total: damageRoll.total, formula: damageFormula },
        weapon: {
          name: weapon?.name ?? 'Імпровізована зброя',
          damage_die: die,
          skill_key: usedSkill ?? null,
          notes,
        },
      });
      setResult({ ...payload, hitFormula, damageFormula, mode, notes });
      onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалося здійснити атаку');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={`Атака: ${attacker.name}`}>
      <div className="flex flex-col gap-3">
        <Field label="Зброя">
          <select className={inputClass} value={weaponId} onChange={(e) => { setWeaponId(e.target.value); setChosen([]); }}>
            {weapons.length === 0 && <option value="">Без зброї (d4)</option>}
            {weapons.map((w) => (
              <option key={w.equipment_id} value={w.equipment_id}>
                {w.name} ({w.damage_die ?? 'd4'}){w.mastered === false ? ' — не освоєна' : ''}
              </option>
            ))}
          </select>
        </Field>

        {weaponFixed.length > 0 && (
          <p className="-mt-1.5 text-xs text-text-dim">
            Модифікатори зброї: {weaponFixed.map((m) => modifierLabel({ ...m, target: 'attack' })).join('; ')}
          </p>
        )}

        {needsSkillChoice && (
          <Field label="Навичка влучання">
            <select className={inputClass} value={skillKey} onChange={(e) => setSkillKey(e.target.value)}>
              <option value="">— оберіть навичку —</option>
              {SKILL_TARGETS.map((t) => (
                <option key={t.key} value={t.key}>{t.group} · {t.label}</option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Ціль">
          <select className={inputClass} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">— оберіть ціль —</option>
            {targets.filter((t) => t.id !== attacker.id).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}{t.reaction_reserved ? ' (тримає реакцію)' : ''}
              </option>
            ))}
          </select>
        </Field>

        {situational.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Ситуативне</span>
            {situational.map((mod) => (
              <label key={mod.id} className="flex cursor-pointer items-start gap-2 text-sm text-text">
                <input
                  type="checkbox" className="mt-0.5"
                  checked={chosen.some((m) => m.id === mod.id)}
                  onChange={() => setChosen((prev) => (
                    prev.some((m) => m.id === mod.id) ? prev.filter((m) => m.id !== mod.id) : [...prev, mod]
                  ))}
                />
                <span>
                  <span className="font-semibold">{mod.source}</span>
                  {mod.fromWeapon && <span className="text-text-dim"> · {modifierLabel({ ...mod, target: 'attack' })}</span>}
                  {mod.note && <span className="text-text-dim"> — {mod.note}</span>}
                </span>
              </label>
            ))}
          </div>
        )}

        {mayDodge && !result && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={dodgeOn} onChange={(e) => setDodgeOn(e.target.checked)} />
            Ціль ухиляється (її реакція)
          </label>
        )}
        {heroicAvailable(sheet) && !result && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" checked={heroic} onChange={(e) => setHeroic(e.target.checked)} />
            Героїчна дія (лишилося {sheet.heroic_left})
          </label>
        )}
        {!result && (
          <p className={`m-0 text-xs ${overspent ? 'font-semibold text-danger' : 'text-text-dim'}`}>
            Вартість: {heroic ? 'героїчна дія' : `${cost} д.`}{overspent ? ` — дій лишилося ${Math.max(0, left)}` : ''}
          </p>
        )}

        {decision.element}
        {error && <p className="text-sm font-semibold text-danger">{error}</p>}

        {result ? <AttackResult result={result} onClose={onClose} /> : (
          <Button onClick={handleAttack} disabled={!canAttack}>
            {busy || rolling ? 'Кидаємо…' : 'Атакувати'}
          </Button>
        )}
      </div>
    </Sheet>
  );
}

// Повний розбір атаки для того, хто її здійснив: що випало, з чим
// порівнювалось і що з цього вийшло.
function AttackResult({ result, onClose }) {
  const o = result.outcome;
  const sheet = result.sheet;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-bg p-3 text-sm">
      <p className={o.hit ? 'font-semibold text-sage' : 'font-semibold text-danger'}>
        {o.natural20 && 'Натуральна 20 — '}
        {o.natural1 && 'Натуральна 1 — '}
        {o.hit ? 'Влучання' : o.outcome === 'tie' ? 'Промах урівень із захистом' : 'Промах'}
      </p>
      <p className="text-text-muted">
        Влучання {o.total} ({result.hitFormula}) проти захисту {o.total_defense}
        {result.dodge && ` (ухилення ${result.dodge.rolled})`}
      </p>
      {o.wear > 0 && (
        <p className="text-text-muted">Зношування −{o.wear}: пасивний захист {o.passive_before} → {o.passive_after}</p>
      )}
      {o.hit && (
        <p className="text-text-muted">
          Шкода {o.damage} ({result.damageFormula}) − поглинуто {o.absorbed} = <strong className="text-text">{o.hp_damage}</strong> ХП
        </p>
      )}
      {sheet?.massive && <p className="font-semibold text-danger">Масивна шкода: ціль падає з одним провалом</p>}
      {sheet?.fell && !sheet?.massive && <p className="font-semibold text-danger">Ціль непритомна</p>}
      {sheet?.trauma_suggested && (
        <p className="font-semibold text-gold">
          Удар від половини максимуму здоровʼя — майстер може додати рівень Травми
        </p>
      )}
      {result.notes?.length > 0 && <p className="text-xs text-text-dim">Умови кидка: {result.notes.join(', ')}</p>}
      <Button variant="ghost" onClick={onClose}>Закрити</Button>
    </div>
  );
}

// ================================================================
// Трекер дій: три кружечки (менше — якщо Втома забрала дії, 5.2.1) плюс
// позначка залишеної на реакцію дії. Клік по кружечку ставить саме стільки
// витрачених дій; клік по вже останньому витраченому — знімає його.
// Залишена реакція — це ще й «буде ухилятися»: перша вхідна атака кине
// кубик Ухилення сама (4.5.1).
// ================================================================

function ActionTracker({ used, total, reserved, reactionsDisabled, canEdit, onSet, onToggleReaction }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5">
        {Array.from({ length: total }).map((_, i) => {
          const spent = i < used;
          return (
            <button
              key={i}
              type="button"
              disabled={!canEdit}
              aria-label={`${i + 1} дія з ${total}`}
              title={spent ? 'Витрачена дія' : 'Вільна дія'}
              onClick={() => onSet(spent && i === used - 1 ? i : i + 1)}
              className={`h-3.5 w-3.5 rounded-full border-[1.5px] transition-colors ${
                spent ? 'border-danger bg-danger' : 'border-text-dim bg-transparent'
              } ${canEdit ? 'cursor-pointer hover:border-accent' : 'cursor-default'}`}
            />
          );
        })}
      </div>
      <button
        type="button"
        disabled={!canEdit || reactionsDisabled}
        onClick={onToggleReaction}
        title={reactionsDisabled
          ? 'Втома 3: реакція недоступна'
          : 'Лишити дію на реакцію — тоді ухилення кинеться автоматично при атаці'}
        className={`rounded border px-1.5 py-0.5 text-[0.65rem] font-semibold transition-colors ${
          reserved ? 'border-sage bg-sage/15 text-sage' : 'border-border text-text-dim'
        } ${canEdit && !reactionsDisabled ? 'hover:bg-surface-hover' : 'cursor-default opacity-60'}`}
      >
        ↩
      </button>
    </div>
  );
}

// Комірка «Дії»: трекер трьох дій і кнопки, що з них випливають — атака
// (витрачає дію) і рятівний кидок від смерті для непритомного персонажа.
function ActionsCell({ row }) {
  return (
    <div className="flex items-center gap-1.5">
      <ActionTracker
        used={row.used} total={row.total}
        reserved={row.reserved}
        reactionsDisabled={row.reactionsDisabled}
        canEdit={row.canEdit}
        onSet={row.onSet}
        onToggleReaction={row.onToggleReaction}
      />
      {row.canRoll && !row.isUnconscious && (
        <button
          type="button" onClick={row.onAttack}
          title="Атакувати: обрати зброю й ціль, решту система зробить сама"
          className="inline-flex items-center justify-center text-accent hover:text-text"
        >
          <Swords size={14} />
        </button>
      )}
      {row.canRoll && row.isCharacter && !row.isUnconscious && (
        <button
          type="button" onClick={row.onCast}
          title="Чарувати: обрати бойове заклинання й ціль, решту система зробить сама"
          className="inline-flex items-center justify-center text-accent hover:text-text"
        >
          <Sparkles size={14} />
        </button>
      )}
      {row.canRoll && row.hasManeuvers && !row.isUnconscious && (
        <button
          type="button" onClick={row.onManeuver}
          title="Маневр: застосувати вміння в бою"
          className="inline-flex items-center justify-center text-accent hover:text-text"
        >
          <Zap size={14} />
        </button>
      )}
      {row.canRoll && row.isCharacter && row.isUnconscious && (
        <button
          type="button" onClick={row.onDeathSave} disabled={row.rolling}
          title="Рятівний кидок від смерті (d12, 7+ — успіх)"
          className="inline-flex items-center justify-center text-danger disabled:opacity-50"
        >
          <Skull size={14} />
        </button>
      )}
      {row.canRoll && row.isCharacter && row.canHeroism && (
        <button
          type="button" onClick={row.onHeroism}
          title={row.heroismActive ? 'Завершити героїчний хід: знову непритомність' : 'Передсмертний героїзм: піднятися на один хід'}
          className={`inline-flex items-center justify-center ${row.heroismActive ? 'text-danger' : 'text-gold'}`}
        >
          <Flame size={14} />
        </button>
      )}
      {row.attackSheet}
      {row.castSheet}
      {row.maneuverSheet}
    </div>
  );
}


function CombatantRow({
  combatant, isGm, isMine, campaignId, onChanged, dimmed, sheet, targets = [], effectsById = {}, round, isCurrent, onError,
}) {
  const rowRef = useRef(null);
  const effects = combatEffects(combatant, sheet);
  const [local, setLocal] = useState(combatant);
  const [attackOpen, setAttackOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [maneuverOpen, setManeuverOpen] = useState(false);
  // null — не в режимі редагування: поле показує реальне поточне ХП з `local`.
  // Рядок (навіть порожній) — чернетка вводу: користувач саме зараз друкує.
  const [hpDraft, setHpDraft] = useState(null);
  const { roll: rollDice, rolling: diceRolling } = useDice();

  // Опитування оновлює `combatant` кожні ~3.5с; якщо хтось саме зараз
  // редагує поле в цьому рядку — не затираємо введене свіжими даними з сервера.
  useEffect(() => {
    if (rowRef.current && rowRef.current.contains(document.activeElement)) return;
    setLocal(combatant);
  }, [combatant]);

  const isPlayerLinked = !!combatant.character_id;
  const isNpc = !isPlayerLinked;
  const canEditFully = isGm; // усі поля, крім ХП/кидків — лише майстер
  const canEditHp = isGm || isMine; // гравець редагує ХП тільки свого персонажа
  const canRoll = isGm || isMine; // кубики ініціативи/захисту — свій персонаж або GM
  // Непритомність — з обчислених ефектів листа (шкала смерті −2…+2).
  const isUnconscious = !!effects?.unconscious;
  const rowClass = `border-b border-border last:border-0 ${isCurrent ? 'bg-accent/10' : dimmed ? 'opacity-60' : ''}`;
  const reactionReady = canReact(combatant, sheet, round);
  const cellClass = 'px-3 py-2 align-top';

  const commit = async (key) => {
    if (local[key] === combatant[key]) return;
    try {
      onError('');
      await campaignApi.updateCombatant(campaignId, combatant.id, { [key]: local[key] });
      onChanged();
    } catch (err) {
      setLocal(combatant);
      onError(err.response?.data?.message || 'Не вдалося зберегти зміну');
    }
  };

  // Розумне ХП: рахуємо нове (health, temp_hp) із заданого вводу відносно
  // `local` (щоб швидкі послідовні +1/-1 клацання рахувались одне від
  // одного, а не від застарілого `combatant` до наступного опитування),
  // одразу показуємо результат (оптимістично) і зберігаємо — якщо це
  // персонаж гравця, тим самим запитом синхронізуємо і його лист.
  const applyAndSyncHp = async (rawInput) => {
    const next = applyHpInput(rawInput, local);
    if (!next) return;
    setLocal((p) => ({ ...p, ...next }));
    try {
      await campaignApi.updateCombatant(campaignId, combatant.id, next);
      if (combatant.character_id) {
        await characterApi.update(combatant.character_id, { current_hp: next.health, temp_hp: next.temp_hp }).catch(() => {});
      }
      onChanged();
    } catch {
      setLocal(combatant);
    }
  };

  const commitHp = () => {
    const raw = hpDraft;
    setHpDraft(null);
    if (raw == null) return;
    applyAndSyncHp(raw);
  };

  // Кнопки +/- біля ХП: змінюють по одному, не змушуючи перенабирати текст.
  const stepHp = (delta) => applyAndSyncHp(delta > 0 ? '+1' : '-1');

  // Ухилення в бою — це реакція: кидається ЛИШЕ кубик-модифікатор навички,
  // без d20 (4.5.1), а результат стає активним захистом. Бекенд списує
  // реакцію, знімає ініціативу й пише журнал.
  const rollEvasion = async () => {
    try {
      const profile = await combatantProfile(combatant, sheet, 'evasion');
      if (profile.disabled) return;
      // Втома 1 робить реакції складнішими (5.2.1) — і ухилення теж.
      let mode = effects?.reactions === 'dis'
        ? mergeRollModes([profile.mode ?? 'normal', 'dis'])
        : (profile.mode ?? 'normal');
      if (combatant.heroism_active) mode = 'adv';
      const formula = buildRollFormula({ ...profile, mode, withD20: false });
      const total = formula ? (await rollDice(formula)).total : 0;
      await campaignApi.combatReaction(campaignId, {
        combatant_id: combatant.id, active_defense: total, formula,
      });
      onChanged();
    } catch (err) {
      window.alert(err.response?.data?.message || 'Не вдалося кинути ухилення');
    }
  };

  const toggleHeroism = async () => {
    try {
      await campaignApi.combatHeroism(campaignId, combatant.id, !!combatant.heroism_active);
      onChanged();
    } catch (err) {
      window.alert(err.response?.data?.message || 'Не вдалося застосувати героїзм');
    }
  };

  // Ініціатива: кубик за рівнем Спритності (4.1), а не заглушка. Втома
  // зсуває її числом — воно вже всередині профілю.
  const rollInitiative = async () => {
    try {
      const formula = await initiativeFormula(combatant, sheet);
      const result = await rollDice(formula);
      await handleDiceResult('initiative', result);
      await logEntry('initiative', { formula, total: result.total });
    } catch (err) {
      onError(err.response?.data?.message || 'Не вдалося кинути ініціативу');
    }
  };

  // Рятівний кидок від смерті (5.3.2): d12 кидає клієнт, зсув маркера
  // шкали смерті робить лист персонажа.
  const rollDeathSave = async () => {
    try {
      const result = await rollDice('1d12');
      const { result: saved, character } = await characterApi.deathSave(combatant.character_id, result.total);
      if (saved.awake) {
        await campaignApi.updateCombatant(campaignId, combatant.id, { health: character.current_hp });
      }
      await logEntry('death_save', {
        formula: '1d12', total: result.total, success: saved.success,
        death_scale: saved.death_scale, awake: saved.awake, dead: saved.dead,
      });
      onChanged();
    } catch (err) {
      window.alert(err.response?.data?.message || 'Не вдалося кинути рятівний кидок');
    }
  };

  // Кидок, що нікого не атакує, але має лишитися видимим іншим гравцям.
  const logEntry = (kind, payload) => campaignApi
    .addCombatLogEntry(campaignId, { combatant_id: combatant.id, kind, payload })
    .catch(() => {});

  // Трекер дій: скільки з трьох дій витрачено. Втома зменшує ліміт
  // (5.2.1) — беремо його з обчислених ефектів листа.
  const actionsTotal = effects?.actions_per_turn ?? 3;
  const actionsUsed = Math.min(local.actions_used ?? 0, actionsTotal);

  const setActions = async (used) => {
    setLocal((p) => ({ ...p, actions_used: used }));
    try {
      await campaignApi.updateCombatant(campaignId, combatant.id, {
        actions_used: used,
        // Журнал повторень має сенс лише поки дії рахуються: скидання
        // лічильника вручну скидає і його.
        ...(used === 0 ? { actions_log: [] } : {}),
      });
      onChanged();
    } catch { /* наступне опитування підтягне стан */ }
  };

  // Усе, що потрібно комірці «Дії»: трекер, атака й рятівний кидок.
  const actionsCell = {
    used: actionsUsed, total: actionsTotal,
    reserved: !!local.reaction_reserved,
    reactionsDisabled: effects?.reactions === 'none',
    canEdit: canEditHp, canRoll, rolling: diceRolling,
    isCharacter: !!combatant.character_id, isUnconscious,
    onSet: setActions, onToggleReaction: () => toggleReaction(),
    onAttack: () => setAttackOpen(true), onDeathSave: rollDeathSave,
    onCast: () => setCastOpen(true),
    hasManeuvers: !!sheet?.maneuvers?.length,
    onManeuver: () => setManeuverOpen(true),
    maneuverSheet: maneuverOpen ? (
      <ManeuverSheet
        actor={local}
        targets={targets}
        campaignId={campaignId}
        sheet={sheet}
        effectsById={effectsById}
        round={round}
        isGm={isGm}
        onClose={() => setManeuverOpen(false)}
        onDone={onChanged}
      />
    ) : null,
    canHeroism: !!combatant.heroism_active || (isUnconscious && !sheet?.death_heroism_used),
    heroismActive: !!combatant.heroism_active, onHeroism: toggleHeroism,
    // Панелі атаки й каста живуть у цій же комірці — так вони є в обох
    // варіантах рядка (ГМ і гравця), не дублюючи розмітку.
    attackSheet: attackOpen ? (
      <AttackSheet
        attacker={local}
        targets={targets}
        campaignId={campaignId}
        sheet={sheet}
        effectsById={effectsById}
        round={round}
        isGm={isGm}
        onClose={() => setAttackOpen(false)}
        onDone={onChanged}
      />
    ) : null,
    castSheet: castOpen ? (
      <CombatCastSheet
        caster={local}
        targets={targets}
        campaignId={campaignId}
        sheet={sheet}
        effectsById={effectsById}
        round={round}
        isGm={isGm}
        onClose={() => setCastOpen(false)}
        onDone={onChanged}
      />
    ) : null,
  };

  const toggleReaction = async () => {
    const next = !local.reaction_reserved;
    setLocal((p) => ({ ...p, reaction_reserved: next }));
    try {
      await campaignApi.updateCombatant(campaignId, combatant.id, { reaction_reserved: next });
      onChanged();
    } catch { /* наступне опитування підтягне стан */ }
  };

  const handleDiceResult = async (field, roll) => {
    try {
      onError('');
      await campaignApi.updateCombatant(campaignId, combatant.id, { [field]: roll.total });
      onChanged();
    } catch (err) {
      onError(err.response?.data?.message || 'Не вдалося зберегти результат кидка');
      throw err; // щоб у журнал не потрапив незбережений результат
    }
  };

  const toggleHidden = async () => {
    try {
      await campaignApi.updateCombatant(campaignId, combatant.id, { is_hidden: !combatant.is_hidden });
      onChanged();
    } catch {
      // наступне опитування підтягне справжній стан
    }
  };

  const handleRemove = async () => {
    if (!confirm(`Прибрати "${combatant.name}" з бою?`)) return;
    try {
      await campaignApi.removeCombatant(campaignId, combatant.id);
      onChanged();
    } catch {
      // залишаємо рядок — GM побачить, що видалення не пройшло, і спробує ще раз
    }
  };

  const hpDisplay = formatHp(local.health, local.temp_hp, local.max_health);
  // Втома знижує ініціативу: трекер сам кидає її — віднімаємо одразу у
  // формулі; при ручному вводі лише підказка.
  const initiativeModifier = effects?.initiative_modifier ?? 0;
  const initiativeHint = initiativeModifier ? `${initiativeModifier} до ініціативи (Втома) — враховано в кидку` : undefined;

  // Гравці ніколи не бачать колонку "Опис" — вона суто для GM. Для NPC
  // (де решта чисел і так затерті на фронті) її текст замість цього
  // показується в одній об'єднаній клітинці, щоб не малювати ряд "—".
  if (!isGm) {
    if (isNpc) {
      return (
        <tr ref={rowRef} className={rowClass}>
          <td className={cellClass}>{combatant.name}</td>
          <td className={cellClass} colSpan={6}>{combatant.description || '—'}</td>
        </tr>
      );
    }

    return (
      <tr ref={rowRef} className={rowClass}>
        <td className={cellClass}>
          <span className="text-text">{combatant.name}</span>
          <CombatEffectBadges effects={effects} combatant={combatant} sheet={sheet} />
        </td>
        <td className={cellClass}>
          {isMine ? (
            <IntInput
              className={`${compactInputClass} w-14 text-center`}
              value={local.passive_defense}
              onChange={(v) => setLocal((p) => ({ ...p, passive_defense: v }))}
              onBlur={() => commit('passive_defense')}
            />
          ) : (
            <span className="text-text">{combatant.passive_defense ?? '—'}</span>
          )}
        </td>
        <td className={cellClass}>
          <div className="flex items-center gap-1">
            {isMine ? (
              <IntInput
                className={`${compactInputClass} w-14 text-center`}
                value={local.active_defense}
                onChange={(v) => setLocal((p) => ({ ...p, active_defense: v }))}
                onBlur={() => commit('active_defense')}
              />
            ) : (
              <span className="text-text">{combatant.active_defense ?? '—'}</span>
            )}
            {canRoll && (
              <button
                type="button"
                onClick={rollEvasion}
                disabled={diceRolling || !reactionReady}
                title={reactionReady ? 'Ухилення — реакція (кубик навички)' : 'Реакція недоступна: немає залишеної дії або її вже використано'}
                className="inline-flex items-center justify-center gap-1 text-accent cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Dices size={14} />
              </button>
            )}
          </div>
        </td>
        <td className={cellClass}>
          {canEditHp ? (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => stepHp(-1)} aria-label="-1 ХП" className="p-1 text-text-dim hover:text-danger">
                <Minus size={14} />
              </button>
              <input
                className={`${compactInputClass} w-14 text-center`}
                value={hpDraft ?? (local.health ?? '')}
                onFocus={() => setHpDraft('')}
                onChange={(e) => setHpDraft(e.target.value)}
                onBlur={commitHp}
                onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
              />
              <button type="button" onClick={() => stepHp(1)} aria-label="+1 ХП" className="p-1 text-text-dim hover:text-sage">
                <Plus size={14} />
              </button>
            </div>
          ) : (
            <span className="text-text">{hpDisplay}</span>
          )}
        </td>
        <td className={cellClass}>
          <div className="flex items-center gap-1">
            {isMine ? (
              <IntInput
                className={`${compactInputClass} w-14 text-center`}
                value={local.initiative}
                title={initiativeHint}
                onChange={(v) => setLocal((p) => ({ ...p, initiative: v }))}
                onBlur={() => commit('initiative')}
              />
            ) : (
              <span className="text-text">{combatant.initiative ?? '—'}</span>
            )}
            {canRoll && (
              <button
                type="button" onClick={rollInitiative} disabled={diceRolling}
                title="Кинути ініціативу (кубик за рівнем Спритності)"
                className="inline-flex items-center justify-center text-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Dices size={14} />
              </button>
            )}
          </div>
        </td>
        <td className={cellClass}>
          <ActionsCell row={actionsCell} />
        </td>
        <td className={cellClass}>
          {isMine ? (
            <input
              className={`${compactInputClass} min-w-[130px] flex-1`}
              value={local.notes ?? ''}
              onChange={(e) => setLocal((p) => ({ ...p, notes: e.target.value }))}
              onBlur={() => commit('notes')}
            />
          ) : (
            <span className="text-text">{combatant.notes || '—'}</span>
          )}
        </td>
      </tr>
    );
  }

  return (
    <tr ref={rowRef} className={rowClass}>
      <td className={cellClass}>
        {canEditFully && isNpc ? (
          <input
            className={`${compactInputClass} min-w-[110px]`}
            value={local.name}
            onChange={(e) => setLocal((p) => ({ ...p, name: e.target.value }))}
            onBlur={() => commit('name')}
          />
        ) : (
          <span className="text-text">{combatant.name}</span>
        )}
        <CombatEffectBadges effects={effects} combatant={combatant} sheet={sheet} />
      </td>
      <td className={cellClass}>
        {canEditFully && isNpc ? (
          <IntInput
            className={`${compactInputClass} w-14 text-center`}
            value={local.passive_defense}
            onChange={(v) => setLocal((p) => ({ ...p, passive_defense: v }))}
            onBlur={() => commit('passive_defense')}
          />
        ) : (
          <span className="text-text">{combatant.passive_defense ?? '—'}</span>
        )}
      </td>
      <td className={cellClass}>
        <div className="flex items-center gap-1">
          {canEditFully ? (
            <IntInput
              className={`${compactInputClass} w-14 text-center`}
              value={local.active_defense}
              onChange={(v) => setLocal((p) => ({ ...p, active_defense: v }))}
              onBlur={() => commit('active_defense')}
            />
          ) : (
            <span className="text-text">{combatant.active_defense ?? '—'}</span>
          )}
          {canRoll && (
            <button
              type="button"
              onClick={rollEvasion}
              disabled={diceRolling || !reactionReady}
              title={reactionReady ? 'Ухилення — реакція (кубик навички)' : 'Реакція недоступна: немає залишеної дії або її вже використано'}
              className="inline-flex items-center justify-center gap-1 text-accent cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Dices size={14} />
            </button>
          )}
        </div>
      </td>
      <td className={cellClass}>
        {canEditHp ? (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => stepHp(-1)} aria-label="-1 ХП" className="p-1 text-text-dim hover:text-danger">
              <Minus size={14} />
            </button>
            <input
              className={`${compactInputClass} w-14 text-center`}
              value={hpDraft ?? (local.health ?? '')}
              onFocus={() => setHpDraft('')}
              onChange={(e) => setHpDraft(e.target.value)}
              onBlur={commitHp}
              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
            />
            <button type="button" onClick={() => stepHp(1)} aria-label="+1 ХП" className="p-1 text-text-dim hover:text-sage">
              <Plus size={14} />
            </button>
            <span className="text-text-dim">/</span>
            <IntInput
              className={`${compactInputClass} w-12 text-center`}
              value={local.max_health}
              onChange={(v) => setLocal((p) => ({ ...p, max_health: v }))}
              onBlur={() => commit('max_health')}
            />
          </div>
        ) : (
          <span className="text-text">{hpDisplay}</span>
        )}
      </td>
      <td className={cellClass}>
        <div className="flex items-center gap-1">
          {canEditFully ? (
            <IntInput
              className={`${compactInputClass} w-14 text-center`}
              value={local.initiative}
              title={initiativeHint}
              onChange={(v) => setLocal((p) => ({ ...p, initiative: v }))}
              onBlur={() => commit('initiative')}
            />
          ) : (
            <span className="text-text">{combatant.initiative ?? '—'}</span>
          )}
          {canRoll && (
            <button
              type="button" onClick={rollInitiative} disabled={diceRolling}
              title="Кинути ініціативу (кубик за рівнем Спритності)"
              className="inline-flex items-center justify-center text-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Dices size={14} />
            </button>
          )}
        </div>
      </td>
      <td className={cellClass}>
        <ActionsCell row={actionsCell} />
      </td>
      <td className={cellClass}>
        {canEditFully ? (
          <input
            className={`${compactInputClass} min-w-[130px] flex-1`}
            value={local.notes ?? ''}
            onChange={(e) => setLocal((p) => ({ ...p, notes: e.target.value }))}
            onBlur={() => commit('notes')}
          />
        ) : (
          <span className="text-text">{combatant.notes || '—'}</span>
        )}
      </td>
      <td className={cellClass}>
        {canEditFully ? (
          <input
            className={`${compactInputClass} min-w-[130px] flex-1`}
            value={local.description ?? ''}
            onChange={(e) => setLocal((p) => ({ ...p, description: e.target.value }))}
            onBlur={() => commit('description')}
          />
        ) : (
          <span className="text-text">{combatant.description || '—'}</span>
        )}
      </td>
      {isGm && (
        <td className={`${cellClass} whitespace-nowrap`}>
          <div className="flex items-center gap-1">
            {isNpc && (
              <button
                type="button"
                onClick={toggleHidden}
                aria-label={combatant.is_hidden ? 'Показати гравцям' : 'Приховати від гравців'}
                className="p-1 text-text-dim hover:text-accent"
              >
                {combatant.is_hidden ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            )}
            <button type="button" onClick={handleRemove} aria-label="Прибрати з бою" className="p-1 text-text-dim hover:text-danger">
              <Trash2 size={15} />
            </button>
          </div>
        </td>
      )}
    </tr>
  );
}

// ================================================================
// Додавання комбатантів: гравець із кампанії (ім'я/пасивний захист/
// здоров'я підтягуються з листа персонажа й лишаються readonly у таблиці)
// або кастомний NPC (усі поля вручну).
// ================================================================

function AddCombatantBar({ campaignId, sceneId, characters, combatants, onAdded }) {
  const [mode, setMode] = useState(null); // null | 'player' | 'npc'

  const attachedCharacterIds = new Set(combatants.map((c) => c.character_id).filter(Boolean));
  const availableCharacters = characters.filter((c) => !attachedCharacterIds.has(c.character_id));

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="ghost" onClick={() => setMode('player')}>
        <Plus size={14} /> Додати гравця
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setMode('npc')}>
        <Plus size={14} /> Додати NPC
      </Button>

      <AddPlayerSheet
        open={mode === 'player'}
        campaignId={campaignId}
        sceneId={sceneId}
        characters={availableCharacters}
        onClose={() => setMode(null)}
        onAdded={({ keepOpen }) => { if (!keepOpen) setMode(null); onAdded(); }}
      />
      <AddNpcSheet
        open={mode === 'npc'}
        campaignId={campaignId}
        sceneId={sceneId}
        onClose={() => setMode(null)}
        onAdded={() => { setMode(null); onAdded(); }}
      />
    </div>
  );
}

function AddPlayerSheet({ open, campaignId, sceneId, characters, onClose, onAdded }) {
  const [selected, setSelected] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setSelected(new Set()); setError(''); }
  }, [open]);

  if (!open) return null;

  // Уже додані зникають зі списку, тож рахуємо лише видимих.
  const chosen = characters.filter((c) => selected.has(c.character_id));
  const allChosen = characters.length > 0 && chosen.length === characters.length;

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const addOne = async (characterId) => {
    const { character, equipment, skills } = await characterApi.getSheet(characterId);
    await campaignApi.addCombatant(campaignId, sceneId, {
      character_id: characterId,
      name: character.name,
      passive_defense: computePassiveDefense(equipment, character.defense_bonus),
      health: character.current_hp,
      max_health: computeMaxHp(character, skills),
      temp_hp: character.temp_hp ?? 0,
    });
  };

  const handleAdd = async () => {
    setSaving(true);
    setError('');
    const failed = [];
    for (const c of chosen) {
      try {
        await addOne(c.character_id);
      } catch (err) {
        failed.push({ ...c, message: err.response?.data?.message });
      }
    }
    setSaving(false);
    setSelected(new Set(failed.map((c) => c.character_id)));
    if (failed.length) {
      setError(`Не вдалось додати: ${failed.map((c) => c.character_name).join(', ')}. ${failed[0].message ?? ''}`);
    }
    onAdded({ keepOpen: failed.length > 0 });
  };

  return (
    <Sheet open={open} onClose={onClose} title="Додати гравців з кампанії">
      <div className="flex flex-col gap-4">
        {characters.length === 0 ? (
          <p className="text-sm text-text-dim">Усі персонажі кампанії вже в бою.</p>
        ) : (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 border-b border-border pb-2 text-sm font-semibold text-text">
              <input
                type="checkbox"
                checked={allChosen}
                disabled={saving}
                onChange={() => setSelected(new Set(allChosen ? [] : characters.map((c) => c.character_id)))}
              />
              Обрати всіх
            </label>
            {characters.map((c) => (
              <label key={c.character_id} className="flex items-center gap-2 py-1 text-sm text-text">
                <input
                  type="checkbox"
                  checked={selected.has(c.character_id)}
                  disabled={saving}
                  onChange={() => toggle(c.character_id)}
                />
                {c.character_name} <span className="text-text-dim">({c.owner_username})</span>
              </label>
            ))}
          </div>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <Button onClick={handleAdd} disabled={chosen.length === 0 || saving}>
          {saving ? 'Додавання...' : `Додати в бій${chosen.length ? ` (${chosen.length})` : ''}`}
        </Button>
      </div>
    </Sheet>
  );
}

function AddNpcSheet({ open, campaignId, sceneId, onClose, onAdded }) {
  const [subMode, setSubMode] = useState('compendium'); // 'manual' | 'compendium'
  const [form, setForm] = useState(EMPTY_NPC_FORM);
  const [loadout, setLoadout] = useState({ equipment: [], spells: [], abilities: [] });
  const [catalogs, setCatalogs] = useState(null); // { equipment: Map, spells: Map, abilities: Map }
  const [saving, setSaving] = useState('');       // '' | 'temp' | 'npc' | 'creature'
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setSubMode('compendium'); setForm(EMPTY_NPC_FORM); setError('');
      setLoadout({ equipment: [], spells: [], abilities: [] });
    }
  }, [open]);

  // Каталоги потрібні лише щоб показати назви обраних предметів/заклинань/вмінь.
  useEffect(() => {
    if (!open || subMode !== 'manual' || catalogs) return;
    Promise.all([equipmentApi.getAll(), spellbookApi.getAll(), abilitiesApi.getAll()].map((p) => p.catch(() => [])))
      .then(([eq, sp, ab]) => setCatalogs({
        equipment: new Map(eq.map((i) => [i.id, i])),
        spells: new Map(sp.map((i) => [i.id, i])),
        abilities: new Map(ab.map((i) => [i.id, i])),
      }));
  }, [open, subMode, catalogs]);

  if (!open) return null;

  const setText = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));
  const setInt = (key) => (v) => setForm((prev) => ({ ...prev, [key]: v }));
  const setAttr = (key) => (e) => setForm((prev) => ({ ...prev, [key]: Number(e.target.value) }));

  // Пасивний захист = захист обладунку зі спорядження (якщо кілька — найкращий,
  // одягнути можна лише один) або вписана база, плюс бонус особливих умов.
  const armorDefense = Math.max(0, ...loadout.equipment.map((id) => {
    const item = catalogs?.equipment.get(id);
    return item?.type === 'armor' ? (item.defense_value || 0) : 0;
  }));
  const passiveDefense = (form.auto_defense ? armorDefense : form.passive_defense) + (form.defense_bonus || 0);

  // [list key, id field on attached rows, joined-item key the picker reads]
  const attach = (list, idField, itemKey) => ({
    attached: loadout[list].map((id) => ({ [idField]: id, [itemKey]: catalogs?.[list].get(id) })),
    attachedIdField: idField,
    onAdd: (id) => setLoadout((prev) => (prev[list].includes(id) ? prev : { ...prev, [list]: [...prev[list], id] })),
    onRemove: (id) => setLoadout((prev) => ({ ...prev, [list]: prev[list].filter((x) => x !== id) })),
  });

  // mode: 'temp' — істота лише для цього бою (зникне з комбатантом);
  // 'npc' / 'creature' — одразу зберегти в каталог НІПів / бестіарій.
  const handleAdd = async (mode) => {
    if (!form.name.trim()) { setError('Вкажіть імʼя'); return; }
    setSaving(mode);
    setError('');
    try {
      const record = {
        name: form.name.trim(),
        description: form.description,
        health_die_override: form.health_die || null,
        ...Object.fromEntries(ATTRIBUTE_KEYS.map((k) => [k, Number(form[k])])),
      };
      const kind = mode === 'npc' ? STAT_BLOCK_KINDS.npc : STAT_BLOCK_KINDS.creature;
      const created = await kind.api.create(mode === 'temp' ? { ...record, is_temporary: true } : record);
      try {
        await Promise.all([
          ...loadout.equipment.map((id) => kind.api.addEquipment(created.id, id)),
          ...loadout.spells.map((id) => kind.api.addSpell(created.id, id)),
          ...loadout.abilities.map((id) => kind.api.addAbility(created.id, id)),
        ]);
        await campaignApi.addCombatantsFromCompendium(campaignId, sceneId, {
          compendium_entry_id: created.id,
          quantity: 1,
          health: form.health || undefined,
          max_health: form.max_health || undefined,
          passive_defense: passiveDefense,
          notes: form.notes,
          description: form.description,
        });
      } catch (err) {
        // Не лишаємо напівстворений запис — особливо тимчасовий, якого ніхто не побачить.
        if (mode === 'temp') await kind.api.remove(created.id).catch(() => {});
        throw err;
      }
      onAdded();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось додати NPC');
    } finally {
      setSaving('');
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Новий NPC" size="xl">
      <div className="flex flex-col gap-4">
        <div className="inline-flex self-start overflow-hidden rounded-lg border border-border">
          <button
            type="button" onClick={() => setSubMode('manual')}
            className={`min-h-9 px-4 text-sm font-semibold ${subMode === 'manual' ? 'bg-accent text-bg' : 'bg-surface text-text-dim'}`}
          >
            Вручну
          </button>
          <button
            type="button" onClick={() => setSubMode('compendium')}
            className={`min-h-9 border-l border-border px-4 text-sm font-semibold ${subMode === 'compendium' ? 'bg-accent text-bg' : 'bg-surface text-text-dim'}`}
          >
            З НІПів та істот
          </button>
        </div>

        {subMode === 'compendium' ? (
          <CompendiumNpcFields campaignId={campaignId} sceneId={sceneId} onAdded={onAdded} />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="flex flex-col gap-4">
                <Field label="Імʼя">
                  <input className={inputClass} value={form.name} onChange={setText('name')} maxLength={200} />
                </Field>

                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-text-dim">Рівні характеристик</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {ATTRIBUTE_KEYS.map((key) => (
                      <Field key={key} label={ATTRIBUTE_LABELS[key]}>
                        <select className={inputClass} value={form[key]} onChange={setAttr(key)}>
                          {ATTRIBUTE_LEVELS.map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </Field>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-text-dim">
                    Від рівнів залежать кубики навичок, ухилення й ініціативи — їх кидають у бою.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field label="Кубик здоров'я">
                    <select className={inputClass} value={form.health_die} onChange={setText('health_die')}>
                      <option value="">Авто (d6)</option>
                      {HEALTH_DICE.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </Field>
                  <span />
                  <Field label="Здоров'я">
                    <IntInput className={inputClass} value={form.health} onChange={setInt('health')} placeholder="авто" />
                  </Field>
                  <Field label="Макс. здоров'я">
                    <IntInput className={inputClass} value={form.max_health} onChange={setInt('max_health')} placeholder="авто" />
                  </Field>
                </div>
                <p className="-mt-2 text-xs text-text-dim">
                  Порожнє здоровʼя розраховується з Тілобудови: кількість кубиків залежить від її рівня, ранг — від обраного кубика.
                </p>

                <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                  <label className="flex items-center gap-2 text-sm text-text">
                    <input
                      type="checkbox" checked={form.auto_defense}
                      onChange={(e) => setForm((prev) => ({ ...prev, auto_defense: e.target.checked }))}
                    />
                    Пасивний захист від обладунку зі спорядження
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    {form.auto_defense ? (
                      <Field label="Захист обладунку">
                        <input className={inputClass} value={armorDefense} readOnly />
                      </Field>
                    ) : (
                      <Field label="Пасивний захист">
                        <IntInput className={inputClass} value={form.passive_defense} onChange={setInt('passive_defense')} />
                      </Field>
                    )}
                    <Field label="Особливі умови (+ до захисту)">
                      <IntInput className={inputClass} value={form.defense_bonus} onChange={setInt('defense_bonus')} />
                    </Field>
                  </div>
                  <p className="text-xs text-text-dim">Підсумковий пасивний захист: <b className="text-text">{passiveDefense}</b></p>
                </div>

                <Field label="Примітки">
                  <input className={inputClass} value={form.notes} onChange={setText('notes')} />
                </Field>
                <Field label="Опис">
                  <textarea className={`${inputClass} resize-y`} rows={3} value={form.description} onChange={setText('description')} />
                </Field>
              </div>

              <div className="flex flex-col gap-5">
                <CatalogAttachPicker
                  label="Спорядження" addLabel="Додати предмет" catalogApi={equipmentApi}
                  itemMeta={(item) => item.damage_die || (item.defense_value != null ? `захист ${item.defense_value}` : '')}
                  {...attach('equipment', 'equipment_id', 'equipment')}
                />
                <CatalogAttachPicker
                  label="Заклинання" addLabel="Додати заклинання" catalogApi={spellbookApi}
                  itemMeta={(item) => item.spell_kind || ''}
                  {...attach('spells', 'spell_id', 'spell')}
                />
                <CatalogAttachPicker
                  label="Вміння" addLabel="Додати вміння" catalogApi={abilitiesApi}
                  itemMeta={(item) => (item.archetypes || []).join(', ')}
                  {...attach('abilities', 'ability_id', 'ability')}
                />
              </div>
            </div>

            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button onClick={() => handleAdd('temp')} disabled={!!saving} className="sm:flex-1">
                {saving === 'temp' ? 'Додавання...' : 'Додати в бій'}
              </Button>
              <Button variant="ghost" onClick={() => handleAdd('npc')} disabled={!!saving}>
                {saving === 'npc' ? 'Збереження...' : 'Зберегти як НІПа й додати'}
              </Button>
              <Button variant="ghost" onClick={() => handleAdd('creature')} disabled={!!saving}>
                {saving === 'creature' ? 'Збереження...' : 'Зберегти в бестіарій й додати'}
              </Button>
            </div>
            <p className="-mt-2 text-xs text-text-dim">
              «Додати в бій» створює істоту лише для цього бою — після видалення з бою вона зникне.
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}

// Autocomplete over NPCs + Bestiary together (two services, one list) + a quantity —
// stats aren't entered here: the backend computes each clone's starting
// health/active_defense/initiative from the entry's attributes.
function CompendiumNpcFields({ campaignId, sceneId, onAdded }) {
  const [entries, setEntries] = useState([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // compendium_entry_id accepts either kind — NPC and creature ids never
    // collide (they shared one table before the split).
    Promise.all([npcsApi.list().catch(() => []), bestiaryApi.list().catch(() => [])])
      .then(([npcs, creatures]) => setEntries([
        ...npcs.map((n) => ({ ...n, entity_type: 'npc' })),
        ...creatures.map((c) => ({ ...c, entity_type: 'creature' })),
      ].sort((a, b) => a.name.localeCompare(b.name))));
  }, []);

  const filtered = search.trim() && !selected
    ? entries.filter((e) => e.name?.toLowerCase().includes(search.toLowerCase())).slice(0, 20)
    : [];

  const handleSelect = (entry) => {
    setSelected(entry);
    setSearch(entry.name);
  };

  const handleAdd = async () => {
    if (!selected) { setError('Оберіть НІПа чи істоту'); return; }
    setSaving(true);
    setError('');
    try {
      await campaignApi.addCombatantsFromCompendium(campaignId, sceneId, {
        compendium_entry_id: selected.id, quantity,
      });
      onAdded();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось додати');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Field label="Пошук НІПів та істот">
        <input
          className={inputClass}
          value={search}
          onChange={(e) => { setSearch(e.target.value); setSelected(null); }}
          placeholder="Імʼя НІПа чи істоти..."
        />
        {filtered.length > 0 && (
          <div className="mt-1.5 max-h-[180px] overflow-y-auto rounded-lg border border-border bg-surface">
            {filtered.map((entry) => (
              <button
                key={entry.id} type="button"
                onClick={() => handleSelect(entry)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-surface-hover"
              >
                <span className="text-text">{entry.name}</span>
                <span className="text-xs text-text-dim">{entry.entity_type === 'npc' ? 'НІП' : 'Істота'}</span>
              </button>
            ))}
          </div>
        )}
      </Field>

      {selected && (
        <Field label="Кількість" hint="Кожен клон отримає власне здоровʼя/захист/ініціативу, розраховані з атрибутів.">
          <IntInput className={inputClass} value={quantity} min={1} onChange={setQuantity} />
        </Field>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
      <Button onClick={handleAdd} disabled={!selected || saving}>
        {saving ? 'Додавання...' : quantity > 1 ? `Додати ${quantity} у бій` : 'Додати в бій'}
      </Button>
    </>
  );
}

// ================================================================
// Фон бойової сцени: завантаження через media-service, показ під таблицею.
// ================================================================

function SceneImage({ campaignId, scene, isGm, onChanged }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  if (!isGm && !scene.image_url) return null;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setError('Файл завеликий — максимум 10 МБ'); return; }

    setError('');
    setUploading(true);
    try {
      const url = await mediaApi.upload(file, { entityType: 'combat-scene', entityId: scene.id });
      await campaignApi.updateCombatScene(campaignId, scene.id, { image_url: url });
      await onChanged();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось завантажити зображення');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="m-0 font-display text-base text-text">Карта сцени</h3>
        {isGm && (
          <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            <Upload size={14} /> {uploading ? 'Завантаження...' : 'Завантажити'}
          </Button>
        )}
      </div>

      {error && <p className="mb-2 text-xs text-danger">{error}</p>}

      {scene.image_url ? (
        <img src={scene.image_url} alt="" className="max-h-[420px] w-full rounded-lg border border-border object-contain" />
      ) : (
        <p className="text-sm text-text-dim">Зображення сцени ще не завантажено.</p>
      )}

      {isGm && (
        <input ref={fileRef} type="file" accept={ACCEPTED_IMAGE_TYPES} className="hidden" onChange={handleFile} />
      )}
    </Card>
  );
}
