jest.mock('../../models/campaign.model');
jest.mock('../../models/campaign-character.model');
jest.mock('../../models/combat-scene.model');
jest.mock('../../models/combatant.model');
jest.mock('../../models/combat-log.model');
jest.mock('../../clients/character-sheet.client');

const CampaignModel = require('../../models/campaign.model');
const CampaignCharacterModel = require('../../models/campaign-character.model');
const CombatSceneModel = require('../../models/combat-scene.model');
const CombatantModel = require('../../models/combatant.model');
const CombatLogModel = require('../../models/combat-log.model');
const CombatController = require('../combat.controller');
const bus = require('../../realtime/bus');
const CharacterSheetClient = require('../../clients/character-sheet.client');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}

function mockReq({ body = {}, params = {}, user = { sub: 'user-1' }, headers = {} } = {}) {
  return { body, params, user, headers };
}

beforeEach(() => {
  jest.clearAllMocks();
  CombatLogModel.listByScene.mockResolvedValue([]);
});

describe('CombatController.getCurrent', () => {
  it('returns 404 when campaign is missing', async () => {
    CampaignModel.findById.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'missing' } });
    const res = mockRes();
    await CombatController.getCurrent(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('returns 403 when requester is neither GM nor member', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CampaignCharacterModel.isMember.mockResolvedValue(false);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'stranger' } });
    const res = mockRes();
    await CombatController.getCurrent(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('returns an empty scene/combatants payload when the campaign has no scene yet', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.getCurrent(req, res);

    expect(res.json).toHaveBeenCalledWith({ scene: null, combatants: [] });
    expect(CombatantModel.listByScene).not.toHaveBeenCalled();
    expect(CombatLogModel.listByScene).not.toHaveBeenCalled();
  });

  it('gives the GM full combatant data, including hidden ones', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 2 });
    CombatantModel.listByScene.mockResolvedValue([
      { id: 'cb1', name: 'Goblin', health: 7, initiative: 12, is_hidden: true, notes: 'weak', description: 'sneaky' },
      { id: 'cb2', name: 'Hero', health: 20, initiative: 18, is_hidden: false },
    ]);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.getCurrent(req, res);

    const { combatants } = res.json.mock.calls[0][0];
    expect(combatants[0]).toEqual({ id: 'cb1', name: 'Goblin', health: 7, initiative: 12, is_hidden: true, notes: 'weak', description: 'sneaky' });
  });

  it('redacts hidden combatants for players down to id/name/description/is_hidden', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CampaignCharacterModel.isMember.mockResolvedValue(true);
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 2 });
    CombatantModel.listByScene.mockResolvedValue([
      { id: 'cb1', name: 'Goblin', health: 7, initiative: 12, notes: 'weak', description: 'sneaky', is_hidden: true, passive_defense: 12 },
      { id: 'cb2', name: 'Hero', health: 20, initiative: 18, is_hidden: false },
    ]);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'player-1' } });
    const res = mockRes();

    await CombatController.getCurrent(req, res);

    expect(res.json).toHaveBeenCalledWith({
      scene: { id: 's1', round_number: 2 },
      combatants: [
        { id: 'cb1', name: 'Goblin', description: 'sneaky', is_hidden: true },
        { id: 'cb2', name: 'Hero', health: 20, initiative: 18, is_hidden: false },
      ],
      log: [],
    });
    // Гравцеві журнал віддається без записів про прихованих комбатантів.
    expect(CombatLogModel.listByScene).toHaveBeenCalledWith('s1', { includeGmOnly: false });
  });
});

describe('CombatController.createScene', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.createScene(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatSceneModel.create).not.toHaveBeenCalled();
  });

  it('creates the scene and responds 201', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.create.mockResolvedValue({ id: 's1', round_number: 1 });
    const req = mockReq({ params: { id: 'c1' }, body: { image_url: '/bg.jpg' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.createScene(req, res);

    expect(CombatSceneModel.create).toHaveBeenCalledWith('c1', { image_url: '/bg.jpg' });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ scene: { id: 's1', round_number: 1 } });
  });
});

describe('CombatController.updateScene', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.updateScene(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('returns 404 when the scene does not exist in this campaign', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.update.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.updateScene(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('updates the scene', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.update.mockResolvedValue({ id: 's1', image_url: '/new.jpg' });
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, body: { image_url: '/new.jpg' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.updateScene(req, res);

    expect(CombatSceneModel.update).toHaveBeenCalledWith('s1', 'c1', { image_url: '/new.jpg', round_number: undefined });
    expect(res.json).toHaveBeenCalledWith({ scene: { id: 's1', image_url: '/new.jpg' } });
  });
});

describe('CombatController.removeScene', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.removeScene(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatSceneModel.remove).not.toHaveBeenCalled();
  });

  it('returns 404 when nothing matched', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.remove.mockResolvedValue(false);
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.removeScene(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('removes the scene and responds 204', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.remove.mockResolvedValue(true);
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.removeScene(req, res);

    expect(res.status).toHaveBeenCalledWith(204);
    expect(res.send).toHaveBeenCalled();
  });
});

