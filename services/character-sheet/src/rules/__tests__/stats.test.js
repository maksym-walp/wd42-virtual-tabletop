const {
  valueToLevel, skillDie, lowerRank, raiseRank, characteristicLevel, maxHp, heroicTotal,
  PHYSIQUE_HEALTH, HEROIC_COUNT, ARTIFACT_SLOTS, INSPIRATION_DIE, AGILITY_INITIATIVE,
  LEVEL_MIN_VALUE, AGILITY_SKILLS,
} = require('../stats');
const { makeSkills, makeCharacter } = require('../__helpers__/rules');

describe('valueToLevel', () => {
  it.each([
    [1, 1], [4, 2], [6, 3], [8, 4], [10, 5], [12, 6], [13, 6], [15, 6], [16, 7], [19, 7], [20, 8],
  ])('навичка %i → рівень %i', (value, level) => {
    expect(valueToLevel(value)).toBe(level);
  });

  it('LEVEL_MIN_VALUE збігається з порогами', () => {
    for (const [level, min] of Object.entries(LEVEL_MIN_VALUE)) {
      expect(valueToLevel(min)).toBe(Number(level));
      if (min > 1) expect(valueToLevel(min - 1)).toBe(Number(level) - 1);
    }
  });
});

describe('skillDie', () => {
  it.each([
    [3, null], [4, 'd4'], [6, 'd6'], [8, 'd8'], [10, 'd10'], [12, 'd12'], [15, 'd12'],
    [16, '3d4+4'], [19, '3d4+4'], [20, '3d6+4'],
  ])('навичка %i → %s', (value, die) => {
    expect(skillDie(value)).toBe(die);
  });
});

describe('сходинка рангів', () => {
  it('піднімається до 3d6+4 і далі не йде', () => {
    expect(raiseRank('d12')).toBe('3d4+4');
    expect(raiseRank('3d4+4')).toBe('3d6+4');
    expect(raiseRank('3d6+4')).toBe('3d6+4');
    expect(raiseRank(null)).toBe('d4');
  });

  it('опускається через складені кубики до d12 і далі', () => {
    expect(lowerRank('3d4+4')).toBe('d12');
    expect(lowerRank('3d6+4', 2)).toBe('d12');
    expect(lowerRank('d4')).toBeNull();
    expect(lowerRank(null)).toBeNull();
  });

  it('кубик поза сходинкою не зсувається', () => {
    expect(raiseRank('d20')).toBe('d20');
    expect(lowerRank('2d8+4')).toBe('2d8+4');
  });
});

describe('таблиці характеристик 7–8', () => {
  it('значення з правил', () => {
    expect(AGILITY_INITIATIVE[7]).toBe('2d8+4');
    expect(AGILITY_INITIATIVE[8]).toBe('2d10+5');
    expect(PHYSIQUE_HEALTH[7]).toBe(24);
    expect(PHYSIQUE_HEALTH[8]).toBe(32);
    expect(ARTIFACT_SLOTS[6]).toBe(6);
    expect(ARTIFACT_SLOTS[7]).toBe(8);
    expect(ARTIFACT_SLOTS[8]).toBe(12);
    expect(HEROIC_COUNT[7]).toBe(6);
    expect(HEROIC_COUNT[8]).toBe(8);
    expect(INSPIRATION_DIE[7]).toBe('2d8');
    expect(INSPIRATION_DIE[8]).toBe('2d10');
  });

  it('рівень характеристики — мінімум із 4 навичок', () => {
    const skills = makeSkills({ evasion: 20, acrobatics: 20, stealth: 20, sleight_of_hand: 16 });
    expect(characteristicLevel(skills, AGILITY_SKILLS)).toBe(7);
    const all20 = makeSkills({ evasion: 20, acrobatics: 20, stealth: 20, sleight_of_hand: 20 });
    expect(characteristicLevel(all20, AGILITY_SKILLS)).toBe(8);
    const low = makeSkills({ evasion: 20, acrobatics: 20, stealth: 20, sleight_of_hand: 15 });
    expect(characteristicLevel(low, AGILITY_SKILLS)).toBe(6);
  });

  it('здоровʼя і героїчні дії зростають разом із навичками', () => {
    const skills = makeSkills({}, 16);
    const character = makeCharacter({ health_dice_values: Array(32).fill(5) });
    expect(maxHp(character, skills)).toBe(24 * 5);
    expect(heroicTotal(skills)).toBe(6);
    expect(maxHp(character, makeSkills({}, 20))).toBe(32 * 5);
    expect(heroicTotal(makeSkills({}, 20))).toBe(8);
  });
});
