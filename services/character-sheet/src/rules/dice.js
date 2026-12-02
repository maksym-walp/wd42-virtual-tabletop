// Кидки, які робить сам сервер (таймер діяльності, відпочинок). Генератор
// випадкових чисел інжектується (rng() ∈ [0, 1)), щоб тести були
// детермінованими. Формат формули — як у dice-roller: dis(1d8), wdis(1d8).

// Скільки разів кидається кожен кубик у режимі; лишається найгірший кидок.
const MODE_TRIES = { normal: 1, dis: 2, wdis: 3 };

function rollDie(sides, rng = Math.random) {
  return Math.floor(rng() * sides) + 1;
}

// count кубиків по sides граней у режимі mode → { formula, rolls, values, total }:
// rolls — усі кидки кожного кубика, values — те, що лишилось після перешкоди.
function rollDice(count, sides, mode = 'normal', rng = Math.random) {
  const tries = MODE_TRIES[mode] ?? 1;
  const rolls = Array.from({ length: count }, () => Array.from({ length: tries }, () => rollDie(sides, rng)));
  const values = rolls.map((r) => Math.min(...r));
  const base = `${count}d${sides}`;
  return {
    formula: mode === 'normal' ? base : `${mode}(${base})`,
    rolls,
    values,
    total: values.reduce((s, v) => s + v, 0),
  };
}

// Мітка кубика: `d12` або складена `3d4+4` (кубики навичок 16+, ініціатива
// й натхнення рівнів 7–8) → { count, sides, flat }. Невалідне → null.
function parseDie(label) {
  const m = /^(\d*)d(\d+)(?:\+(\d+))?$/.exec(String(label ?? ''));
  if (!m) return null;
  return { count: m[1] ? Number(m[1]) : 1, sides: Number(m[2]), flat: m[3] ? Number(m[3]) : 0 };
}

// Кидок за міткою кубика → сума (разом із плоским бонусом).
function rollDieLabel(label, rng = Math.random) {
  const die = parseDie(label);
  if (!die) return 0;
  let total = die.flat;
  for (let i = 0; i < die.count; i += 1) total += rollDie(die.sides, rng);
  return total;
}

module.exports = { rollDie, rollDice, rollDieLabel, parseDie, MODE_TRIES };
