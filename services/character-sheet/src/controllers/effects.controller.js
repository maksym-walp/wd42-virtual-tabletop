const CharacterStateModel = require('../models/character-state.model');
const { sheetDerived } = require('../rules');
const { heroicTotal, INSPIRATION_DIE, characteristicLevel, CHARISMA_SKILLS, skillValues } = require('../rules/stats');
const { treeModifiersForMany, treeCastSkillOptionsForMany, treeFlatBonusesForMany } = require('../models/tree-modifiers.model');
const { treeSpellAccessForMany } = require('../models/spell-access.model');
const EquipmentModel = require('../models/equipment.model');
const SpellProgressModel = require('../models/spell.model');
const CombatExtrasModel = require('../models/combat-extras.model');
const { resolveManeuver } = require('../rules/maneuvers');
const { inspirationGives } = require('../rules/inspiration');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 50;

const EffectsController = {
  // GET /effects?ids=a,b — ефекти станів для трекера бою. Повертає лише
  // персонажів, яких користувач може бачити (власник, ГМ, учасник тієї ж
  // кампанії, адмін); решта id мовчки пропускаються.
  async list(req, res) {
    const ids = [...new Set(String(req.query.ids || '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)))]
      .slice(0, MAX_IDS);
    if (!ids.length) return res.json({ characters: {} });

    const characters = await CharacterStateModel.findVisible(ids, req.user.sub, req.user.role === 'admin');
    if (!characters.length) return res.json({ characters: {} });
    const skills = await CharacterStateModel.findSkills(characters.map((c) => c.id));
    // Одним запитом на всю пачку — інакше вийшов би N+1 на кожного комбатанта.
    const ownIds = characters.map((c) => c.id);
    const modifiers = (await treeModifiersForMany(ownIds)) ?? {};
    // Зброя потрібна трекеру, щоб запропонувати її у виборі атаки.
    const weapons = (await EquipmentModel.weaponsForMany(ownIds)) ?? {};
    // Бойові заклинання, доступ до них і альтернативні навички чарування —
    // для кастування з трекера бою (POST /:id/combat/cast).
    const spells = (await SpellProgressModel.combatSpellsForMany(ownIds)) ?? {};
    const spellAccess = (await treeSpellAccessForMany(ownIds)) ?? {};
    const castSkillOptions = (await treeCastSkillOptionsForMany(ownIds)) ?? {};
    const flatBonuses = (await treeFlatBonusesForMany(ownIds)) ?? {};

    const maneuvers = (await CombatExtrasModel.maneuversForMany(ownIds)) ?? {};
    const inspirationNodes = (await CombatExtrasModel.inspirationNodesForMany(ownIds)) ?? {};

    const result = {};
    for (const character of characters) {
      const own = skills.filter((s) => s.character_id === character.id);
      const access = spellAccess[character.id] ?? { traditions: [], maxComplexity: null };
      const derived = sheetDerived(character, own, modifiers[character.id] ?? [], flatBonuses[character.id] ?? {});
      // Переміщення за 1 дію (4.7) з урахуванням Травми.
      const third = Math.round((skillValues(own).acrobatics ?? 1) / 3);
      const penalty = derived.effects?.movement_penalty ?? 0;
      result[character.id] = {
        ...derived,
        movement: { normal: Math.max(0, 4 + third - penalty), careful: Math.max(0, 2 + third - penalty) },
        death_scale: character.death_scale ?? null,
        death_heroism_used: !!character.death_heroism_used,
        luck_current: Number(character.luck_current) || 0,
        // Ігрове: виданий умінням кубик або кубик за Харизмою.
        inspiration_die: character.inspiration_used
          ? null : character.game_inspiration_die
            ?? INSPIRATION_DIE[characteristicLevel(own, CHARISMA_SKILLS)] ?? null,
        combat_inspiration_die: character.combat_inspiration_die ?? null,
        inspiration_gives: inspirationGives(inspirationNodes[character.id]),
        maneuvers: (maneuvers[character.id] ?? []).map((row) => resolveManeuver(row, own)),
        conditions: character.conditions || [],
        // Архетип потрібен трекеру для правила повторення дій (4.10):
        // бійцю не рахуються атаки, чаклуну — чарування.
        archetype: character.archetype,
        // Поточна магічна енергія — для перегляду перед кастом (сам каст
        // списує її через POST /:id/combat/cast -> character-sheet
        // /:id/magic/spend; максимум — effects.max_magic_effective).
        current_magic: character.current_magic,
        weapons: weapons[character.id] ?? [],
        spells: spells[character.id] ?? [],
        spell_access: { traditions: access.traditions, max_complexity: access.maxComplexity },
        cast_skill_options: castSkillOptions[character.id] ?? [],
        heroic_left: Math.max(0, heroicTotal(own) - (Number(character.heroic_actions_used) || 0)),
      };
    }
    res.json({ characters: result });
  },
};

module.exports = EffectsController;
