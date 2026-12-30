// Маневр — використання вміння в бою (4.6). Складність опору цілі:
// D = 6 + L + S, де L — рівень характеристики навички власника, S — значення
// цієї навички. SKILL_KEYS ідуть четвірками за характеристиками.
const { SKILL_KEYS, skillValues, characteristicLevel } = require('./stats');

function skillDifficulty(skills, skillKey) {
  const i = SKILL_KEYS.indexOf(skillKey);
  if (i < 0) return null;
  const group = SKILL_KEYS.slice(i - (i % 4), i - (i % 4) + 4);
  return 6 + characteristicLevel(skills, group) + (skillValues(skills)[skillKey] ?? 1);
}

// Рядок вміння персонажа + навички → маневр у тій формі, яку персонаж має.
// Числа форми перекривають основні; спосіб перевірки й навички спільні.
function resolveManeuver(row, skills) {
  const form = (row.forms || []).find((f) => f.kind === row.form_tier) ?? null;
  const pick = (key) => form?.[key] ?? row[key];
  return {
    ability_id: row.ability_id,
    name: row.name,
    form_tier: row.form_tier ?? null,
    mastered: !!row.mastered,
    action_cost: Number(pick('action_cost')) || 1,
    skill: row.maneuver_skill ?? null,
    check: row.maneuver_check ?? 'none',
    resist_skill: row.resist_skill ?? null,
    damage_die: form ? form.damage_die ?? null : row.damage_die ?? null,
    damage_dice_count: Number(pick('damage_dice_count')) || 1,
    description: (form ? form.mechanical_desc : row.mechanical_desc) ?? null,
    difficulty: skillDifficulty(skills, row.maneuver_skill),
  };
}

module.exports = { skillDifficulty, resolveManeuver };
