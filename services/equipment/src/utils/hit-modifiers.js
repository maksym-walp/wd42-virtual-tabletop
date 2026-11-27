// Модифікатори влучання зброї (equipment.weapons.modifiers, міграція 129).
// Той самий формат, що й skill_tree.nodes.modifiers (skill-tree/src/models/
// node-modifier.js), тож трекер бою складає їх разом із модифікаторами
// дерева в один кидок. Сервіси одне одного не імпортують — це свідома копія
// лише потрібної частини: для зброї ціль завжди `attack`, а кількість
// кубиків шкоди (damage_dice) тут не діє, бо належить Майстерності з дерева.
//
// Валідація «тиха», як і в вузлів: невідомий режим просто відкидається, а не
// валить увесь запис (так само і зіпсований імпорт).

const crypto = require('crypto');

const ROLL_MODES = ['adv', 'dis', 'wadv', 'wdis', 'bal', 'ext'];
const VALUE_MODES = ['bonus', 'rank_up', 'rank_down'];
const MODES = [...ROLL_MODES, ...VALUE_MODES];

const MAX_VALUE = 20;
const MAX_NOTE = 200;
const MAX_MODIFIERS = 20;

function sanitizeOne(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!MODES.includes(raw.mode)) return null;

  let value = 0;
  if (VALUE_MODES.includes(raw.mode)) {
    value = Math.trunc(Number(raw.value));
    if (!Number.isFinite(value) || value === 0) return null;
    value = Math.max(-MAX_VALUE, Math.min(MAX_VALUE, value));
    // Ранг — лише вгору чи вниз за назвою режиму, знак зайвий.
    if (raw.mode !== 'bonus') value = Math.abs(value);
  }

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : crypto.randomUUID(),
    target: 'attack',
    mode: raw.mode,
    value,
    situational: raw.situational === true,
    note: typeof raw.note === 'string' ? raw.note.trim().slice(0, MAX_NOTE) : '',
  };
}

function sanitizeHitModifiers(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_MODIFIERS).map(sanitizeOne).filter(Boolean);
}

// → JSON-рядок для параметра jsonb-колонки.
const serializeHitModifiers = (list) => JSON.stringify(sanitizeHitModifiers(list));

module.exports = { sanitizeHitModifiers, serializeHitModifiers };
