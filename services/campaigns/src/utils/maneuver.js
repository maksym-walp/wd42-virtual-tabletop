// Розвʼязання маневру (4.6). Кидки приходять від клієнта, тут лише порівняння.
// Натуральна 20 — завжди успіх того, хто кидає, 1 — завжди провал (1.1).
const { resolveAttack } = require('./attack');

const num = (v) => Math.trunc(Number(v) || 0);
const natural = (roll) => (num(roll?.natural) === 20 ? true : num(roll?.natural) === 1 ? false : null);

// check: 'defense' — проти захисту цілі (як атака), 'resist' — ціль проходить
// перевірку проти складності, 'contest' — змагання (рівність за тим, проти
// кого дія), 'self' — перевірка виконавця, 'none' — без кидка.
// → { success, hp_damage, attack } (attack — лише для 'defense')
function resolveManeuver({ check, actorRoll, targetRoll, difficulty, damage, passiveDefense, activeDefense }) {
  const rolled = Math.max(0, num(damage));
  if (check === 'defense') {
    const attack = resolveAttack({
      total: actorRoll?.total, natural: actorRoll?.natural,
      passive_defense: passiveDefense, active_defense: activeDefense, damage: rolled,
    });
    return { success: attack.hit, hp_damage: attack.hp_damage, attack };
  }
  let success = true;
  if (check === 'resist') success = !(natural(targetRoll) ?? num(targetRoll?.total) >= num(difficulty));
  if (check === 'contest') success = natural(actorRoll) ?? num(actorRoll?.total) > num(targetRoll?.total);
  if (check === 'self') success = natural(actorRoll) ?? num(actorRoll?.total) >= num(difficulty);
  return { success, hp_damage: success ? rolled : 0, attack: null };
}

module.exports = { resolveManeuver };
