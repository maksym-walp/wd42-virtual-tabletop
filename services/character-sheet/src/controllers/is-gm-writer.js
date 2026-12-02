const { isCampaignGmForCharacter } = require('../models/campaign-access.model');

// Пише не сам власник, а майстер (ГМ кампанії персонажа чи адмін) — той самий
// критерій, що й is_gm у character.controller.js. Лише майстер може
// піднімати навичку вище за PLAYER_SKILL_MAX і змінювати вже підняті.
async function isGmWriter(req, char) {
  if (!char || char.user_id === req.user.sub) return false;
  if (req.user.role === 'admin') return true;
  return !!(await isCampaignGmForCharacter(char.id, req.user.sub));
}

module.exports = isGmWriter;
