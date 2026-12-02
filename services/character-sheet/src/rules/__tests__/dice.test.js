const { parseDie, rollDieLabel } = require('../dice');

describe('parseDie', () => {
  it.each([
    ['d12', { count: 1, sides: 12, flat: 0 }],
    ['3d4+4', { count: 3, sides: 4, flat: 4 }],
    ['2d10+5', { count: 2, sides: 10, flat: 5 }],
    ['2d8', { count: 2, sides: 8, flat: 0 }],
  ])('%s', (label, expected) => {
    expect(parseDie(label)).toEqual(expected);
  });

  it('невалідне → null', () => {
    expect(parseDie('—')).toBeNull();
    expect(parseDie(null)).toBeNull();
  });
});

describe('rollDieLabel', () => {
  it('сума кубиків плюс плоский бонус', () => {
    // кожен кубик d4 дає грань 2: (2-0.5)/4
    expect(rollDieLabel('3d4+4', () => (2 - 0.5) / 4)).toBe(3 * 2 + 4);
    expect(rollDieLabel('d12', () => (7 - 0.5) / 12)).toBe(7);
  });
  it('невалідне → 0', () => {
    expect(rollDieLabel(null)).toBe(0);
  });
});
