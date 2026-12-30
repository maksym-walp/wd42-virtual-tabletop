import { DURATION_UNITS, formatDuration } from './duration';
import {
  pickFields, entryTiers, entryForms, entryForCharacter, entryWithForm,
} from './forms';

export { DURATION_UNITS, formatDuration };

// Поля, що можуть відрізнятися між формами вміння (модель форм — та сама,
// що й у заклинань, див. constants/forms.js і normalizeForms у
// services/abilities/src/models/ability.model.js). Маневр і архетипи —
// властивості вміння загалом.
export const ABILITY_FORM_FIELDS = [
  'duration_value', 'duration_unit', 'components', 'mechanical_desc', 'narrative_desc', 'lore_creator', 'lore_creator_npc_id',
  'action_cost', 'damage_die', 'damage_dice_count',
];

export const pickAbilityFormFields = (source) => pickFields(ABILITY_FORM_FIELDS, source);
export const abilityTiers = entryTiers;
export const abilityForms = (ability) => entryForms(ability, ABILITY_FORM_FIELDS);
export const abilityForCharacter = (ability, progress) => entryForCharacter(ability, ABILITY_FORM_FIELDS, progress);
export const abilityWithForm = (ability, key) => entryWithForm(ability, ABILITY_FORM_FIELDS, key);
