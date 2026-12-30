// Уміння вузла давати натхнення (1.3): вид і кубик (кількість × ранг).
// Невідомий вид чи кубик тихо відкидається — як і в node-modifier.js.
const crypto = require('crypto');

const INSPIRATION_KINDS = ['game', 'combat', 'narrative'];
const DICE = ['d4', 'd6', 'd8', 'd10', 'd12'];
const MAX_COUNT = 10;

function sanitizeInspirationGrants(list) {
  return (Array.isArray(list) ? list : [])
    .filter((g) => g && INSPIRATION_KINDS.includes(g.kind) && DICE.includes(g.die))
    .map((g) => ({
      id: typeof g.id === 'string' && g.id ? g.id.slice(0, 64) : crypto.randomUUID(),
      kind: g.kind,
      die: g.die,
      count: Math.min(Math.max(Math.trunc(Number(g.count)) || 1, 1), MAX_COUNT),
    }));
}

module.exports = { INSPIRATION_KINDS, sanitizeInspirationGrants };