describe('CombatController.addCombatant', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, body: { name: 'Goblin' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.addCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatantModel.add).not.toHaveBeenCalled();
  });

  it('returns 404 when the scene does not exist in this campaign', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findById.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1', sceneId: 'missing' }, body: { name: 'Goblin' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.addCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(CombatantModel.add).not.toHaveBeenCalled();
  });

  it('returns 400 when name is missing or blank', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
    const req = mockReq({ params: { id: 'c1', sceneId: 's1' }, body: { name: '  ' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.addCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(CombatantModel.add).not.toHaveBeenCalled();
  });

  it('returns 404 when a given character_id does not exist', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
    CampaignModel.findCharacterOwner.mockResolvedValue(null);
    const req = mockReq({
      params: { id: 'c1', sceneId: 's1' },
      body: { name: 'Hero', character_id: 'ch-missing' },
      user: { sub: 'gm-1' },
    });
    const res = mockRes();

    await CombatController.addCombatant(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(CombatantModel.add).not.toHaveBeenCalled();
  });

  it('creates a custom NPC combatant (no character_id) and responds 201', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
    CombatantModel.add.mockResolvedValue({ id: 'cb1', name: 'Goblin' });
    const req = mockReq({
      params: { id: 'c1', sceneId: 's1' },
      body: { name: '  Goblin  ', health: 7 },
      user: { sub: 'gm-1' },
    });
    const res = mockRes();

    await CombatController.addCombatant(req, res);

    expect(CampaignModel.findCharacterOwner).not.toHaveBeenCalled();
    expect(CombatantModel.add).toHaveBeenCalledWith('s1', { name: 'Goblin', health: 7 });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ combatant: { id: 'cb1', name: 'Goblin' } });
  });

  it('creates a combatant linked to an existing character', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
    CampaignModel.findCharacterOwner.mockResolvedValue({ id: 'ch1', user_id: 'player-1' });
    CombatantModel.add.mockResolvedValue({ id: 'cb1', name: 'Hero' });
    const req = mockReq({
      params: { id: 'c1', sceneId: 's1' },
      body: { name: 'Hero', character_id: 'ch1' },
      user: { sub: 'gm-1' },
    });
    const res = mockRes();

    await CombatController.addCombatant(req, res);

    expect(res.status).toHaveBeenCalledWith(201);
  });

  describe('cloning from a compendium entry (compendium_entry_id + quantity)', () => {
    it('404s when the compendium entry is missing or not visible to the GM', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue(null);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1', quantity: 3 },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(CombatantModel.addMany).not.toHaveBeenCalled();
    });

    it('clones 3 independent, numbered rows with the same computed stats', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({ id: 'e1', name: 'Goblin', body: 3, dexterity: 3, health_die: 'd8' });
      CombatantModel.addMany.mockResolvedValue([
        { id: 'cb1', name: 'Goblin 1' }, { id: 'cb2', name: 'Goblin 2' }, { id: 'cb3', name: 'Goblin 3' },
      ]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1', quantity: 3 },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(CampaignModel.findCompendiumEntry).toHaveBeenCalledWith('e1', 'gm-1', false);
      // body=3 -> 15 health dice (HEALTH_DICE_COUNT_BY_BODY), health_die=d8 -> avg 4.5 -> maxHealth=68
      expect(CombatantModel.addMany).toHaveBeenCalledWith('s1', [
        { compendium_entry_id: 'e1', name: 'Goblin 1', passive_defense: 0, active_defense: 15, health: 68, max_health: 68, temp_hp: 0, initiative: 5, notes: null, description: null },
        { compendium_entry_id: 'e1', name: 'Goblin 2', passive_defense: 0, active_defense: 15, health: 68, max_health: 68, temp_hp: 0, initiative: 5, notes: null, description: null },
        { compendium_entry_id: 'e1', name: 'Goblin 3', passive_defense: 0, active_defense: 15, health: 68, max_health: 68, temp_hp: 0, initiative: 5, notes: null, description: null },
      ]);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        combatants: [{ id: 'cb1', name: 'Goblin 1' }, { id: 'cb2', name: 'Goblin 2' }, { id: 'cb3', name: 'Goblin 3' }],
      });
    });

    it('clones an npc using its persisted rolled_health instead of the average formula', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({
        id: 'e1', name: 'Old Tom', entity_type: 'npc', body: 3, dexterity: 3, health_die: 'd8', rolled_health: 143,
      });
      CombatantModel.addMany.mockResolvedValue([{ id: 'cb1', name: 'Old Tom' }]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1' },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(CombatantModel.addMany).toHaveBeenCalledWith('s1', [
        expect.objectContaining({ health: 143, max_health: 143 }),
      ]);
    });

    it('falls back to the average formula for an npc that has never been rolled', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({
        id: 'e1', name: 'Old Tom', entity_type: 'npc', body: 3, dexterity: 3, health_die: 'd8', rolled_health: null,
      });
      CombatantModel.addMany.mockResolvedValue([{ id: 'cb1', name: 'Old Tom' }]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1' },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      // same average as the "Goblin" (no entity_type) case above: body=3, d8 -> 68
      expect(CombatantModel.addMany).toHaveBeenCalledWith('s1', [
        expect.objectContaining({ health: 68, max_health: 68 }),
      ]);
    });

    it('uses the entry name unsuffixed for a single instance (quantity 1 or omitted)', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({ id: 'e1', name: 'Goblin', body: 3, dexterity: 3, health_die: 'd8' });
      CombatantModel.addMany.mockResolvedValue([{ id: 'cb1', name: 'Goblin' }]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1' },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(CombatantModel.addMany).toHaveBeenCalledWith('s1', [expect.objectContaining({ name: 'Goblin' })]);
    });

    it('clamps quantity to at least 1 and at most 20', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({ id: 'e1', name: 'Goblin', body: 3, dexterity: 3, health_die: 'd8' });
      CombatantModel.addMany.mockResolvedValue([]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1', quantity: 999 },
        user: { sub: 'gm-1', role: 'game_master' },
      });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(CombatantModel.addMany.mock.calls[0][1]).toHaveLength(20);
    });

    it('passes isAdmin through to the visibility check', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatSceneModel.findById.mockResolvedValue({ id: 's1' });
      CampaignModel.findCompendiumEntry.mockResolvedValue({ id: 'e1', name: 'Goblin', body: 3, dexterity: 3, health_die: 'd8' });
      CombatantModel.addMany.mockResolvedValue([{ id: 'cb1', name: 'Goblin' }]);
      const req = mockReq({
        params: { id: 'c1', sceneId: 's1' },
        body: { compendium_entry_id: 'e1' },
        user: { sub: 'admin-1', role: 'admin' },
      });
      // GM check is campaign.gm_id === userId; make admin the GM here since
      // addCombatant is still GM-only regardless of the site-wide admin role.
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'admin-1' });
      const res = mockRes();

      await CombatController.addCombatant(req, res);

      expect(CampaignModel.findCompendiumEntry).toHaveBeenCalledWith('e1', 'admin-1', true);
    });
  });
});

