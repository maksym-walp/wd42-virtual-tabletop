const authorizeCharacterWrite = require('./authorize-character-write');
const CharacterStateModel = require('../models/character-state.model');
const CombatExtrasModel = require('../models/combat-extras.model');
const { inspirationGives } = require('../rules/inspiration');

const INSPIRATION_COLUMN = { combat: 'combat_inspiration_die', narrative: 'narrative_inspiration_die' };
const { treeModifiers } = require('../models/tree-modifiers.model');
const { sheetDerived } = require('../rules');
const { heroicTotal, INSPIRATION_DIE, characteristicLevel, CHARISMA_SKILLS } = require('../rules/stats');
const { computeEffects } = require('../rules/conditions');
const { treeFlatBonusesForMany } = require('../models/tree-modifiers.model');
const {
  applyDamage, applyDeathSave, applyDeathAssist, wakeFields, canStartHeroism, heroismEndFields,
} = require('../rules/combat');

// Одна зміна стану під блокуванням рядка. change(state) → { error } або
// { fields, result }.
async function mutate(req, res, change) {
  const out = await CharacterStateModel.withCharacterLock(req.params.id, async (client, state) => {
    const { error, fields, result } = await change(state);
    if (error) return { error };
    const character = fields
      ? await CharacterStateModel.saveState(client, req.params.id, fields)
      : state.character;
    return { result, character };
  });
  if (!out) return res.status(404).json({ message: 'Персонажа не знайдено' });
  if (out.error) return res.status(400).json({ message: out.error });
  return res.json({ result: out.result, character: out.character });
}

// Бойові наслідки для персонажа: шкода й рятівні кидки від смерті.
// Саме порівняння влучання з захистом і зношування рахує трекер бою
// (campaigns) — захист лежить на комбатанті. Сюди приходить уже
// поглинута шкода, бо далі починаються правила листа: поточний максимум
// здоровʼя, шкала смерті й пороги Травми та масивної шкоди.

