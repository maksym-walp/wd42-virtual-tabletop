// Стан комбатанта для інтерфейсу бою: що з правил залежить від його ефектів,
// героїзму та реакції. Числа рахує сервер; тут лише те, що треба кнопкам.

// Під час Передсмертного героїзму (5.4) штрафів немає, а персонаж на ногах.
export function combatEffects(combatant, sheet) {
  const effects = sheet?.effects ?? null;
  if (!combatant?.heroism_active) return effects;
  return {
    ...effects,
    unconscious: false, dead: false, actions_per_turn: 3, reactions: 'normal',
    initiative_modifier: 0, roll_mode: 'normal',
  };
}

export const isDown = (combatant, sheet) => !!combatEffects(combatant, sheet)?.unconscious;

// Реакція (4.5): залишена дія або безкоштовна в 1-му раунді тому, хто ще не
// ходив; одна між двома ходами. Те саме перевіряє бекенд.
export function canReact(combatant, sheet, round) {
  const effects = combatEffects(combatant, sheet);
  if (effects?.unconscious || effects?.reactions === 'none' || combatant.reaction_used) return false;
  return !!combatant.reaction_reserved || (round === 1 && !combatant.has_acted_this_round);
}

// Натуральна грань d20 у відповіді dice-roller: у простій групі це
// rolls[0], у обгорнутій (перевага/перешкода) — залишене значення.
export function naturalD20(roll) {
  const d20 = roll?.groups?.find((g) => g.sides === 20);
  if (!d20) return null;
  return d20.type === 'dice' ? d20.rolls?.[0] ?? null : d20.dice?.[0]?.kept ?? null;
}

// Атака чаклуна коштує 2 дії, решті — 1.
export const attackCost = (sheet) => (sheet?.archetype === 'spellcaster' ? 2 : 1);

export const heroicAvailable = (sheet) => (
  (sheet?.heroic_left ?? 0) > 0 && !sheet?.effects?.heroic_disabled
);