describe('CombatController.updateCombatant', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.updateCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatantModel.update).not.toHaveBeenCalled();
  });

  it('returns 404 when the combatant does not exist in this campaign', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatantModel.update.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, body: { health: 3 }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.updateCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('updates the combatant', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatantModel.update.mockResolvedValue({ id: 'cb1', health: 3 });
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, body: { health: 3 }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.updateCombatant(req, res);

    expect(CombatantModel.update).toHaveBeenCalledWith('cb1', 'c1', { health: 3 });
    expect(res.json).toHaveBeenCalledWith({ combatant: { id: 'cb1', health: 3 } });
  });

  describe('player self-service (health/temp_hp/initiative/active_defense/passive_defense/notes on their own combatant)', () => {
    it('403s without even checking ownership when the body touches a non-self-service field', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      const req = mockReq({
        params: { id: 'c1', combatantId: 'cb1' },
        body: { health: 3, description: 'sneaky' },
        user: { sub: 'player-1' },
      });
      const res = mockRes();

      await CombatController.updateCombatant(req, res);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(CombatantModel.isOwnedByUser).not.toHaveBeenCalled();
      expect(CombatantModel.update).not.toHaveBeenCalled();
    });

    it('allows a player to patch passive_defense and notes on their own combatant', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatantModel.isOwnedByUser.mockResolvedValue(true);
      CombatantModel.update.mockResolvedValue({ id: 'cb1', passive_defense: 14, notes: 'rolled physical dice' });
      const req = mockReq({
        params: { id: 'c1', combatantId: 'cb1' },
        body: { passive_defense: 14, notes: 'rolled physical dice' },
        user: { sub: 'player-1' },
      });
      const res = mockRes();

      await CombatController.updateCombatant(req, res);

      expect(CombatantModel.update).toHaveBeenCalledWith('cb1', 'c1', { passive_defense: 14, notes: 'rolled physical dice' });
      expect(res.status).not.toHaveBeenCalledWith(403);
    });

    it('403s when the player does not own this combatant', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatantModel.isOwnedByUser.mockResolvedValue(false);
      const req = mockReq({
        params: { id: 'c1', combatantId: 'cb1' },
        body: { health: 3 },
        user: { sub: 'player-1' },
      });
      const res = mockRes();

      await CombatController.updateCombatant(req, res);

      expect(CombatantModel.isOwnedByUser).toHaveBeenCalledWith('cb1', 'c1', 'player-1');
      expect(res.status).toHaveBeenCalledWith(403);
      expect(CombatantModel.update).not.toHaveBeenCalled();
    });

    it('allows a player to patch health/temp_hp on their own combatant', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatantModel.isOwnedByUser.mockResolvedValue(true);
      CombatantModel.update.mockResolvedValue({ id: 'cb1', health: 12, temp_hp: 0 });
      const req = mockReq({
        params: { id: 'c1', combatantId: 'cb1' },
        body: { health: 12, temp_hp: 0 },
        user: { sub: 'player-1' },
      });
      const res = mockRes();

      await CombatController.updateCombatant(req, res);

      expect(CombatantModel.update).toHaveBeenCalledWith('cb1', 'c1', { health: 12, temp_hp: 0 });
      expect(res.json).toHaveBeenCalledWith({ combatant: { id: 'cb1', health: 12, temp_hp: 0 } });
    });

    it('allows a player to patch initiative/active_defense on their own combatant (dice roll result)', async () => {
      CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
      CombatantModel.isOwnedByUser.mockResolvedValue(true);
      CombatantModel.update.mockResolvedValue({ id: 'cb1', initiative: 4 });
      const req = mockReq({
        params: { id: 'c1', combatantId: 'cb1' },
        body: { initiative: 4 },
        user: { sub: 'player-1' },
      });
      const res = mockRes();

      await CombatController.updateCombatant(req, res);

      expect(CombatantModel.update).toHaveBeenCalledWith('cb1', 'c1', { initiative: 4 });
      expect(res.status).not.toHaveBeenCalledWith(403);
    });
  });
});

