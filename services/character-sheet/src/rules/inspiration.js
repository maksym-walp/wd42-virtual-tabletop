// Уміння давати натхнення з вузлів дерева (1.3): для кожного виду — кубик
// з найбільшим середнім (кілька вузлів одного виду не складаються).
const average = (g) => (g.count * (Number(String(g.die).slice(1)) + 1)) / 2;
const formula = (g) => (g.count > 1 ? `${g.count}${g.die}` : g.die);

function inspirationGives(nodes) {
  const best = new Map();
  for (const node of nodes || []) {
    for (const g of node.inspiration_grants || []) {
      const current = best.get(g.kind);
      if (!current || average(g) > average(current)) best.set(g.kind, { ...g, node_title: node.title });
    }
  }
  return [...best.values()].map((g) => ({ kind: g.kind, die: formula(g), node_title: g.node_title }));
}

module.exports = { inspirationGives };
