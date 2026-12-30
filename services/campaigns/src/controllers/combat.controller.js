const CombatSceneModel = require('../models/combat-scene.model');
const CombatantModel = require('../models/combatant.model');
const CombatLogModel = require('../models/combat-log.model');
const CampaignModel = require('../models/campaign.model');
const CampaignCharacterModel = require('../models/campaign-character.model');
const bus = require('../realtime/bus');
const { loadCampaignOr404, canManage, canView, isAdmin } = require('./load-campaign');
const { deriveCombatStats } = require('../utils/compendium-combat-stats');
const { resolveAttack } = require('../utils/attack');
const { resolveManeuver } = require('../utils/maneuver');
const CharacterSheetClient = require('../clients/character-sheet.client');
const { fatigueNotifications } = require('./timer.controller');

const HIDDEN_COMBATANT_FIELDS = ['id', 'name', 'description', 'is_hidden'];

// Upper bound on a single "add from compendium" batch — guards against a
// mistyped quantity accidentally flooding the tracker with rows.
const MAX_COMPENDIUM_QUANTITY = 20;

// Межа кількості цілей одного каста — запобіжник реалізації, не число з
// книги правил (та дозволяє декілька цілей, розділ 9, але не фіксує межу).
const MAX_CAST_TARGETS = 10;
const MANEUVER_CHECKS = ['none', 'defense', 'resist', 'contest', 'self'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Застосовує вже розвʼязану шкоду (outcome.hp_damage) до цілі атаки чи
// каста: персонажу гравця — через character-sheet (там поточний максимум
// здоровʼя, Травма, масивна шкода й шкала смерті — його правила), НІПу —
// віднімає числа прямо на рядку комбатанта. Спільне для attack і cast.
async function applyOutcomeToTarget(target, campaign, outcome, authorization) {
  let sheet = null;
  let targetRow = await CombatantModel.findInCampaign(target.id, campaign.id);
  // Під час Передсмертного героїзму шкода ігнорується (5.4).
  if (outcome.hp_damage > 0 && !targetRow.heroism_active) {
    if (target.character_id) {
      sheet = await CharacterSheetClient.applyDamage(authorization, target.character_id, outcome.hp_damage);
      targetRow = await CombatantModel.update(target.id, campaign.id, {
        health: sheet.result.hp_after, temp_hp: sheet.result.temp_after,
      });
    } else {
      const temp = Number(targetRow.temp_hp) || 0;
      const fromTemp = Math.min(temp, outcome.hp_damage);
      targetRow = await CombatantModel.update(target.id, campaign.id, {
        temp_hp: temp - fromTemp,
        health: Math.max(0, (Number(targetRow.health) || 0) - (outcome.hp_damage - fromTemp)),
      });
    }
  }
  return { targetRow, sheet };
}

// Поля, які гравець (не GM) сміє міняти на СВОЄМУ комбатанті: ХП (розумний
// парсинг +N/-N/N на фронті вже звівся до цих двох чисел), захисти й
// ініціативу (або з кидка кубика на сайті, або вручну — за столом гравці
// часто кидають фізичні кубики) і власні примітки. Усе інше — лише GM.
const PLAYER_EDITABLE_FIELDS = [
  'health', 'temp_hp', 'initiative', 'active_defense', 'passive_defense', 'notes',
  // Трекер дій і позначка залишеної реакції — теж самообслуговування:
  // гравець сам відмічає, скільки дій витратив і чи лишив дію на реакцію.
  'reaction_reserved', 'actions_used', 'actions_log',
];

// Прихований від гравців комбатант (is_hidden) віддає лише картку-заглушку:
// жодних чисел здоров'я/захисту/ініціативи чи нотаток GM, доки його не розкрито.
function redactForPlayers(combatant) {
  if (!combatant.is_hidden) return combatant;
  const redacted = {};
  for (const key of HIDDEN_COMBATANT_FIELDS) redacted[key] = combatant[key];
  return redacted;
}

// Вартість дії від клієнта (чаклуну атака коштує 2, заклинання — 1–3).
const actionCost = (v) => Math.min(Math.max(Math.trunc(Number(v)) || 1, 1), 3);

// Списує героїчну дію з листа (4.11). Повертає false, якщо відповідь із
// помилкою вже відправлена.
async function spendHeroic(req, res, combatant) {
  if (!combatant.character_id) {
    res.status(400).json({ message: 'Героїчні дії мають лише персонажі гравців' });
    return false;
  }
  try {
    await CharacterSheetClient.spendHeroic(req.headers?.authorization, combatant.character_id);
  } catch (err) {
    if (!err.statusCode) throw err;
    res.status(err.statusCode).json({ message: err.message });
    return false;
  }
  return true;
}

// Ухилення цілі — реакція (4.5.1). Новий результат замінює активний захист
// лише якщо він вищий. → { activeDefense, dodged }
async function applyTargetDodge(target, dodge) {
  const current = Number(target.active_defense) || 0;
  if (!dodge) return { activeDefense: current, dodged: null };
  const rolled = Math.max(0, Math.trunc(Number(dodge.total) || 0));
  const activeDefense = Math.max(current, rolled);
  const row = await CombatantModel.consumeReaction(target.id, activeDefense);
  if (!row) return { activeDefense: current, dodged: null };
  return { activeDefense, dodged: { rolled, formula: dodge.formula ?? null, active_defense: activeDefense } };
}

// Завершення ходу Передсмертного героїзму: персонаж знову падає (5.4).
async function finishHeroism(combatant, campaign, authorization) {
  await CharacterSheetClient.endHeroism(authorization, combatant.character_id);
  return CombatantModel.update(combatant.id, campaign.id, { heroism_active: false });
}

// Передає хід наступному. → комбатант або null, якщо всі вже походили.
async function passTurn(scene, campaign, authorization) {
  if (scene.current_combatant_id) {
    const current = await CombatantModel.findInCampaign(scene.current_combatant_id, campaign.id);
    if (current?.heroism_active) await finishHeroism(current, campaign, authorization);
  }
  const next = await CombatantModel.findNextToAct(scene.id);
  const combatant = next ? await CombatantModel.markActed(next.id) : null;
  await CombatSceneModel.setCurrent(scene.id, combatant?.id ?? null);
  return combatant;
}

// Спільні перевірки дії комбатантом: ГМ або власник, активна сцена.
// → { campaign, scene, combatant, gm } або null (відповідь уже відправлена).
async function loadActor(req, res, combatantId) {
  const campaign = await loadCampaignOr404(req, res);
  if (!campaign) return null;
  if (!combatantId) { res.status(400).json({ message: 'combatant_id є обовʼязковим' }); return null; }

  const gm = canManage(campaign, req.user);
  if (!gm && !await CombatantModel.isOwnedByUser(combatantId, campaign.id, req.user.sub)) {
    res.status(403).json({ message: 'Доступ заборонено' });
    return null;
  }
  const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
  if (!scene) { res.status(404).json({ message: 'Активної бойової сцени не знайдено' }); return null; }
  if (scene.ended_at) { res.status(409).json({ message: 'Бій уже завершено' }); return null; }

  const combatant = await CombatantModel.findInCampaign(combatantId, campaign.id);
  if (!combatant || combatant.combat_scene_id !== scene.id) {
    res.status(404).json({ message: 'Комбатанта не знайдено' });
    return null;
  }
  return { campaign, scene, combatant, gm };
}

// Типи дій, що не мають власного потоку (атака й каст — окремо). 'other' —
// героїчна дія на щось поза переліком.
const PLAIN_ACTIONS = ['move', 'interact', 'help', 'maneuver', 'other'];

const CombatController = {
  async getCurrent(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    const gm = canManage(campaign, req.user);
    if (!gm && !await CampaignCharacterModel.isMember(campaign.id, req.user.sub)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.json({ scene: null, combatants: [] });

    const combatants = await CombatantModel.listByScene(scene.id);
    const visible = gm ? combatants : combatants.map(redactForPlayers);
    // Журнал пояснює гравцеві, чому в нього змінилися числа, навіть якщо
    // кидав хтось інший. Записи про прихованих комбатантів — лише ГМ.
    const log = await CombatLogModel.listByScene(scene.id, { includeGmOnly: gm });
    res.json({ scene, combatants: visible, log });
  },

  async createScene(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.create(campaign.id, { image_url: req.body.image_url });
    bus.publish(campaign.id, 'combat');
    res.status(201).json({ scene });
  },

  async updateScene(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const { image_url, round_number } = req.body;
    const scene = await CombatSceneModel.update(req.params.sceneId, campaign.id, { image_url, round_number });
    if (!scene) return res.status(404).json({ message: 'Сцену не знайдено' });
    bus.publish(campaign.id, 'combat');
    res.json({ scene });
  },

  async removeScene(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const removed = await CombatSceneModel.remove(req.params.sceneId, campaign.id);
    if (!removed) return res.status(404).json({ message: 'Сцену не знайдено' });
    bus.publish(campaign.id, 'combat');
    res.status(204).send();
  },

  async addCombatant(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.findById(req.params.sceneId, campaign.id);
    if (!scene) return res.status(404).json({ message: 'Сцену не знайдено' });

    const { compendium_entry_id: compendiumEntryId } = req.body;
    if (compendiumEntryId) {
      const entry = await CampaignModel.findCompendiumEntry(compendiumEntryId, req.user.sub, isAdmin(req.user));
      if (!entry) return res.status(404).json({ message: 'Запис компендіуму не знайдено' });

      const quantity = Math.min(Math.max(parseInt(req.body.quantity, 10) || 1, 1), MAX_COMPENDIUM_QUANTITY);
      const derived = deriveCombatStats(entry);
      // Необовʼязкові ручні значення з форми «Новий NPC» перекривають розраховані.
      const num = (v) => (Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Math.trunc(Number(v)) : null);
      const maxHealth = num(req.body.max_health) ?? num(req.body.health) ?? derived.maxHealth;
      const health = Math.min(num(req.body.health) ?? maxHealth, maxHealth);
      const combatantsData = Array.from({ length: quantity }, (_, i) => ({
        compendium_entry_id: entry.id,
        name: quantity === 1 ? entry.name : `${entry.name} ${i + 1}`,
        passive_defense: Math.max(num(req.body.passive_defense) ?? 0, 0),
        active_defense: derived.activeDefense,
        health,
        max_health: maxHealth,
        temp_hp: 0,
        initiative: derived.initiative,
        notes: req.body.notes || null,
        description: req.body.description || null,
      }));

      const combatants = await CombatantModel.addMany(scene.id, combatantsData);
      bus.publish(campaign.id, 'combat');
      return res.status(201).json({ combatants });
    }

    const { character_id, name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ message: 'name є обовʼязковим' });

    if (character_id) {
      const character = await CampaignModel.findCharacterOwner(character_id);
      if (!character) return res.status(404).json({ message: 'Персонажа не знайдено' });
    }

    const combatant = await CombatantModel.add(scene.id, { ...req.body, name: name.trim() });
    bus.publish(campaign.id, 'combat');
    res.status(201).json({ combatant });
  },

  async updateCombatant(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    if (!canManage(campaign, req.user)) {
      const onlySelfServiceFields = Object.keys(req.body).every((key) => PLAYER_EDITABLE_FIELDS.includes(key));
      if (!onlySelfServiceFields) return res.status(403).json({ message: 'Доступ заборонено' });

      const owns = await CombatantModel.isOwnedByUser(req.params.combatantId, campaign.id, req.user.sub);
      if (!owns) return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const combatant = await CombatantModel.update(req.params.combatantId, campaign.id, req.body);
    if (!combatant) return res.status(404).json({ message: 'Комбатанта не знайдено' });
    bus.publish(campaign.id, 'combat');
    res.json({ combatant });
  },

  async removeCombatant(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const removed = await CombatantModel.remove(req.params.combatantId, campaign.id);
    if (!removed) return res.status(404).json({ message: 'Комбатанта не знайдено' });
    bus.publish(campaign.id, 'combat');
    res.status(204).send();
  },

  // Наступний хід: серед тих, хто ще не діяв цього раунду, обирає найвищу
  // ініціативу і позначає, що він походив.
  async nextTurn(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });
    if (scene.ended_at) return res.status(409).json({ message: 'Бій уже завершено' });

    const combatant = await passTurn(scene, campaign, req.headers?.authorization);
    bus.publish(campaign.id, 'combat');
    if (!combatant) return res.status(404).json({ message: 'Усі комбатанти вже походили цього раунду' });
    res.json({ combatant });
  },

  // POST /:id/combat/end-turn { combatant_id } — гравець (або ГМ) завершує
  // поточний хід; combatant: null — у раунді більше нікому ходити.
  async endTurn(req, res) {
    const ctx = await loadActor(req, res, req.body?.combatant_id);
    if (!ctx) return;
    if (ctx.scene.current_combatant_id !== ctx.combatant.id) {
      return res.status(409).json({ message: 'Зараз не хід цього комбатанта' });
    }
    const combatant = await passTurn(ctx.scene, ctx.campaign, req.headers?.authorization);
    bus.publish(ctx.campaign.id, 'combat');
    res.json({ combatant });
  },

  // POST /:id/combat/action { combatant_id, type, cost, heroic, note } —
  // переміщення, взаємодія, допомога, маневр: лише облік дії та журнал.
  async action(req, res) {
    const { combatant_id, type, heroic, note } = req.body || {};
    if (!PLAIN_ACTIONS.includes(type)) {
      return res.status(400).json({ message: `type — одне з: ${PLAIN_ACTIONS.join(', ')}` });
    }
    const ctx = await loadActor(req, res, combatant_id);
    if (!ctx) return;
    if (heroic && !await spendHeroic(req, res, ctx.combatant)) return;

    const cost = heroic ? 0 : actionCost(req.body.cost);
    const combatant = await CombatantModel.spendAction(ctx.combatant.id, type, cost);
    await CombatLogModel.add(ctx.scene.id, {
      round_number: ctx.scene.round_number,
      actor: ctx.combatant,
      target: null,
      kind: 'action',
      payload: { type, cost, heroic: !!heroic, note: note ? String(note).slice(0, 200) : null },
      is_gm_only: ctx.combatant.is_hidden,
    });
    bus.publish(ctx.campaign.id, 'combat');
    if (heroic) bus.publish(ctx.campaign.id, 'characters');
    res.json({ combatant });
  },

  // POST /:id/combat/reaction { combatant_id, active_defense, formula } —
  // реакція, оголошена власником: ухилення (з результатом кубика) чи інша.
  async reaction(req, res) {
    const ctx = await loadActor(req, res, req.body?.combatant_id);
    if (!ctx) return;

    const rolled = req.body.active_defense;
    const isDodge = rolled !== undefined && rolled !== null;
    const value = isDodge
      ? Math.max(Number(ctx.combatant.active_defense) || 0, Math.trunc(Number(rolled) || 0))
      : null;
    const combatant = await CombatantModel.consumeReaction(ctx.combatant.id, value);
    if (!combatant) {
      return res.status(409).json({ message: 'Реакція недоступна: немає залишеної дії або її вже використано' });
    }
    await CombatLogModel.add(ctx.scene.id, {
      round_number: ctx.scene.round_number,
      actor: ctx.combatant,
      target: null,
      kind: 'dodge',
      payload: isDodge
        ? { total: Math.trunc(Number(rolled) || 0), active_defense: value, formula: req.body.formula ?? null }
        : { reaction: true },
      is_gm_only: ctx.combatant.is_hidden,
    });
    bus.publish(ctx.campaign.id, 'combat');
    res.json({ combatant });
  },

  // POST /:id/combat/assist { helper_id, target_id, cost, heroic } —
  // допомога непритомному: +1 на шкалі смерті, раз за раунд на нього (5.3.3).
  async assist(req, res) {
    const { helper_id, target_id, heroic } = req.body || {};
    if (!target_id || helper_id === target_id) {
      return res.status(400).json({ message: 'target_id — інший комбатант' });
    }
    const ctx = await loadActor(req, res, helper_id);
    if (!ctx) return;

    const target = await CombatantModel.findInCampaign(target_id, ctx.campaign.id);
    if (!target || target.combat_scene_id !== ctx.scene.id) {
      return res.status(404).json({ message: 'Комбатанта не знайдено' });
    }
    if (!target.character_id) return res.status(400).json({ message: 'Шкалу смерті мають лише персонажі гравців' });
    if (target.assisted_round === ctx.scene.round_number) {
      return res.status(409).json({ message: 'Цьому персонажу вже допомогли в цьому раунді' });
    }
    if (heroic && !await spendHeroic(req, res, ctx.combatant)) return;

    let saved;
    try {
      saved = await CharacterSheetClient.deathAssist(req.headers?.authorization, target.character_id);
    } catch (err) {
      if (!err.statusCode) throw err;
      return res.status(err.statusCode).json({ message: err.message });
    }

    const targetRow = await CombatantModel.update(target.id, ctx.campaign.id, {
      assisted_round: ctx.scene.round_number,
      ...(saved.result.awake ? { health: saved.result.current_hp } : {}),
    });
    const cost = heroic ? 0 : Math.min(actionCost(req.body.cost), 2);
    const helper = await CombatantModel.spendAction(ctx.combatant.id, 'help', cost);
    await CombatLogModel.add(ctx.scene.id, {
      round_number: ctx.scene.round_number,
      actor: ctx.combatant,
      target,
      kind: 'assist',
      payload: { ...saved.result, cost, heroic: !!heroic },
      is_gm_only: ctx.combatant.is_hidden || target.is_hidden,
    });
    bus.publish(ctx.campaign.id, 'combat');
    bus.publish(ctx.campaign.id, 'characters');
    res.json({ result: saved.result, helper, target: targetRow });
  },

  // POST /:id/combat/heroism { combatant_id, finish } — Передсмертний
  // героїзм (5.4): піднятися на один хід; finish — знову впасти.
  async heroism(req, res) {
    const ctx = await loadActor(req, res, req.body?.combatant_id);
    if (!ctx) return;
    const { combatant, campaign, scene } = ctx;
    if (!combatant.character_id) return res.status(400).json({ message: 'Героїзм доступний лише персонажам гравців' });
    const finish = !!req.body.finish;
    if (finish !== !!combatant.heroism_active) {
      return res.status(409).json({ message: finish ? 'Героїзм не триває' : 'Героїзм уже триває' });
    }

    let row;
    try {
      if (finish) {
        row = await finishHeroism(combatant, campaign, req.headers?.authorization);
      } else {
        await CharacterSheetClient.startHeroism(req.headers?.authorization, combatant.character_id);
        await CombatantModel.update(combatant.id, campaign.id, { actions_used: 0, actions_log: [] });
        row = await CombatantModel.update(combatant.id, campaign.id, { heroism_active: true });
      }
    } catch (err) {
      if (!err.statusCode) throw err;
      return res.status(err.statusCode).json({ message: err.message });
    }
    await CombatLogModel.add(scene.id, {
      round_number: scene.round_number,
      actor: combatant,
      target: null,
      kind: 'heroism',
      payload: { finish },
      is_gm_only: combatant.is_hidden,
    });
    bus.publish(campaign.id, 'combat');
    bus.publish(campaign.id, 'characters');
    res.json({ combatant: row });
  },

  async nextRound(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });
    if (scene.ended_at) return res.status(409).json({ message: 'Бій уже завершено' });

    // Героїзм того, чий хід обриває новий раунд, минає зараз: advanceRound
    // забуває поточного комбатанта.
    if (scene.current_combatant_id) {
      const current = await CombatantModel.findInCampaign(scene.current_combatant_id, campaign.id);
      if (current?.heroism_active) await finishHeroism(current, campaign, req.headers?.authorization);
    }

    const updated = await CombatSceneModel.advanceRound(scene.id, campaign.id);
    // Перший за ініціативою одразу отримує хід.
    const combatant = await passTurn(
      { ...scene, current_combatant_id: null }, campaign, req.headers?.authorization
    );
    bus.publish(campaign.id, 'combat');
    res.json({ scene: { ...updated, current_combatant_id: combatant?.id ?? null }, combatant });
  },

  // Завершення бою: кожен розпочатий раунд — година таймера діяльності
  // кожному персонажу-учаснику. Спершу години (ідемпотентно через
  // source_key = combat:<sceneId>), потім позначка ended_at — тож повтор
  // після 502 безпечний, а повторне натискання годин не додає.
  async endCombat(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });
    if (scene.ended_at) return res.json({ scene, already_ended: true, hours: 0, results: [], notifications: [] });

    const hours = Math.max(1, Number(scene.round_number) || 1);
    const combatants = await CombatantModel.listByScene(scene.id);
    const characterIds = [...new Set(combatants.map((c) => c.character_id).filter(Boolean))];

    let results = [];
    if (characterIds.length) {
      ({ results } = await CharacterSheetClient.advanceTimer(req.headers?.authorization, {
        characterIds, hours, sourceKey: `combat:${scene.id}`,
      }));
    }

    const ended = await CombatSceneModel.end(scene.id, campaign.id);

    // Вдача пройдисвіта за 5 різних типів дій за бій (7.3.1). Після позначки
    // ended_at, тож повторне завершення пункт не додасть; архетип перевіряє
    // character-sheet. Невдача не має скасовувати завершення бою.
    const varied = combatants.filter((c) => c.character_id && (c.action_types_used?.length ?? 0) >= 5);
    for (const c of varied) {
      await CharacterSheetClient.awardLuck(req.headers?.authorization, c.character_id)
        ?.catch?.((err) => console.warn('luck award failed', err.message));
    }
    bus.publish(campaign.id, 'combat');
    if (characterIds.length) bus.publish(campaign.id, 'characters');
    res.json({ scene: ended, already_ended: false, hours, results, notifications: fatigueNotifications(results) });
  },


  // POST /:id/combat/attack — розвʼязання атаки одним кроком.
  //
  // Кубики кидає клієнт через dice-roller (так гравець бачить розбивку, а
  // кидок лягає в його історію) і надсилає сюди результати: влучання
  // (total + natural на d20), ухилення цілі, якщо вона тримала реакцію, і
  // шкоду. Сервер рахує порівняння, зношування й поглинання (utils/attack.js),
  // записує обом рядкам нові числа, пише журнал і сповіщає сцену.
  //
  // Шкоду персонажу гравця застосовує character-sheet: поточний максимум
  // здоровʼя, Травма, масивна шкода й шкала смерті — його правила.
  async attack(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    const { attacker_id, target_id, hit, dodge, damage, weapon, heroic } = req.body || {};
    if (!attacker_id || !target_id) {
      return res.status(400).json({ message: 'attacker_id і target_id є обовʼязковими' });
    }
    if (attacker_id === target_id) {
      return res.status(400).json({ message: 'Комбатант не може атакувати сам себе' });
    }
    if (!hit || !Number.isFinite(Number(hit.total))) {
      return res.status(400).json({ message: 'hit.total — результат кидка влучання' });
    }

    const gm = canManage(campaign, req.user);
    // Атака пише в рядок ЦІЛІ, тож звичайна перевірка «свій рядок» не
    // підходить: гравцеві дозволено бити лише СВОЇМ комбатантом.
    if (!gm && !await CombatantModel.isOwnedByUser(attacker_id, campaign.id, req.user.sub)) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });
    if (scene.ended_at) return res.status(409).json({ message: 'Бій уже завершено' });

    const attacker = await CombatantModel.findInCampaign(attacker_id, campaign.id);
    const target = await CombatantModel.findInCampaign(target_id, campaign.id);
    if (!attacker || !target) return res.status(404).json({ message: 'Комбатанта не знайдено' });
    if (attacker.combat_scene_id !== scene.id || target.combat_scene_id !== scene.id) {
      return res.status(404).json({ message: 'Комбатант не з цієї сцени' });
    }

    if (heroic && !await spendHeroic(req, res, attacker)) return;
    const { activeDefense, dodged } = await applyTargetDodge(target, dodge);

    const outcome = resolveAttack({
      total: hit.total,
      natural: hit.natural,
      passive_defense: target.passive_defense,
      active_defense: activeDefense,
      damage: damage?.total,
    });

    // Зношування пасивного захисту цілі (4.4.2) — навіть при нічиїй.
    if (outcome.passive_after !== (Number(target.passive_defense) || 0)) {
      await CombatantModel.update(target.id, campaign.id, { passive_defense: outcome.passive_after });
    }

    // Шкода. Персонажу — через character-sheet (там максимум здоровʼя й
    // пороги станів); НІПу — просто віднімаємо числа тут.
    const { targetRow, sheet } = await applyOutcomeToTarget(target, campaign, outcome, req.headers?.authorization);

    // Атака коштує дію — трекер і журнал повторень (4.2, 4.10).
    const attackerRow = await CombatantModel.spendAction(attacker.id, 'attack', heroic ? 0 : actionCost(req.body.action_cost));

    const payload = {
      weapon: weapon ?? null,
      heroic: !!heroic,
      hit: { ...hit, ...outcome },
      dodge: dodged,
      damage: damage ? { ...damage, ...outcome } : null,
      sheet: sheet?.result ?? null,
    };
    const entry = await CombatLogModel.add(scene.id, {
      round_number: scene.round_number,
      actor: attacker,
      target,
      kind: 'attack',
      payload,
      // Журнал не має розкривати те, що ховає таблиця.
      is_gm_only: attacker.is_hidden || target.is_hidden,
    });

    bus.publish(campaign.id, 'combat');
    if (target.character_id) bus.publish(campaign.id, 'characters');

    res.json({
      outcome, dodge: dodged, log_entry: entry,
      attacker: attackerRow, target: targetRow,
      sheet: sheet?.result ?? null,
    });
  },

  // POST /:id/combat/cast — каст бойового заклинання (spell_kind='combat')
  // одним кроком, той самий потік, що й attack: кубики кидає клієнт, сервер
  // лише розвʼязує результат. Відмінності від attack:
  //   • спершу списується магічна енергія через character-sheet (єдине, що
  //     тут обовʼязково перевіряє сервер — економічний ресурс іншого
  //     сервісу); провал — жодної шкоди чи запису журналу;
  //   • цілей може бути декілька, кожна розвʼязується незалежно (без
  //     спільного пулу шкоди) — магічний снаряд, що потребує влучання,
  //     резолвиться так само, як атака зброєю (розділ 4.8.3);
  //   • одна дія витрачається на каст загалом, незалежно від кількості цілей.
  //
  // MVP: лише миттєві ефекти. Заклинання з тривалим ефектом (шкода на
  // початку раунду тощо) тут не автоматизуються — журнал бою й надалі
  // лишається ручним відстеженням майстра для таких випадків.
  //
  // Кастувати можуть лише персонажі гравців (у НІПів немає known_spells);
  // форма/рівень і вибір навички чарування перевіряє клієнт проти вже
  // отриманого листа персонажа — так само, як вибір зброї/навички в attack.
  async cast(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    const { caster_id, spell, targets, heroic } = req.body || {};
    if (!caster_id || !spell?.id || !Number.isFinite(Number(spell.energy_cost))) {
      return res.status(400).json({ message: 'caster_id і spell (id, energy_cost) є обовʼязковими' });
    }
    if (!Array.isArray(targets) || !targets.length || targets.length > MAX_CAST_TARGETS) {
      return res.status(400).json({ message: `targets — масив від 1 до ${MAX_CAST_TARGETS} цілей` });
    }
    if (targets.some((t) => t?.target_id === caster_id)) {
      return res.status(400).json({ message: 'Комбатант не може кастувати на себе як на ціль' });
    }
    if (targets.some((t) => !t?.hit || !Number.isFinite(Number(t.hit.total)))) {
      return res.status(400).json({ message: 'hit.total — результат кидка влучання для кожної цілі' });
    }

    const gm = canManage(campaign, req.user);
    if (!gm && !await CombatantModel.isOwnedByUser(caster_id, campaign.id, req.user.sub)) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });
    if (scene.ended_at) return res.status(409).json({ message: 'Бій уже завершено' });

    const caster = await CombatantModel.findInCampaign(caster_id, campaign.id);
    if (!caster) return res.status(404).json({ message: 'Комбатанта не знайдено' });
    if (caster.combat_scene_id !== scene.id) return res.status(404).json({ message: 'Комбатант не з цієї сцени' });
    if (!caster.character_id) return res.status(400).json({ message: 'Кастувати заклинання може лише персонаж гравця' });

    const targetRows = await Promise.all(targets.map((t) => CombatantModel.findInCampaign(t.target_id, campaign.id)));
    if (targetRows.some((t) => !t || t.combat_scene_id !== scene.id)) {
      return res.status(404).json({ message: 'Комбатанта не знайдено або він не з цієї сцени' });
    }

    if (heroic && !await spendHeroic(req, res, caster)) return;

    // Енергія списується одразу й повністю, до будь-якого розвʼязання
    // кидків — при недостатній енергії жодна шкода чи запис журналу не
    // створюється (character-sheet сам повертає 400 у цьому разі).
    let energyResult;
    try {
      energyResult = await CharacterSheetClient.spendMagic(
        req.headers?.authorization, caster.character_id, Number(spell.energy_cost)
      );
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ message: err.message });
      throw err;
    }

    const perTarget = [];
    for (let i = 0; i < targets.length; i += 1) {
      const t = targets[i];
      const target = targetRows[i];

      const { activeDefense, dodged } = await applyTargetDodge(target, t.dodge);

      const outcome = resolveAttack({
        total: t.hit.total,
        natural: t.hit.natural,
        passive_defense: target.passive_defense,
        active_defense: activeDefense,
        damage: t.damage?.total,
      });

      if (outcome.passive_after !== (Number(target.passive_defense) || 0)) {
        await CombatantModel.update(target.id, campaign.id, { passive_defense: outcome.passive_after });
      }

      const { targetRow, sheet } = await applyOutcomeToTarget(target, campaign, outcome, req.headers?.authorization);

      const payload = {
        spell: {
          id: spell.id, name: spell.name ?? null, form_key: spell.form_key ?? null,
          form_label: spell.form_label ?? null, skill_key: spell.skill_key ?? null,
        },
        heroic: !!heroic,
        hit: { ...t.hit, ...outcome },
        dodge: dodged,
        damage: t.damage ? { ...t.damage, ...outcome } : null,
        sheet: sheet?.result ?? null,
      };
      // Журнал не має розкривати те, що ховає таблиця — лише ця пара.
      const entry = await CombatLogModel.add(scene.id, {
        round_number: scene.round_number,
        actor: caster,
        target,
        kind: 'cast',
        payload,
        is_gm_only: caster.is_hidden || target.is_hidden,
      });

      perTarget.push({
        target_id: target.id, outcome, dodge: dodged, log_entry: entry,
        target: targetRow, sheet: sheet?.result ?? null,
      });
    }

    // Один каст — одна дія, незалежно від кількості цілей.
    const casterRow = await CombatantModel.spendAction(caster.id, 'cast', heroic ? 0 : actionCost(req.body.action_cost));

    bus.publish(campaign.id, 'combat');
    // Кастер сам — персонаж гравця, чия енергія щойно змінилась; будь-яка
    // уражена ціль-персонаж теж могла змінитись — одне сповіщення покриває обидва.
    bus.publish(campaign.id, 'characters');

    res.json({ energy: energyResult.result, per_target: perTarget, caster: casterRow });
  },

  // POST /:id/combat/maneuver { actor_id, ability: { id, name }, check,
  // difficulty, actor_roll, targets: [{ target_id, target_roll, dodge, damage }],
  // heroic, action_cost } — використання вміння в бою (4.6). Для 'none' і
  // 'self' цілей може не бути.
  async maneuver(req, res) {
    const { actor_id: actorId, ability, check, difficulty, heroic } = req.body || {};
    const targets = req.body?.targets ?? [];
    const actorRoll = req.body?.actor_roll ?? null;
    if (!UUID_RE.test(ability?.id ?? '') || !MANEUVER_CHECKS.includes(check)) {
      return res.status(400).json({ message: `ability.id і check (${MANEUVER_CHECKS.join(', ')}) є обовʼязковими` });
    }
    if (!Array.isArray(targets) || targets.length > MAX_CAST_TARGETS) {
      return res.status(400).json({ message: `targets — масив до ${MAX_CAST_TARGETS} цілей` });
    }
    const needsTarget = ['defense', 'resist', 'contest'].includes(check);
    if (needsTarget && !targets.length) return res.status(400).json({ message: 'Маневр потребує цілі' });
    if (targets.some((t) => t?.target_id === actorId)) {
      return res.status(400).json({ message: 'Маневр не можна спрямувати на себе' });
    }
    if (['resist', 'self'].includes(check) && !Number.isFinite(Number(difficulty))) {
      return res.status(400).json({ message: 'difficulty є обовʼязковою' });
    }
    if (['defense', 'contest', 'self'].includes(check)
        && (check === 'self' || !targets.length ? !Number.isFinite(Number(actorRoll?.total))
          : targets.some((t) => !Number.isFinite(Number((t.actor_roll ?? actorRoll)?.total))))) {
      return res.status(400).json({ message: 'actor_roll.total — результат кидка виконавця' });
    }

    const ctx = await loadActor(req, res, actorId);
    if (!ctx) return;
    const { campaign, scene, combatant: actor } = ctx;
    if (!actor.character_id) return res.status(400).json({ message: 'Маневри з вмінь мають лише персонажі гравців' });

    const targetRows = await Promise.all(targets.map((t) => CombatantModel.findInCampaign(t.target_id, campaign.id)));
    if (targetRows.some((t) => !t || t.combat_scene_id !== scene.id)) {
      return res.status(404).json({ message: 'Комбатанта не знайдено або він не з цієї сцени' });
    }
    if (heroic && !await spendHeroic(req, res, actor)) return;

    const authorization = req.headers?.authorization;
    const perTarget = [];
    // Без цілей — один запис про самого виконавця.
    for (let i = 0; i < Math.max(targets.length, 1); i += 1) {
      const t = targets[i] ?? {};
      const target = targetRows[i] ?? null;
      const roll = t.actor_roll ?? actorRoll;
      const { activeDefense, dodged } = target && check === 'defense'
        ? await applyTargetDodge(target, t.dodge)
        : { activeDefense: 0, dodged: null };

      const outcome = resolveManeuver({
        check, actorRoll: roll, targetRoll: t.target_roll, difficulty,
        damage: t.damage?.total,
        passiveDefense: target?.passive_defense, activeDefense,
      });

      let targetRow = target;
      let sheet = null;
      if (target) {
        if (outcome.attack && outcome.attack.passive_after !== (Number(target.passive_defense) || 0)) {
          await CombatantModel.update(target.id, campaign.id, { passive_defense: outcome.attack.passive_after });
        }
        ({ targetRow, sheet } = await applyOutcomeToTarget(target, campaign, outcome, authorization));
      }

      const payload = {
        ability: { id: ability.id, name: ability.name ?? null },
        check,
        heroic: !!heroic,
        success: outcome.success,
        difficulty: ['resist', 'self'].includes(check) ? Number(difficulty) : null,
        actor_roll: ['defense', 'contest', 'self'].includes(check) ? roll : null,
        target_roll: ['resist', 'contest'].includes(check) ? t.target_roll ?? null : null,
        hit: outcome.attack,
        dodge: dodged,
        damage: t.damage ? { ...t.damage, hp_damage: outcome.hp_damage } : null,
        sheet: sheet?.result ?? null,
      };
      const entry = await CombatLogModel.add(scene.id, {
        round_number: scene.round_number,
        actor,
        target,
        kind: 'maneuver',
        payload,
        is_gm_only: actor.is_hidden || !!target?.is_hidden,
      });
      perTarget.push({ target_id: target?.id ?? null, ...payload, target: targetRow, log_entry: entry });
    }

    const row = await CombatantModel.spendAction(
      actor.id, `maneuver:${ability.id}`, heroic ? 0 : actionCost(req.body.action_cost)
    );
    if (perTarget.some((r) => r.success)) {
      // Позначка освоєння не має скасовувати вже виконаний маневр.
      await CharacterSheetClient.masterAbility(authorization, actor.character_id, ability.id).catch(() => {});
    }
    bus.publish(campaign.id, 'combat');
    bus.publish(campaign.id, 'characters');
    res.json({ per_target: perTarget, actor: row });
  },

  // POST /:id/combat/inspire { giver_id, target_id, kind, heroic } — дати
  // союзнику натхнення вмінням з дерева (1.3); коштує 1 дію.
  async inspire(req, res) {
    const { giver_id: giverId, target_id: targetId, kind, heroic } = req.body || {};
    if (!['game', 'combat'].includes(kind) || !targetId) {
      return res.status(400).json({ message: 'target_id і kind (game або combat) є обовʼязковими' });
    }
    const ctx = await loadActor(req, res, giverId);
    if (!ctx) return;
    const { campaign, scene, combatant: giver } = ctx;
    const target = await CombatantModel.findInCampaign(targetId, campaign.id);
    if (!target || target.combat_scene_id !== scene.id || !target.character_id || !giver.character_id) {
      return res.status(400).json({ message: 'Натхнення дає персонаж персонажу з цієї сцени' });
    }
    if (heroic && !await spendHeroic(req, res, giver)) return;

    let given;
    try {
      given = await CharacterSheetClient.giveInspiration(req.headers?.authorization, giver.character_id, {
        target_id: target.character_id, kind, in_combat: true,
      });
    } catch (err) {
      if (err.statusCode) return res.status(err.statusCode).json({ message: err.message });
      throw err;
    }

    const row = await CombatantModel.spendAction(giver.id, 'inspire', heroic ? 0 : 1);
    await CombatLogModel.add(scene.id, {
      round_number: scene.round_number,
      actor: giver,
      target,
      kind: 'inspiration',
      payload: { kind, die: given.result.die, heroic: !!heroic },
      is_gm_only: giver.is_hidden || target.is_hidden,
    });
    bus.publish(campaign.id, 'combat');
    bus.publish(campaign.id, 'characters');
    res.json({ given: given.result, giver: row });
  },

  // POST /:id/combat/log — кидок, що нікого не атакує (ініціатива, рятівний
  // кидок від смерті, окреме ухилення), але який теж має бути видимим.
  async addLogEntry(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    const { combatant_id, kind, payload } = req.body || {};
    if (!['dodge', 'initiative', 'death_save', 'damage', 'luck'].includes(kind)) {
      return res.status(400).json({ message: 'kind має бути dodge, initiative, death_save, damage або luck' });
    }

    const gm = canManage(campaign, req.user);
    if (!gm && !await CombatantModel.isOwnedByUser(combatant_id, campaign.id, req.user.sub)) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const scene = await CombatSceneModel.findCurrentByCampaign(campaign.id);
    if (!scene) return res.status(404).json({ message: 'Активної бойової сцени не знайдено' });

    const combatant = await CombatantModel.findInCampaign(combatant_id, campaign.id);
    if (!combatant || combatant.combat_scene_id !== scene.id) {
      return res.status(404).json({ message: 'Комбатанта не знайдено' });
    }

    const entry = await CombatLogModel.add(scene.id, {
      round_number: scene.round_number,
      actor: combatant,
      target: null,
      kind,
      payload: payload ?? {},
      is_gm_only: combatant.is_hidden,
    });
    bus.publish(campaign.id, 'combat');
    res.status(201).json({ log_entry: entry });
  },

  // Зворотний бік двосторонньої синхронізації: лист персонажа сповіщає сюди
  // про зміну ХП, а ми знаходимо ВСІХ його комбатантів (у будь-якій
  // кампанії/сцені) і оновлюємо їх — не знаючи наперед, у якому бою він зараз.
  async syncHpFromCharacterSheet(req, res) {
    const character = await CampaignModel.findCharacterOwner(req.params.characterId);
    if (!character) return res.status(404).json({ message: 'Персонажа не знайдено' });
    if (character.user_id !== req.user.sub && !isAdmin(req.user)
      && !await CampaignModel.isCampaignGmForCharacter(req.params.characterId, req.user.sub)) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const { health, temp_hp } = req.body;
    const combatants = await CombatantModel.updateHpByCharacterId(req.params.characterId, { health, temp_hp });
    const campaignIds = await CampaignModel.campaignIdsForCharacter(req.params.characterId);
    for (const campaignId of campaignIds) {
      bus.publish(campaignId, 'combat');
      bus.publish(campaignId, 'characters');
    }
    res.json({ combatants });
  },
};

module.exports = CombatController;