describe('CombatController.removeCombatant', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.removeCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatantModel.remove).not.toHaveBeenCalled();
  });

  it('returns 404 when nothing matched', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatantModel.remove.mockResolvedValue(false);
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.removeCombatant(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('removes the combatant and responds 204', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatantModel.remove.mockResolvedValue(true);
    const req = mockReq({ params: { id: 'c1', combatantId: 'cb1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.removeCombatant(req, res);

    expect(res.status).toHaveBeenCalledWith(204);
    expect(res.send).toHaveBeenCalled();
  });
});

describe('CombatController.nextTurn', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.nextTurn(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('returns 404 when there is no active scene', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.nextTurn(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('returns 404 when everyone has already acted this round', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1' });
    CombatantModel.findNextToAct.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.nextTurn(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(CombatantModel.markActed).not.toHaveBeenCalled();
  });

  it('marks the highest-initiative combatant as having acted', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1' });
    CombatantModel.findNextToAct.mockResolvedValue({ id: 'cb1', initiative: 18 });
    CombatantModel.markActed.mockResolvedValue({ id: 'cb1', initiative: 18, has_acted_this_round: true });
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.nextTurn(req, res);

    expect(CombatantModel.markActed).toHaveBeenCalledWith('cb1');
    expect(res.json).toHaveBeenCalledWith({ combatant: { id: 'cb1', initiative: 18, has_acted_this_round: true } });
  });
});

describe('CombatController.nextRound', () => {
  it('returns 403 when requester is not GM', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'not-gm' } });
    const res = mockRes();
    await CombatController.nextRound(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('returns 404 when there is no active scene', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();
    await CombatController.nextRound(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('advances the round and resets combatant turn flags', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 1 });
    CombatSceneModel.advanceRound.mockResolvedValue({ id: 's1', round_number: 2 });
    CombatantModel.findNextToAct.mockResolvedValue(null);
    const req = mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.nextRound(req, res);

    expect(CombatSceneModel.advanceRound).toHaveBeenCalledWith('s1', 'c1');
    expect(res.json).toHaveBeenCalledWith({ scene: { id: 's1', round_number: 2, current_combatant_id: null }, combatant: null });
  });

  it('gives the turn to the first in initiative right away', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 1, current_combatant_id: null });
    CombatSceneModel.advanceRound.mockResolvedValue({ id: 's1', round_number: 2 });
    CombatantModel.findNextToAct.mockResolvedValue({ id: 'm1' });
    CombatantModel.markActed.mockResolvedValue({ id: 'm1' });
    const res = mockRes();

    await CombatController.nextRound(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' } }), res);

    expect(CombatSceneModel.setCurrent).toHaveBeenCalledWith('s1', 'm1');
    expect(res.json).toHaveBeenCalledWith({
      scene: { id: 's1', round_number: 2, current_combatant_id: 'm1' }, combatant: { id: 'm1' },
    });
  });
});

