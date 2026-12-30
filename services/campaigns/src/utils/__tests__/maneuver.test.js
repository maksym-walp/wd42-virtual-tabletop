const { resolveManeuver } = require('../maneuver');

describe('resolveManeuver', () => {
  it('resist: the maneuver lands only when the target misses the difficulty', () => {
    const base = { check: 'resist', difficulty: 14, damage: 5 };
    expect(resolveManeuver({ ...base, targetRoll: { total: 13 } })).toMatchObject({ success: true, hp_damage: 5 });
    expect(resolveManeuver({ ...base, targetRoll: { total: 14 } })).toMatchObject({ success: false, hp_damage: 0 });
    expect(resolveManeuver({ ...base, targetRoll: { total: 30, natural: 1 } }).success).toBe(true);
  });

  it('contest: a tie goes to the defender', () => {
    const roll = (a, t) => resolveManeuver({ check: 'contest', actorRoll: { total: a }, targetRoll: { total: t } });
    expect(roll(12, 12).success).toBe(false);
    expect(roll(13, 12).success).toBe(true);
  });

  it('self: meeting the difficulty succeeds, a natural 1 fails', () => {
    const base = { check: 'self', difficulty: 9 };
    expect(resolveManeuver({ ...base, actorRoll: { total: 9 } }).success).toBe(true);
    expect(resolveManeuver({ ...base, actorRoll: { total: 20, natural: 1 } }).success).toBe(false);
  });

  it('defense: resolves like an attack with wear and absorption', () => {
    const out = resolveManeuver({
      check: 'defense', actorRoll: { total: 15 }, passiveDefense: 10, activeDefense: 2, damage: 9,
    });
    expect(out).toMatchObject({ success: true, hp_damage: 2 });
    expect(out.attack.passive_after).toBe(7);
  });
});
