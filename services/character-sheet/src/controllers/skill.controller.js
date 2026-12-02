const CharacterModel = require('../models/character.model');
const SkillModel = require('../models/skill.model');
const authorizeCharacterWrite = require('./authorize-character-write');
const { isCampaignGmForCharacter } = require('../models/campaign-access.model');
const isGmWriter = require('./is-gm-writer');
const { PLAYER_SKILL_MAX } = require('../rules/stats');

const LOCKED_MESSAGE = 'Навичку вище 12 рівня змінює лише майстер';

const capPlayer = (v) => (v === undefined || v === null ? v : Math.min(PLAYER_SKILL_MAX, Number(v)));

// Правка гравця (не майстра): стеля 12, навичку вище 12 не чіпає взагалі, а
// позначки прогресу на 12+ не існують (далі рівень дає лише майстер).
function playerEdit(current, { value, progress_marks, base_value }) {
  const next = { value: capPlayer(value), progress_marks, base_value: capPlayer(base_value) };
  const target = next.value ?? current?.value;
  if (target !== undefined && target >= PLAYER_SKILL_MAX && (next.value !== undefined || progress_marks !== undefined)) {
    next.progress_marks = 0;
  }
  return next;
}

const SkillController = {
  async getAll(req, res) {
    const char = await CharacterModel.findById(req.params.id);
    if (!char) return res.status(404).json({ message: 'Персонажа не знайдено' });
    const isOwner = char.user_id === req.user.sub;
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin && !char.is_public && !await isCampaignGmForCharacter(char.id, req.user.sub)) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const skills = await SkillModel.findAll(req.params.id);
    res.json({ skills });
  },

  async patch(req, res) {
    const char = await authorizeCharacterWrite(req, res);
    if (!char) return;
    let edit = { value: req.body.value, progress_marks: req.body.progress_marks, base_value: req.body.base_value };
    if (!await isGmWriter(req, char)) {
      const current = await SkillModel.findByKey(req.params.id, req.params.key);
      if (current && current.value > PLAYER_SKILL_MAX) return res.status(403).json({ message: LOCKED_MESSAGE });
      edit = playerEdit(current, edit);
    }
    const skill = await SkillModel.patch(req.params.id, req.params.key, edit);
    if (!skill) return res.status(404).json({ message: 'Навичку не знайдено' });
    res.json({ skill });
  },

  // Bulk update for initial distribution or mass edit
  async bulkUpdate(req, res) {
    const char = await authorizeCharacterWrite(req, res);
    if (!char) return;
    let { updates } = req.body; // [{skill_key, value, progress_marks}]
    if (!Array.isArray(updates)) return res.status(400).json({ message: 'updates повинен бути масивом' });
    if (!await isGmWriter(req, char)) {
      const byKey = Object.fromEntries(((await SkillModel.findAll(req.params.id)) || []).map((sk) => [sk.skill_key, sk]));
      updates = updates
        .filter((u) => !(byKey[u.skill_key]?.value > PLAYER_SKILL_MAX))
        .map((u) => ({ ...u, ...playerEdit(byKey[u.skill_key], u) }));
    }
    const skills = await SkillModel.bulkUpdate(req.params.id, updates);
    res.json({ skills });
  },
};

module.exports = SkillController;