describe('CombatController.syncHpFromCharacterSheet', () => {
  beforeEach(() => CampaignModel.campaignIdsForCharacter.mockResolvedValue([]));

  it('404s when the character does not exist', async () => {
    CampaignModel.findCharacterOwner.mockResolvedValue(null);
    const req = mockReq({ params: { characterId: 'ch1' }, body: { health: 10 }, user: { sub: 'player-1' } });
    const res = mockRes();

    await CombatController.syncHpFromCharacterSheet(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(CombatantModel.updateHpByCharacterId).not.toHaveBeenCalled();
  });

  it('403s when the requester neither owns this character nor GMs its campaign', async () => {
    CampaignModel.findCharacterOwner.mockResolvedValue({ id: 'ch1', user_id: 'someone-else' });
    CampaignModel.isCampaignGmForCharacter.mockResolvedValue(false);
    const req = mockReq({ params: { characterId: 'ch1' }, body: { health: 10 }, user: { sub: 'player-1' } });
    const res = mockRes();

    await CombatController.syncHpFromCharacterSheet(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatantModel.updateHpByCharacterId).not.toHaveBeenCalled();
  });

  it('allows a campaign GM (not the owner) to sync HP for a member character', async () => {
    CampaignModel.findCharacterOwner.mockResolvedValue({ id: 'ch1', user_id: 'someone-else' });
    CampaignModel.isCampaignGmForCharacter.mockResolvedValue(true);
    CombatantModel.updateHpByCharacterId.mockResolvedValue([{ id: 'cb1', health: 5, temp_hp: 0 }]);
    const req = mockReq({ params: { characterId: 'ch1' }, body: { health: 5, temp_hp: 0 }, user: { sub: 'gm-1' } });
    const res = mockRes();

    await CombatController.syncHpFromCharacterSheet(req, res);

    expect(CampaignModel.isCampaignGmForCharacter).toHaveBeenCalledWith('ch1', 'gm-1');
    expect(CombatantModel.updateHpByCharacterId).toHaveBeenCalledWith('ch1', { health: 5, temp_hp: 0 });
    expect(res.json).toHaveBeenCalledWith({ combatants: [{ id: 'cb1', health: 5, temp_hp: 0 }] });
  });

  it('updates every combatant linked to this character and returns them', async () => {
    CampaignModel.findCharacterOwner.mockResolvedValue({ id: 'ch1', user_id: 'player-1' });
    CombatantModel.updateHpByCharacterId.mockResolvedValue([{ id: 'cb1', health: 10, temp_hp: 2 }]);
    const req = mockReq({ params: { characterId: 'ch1' }, body: { health: 10, temp_hp: 2 }, user: { sub: 'player-1' } });
    const res = mockRes();

    await CombatController.syncHpFromCharacterSheet(req, res);

    expect(CombatantModel.updateHpByCharacterId).toHaveBeenCalledWith('ch1', { health: 10, temp_hp: 2 });
    expect(res.json).toHaveBeenCalledWith({ combatants: [{ id: 'cb1', health: 10, temp_hp: 2 }] });
  });
});

describe('CombatController real-time events', () => {
  it('publishes a combat event to the campaign after a GM mutation', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.create.mockResolvedValue({ id: 's1' });
    const listener = jest.fn();
    const unsubscribe = bus.subscribe('c1', listener);

    await CombatController.createScene(mockReq({ params: { id: 'c1' }, body: {}, user: { sub: 'gm-1' } }), mockRes());

    unsubscribe();
    expect(listener).toHaveBeenCalledWith('combat');
  });

  it('lets an admin who is not the GM run GM-only actions', async () => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
    CombatSceneModel.create.mockResolvedValue({ id: 's1' });
    const res = mockRes();

    await CombatController.createScene(
      mockReq({ params: { id: 'c1' }, body: {}, user: { sub: 'admin-1', role: 'admin' } }), res,
    );

    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('notifies every campaign the character is attached to when its sheet syncs HP', async () => {
    CampaignModel.findCharacterOwner.mockResolvedValue({ id: 'ch1', user_id: 'player-1' });
    CombatantModel.updateHpByCharacterId.mockResolvedValue([]);
    CampaignModel.campaignIdsForCharacter.mockResolvedValue(['c1', 'c2']);
    const l1 = jest.fn();
    const l2 = jest.fn();
    const off1 = bus.subscribe('c1', l1);
    const off2 = bus.subscribe('c2', l2);

    await CombatController.syncHpFromCharacterSheet(
      mockReq({ params: { characterId: 'ch1' }, body: { health: 3 }, user: { sub: 'player-1' } }), mockRes(),
    );

    off1(); off2();
    expect(l1.mock.calls.map(([t]) => t)).toEqual(['combat', 'characters']);
    expect(l2.mock.calls.map(([t]) => t)).toEqual(['combat', 'characters']);
  });
});

describe('CombatController.endCombat', () => {
  const req = (user = { sub: 'gm-1' }) => ({ params: { id: 'c1' }, body: {}, user, headers: { authorization: 'Bearer gm' } });

  beforeEach(() => {
    CampaignModel.findById.mockResolvedValue({ id: 'c1', gm_id: 'gm-1' });
  });

  it('403s for a non-GM', async () => {
    const res = mockRes();
    await CombatController.endCombat(req({ sub: 'player' }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('adds one hour per started round to every character combatant, then marks the scene ended', async () => {
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 3, ended_at: null });
    CombatantModel.listByScene.mockResolvedValue([
      { id: 'x1', character_id: 'ch1' }, { id: 'x2', character_id: null }, { id: 'x3', character_id: 'ch1' }, { id: 'x4', character_id: 'ch2' },
    ]);
    CharacterSheetClient.advanceTimer.mockResolvedValue({
      results: [{ character_id: 'ch1', name: 'А', skipped: false, fatigue_before: 1, fatigue_after: 2, checks: [] }],
    });
    CombatSceneModel.end.mockResolvedValue({ id: 's1', ended_at: 'now' });
    const publish = jest.spyOn(bus, 'publish');
    const res = mockRes();

    await CombatController.endCombat(req(), res);

    expect(CharacterSheetClient.advanceTimer).toHaveBeenCalledWith('Bearer gm', {
      characterIds: ['ch1', 'ch2'], hours: 3, sourceKey: 'combat:s1',
    });
    expect(CombatSceneModel.end).toHaveBeenCalledWith('s1', 'c1');
    expect(publish).toHaveBeenCalledWith('c1', 'combat');
    expect(publish).toHaveBeenCalledWith('c1', 'characters');
    const payload = res.json.mock.calls[0][0];
    expect(payload).toMatchObject({ already_ended: false, hours: 3 });
    expect(payload.notifications).toHaveLength(1);
    publish.mockRestore();
  });

  it('is idempotent: an already ended scene adds no hours', async () => {
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 3, ended_at: '2026-10-28' });
    const res = mockRes();

    await CombatController.endCombat(req(), res);

    expect(CharacterSheetClient.advanceTimer).not.toHaveBeenCalled();
    expect(CombatSceneModel.end).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0]).toMatchObject({ already_ended: true, hours: 0 });
  });

  it('leaves the scene open when character-sheet is unavailable (502)', async () => {
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', round_number: 1, ended_at: null });
    CombatantModel.listByScene.mockResolvedValue([{ id: 'x1', character_id: 'ch1' }]);
    const err = Object.assign(new Error('Сервіс листів персонажів недоступний'), { statusCode: 502 });
    CharacterSheetClient.advanceTimer.mockRejectedValue(err);

    await expect(CombatController.endCombat(req(), mockRes())).rejects.toBe(err);
    expect(CombatSceneModel.end).not.toHaveBeenCalled();
  });

  it('409s for next-turn and next-round on an ended scene', async () => {
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ id: 's1', ended_at: 'now' });
    const turn = mockRes();
    await CombatController.nextTurn(req(), turn);
    expect(turn.status).toHaveBeenCalledWith(409);
    const round = mockRes();
    await CombatController.nextRound(req(), round);
    expect(round.status).toHaveBeenCalledWith(409);
  });
});

