export const ARCHETYPES = {
  fighter: {
    label: 'Бійці', healthDie: 'd10', magicMult: 2,
    description: 'Архетип прямого бою — атаки, ухилення та бойові маневри. Магія доступна, але не така потужна, як у чаклунів чи пройдисвітів.',
  },
  spellcaster: {
    label: 'Чаклуни', healthDie: 'd6', magicMult: 6,
    description: 'Архетип, найтісніше пов\'язаний із магією — найбільше магічної енергії та найрізноманітніший арсенал чаротворчих здібностей.',
  },
  rogue: {
    label: 'Пройдисвіти', healthDie: 'd8', magicMult: 4,
    description: 'Універсал з доступом і до бойових, і до магічних гілок розвитку. Не домінує ніде, зате винагороджується за різноманітність дій.',
  },
};

// Same {color, bg} badge pattern as NATURE_TYPES (constants/spellbook.js) —
// text colored as the hue, translucent tint as background. Kept centralized
// here (not duplicated per-page) since both CharacterList and CharacterNew
// badge archetypes.
export const ARCHETYPE_COLORS = {
  fighter:     { color: '#24223f', bg: 'rgba(36,34,63,0.12)' },
  spellcaster: { color: '#4d2741', bg: 'rgba(77,39,65,0.12)' },
  rogue:       { color: '#223f27', bg: 'rgba(34,63,39,0.12)' },
};

// Lightened hues of ARCHETYPE_COLORS for legibility against the dark-theme
// surface — same keys, picked via useTheme() at the call site.
export const ARCHETYPE_COLORS_DARK = {
  fighter:     { color: '#8886c9', bg: 'rgba(136,134,201,0.12)' },
  spellcaster: { color: '#cf82ab', bg: 'rgba(207,130,171,0.12)' },
  rogue:       { color: '#6fbf7a', bg: 'rgba(111,191,122,0.12)' },
};

// Старі фіксовані раси персонажа. Нові персонажі беруть расу з компендіуму
// (admin.site_configs → character_races); ці назви лишились лише як запасні для
// персонажів, яких не вдалося зіставити з расою компендіуму (див. raceLabel).
export const RACES = {
  human: {
    label: 'Люди', ability: 'Спритність від народження',
    description: 'Швидкоплинна й адаптивна натура — навички Спритності при створенні персонажа починаються з 2 замість 1.',
  },
  gnome: {
    label: 'Гноми', ability: 'Природна мудрість',
    description: 'Розважливість, властива народу гномів, — навички Мудрості при створенні персонажа починаються з 2 замість 1.',
  },
  dwarf: {
    label: 'Дворфи', ability: 'Міцна статура',
    description: 'Витривала й загартована природа — навички Тілобудови при створенні персонажа починаються з 2 замість 1.',
  },
  elf: {
    label: 'Ельфи', ability: 'Гострий розум',
    description: 'Фейське походження живить кмітливість — навички Інтелекту при створенні персонажа починаються з 2 замість 1.',
  },
  sangvi: {
    label: 'Санґви', ability: 'Розмаїття кровей',
    description: 'Нащадок кількох народів одразу — замість бонусу до однієї характеристики отримує на 4 очки більше при розподілі навичок.',
  },
  nephilim: {
    label: 'Нефіліми', ability: 'Надприродна харизма',
    description: 'Надприродне походження вирізняє серед інших — навички Харизми при створенні персонажа починаються з 2 замість 1.',
  },
  other: {
    label: 'Інший народ', ability: '—',
    description: 'Принципово інший шлях, що не підпадає під жодну з відомих особливостей.',
  },
};

