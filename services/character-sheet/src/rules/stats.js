// Базові характеристики листа, потрібні правилам станів і відпочинку
// (максимум здоровʼя, енергії, героїчних дій). Це дзеркало констант
// frontend (services/frontend/src/constants/characterSheet.js) — лише базові
// таблиці; таблиці станів живуть тільки в conditions.js.

const SKILL_KEYS = [
  'evasion', 'acrobatics', 'stealth', 'sleight_of_hand',
  'strength', 'immunity', 'magic_sense', 'endurance',
  'history', 'nature', 'erudition', 'mysticism',
  'intuition', 'spellcasting', 'cleverness', 'perception',
  'will', 'deception', 'artistry', 'persuasion',
];
const AGILITY_SKILLS = ['evasion', 'acrobatics', 'stealth', 'sleight_of_hand'];
const PHYSIQUE_SKILLS = ['strength', 'immunity', 'magic_sense', 'endurance'];
const WISDOM_SKILLS = ['intuition', 'spellcasting', 'cleverness', 'perception'];
const CHARISMA_SKILLS = ['will', 'deception', 'artistry', 'persuasion'];

// Рівень Тілобудови → кількість кубиків здоровʼя.
// Рівні 7–8 дають лише навички 16+ (їх призначає тільки майстер).
const PHYSIQUE_HEALTH = { 1: 6, 2: 11, 3: 15, 4: 18, 5: 20, 6: 21, 7: 24, 8: 32 };
// Мінімальне значення навички, що тримає характеристику на рівні.
const LEVEL_MIN_VALUE = { 1: 1, 2: 4, 3: 6, 4: 8, 5: 10, 6: 12, 7: 16, 8: 20 };
// Вище за цей рівень навичку не підіймає ні гравець, ні крити/натхнення —
// лише майстер (до SKILL_MAX).
const PLAYER_SKILL_MAX = 12;
const SKILL_MAX = 20;
// Рівень Мудрості → кількість героїчних дій.
const HEROIC_COUNT = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 8 };
// Рівень Інтелекту → кількість артефактів з налаштуванням.
const ARTIFACT_SLOTS = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 8, 8: 12 };
// Рівень Харизми → кубик ігрового натхнення (1 — нема).
const INSPIRATION_DIE = { 1: null, 2: 'd4', 3: 'd6', 4: 'd8', 5: 'd10', 6: 'd12', 7: '2d8', 8: '2d10' };
// Рівень Спритності → кубик ініціативи (розділ 4.1). На відміну від решти
// кубиків, доходить аж до d20 і далі до складених кубиків, тож власної
// сходинки в DIE_LADDER не має.
const AGILITY_INITIATIVE = { 1: 'd4', 2: 'd6', 3: 'd8', 4: 'd10', 5: 'd12', 6: 'd20', 7: '2d8+4', 8: '2d10+5' };

// multiplier — K (енергія, кубики d4 повноцінного відпочинку);
// healingDie — на ранг нижче за кубик здоровʼя.
const ARCHETYPES = {
  fighter:     { multiplier: 2, healthDie: 10, healingDie: 8 },
  rogue:       { multiplier: 4, healthDie: 8,  healingDie: 6 },
  spellcaster: { multiplier: 6, healthDie: 6,  healingDie: 4 },
};

// Сходинка кубиків-модифікаторів навички (мітки). Кубики 16+ — складені.
const DIE_LADDER = [null, 'd4', 'd6', 'd8', 'd10', 'd12', '3d4+4', '3d6+4'];

function valueToLevel(value) {
  if (value >= 20) return 8;
  if (value >= 16) return 7;
  if (value >= 12) return 6;
  if (value >= 10) return 5;
  if (value >= 8) return 4;
  if (value >= 6) return 3;
  if (value >= 4) return 2;
  return 1;
}

// Кубик-модифікатор навички (мітка): 1–3 — нема (null), 4–5 d4, … 12–15 d12,
// 16–19 3d4+4, 20 3d6+4.
function skillDie(value) {
  if (value >= 20) return '3d6+4';
  if (value >= 16) return '3d4+4';
  if (value >= 12) return 'd12';
  if (value >= 10) return 'd10';
  if (value >= 8) return 'd8';
  if (value >= 6) return 'd6';
  if (value >= 4) return 'd4';
  return null;
}

// Кубик на ranks рангів нижче (d4 → без кубика). Кубик поза сходинкою
// (ініціатива d20, 2d8+4 …) рангами не зсувається.
function lowerRank(die, ranks = 1) {
  if (die == null) return null;
  const idx = DIE_LADDER.indexOf(die);
  if (idx < 0) return die;
  return DIE_LADDER[Math.max(0, idx - ranks)];
}

// Кубик на ranks рангів вище (вище за 3d6+4 нема).
function raiseRank(die, ranks = 1) {
  if (die == null) return ranks > 0 ? DIE_LADDER[1] : null; // не було кубика → d4
  const idx = DIE_LADDER.indexOf(die);
  if (idx < 0) return die;
  return DIE_LADDER[Math.min(DIE_LADDER.length - 1, idx + ranks)];
}

function skillValues(skills) {
  const map = {};
  for (const s of skills || []) {
    if (s && typeof s === 'object' && s.skill_key) map[s.skill_key] = Number(s.value) || 0;
  }
  return map;
}

function characteristicLevel(skills, keys) {
  const values = skillValues(skills);
  return valueToLevel(Math.min(...keys.map((k) => values[k] ?? 1)));
}

const physiqueLevel = (skills) => characteristicLevel(skills, PHYSIQUE_SKILLS);
const agilityLevel = (skills) => characteristicLevel(skills, AGILITY_SKILLS);
// Кубик ініціативи персонажа — за рівнем Спритності.
const initiativeDie = (skills) => AGILITY_INITIATIVE[agilityLevel(skills)] ?? 'd4';

function conditionLevelSum(conditions) {
  return (Array.isArray(conditions) ? conditions : []).reduce((s, c) => s + (Number(c?.level) || 0), 0);
}

// Поточний максимум здоровʼя: сума незакреслених кубиків. Кожен рівень
// стану закреслює найбільший доступний кубик (кубики зберігаються
// відсортованими за зростанням, тож закреслюються останні).
function maxHp(character, skills, conditions = character.conditions) {
  const maxDice = PHYSIQUE_HEALTH[physiqueLevel(skills)] ?? 6;
  const active = (character.health_dice_values || []).slice(0, Math.max(0, maxDice - conditionLevelSum(conditions)));
  return active.reduce((s, v) => s + (Number(v) || 0), 0);
}

function baseMaxMagic(archetype, skills) {
  const magicSense = skillValues(skills).magic_sense ?? 1;
  return magicSense * (ARCHETYPES[archetype]?.multiplier ?? 0);
}

const heroicTotal = (skills) => HEROIC_COUNT[characteristicLevel(skills, WISDOM_SKILLS)] ?? 0;

module.exports = {
  SKILL_KEYS, AGILITY_SKILLS, PHYSIQUE_SKILLS, WISDOM_SKILLS, CHARISMA_SKILLS,
  PHYSIQUE_HEALTH, LEVEL_MIN_VALUE, HEROIC_COUNT, ARTIFACT_SLOTS, INSPIRATION_DIE, AGILITY_INITIATIVE, ARCHETYPES,
  PLAYER_SKILL_MAX, SKILL_MAX,
  valueToLevel, skillDie, lowerRank, raiseRank, skillValues, characteristicLevel,
  physiqueLevel, agilityLevel, initiativeDie,
  conditionLevelSum, maxHp, baseMaxMagic, heroicTotal,
};
