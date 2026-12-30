import api from './client';

const BASE = '/api/characters';

const characterApi = {
  // Characters
  // includeGmCampaigns — додати персонажів гравців з кампаній, де поточний
  // користувач є майстром (сторінка "Персонажі").
  async list({ includeGmCampaigns = false } = {}) {
    const { data } = await api.get(BASE + '/', { params: includeGmCampaigns ? { include: 'campaigns' } : {} });
    return data.characters;
  },

  async listCommunity({ limit } = {}) {
    const { data } = await api.get(`${BASE}/community`, { params: { limit } });
    return data.characters;
  },

  async create(payload) {
    const { data } = await api.post(BASE + '/', payload);
    return data.character;
  },

  async getSheet(id) {
    const { data } = await api.get(`${BASE}/${id}`);
    return data;
  },

  async getPublicSheet(id) {
    const { data } = await api.get(`${BASE}/public/${id}`);
    return data;
  },

  async update(id, payload) {
    const { data } = await api.put(`${BASE}/${id}`, payload);
    return data.character;
  },

  // Зміна станів (і будь-що разом із ними): сервер нормалізує стани за
  // правилами й повертає { character, effects, skills? } — skills лише тоді,
  // коли Травма 5 щойно знизила навички Тілобудови.
  async updateConditions(id, payload) {
    const { data } = await api.put(`${BASE}/${id}`, payload);
    return data;
  },

  // kind — 'short' | 'full' | 'long'; choice — { condition } для
  // повноцінного відпочинку. Без потрібного вибору — 400 { code: 'choice_required', options }.
  async rest(id, kind, choice) {
    const { data } = await api.post(`${BASE}/${id}/rest`, { kind, ...(choice ? { choice } : {}) });
    return data; // { result, character, effects, timer }
  },

  // Що дасть кожна форма відпочинку зараз: { short, full, long } —
  // { label, duration_hours, choice_options, lines } (без кидків і запису).
  async restPreview(id) {
    const { data } = await api.get(`${BASE}/${id}/rest/preview`);
    return data.preview;
  },

  // Випити portions порцій зілля з запасу персонажа →
  // { result, character, item (null — зілля скінчилось), effects, timer, potions }.
  async drinkPotion(id, equipmentId, portions) {
    const { data } = await api.post(`${BASE}/${id}/equipment/${equipmentId}/drink`, { portions });
    return data;
  },

  // Рятівний кидок від смерті (5.3.2): кубик d12 кидає клієнт через
  // dice-roller, щоб гравець бачив результат, а зсув маркера шкали смерті
  // й пробудження на +3 лишаються правилом сервера.
  async deathSave(id, rolled) {
    const { data } = await api.post(`${BASE}/${id}/death-save`, { rolled });
    return data; // { result, character, effects, timer, roll_profiles }
  },

  async spendLuck(id) {
    const { data } = await api.post(`${BASE}/${id}/luck/spend`);
    return data; // { result: { left }, character }
  },

  async spendInspiration(id, kind = 'game') {
    const { data } = await api.post(`${BASE}/${id}/inspiration/spend`, { kind });
    return data; // { result: { kind, die }, character }
  },

  async inspirationTargets(id) {
    const { data } = await api.get(`${BASE}/${id}/inspiration/targets`);
    return data.characters; // [{ id, name }]
  },

  async giveInspiration(id, targetId, kind) {
    const { data } = await api.post(`${BASE}/${id}/inspiration/give`, { target_id: targetId, kind });
    return data.result;
  },

  // Пакетні ефекти станів, профілі кидків і зброя для трекера бою:
  // { [id]: { effects, roll_profiles, weapons, conditions, heroic_left, timer } }.
  async getEffects(ids) {
    if (!ids.length) return {};
    const { data } = await api.get(`${BASE}/effects`, { params: { ids: ids.join(',') } });
    return data.characters;
  },

  async remove(id) {
    await api.delete(`${BASE}/${id}`);
  },

  // Admin-only — reassigns the character to another registered user.
  async setOwner(id, ownerUsername) {
    const { data } = await api.patch(`${BASE}/${id}/owner`, { owner_username: ownerUsername });
    return data.character;
  },

  // Copies the character, optionally with a new race/archetype. See
  // CharacterModel.duplicate (backend) for what carries over — tree progress/
  // known spells/abilities/ritual trackers only come along when the archetype
  // is unchanged.
  async duplicate(id, payload) {
    const { data } = await api.post(`${BASE}/${id}/duplicate`, payload);
    return data.character;
  },

  // Вибір/зняття підвиду (народу): peopleId = null знімає. Бонуси до навичок
  // змінюються разом із ним, тож відповідь містить оновлені навички.
  async setPeople(id, peopleId) {
    const { data } = await api.put(`${BASE}/${id}/people`, { people_id: peopleId });
    return data;
  },

  // Skills
  async patchSkill(characterId, skillKey, payload) {
    const { data } = await api.patch(`${BASE}/${characterId}/skills/${skillKey}`, payload);
    return data.skill;
  },

  async bulkUpdateSkills(characterId, updates) {
    const { data } = await api.put(`${BASE}/${characterId}/skills`, { updates });
    return data.skills;
  },

  // Spells
  async listSpells(characterId) {
    const { data } = await api.get(`${BASE}/${characterId}/spells`);
    return data.spells;
  },

  // progress — { form_tier? } (див. docs/services/character-sheet.md).
  async addSpell(characterId, spellId, progress = {}) {
    const { data } = await api.post(`${BASE}/${characterId}/spells`, { spell_id: spellId, ...progress });
    return data.spell;
  },

  async patchSpell(characterId, spellId, payload) {
    const { data } = await api.patch(`${BASE}/${characterId}/spells/${spellId}`, payload);
    return data.spell;
  },

  async removeSpell(characterId, spellId) {
    await api.delete(`${BASE}/${characterId}/spells/${spellId}`);
  },

  // Tree progress
  async getTree(characterId) {
    const { data } = await api.get(`${BASE}/${characterId}/tree`);
    return data.progress;
  },

  // via: 'points' | 'narrative' — a narrative unlock spends no experience.
  async unlockNode(characterId, nodeId, via) {
    const { data } = await api.post(`${BASE}/${characterId}/tree/${nodeId}`, { via });
    // { progress, granted: { abilities, spells } } — granted holds
    // any entries a "видавати автоматично" node link added to the sheet.
    return data;
  },

  async lockNode(characterId, nodeId) {
    await api.delete(`${BASE}/${characterId}/tree/${nodeId}`);
  },

  // Equipment (references equipment.items catalog)
  async listEquipment(characterId) {
    const { data } = await api.get(`${BASE}/${characterId}/equipment`);
    return data.equipment;
  },

  async addEquipment(characterId, equipmentId) {
    const { data } = await api.post(`${BASE}/${characterId}/equipment`, { equipment_id: equipmentId });
    return data.item;
  },

  async patchEquipment(characterId, equipmentId, payload) {
    const { data } = await api.patch(`${BASE}/${characterId}/equipment/${equipmentId}`, payload);
    return data.item;
  },

  async removeEquipment(characterId, equipmentId) {
    await api.delete(`${BASE}/${characterId}/equipment/${equipmentId}`);
  },

  // Abilities (вміння, all archetypes) — references abilities.entries catalog
  async listAbilities(characterId) {
    const { data } = await api.get(`${BASE}/${characterId}/abilities`);
    return data.abilities;
  },

  // progress — { form_tier? }, як у addSpell.
  async addAbility(characterId, abilityId, progress = {}) {
    const { data } = await api.post(`${BASE}/${characterId}/abilities`, { ability_id: abilityId, ...progress });
    return data.ability;
  },

  async patchAbility(characterId, abilityId, payload) {
    const { data } = await api.patch(`${BASE}/${characterId}/abilities/${abilityId}`, payload);
    return data.ability;
  },

  async removeAbility(characterId, abilityId) {
    await api.delete(`${BASE}/${characterId}/abilities/${abilityId}`);
  },

  // Ritual trackers (spellcaster)
  async listRituals(characterId) {
    const { data } = await api.get(`${BASE}/${characterId}/rituals`);
    return data.trackers;
  },

  async addRitual(characterId, payload) {
    const { data } = await api.post(`${BASE}/${characterId}/rituals`, payload);
    return data.tracker;
  },

  async updateRitual(characterId, trackerId, payload) {
    const { data } = await api.put(`${BASE}/${characterId}/rituals/${trackerId}`, payload);
    return data.tracker;
  },

  async removeRitual(characterId, trackerId) {
    await api.delete(`${BASE}/${characterId}/rituals/${trackerId}`);
  },
};

export default characterApi;