describe('CombatController.attack', () => {
  const GM = { id: 'c1', gm_id: 'gm-1' };
  const scene = { id: 's1', round_number: 3, ended_at: null };

  // Ціль: пасивний 12 + активний 4 = 16 (приклад із розділу 4.4.3).
  const target = {
    id: 'cb2', name: 'Вовк', combat_scene_id: 's1', passive_defense: 12, active_defense: 4,
    health: 30, temp_hp: 0, character_id: null, is_hidden: false, reaction_reserved: false,
  };
  const attacker = {
    id: 'cb1', name: 'Арін', combat_scene_id: 's1', character_id: 'ch1', is_hidden: false,
  };

  const arrange = ({ targetOver = {}, attackerOver = {} } = {}) => {
    CampaignModel.findById.mockResolvedValue(GM);
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(scene);
    const t = { ...target, ...targetOver };
    const a = { ...attacker, ...attackerOver };
    CombatantModel.findInCampaign.mockImplementation(async (id) => (id === a.id ? a : id === t.id ? t : null));
    CombatantModel.update.mockImplementation(async (id, _c, patch) => ({ ...t, ...patch }));
    CombatantModel.spendAction.mockResolvedValue({ ...a, actions_used: 1, actions_log: ['attack'] });
    CombatLogModel.add.mockResolvedValue({ id: 'log-1' });
    return { a, t };
  };

  const body = (over = {}) => ({
    attacker_id: 'cb1', target_id: 'cb2',
    hit: { total: 21, natural: 14 }, damage: { total: 20 }, ...over,
  });

  it('rejects an attack without both combatants', async () => {
    CampaignModel.findById.mockResolvedValue(GM);
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: { attacker_id: 'cb1' } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('rejects attacking yourself', async () => {
    CampaignModel.findById.mockResolvedValue(GM);
    const res = mockRes();
    await CombatController.attack(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body({ target_id: 'cb1' }),
    }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('lets a player attack only with their own combatant', async () => {
    arrange();
    CombatantModel.isOwnedByUser.mockResolvedValue(false);
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'player-1' }, body: body() }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CombatLogModel.add).not.toHaveBeenCalled();
  });

  it('refuses to resolve an attack in a finished battle', async () => {
    arrange();
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue({ ...scene, ended_at: '2026-10-31' });
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('wears the defense down and takes the leftover damage off an NPC', async () => {
    arrange();
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);

    const { outcome } = res.json.mock.calls[0][0];
    // 21 проти 16 — влучання; зношування 5 (12 → 7); 20 шкоди − 7 = 13.
    expect(outcome).toMatchObject({ hit: true, wear: 5, passive_after: 7, hp_damage: 13 });
    expect(CombatantModel.update).toHaveBeenCalledWith('cb2', 'c1', { passive_defense: 7 });
    expect(CombatantModel.update).toHaveBeenCalledWith('cb2', 'c1', { temp_hp: 0, health: 17 });
    // НІПу правила листа не потрібні.
    expect(CharacterSheetClient.applyDamage).not.toHaveBeenCalled();
  });

  it('sends damage on a player character through character-sheet, not straight to the row', async () => {
    arrange({ targetOver: { character_id: 'ch2' } });
    CharacterSheetClient.applyDamage.mockResolvedValue({
      result: { hp_after: 17, temp_after: 0, hp_lost: 13, trauma_suggested: false, massive: false },
    });
    const res = mockRes();
    await CombatController.attack(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body(), headers: { authorization: 'Bearer t' },
    }), res);

    expect(CharacterSheetClient.applyDamage).toHaveBeenCalledWith('Bearer t', 'ch2', 13);
    expect(res.json.mock.calls[0][0].sheet).toMatchObject({ hp_after: 17 });
  });

  it('notifies the sheet too when the target is a player character', async () => {
    arrange({ targetOver: { character_id: 'ch2' } });
    CharacterSheetClient.applyDamage.mockResolvedValue({ result: { hp_after: 17, temp_after: 0 } });
    const topics = [];
    const off = bus.subscribe('c1', (topic) => topics.push(topic));
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), mockRes());
    off();
    expect(topics).toEqual(expect.arrayContaining(['combat', 'characters']));
  });

  it('rolls the reserved reaction into the active defense before comparing', async () => {
    arrange({ targetOver: { reaction_reserved: true, active_defense: 0, passive_defense: 12 } });
    CombatantModel.consumeReaction.mockResolvedValue({ id: 'cb2' });
    const res = mockRes();
    await CombatController.attack(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' },
      body: body({ hit: { total: 18, natural: 11 }, dodge: { total: 5 } }),
    }), res);

    expect(CombatantModel.consumeReaction).toHaveBeenCalledWith('cb2', 5);
    // Захист став 12 + 5 = 17, тож 18 ледве влучає зі зношуванням 1.
    expect(res.json.mock.calls[0][0].outcome).toMatchObject({ total_defense: 17, hit: true, wear: 1 });
  });

  it('ignores a dodge from a target that may not react', async () => {
    arrange({ targetOver: { reaction_reserved: false, active_defense: 0 } });
    CombatantModel.consumeReaction.mockResolvedValue(null);
    const res = mockRes();
    await CombatController.attack(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' },
      body: body({ hit: { total: 18, natural: 11 }, dodge: { total: 5 } }),
    }), res);

    expect(res.json.mock.calls[0][0].outcome).toMatchObject({ total_defense: 12 });
  });

  it('spends one action and logs the whole breakdown', async () => {
    arrange();
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);

    expect(CombatantModel.spendAction).toHaveBeenCalledWith('cb1', 'attack', 1);
    const [sceneId, entry] = CombatLogModel.add.mock.calls[0];
    expect(sceneId).toBe('s1');
    expect(entry).toMatchObject({ kind: 'attack', round_number: 3, is_gm_only: false });
    expect(entry.payload.hit).toMatchObject({ total: 21, hit: true, wear: 5 });
  });

  it('publishes the combat topic so every open tracker refreshes', async () => {
    arrange();
    const topics = [];
    const off = bus.subscribe('c1', (topic) => topics.push(topic));
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), mockRes());
    off();
    expect(topics).toContain('combat');
  });

  it('keeps the log entry GM-only when either side is hidden', async () => {
    arrange({ targetOver: { is_hidden: true } });
    const res = mockRes();
    await CombatController.attack(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);
    expect(CombatLogModel.add.mock.calls[0][1].is_gm_only).toBe(true);
  });

  it('does not touch health on a miss, but still applies the tie wear', async () => {
    arrange();
    const res = mockRes();
    await CombatController.attack(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body({ hit: { total: 16, natural: 9 } }),
    }), res);

    expect(res.json.mock.calls[0][0].outcome).toMatchObject({ hit: false, outcome: 'tie', hp_damage: 0 });
    expect(CombatantModel.update).toHaveBeenCalledWith('cb2', 'c1', { passive_defense: 11 });
    expect(CombatantModel.update).toHaveBeenCalledTimes(1);
  });
});

