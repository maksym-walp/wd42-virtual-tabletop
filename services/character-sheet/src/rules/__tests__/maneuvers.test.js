const { skillDifficulty, resolveManeuver } = require('../maneuvers');
const { inspirationGives } = require('../inspiration');
const { AGILITY_SKILLS, WISDOM_SKILLS, CHARISMA_SKILLS, SKILL_KEYS } = require('../stats');

const skills = (values) => Object.entries(values).map(([skill_key, value]) => ({ skill_key, value }));
const charisma = (will, rest) => skills({ will, deception: rest, artistry: rest, persuasion: rest });

describe('maneuvers', () => {
  it('keeps skill keys grouped by characteristic', () => {
    expect(SKILL_KEYS.slice(0, 4)).toEqual(AGILITY_SKILLS);
    expect(SKILL_KEYS.slice(12, 16)).toEqual(WISDOM_SKILLS);
    expect(SKILL_KEYS.slice(16, 20)).toEqual(CHARISMA_SKILLS);
  });

  it('difficulty is 6 + characteristic level + skill value (book example: 17)', () => {
    expect(skillDifficulty(charisma(8, 6), 'will')).toBe(17);
  });

  it('takes damage and cost from the form the character has', () => {
    const row = {
      ability_id: 'a', name: 'Підсікання', action_cost: 2, damage_die: 'd6', damage_dice_count: 1,
      form_tier: 'primitive', forms: [{ kind: 'primitive', action_cost: 1, damage_die: null }],
      maneuver_check: 'resist', maneuver_skill: 'will', resist_skill: 'evasion',
    };
    expect(resolveManeuver(row, charisma(8, 6))).toMatchObject({ action_cost: 1, damage_die: null, difficulty: 17 });
    expect(resolveManeuver({ ...row, form_tier: null }, [])).toMatchObject({ action_cost: 2, damage_die: 'd6' });
  });
});

describe('inspirationGives', () => {
  it('keeps the strongest die per kind', () => {
    expect(inspirationGives([
      { title: 'А', inspiration_grants: [{ kind: 'combat', die: 'd12', count: 1 }] },
      { title: 'Б', inspiration_grants: [{ kind: 'combat', die: 'd8', count: 2 }, { kind: 'narrative', die: 'd4', count: 1 }] },
    ])).toEqual([
      { kind: 'combat', die: '2d8', node_title: 'Б' },
      { kind: 'narrative', die: 'd4', node_title: 'Б' },
    ]);
  });
});