// Characteristic groups: each contains 4 skills
export const CHARACTERISTICS = [
  {
    key: 'agility',
    label: 'Спритність',
    effect: (level) => AGILITY_INITIATIVE[level],
    effectLabel: 'Кубик ініціативи',
    skills: [
      { key: 'evasion',        label: 'Ухилення' },
      { key: 'acrobatics',     label: 'Акробатика' },
      { key: 'stealth',        label: 'Непомітність' },
      { key: 'sleight_of_hand', label: 'Вправність рук' },
    ],
  },
  {
    key: 'physique',
    label: 'Тілобудова',
    effect: (level) => PHYSIQUE_HEALTH[level],
    effectLabel: 'Кістки здоров\'я',
    skills: [
      { key: 'strength',    label: 'Сила' },
      { key: 'immunity',    label: 'Імунітет' },
      { key: 'magic_sense', label: 'Чуття магії' },
      { key: 'endurance',   label: 'Витривалість' },
    ],
  },
  {
    key: 'intellect',
    label: 'Інтелект',
    effect: (level) => ARTIFACT_SLOTS[level],
    effectLabel: 'Магічні артефакти',
    skills: [
      { key: 'history',    label: 'Історія' },
      { key: 'nature',     label: 'Природа' },
      { key: 'erudition',  label: 'Ерудиція' },
      { key: 'mysticism',  label: 'Містицизм' },
    ],
  },
  {
    key: 'wisdom',
    label: 'Мудрість',
    effect: (level) => WISDOM_HEROIC[level],
    effectLabel: 'Героїчних дій',
    skills: [
      { key: 'intuition',    label: 'Інтуїція' },
      { key: 'spellcasting', label: 'Чарування' },
      { key: 'cleverness',   label: 'Кмітливість' },
      { key: 'perception',   label: 'Спостережливість' },
    ],
  },
  {
    key: 'charisma',
    label: 'Харизма',
    effect: (level) => CHARISMA_INSPIRATION[level],
    effectLabel: 'Кубик натхнення',
    skills: [
      { key: 'will',        label: 'Воля' },
      { key: 'deception',   label: 'Обман' },
      { key: 'artistry',    label: 'Артистизм' },
      { key: 'persuasion',  label: 'Переконливість' },
    ],
  },
];

// Найвище можливе значення навички без бонусів раси.
export const BASE_SKILL_MAX = 12;

// Навичку вище BASE_SKILL_MAX гравець не здобуває ні критами, ні натхненням,
// ні наративно — її призначає лише майстер (до GM_SKILL_MAX). Рівні 13–15 ще
// належать до 6-го рівня характеристики, 16–19 — до 7-го, 20 — до 8-го.
export const GM_SKILL_MAX = 20;

// Раса (з конфігу адміна) може давати кожній характеристиці бонус/штраф до
// значення навичок (value_bonus) і/або до їхньої стелі (max_bonus) —
// characteristic_bonuses: [{ characteristic, value_bonus?, max_bonus? }].
// Повертає { valueBonus, maxBonus } — по { skill_key: n } кожне, суму
// бонусів усіх характеристик раси (на навичку впливає лише одна
// характеристика, тож по суті завжди один доданок).
export function raceSkillAdjustments(race) {
  const valueBonus = {};
  const maxBonus = {};
  for (const cb of race?.characteristic_bonuses ?? []) {
    const char = CHARACTERISTICS.find((c) => c.key === cb.characteristic);
    if (!char) continue;
    for (const sk of char.skills) {
      if (cb.value_bonus) valueBonus[sk.key] = (valueBonus[sk.key] || 0) + cb.value_bonus;
      if (cb.max_bonus) maxBonus[sk.key] = (maxBonus[sk.key] || 0) + cb.max_bonus;
    }
  }
  return { valueBonus, maxBonus };
}

// Ефективна стеля навички skillKey для цієї раси (типово 12).
export function skillMaxFor(race, skillKey) {
  const { maxBonus } = raceSkillAdjustments(race);
  return Math.max(1, Math.min(BASE_SKILL_MAX, BASE_SKILL_MAX + (maxBonus[skillKey] || 0)));
}

// minimum skill value required to keep characteristic at a given level
export const LEVEL_MIN_VALUE = { 1: 1, 2: 4, 3: 6, 4: 8, 5: 10, 6: 12, 7: 16, 8: 20 };

// Progress circles per skill; filling them all and improving once more
// raises the skill one level. See migration 69.
export const SKILL_PROGRESS_MARKS = 4;

// value → level (1..8)
export function valueToLevel(value) {
  if (value >= 20)  return 8;
  if (value >= 16)  return 7;
  if (value >= 12)  return 6;
  if (value >= 10)  return 5;
  if (value >= 8)   return 4;
  if (value >= 6)   return 3;
  if (value >= 4)   return 2;
  return 1;
}

// value → modifier die label (12–15 d12, 16–19 3d4+4, 20 3d6+4)
export function modifierDie(value) {
  if (value >= 20)  return '3d6+4';
  if (value >= 16)  return '3d4+4';
  if (value >= 12)  return 'd12';
  if (value >= 10)  return 'd10';
  if (value >= 8)   return 'd8';
  if (value >= 6)   return 'd6';
  if (value >= 4)   return 'd4';
  return '—';
}

