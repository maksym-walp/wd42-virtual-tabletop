const { isAllowedImageUrl } = require('../utils/image-url');
const { parseYear } = require('../utils/year');
const { cleanTypes } = require('../utils/types');
const { canManageCanonical, canonicalOnCreate } = require('./access');

// Field readers shared by locations and regions (same record shape).

// Validates one chronological version. name / types are optional per-version
// overrides (null = inherit the base record). end_year is the year the version
// stops applying (null = open-ended).
// -> { value: { startYear, endYear, description, gmNote, imageUrl, name, types } } or { error }.
function readVersionFields(body) {
  const start = parseYear(body.start_year);
  if (start.error) return { error: start.error };
  const end = parseYear(body.end_year);
  if (end.error) return { error: end.error };
  if (start.value !== null && end.value !== null && start.value > end.value) {
    return { error: 'Рік завершення не може бути раніше за рік початку' };
  }
  if (body.image_url !== undefined && body.image_url !== null && body.image_url !== ''
      && !isAllowedImageUrl(body.image_url)) {
    return { error: 'Некоректне посилання на зображення' };
  }
  if (body.name !== undefined && body.name !== null && body.name !== ''
      && (typeof body.name !== 'string' || body.name.length > 200)) {
    return { error: 'Назва задовга (максимум 200 символів)' };
  }
  const types = cleanTypes(body.types);
  if (types.error) return { error: types.error };
  return {
    value: {
      startYear: start.value,
      endYear: end.value,
      description: body.description ?? null,
      gmNote: body.gm_note ?? null,
      imageUrl: body.image_url || null,
      name: (typeof body.name === 'string' && body.name.trim()) ? body.name.trim() : null,
      types: types.value,
    },
  };
}

// Base row fields. On create, `existing` is null: is_public defaults to false
// and is_canonical follows canonicalOnCreate. On update, omitted flags keep
// the existing values, and is_canonical only changes for a GM/admin.
// -> { value: { name, types, isPublic, isCanonical } } or { error }.
function readBaseFields(body, user, existing = null) {
  const { name } = body;
  if (typeof name !== 'string' || !name.trim()) return { error: 'name є обовʼязковим' };
  if (name.trim().length > 200) return { error: 'Назва задовга (максимум 200 символів)' };
  const types = cleanTypes(body.types);
  if (types.error) return { error: types.error };
  if (body.is_public !== undefined && typeof body.is_public !== 'boolean') {
    return { error: 'is_public має бути булевим' };
  }

  let isCanonical;
  if (!existing) isCanonical = canonicalOnCreate(user, body);
  else if (typeof body.is_canonical === 'boolean' && canManageCanonical(user)) isCanonical = body.is_canonical;
  else isCanonical = existing.is_canonical;

  return {
    value: {
      name: name.trim(),
      types: types.value ?? (existing ? existing.types : []) ?? [],
      isPublic: typeof body.is_public === 'boolean' ? body.is_public : (existing?.is_public ?? false),
      isCanonical,
    },
  };
}

module.exports = { readVersionFields, readBaseFields };