describe('CombatController.cast', () => {
  const GM = { id: 'c1', gm_id: 'gm-1' };
  const scene = { id: 's1', round_number: 3, ended_at: null };

  const target1 = {
    id: 'cb2', name: 'Вовк', combat_scene_id: 's1', passive_defense: 12, active_defense: 4,
    health: 30, temp_hp: 0, character_id: null, is_hidden: false, reaction_reserved: false,
  };
  const target2 = {
    id: 'cb3', name: 'Гобгрб', combat_scene_id: 's1', passive_defense: 5, active_defense: 0,
    health: 10, temp_hp: 0, character_id: null, is_hidden: false, reaction_reserved: false,
  };
  const caster = {
    id: 'cb1', name: 'Арін', combat_scene_id: 's1', character_id: 'ch1', is_hidden: false,
  };

  const spell = { id: 'sp1', name: 'Руки Кайнара', form_key: 'main', energy_cost: 2, damage_die: 'd6' };

  const arrange = ({ casterOver = {}, targets = [target1] } = {}) => {
    CampaignModel.findById.mockResolvedValue(GM);
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(scene);
    const c = { ...caster, ...casterOver };
    const byId = { [c.id]: c, [target1.id]: target1, [target2.id]: target2 };
    CombatantModel.findInCampaign.mockImplementation(async (id) => byId[id] ?? null);
    CombatantModel.update.mockImplementation(async (id, _c2, patch) => ({ ...byId[id], ...patch }));
    CombatantModel.spendAction.mockResolvedValue({ ...c, actions_used: 1, actions_log: ['cast'] });
    CombatLogModel.add.mockResolvedValue({ id: 'log-1' });
    CharacterSheetClient.spendMagic.mockResolvedValue({ result: { magic_before: 10, magic_after: 8, spent: 2 } });
    return { c, targets };
  };

  const body = (over = {}) => ({
    caster_id: 'cb1', spell,
    targets: [{ target_id: 'cb2', hit: { total: 21, natural: 14 }, damage: { total: 20 } }],
    ...over,
  });

  it('rejects a cast without caster_id/spell/targets', async () => {
    CampaignModel.findById.mockResolvedValue(GM);
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: { caster_id: 'cb1' } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(CharacterSheetClient.spendMagic).not.toHaveBeenCalled();
  });

  it('rejects casting on yourself', async () => {
    CampaignModel.findById.mockResolvedValue(GM);
    const res = mockRes();
    await CombatController.cast(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' },
      body: body({ targets: [{ target_id: 'cb1', hit: { total: 10, natural: 5 } }] }),
    }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('lets a player cast only with their own combatant', async () => {
    arrange();
    CombatantModel.isOwnedByUser.mockResolvedValue(false);
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'player-1' }, body: body() }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(CharacterSheetClient.spendMagic).not.toHaveBeenCalled();
  });

  it('refuses an NPC caster — only player characters know spells', async () => {
    arrange({ casterOver: { character_id: null } });
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(CharacterSheetClient.spendMagic).not.toHaveBeenCalled();
  });

  it('spends energy before resolving any hit, and aborts with no damage or log on insufficient energy', async () => {
    arrange();
    const err = new Error('Недостатньо магічної енергії');
    err.statusCode = 400;
    CharacterSheetClient.spendMagic.mockRejectedValue(err);
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ message: 'Недостатньо магічної енергії' });
    expect(CombatLogModel.add).not.toHaveBeenCalled();
    expect(CombatantModel.spendAction).not.toHaveBeenCalled();
  });

  it('resolves a single target, applying wear and damage like an attack', async () => {
    arrange();
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);

    expect(CharacterSheetClient.spendMagic).toHaveBeenCalledWith(undefined, 'ch1', 2);
    const { per_target: perTarget, energy } = res.json.mock.calls[0][0];
    expect(energy).toEqual({ magic_before: 10, magic_after: 8, spent: 2 });
    expect(perTarget).toHaveLength(1);
    expect(perTarget[0].outcome).toMatchObject({ hit: true, wear: 5, hp_damage: 13 });
  });

  it('resolves multiple targets independently, each with its own log entry, but spends only one action', async () => {
    arrange();
    const res = mockRes();
    await CombatController.cast(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' },
      body: body({
        targets: [
          { target_id: 'cb2', hit: { total: 21, natural: 14 }, damage: { total: 20 } },
          { target_id: 'cb3', hit: { total: 2, natural: 2 } },
        ],
      }),
    }), res);

    const { per_target: perTarget } = res.json.mock.calls[0][0];
    expect(perTarget).toHaveLength(2);
    expect(perTarget[0].outcome.hit).toBe(true);
    expect(perTarget[1].outcome.hit).toBe(false);
    expect(CombatLogModel.add).toHaveBeenCalledTimes(2);
    expect(CombatantModel.spendAction).toHaveBeenCalledTimes(1);
    expect(CombatantModel.spendAction).toHaveBeenCalledWith('cb1', 'cast', 1);
  });

  it('keeps a log entry GM-only when either the caster or that target is hidden', async () => {
    arrange({ targets: [target1] });
    CombatantModel.findInCampaign.mockImplementation(async (id) => (
      { cb1: { ...caster }, cb2: { ...target1, is_hidden: true } }[id] ?? null
    ));
    const res = mockRes();
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), res);
    expect(CombatLogModel.add.mock.calls[0][1].is_gm_only).toBe(true);
  });

  it('publishes combat and characters topics', async () => {
    arrange();
    const topics = [];
    const off = bus.subscribe('c1', (topic) => topics.push(topic));
    await CombatController.cast(mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body() }), mockRes());
    off();
    expect(topics).toEqual(expect.arrayContaining(['combat', 'characters']));
  });

  it('rejects more than the per-cast target cap', async () => {
    arrange();
    const manyTargets = Array.from({ length: 11 }, (_, i) => ({ target_id: `cb${i}`, hit: { total: 10, natural: 5 } }));
    const res = mockRes();
    await CombatController.cast(mockReq({
      params: { id: 'c1' }, user: { sub: 'gm-1' }, body: body({ targets: manyTargets }),
    }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(CharacterSheetClient.spendMagic).not.toHaveBeenCalled();
  });
});