const CombatController = {
  // POST /:id/damage { amount, temp_hp? } — шкода, що вже пройшла пасивний
  // захист. Пропозицію Травми повертаємо, але самі не застосовуємо: розділ
  // 5.2.3 лишає майстру вибір, яку частину тіла пошкоджено.
  async damage(req, res) {
    // Атаку розвʼязує трекер бою від імені нападника, тож, як і допомога
    // пораненому, шкода дозволена будь-кому з тієї ж кампанії.
    const [visible] = await CharacterStateModel.findVisible([req.params.id], req.user.sub, req.user.role === 'admin');
    if (!visible) return res.status(403).json({ message: 'Доступ заборонено' });

    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ message: 'amount — невідʼємне число' });
    }

    const out = await CharacterStateModel.withCharacterLock(req.params.id, async (client, state) => {
      const result = applyDamage(state.character, state.skills, amount);
      const character = await CharacterStateModel.saveState(client, req.params.id, {
        current_hp: result.hp_after,
        temp_hp: result.temp_after,
        death_scale: result.death_scale,
      });
      return { result, character, skills: state.skills };
    });
    if (!out) return res.status(404).json({ message: 'Персонажа не знайдено' });

    res.json({
      result: out.result,
      character: out.character,
      ...sheetDerived(out.character, out.skills, await treeModifiers(out.character.id)),
    });
  },

  // POST /:id/magic/spend { amount } — витрата магічної енергії (розділ
  // 9.1): каст заклинання з трекера бою (campaigns -> POST
  // /:id/combat/cast) чи будь-яке інше списання. Лише перевіряє, що
  // вистачає, і списує — максимум і відновлення рахує rest.js.
  async spendMagic(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;

    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return res.status(400).json({ message: 'amount — невідʼємне число' });
    }

    const out = await CharacterStateModel.withCharacterLock(req.params.id, async (client, state) => {
      const before = Number(state.character.current_magic) || 0;
      if (amount > before) return { insufficient: true, before, character: state.character, skills: state.skills };
      const character = await CharacterStateModel.saveState(client, req.params.id, {
        current_magic: before - amount,
      });
      return { insufficient: false, before, after: before - amount, character, skills: state.skills };
    });
    if (!out) return res.status(404).json({ message: 'Персонажа не знайдено' });
    if (out.insufficient) {
      return res.status(400).json({ message: 'Недостатньо магічної енергії', magic_before: out.before, spent: amount });
    }

    res.json({
      result: { magic_before: out.before, magic_after: out.after, spent: amount },
      character: out.character,
      ...sheetDerived(out.character, out.skills, await treeModifiers(out.character.id)),
    });
  },

  // POST /:id/death-save { rolled } — результат кидка d12 приходить з
  // клієнта (кидає dice-roller, щоб гравець бачив кубик), а зсув маркера й
  // пробудження на +3 лишаються тут.
  async deathSave(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;

    const rolled = Number(req.body?.rolled);
    if (!Number.isInteger(rolled) || rolled < 1 || rolled > 12) {
      return res.status(400).json({ message: 'rolled — ціле від 1 до 12 (кидок d12)' });
    }

    const out = await CharacterStateModel.withCharacterLock(req.params.id, async (client, state) => {
      const result = applyDeathSave(state.character, rolled);
      if (!result) return { result: null, character: state.character, skills: state.skills };
      const character = await CharacterStateModel.saveState(client, req.params.id, {
        death_scale: result.death_scale,
        ...(result.awake ? wakeFields(state.character) : {}),
      });
      return { result, character, skills: state.skills };
    });
    if (!out) return res.status(404).json({ message: 'Персонажа не знайдено' });
    if (!out.result) {
      return res.status(400).json({ message: 'Персонаж не на шкалі смерті' });
    }

    res.json({
      result: out.result,
      character: out.character,
      ...sheetDerived(out.character, out.skills, await treeModifiers(out.character.id)),
    });
  },

  // POST /:id/death-assist — допомога союзника. Допомагати може будь-який
  // учасник тієї ж кампанії, не лише власник листа чи ГМ; межу «раз за
  // раунд» тримає трекер бою.
  async deathAssist(req, res) {
    const visible = await CharacterStateModel.findVisible(
      [req.params.id], req.user.sub, req.user.role === 'admin'
    );
    if (!visible.length) return res.status(403).json({ message: 'Доступ заборонено' });
    return mutate(req, res, ({ character }) => {
      const result = applyDeathAssist(character);
      if (!result) return { error: 'Персонаж не на шкалі смерті' };
      const wake = result.awake ? wakeFields(character) : {};
      return {
        fields: { death_scale: result.death_scale, ...wake },
        result: { ...result, current_hp: wake.current_hp ?? (Number(character.current_hp) || 0) },
      };
    });
  },

  async startHeroism(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    return mutate(req, res, ({ character }) => (canStartHeroism(character)
      ? { fields: { death_heroism_used: true }, result: { started: true } }
      : { error: 'Героїзм недоступний: персонаж не на шкалі смерті або вже скористався ним' }));
  },

  async endHeroism(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    return mutate(req, res, ({ character }) => {
      const fields = heroismEndFields(character);
      return { fields, result: { death_scale: fields.death_scale } };
    });
  },

  // POST /:id/heroic/spend — героїчна дія (4.11).
  async spendHeroic(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    return mutate(req, res, ({ character, skills }) => {
      const used = Number(character.heroic_actions_used) || 0;
      const left = heroicTotal(skills) - used;
      const effects = computeEffects(character.conditions, skills, character.archetype, character);
      if (effects.heroic_disabled) return { error: 'Втома: героїчні дії недоступні' };
      if (left <= 0) return { error: 'Героїчних дій не лишилося' };
      return { fields: { heroic_actions_used: used + 1 }, result: { left: left - 1 } };
    });
  },

  async spendLuck(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    return mutate(req, res, ({ character }) => {
      const current = Number(character.luck_current) || 0;
      if (current <= 0) return { error: 'Пунктів вдачі не лишилося' };
      return { fields: { luck_current: current - 1 }, result: { left: current - 1 } };
    });
  },

  // POST /:id/luck/award — +1 пройдисвіту, не вище максимуму (7.3.1).
  async awardLuck(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    const bonuses = (await treeFlatBonusesForMany([req.params.id])) ?? {};
    return mutate(req, res, ({ character }) => {
      const current = Number(character.luck_current) || 0;
      const max = (Number(character.luck_max) || 0) + (bonuses[req.params.id]?.luck_max_bonus ?? 0);
      if (character.archetype !== 'rogue' || current >= max) return { result: { awarded: false } };
      return { fields: { luck_current: current + 1 }, result: { awarded: true } };
    });
  },

  // POST /:id/inspiration/spend { kind? } — витратити натхнення, яке тримає
  // персонаж (1.3): ігрове (типово), бойове чи наративне.
  async spendInspiration(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    const kind = req.body?.kind ?? 'game';
    return mutate(req, res, ({ character, skills }) => {
      if (kind === 'game') {
        const die = character.game_inspiration_die
          ?? INSPIRATION_DIE[characteristicLevel(skills, CHARISMA_SKILLS)];
        if (!die || character.inspiration_used) return { error: 'Ігрове натхнення недоступне' };
        return { fields: { inspiration_used: true, game_inspiration_die: null }, result: { kind, die } };
      }
      const column = INSPIRATION_COLUMN[kind];
      if (!column || !character[column]) return { error: 'Такого натхнення немає' };
      return { fields: { [column]: null }, result: { kind, die: character[column] } };
    });
  },

  // GET /:id/inspiration/targets — кому персонаж може дати натхнення.
  async inspirationTargets(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    res.json({ characters: await CombatExtrasModel.companions(req.params.id) });
  },

  // POST /:id/inspiration/give { target_id, kind, in_combat } — :id дає
  // натхнення товаришу по кампанії вмінням зі свого дерева. Кубик визначає
  // сервер. Бойове — лише в бою, наративне — лише поза ним (1.3).
  async giveInspiration(req, res) {
    if (!await authorizeCharacterWrite(req, res)) return;
    const { target_id: targetId, kind, in_combat: inCombat } = req.body || {};
    if (kind === 'combat' && !inCombat) {
      return res.status(400).json({ message: 'Бойове натхнення дають лише в бою' });
    }
    if (kind === 'narrative' && inCombat) {
      return res.status(400).json({ message: 'Наративне натхнення не використовується в бою' });
    }
    const nodes = await CombatExtrasModel.inspirationNodesForMany([req.params.id]);
    const gift = inspirationGives(nodes[req.params.id]).find((g) => g.kind === kind);
    if (!gift) return res.status(400).json({ message: 'Персонаж не вміє давати таке натхнення' });
    const companions = await CombatExtrasModel.companions(req.params.id);
    if (!companions.some((c) => c.id === targetId)) {
      return res.status(403).json({ message: 'Натхнення можна дати лише товаришу по кампанії' });
    }
    const fields = kind === 'game'
      ? { inspiration_used: false, game_inspiration_die: gift.die }
      : { [INSPIRATION_COLUMN[kind]]: gift.die };
    const out = await CharacterStateModel.withCharacterLock(targetId, async (client) => (
      { character: await CharacterStateModel.saveState(client, targetId, fields) }
    ));
    if (!out) return res.status(404).json({ message: 'Персонажа не знайдено' });
    res.json({ result: { kind, die: gift.die, target_id: targetId } });
  },
};

module.exports = CombatController;
