// Міжсхемні читання для бою: маневри персонажа, уміння давати натхнення з
// вузлів дерева й товариші по кампаніях.
const pool = require('../config/db');

const groupBy = (rows) => rows.reduce((acc, row) => {
  (acc[row.character_id] ||= []).push(row);
  return acc;
}, {});

async function maneuversForMany(characterIds) {
  if (!characterIds.length) return {};
  const { rows } = await pool.query(
    `SELECT ca.character_id, ca.ability_id, ca.form_tier, ca.mastered, ae.name, ae.forms, ae.mechanical_desc,
            ae.action_cost, ae.maneuver_skill, ae.maneuver_check, ae.resist_skill, ae.damage_die, ae.damage_dice_count
     FROM character_sheet.abilities ca
     JOIN abilities.entries ae ON ae.id = ca.ability_id
     WHERE ca.character_id = ANY($1::uuid[]) AND ae.is_maneuver
     ORDER BY ae.name ASC`,
    [characterIds]
  );
  return groupBy(rows);
}

async function inspirationNodesForMany(characterIds) {
  if (!characterIds.length) return {};
  const { rows } = await pool.query(
    `SELECT tp.character_id, n.title, n.inspiration_grants
     FROM character_sheet.tree_progress tp
     JOIN skill_tree.nodes n ON n.id = tp.node_id
     WHERE tp.character_id = ANY($1::uuid[])
       AND jsonb_array_length(COALESCE(n.inspiration_grants, '[]'::jsonb)) > 0
     ORDER BY tp.unlocked_at ASC`,
    [characterIds]
  );
  return groupBy(rows);
}

async function companions(characterId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT c.id, c.name
     FROM campaigns.campaign_characters mine
     JOIN campaigns.campaign_characters cc ON cc.campaign_id = mine.campaign_id
     JOIN character_sheet.characters c ON c.id = cc.character_id
     WHERE mine.character_id = $1 AND c.id <> $1
     ORDER BY c.name ASC`,
    [characterId]
  );
  return rows;
}

module.exports = { maneuversForMany, inspirationNodesForMany, companions };