describe('CombatController turn flow, dying and heroics', () => {
  const GM = { id: 'c1', gm_id: 'gm-1' };
  const scene = { id: 's1', round_number: 2, current_combatant_id: 'cb1' };
  const hero = { id: 'cb1', name: 'Hero', combat_scene_id: 's1', character_id: 'ch1' };
  const fallen = { id: 'cb2', name: 'Fallen', combat_scene_id: 's1', character_id: 'ch2' };
  const gmReq = (body) => mockReq({ params: { id: 'c1' }, user: { sub: 'gm-1' }, body });

  function arrange({ heroOver = {}, fallenOver = {} } = {}) {
    const rows = { cb1: { ...hero, ...heroOver }, cb2: { ...fallen, ...fallenOver } };
    CampaignModel.findById.mockResolvedValue(GM);
    CombatSceneModel.findCurrentByCampaign.mockResolvedValue(scene);
    CombatantModel.findInCampaign.mockImplementation(async (id) => rows[id] ?? null);
  }

  it('refuses to end a turn that is not the combatant\'s', async () => {
    arrange();
    const res = mockRes();
    await CombatController.endTurn(gmReq({ combatant_id: 'cb2' }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('passes the turn and remembers whose it is', async () => {
    arrange();
    CombatantModel.findNextToAct.mockResolvedValue({ id: 'cb2' });
    CombatantModel.markActed.mockResolvedValue({ id: 'cb2' });
    await CombatController.endTurn(gmReq({ combatant_id: 'cb1' }), mockRes());
    expect(CombatSceneModel.setCurrent).toHaveBeenCalledWith('s1', 'cb2');
  });

  it('drops a hero back after their heroism turn', async () => {
    arrange({ heroOver: { heroism_active: true } });
    CombatantModel.findNextToAct.mockResolvedValue(null);
    await CombatController.endTurn(gmReq({ combatant_id: 'cb1' }), mockRes());
    expect(CharacterSheetClient.endHeroism).toHaveBeenCalledWith(undefined, 'ch1');
    expect(CombatantModel.update).toHaveBeenCalledWith('cb1', 'c1', { heroism_active: false });
  });

  it('spends a heroic action instead of a normal one', async () => {
    arrange();
    await CombatController.action(gmReq({ combatant_id: 'cb1', type: 'move', heroic: true }), mockRes());
    expect(CharacterSheetClient.spendHeroic).toHaveBeenCalledWith(undefined, 'ch1');
    expect(CombatantModel.spendAction).toHaveBeenCalledWith('cb1', 'move', 0);
  });

  it('answers 409 when the reaction is not available', async () => {
    arrange();
    CombatantModel.consumeReaction.mockResolvedValue(null);
    const res = mockRes();
    await CombatController.reaction(gmReq({ combatant_id: 'cb1', active_defense: 4 }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(CombatLogModel.add).not.toHaveBeenCalled();
  });

  it('helps an unconscious ally once per round', async () => {
    arrange({ fallenOver: { assisted_round: 2 } });
    const res = mockRes();
    await CombatController.assist(gmReq({ helper_id: 'cb1', target_id: 'cb2' }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(CharacterSheetClient.deathAssist).not.toHaveBeenCalled();
  });

  it('wakes the ally and spends the helper\'s action', async () => {
    arrange();
    CharacterSheetClient.deathAssist.mockResolvedValue({ result: { death_scale: 3, awake: true, current_hp: 1 } });
    await CombatController.assist(gmReq({ helper_id: 'cb1', target_id: 'cb2' }), mockRes());
    expect(CombatantModel.update).toHaveBeenCalledWith('cb2', 'c1', { assisted_round: 2, health: 1 });
    expect(CombatantModel.spendAction).toHaveBeenCalledWith('cb1', 'help', 1);
  });

  it('ignores damage against a hero during heroism', async () => {
    arrange({ fallenOver: { heroism_active: true, passive_defense: 0, active_defense: 0 } });
    await CombatController.attack(gmReq({
      attacker_id: 'cb1', target_id: 'cb2', hit: { total: 15, natural: 10 }, damage: { total: 9 },
    }), mockRes());
    expect(CharacterSheetClient.applyDamage).not.toHaveBeenCalled();
  });
});