// characteristic level (min of 4 skill values) → level number
export function skillsToCharLevel(skillValues) {
  if (!skillValues.length) return 1;
  const min = Math.min(...skillValues);
  return valueToLevel(min);
}

// Agility level → initiative die
export const AGILITY_INITIATIVE = { 1: 'd4', 2: 'd6', 3: 'd8', 4: 'd10', 5: 'd12', 6: 'd20', 7: '2d8+4', 8: '2d10+5' };

// Physique level → health dice count
export const PHYSIQUE_HEALTH = { 1: 6, 2: 11, 3: 15, 4: 18, 5: 20, 6: 21, 7: 24, 8: 32 };

// Wisdom level → heroic actions count
export const WISDOM_HEROIC = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 8 };

// Intellect level → attuned artifacts count
export const ARTIFACT_SLOTS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 8, 8: 12 };

// Charisma level → inspiration die
export const CHARISMA_INSPIRATION = { 1: '—', 2: 'd4', 3: 'd6', 4: 'd8', 5: 'd10', 6: 'd12', 7: '2d8', 8: '2d10' };

// Archetype healing die (one step below health die)
export const HEALING_DIE = { fighter: 'd8', spellcaster: 'd4', rogue: 'd6' };

// Запасні значення — назви й описи редагує адмін (admin.site_configs
// 'conditions', див. hooks/useCharacterConfig.js). Набір фіксований; ефекти
// рівнів рахує character-sheet (блок effects листа, тексти — condition_levels).
// key — значення type у conditions персонажа.
export const CONDITIONS = [
  { key: 'fatigue', label: 'Втома',   description: '', max_level: 5 },
  { key: 'illness', label: 'Хвороба', description: '', max_level: 5 },
  { key: 'trauma',  label: 'Травма',  description: '', max_level: 5 },
];

export const DAMAGE_DICE = ['d4', 'd6', 'd8', 'd10', 'd12'];

// Coin denominations by mint, from the character-sheet template (ttrpg-system/*.png) —
// each mint has a high/low pair at a fixed rate (1:100) within itself, except
// "Інші" (infernal gold / gemstones aren't a fixed-rate coinage).
// Запасні значення — актуальний список редагує адмін (admin.site_configs
// 'currencies', див. hooks/useCharacterConfig.js). label — назва регіону.
export const CURRENCIES = [
  {
    key: 'great_arbor', label: 'Великий Арбор', description: '', convertible: true, rate: 100,
    high: { key: 'alios', name: 'Альґос', metal: 'золото' },
    low: { key: 'delios', name: 'Дельґос', metal: 'срібло' },
  },
  {
    key: 'three_crowns', label: 'Трикоронний монетний договір', description: '', convertible: true, rate: 100,
    high: { key: 'asim', name: 'Асім', metal: 'золото' },
    low: { key: 'bronvit', name: 'Бронвіт', metal: 'бронза' },
  },
  {
    key: 'karif', label: 'Карифське царство', description: '', convertible: true, rate: 100,
    high: { key: 'tezar', name: 'Тезар', metal: 'бронза' },
    low: { key: 'kuprum', name: 'Купрум', metal: 'бронза' },
  },
  {
    key: 'davlaria', label: 'Давларія', description: '', convertible: true, rate: 100,
    high: { key: 'velykyi_tong', name: 'Великий Тонг', metal: 'бронза' },
    low: { key: 'malyi_tong', name: 'Малий Тонг', metal: 'бронза' },
  },
  {
    key: 'other', label: 'Інші', description: '', convertible: false, rate: null,
    high: { key: 'infernalne_zoloto', name: 'Інфернальне золото', metal: null },
    low: { key: 'samotsvity', name: 'Самоцвіти', metal: 'у золоті' },
  },
];

// Roll starting/additional health dice: dieSize from ARCHETYPES[x].healthDie (e.g. 10 for 'd10'),
// maxDiceCount from PHYSIQUE_HEALTH[physiqueLevel]. Returns the sorted dice pool only — callers
// derive current HP themselves since that depends on context (e.g. crossed-out condition dice).
// Shared by HealthCard on the character sheet (reroll) and the character-creation wizard (initial roll).
export function rollHealthDice(dieSize, maxDiceCount, existing = []) {
  const needed = maxDiceCount - existing.length;
  if (needed <= 0) return existing;
  const newRolls = Array.from({ length: needed }, () => Math.ceil(Math.random() * dieSize));
  return [...existing, ...newRolls].sort((a, b) => a - b);
}
