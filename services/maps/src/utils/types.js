// Type keys are free-form strings (no server whitelist) — only the count and
// per-key length are guarded. -> { value: string[] | null } | { error }.
// undefined/null -> { value: null } (inherit / omitted); an array (even []) is
// an explicit set.
function cleanTypes(value) {
  if (value === undefined || value === null) return { value: null };
  if (!Array.isArray(value)) return { error: 'types має бути масивом' };
  if (value.length > 50) return { error: 'Забагато типів (максимум 50)' };
  const clean = [];
  for (const t of value) {
    if (typeof t !== 'string' || t.length > 50) return { error: 'Некоректний тип' };
    const trimmed = t.trim();
    if (trimmed && !clean.includes(trimmed)) clean.push(trimmed);
  }
  return { value: clean };
}

// Lenient form for imports: garbage becomes [] instead of an error.
function importTypes(raw) {
  const c = cleanTypes(raw);
  return (!c.error && c.value) ? c.value : [];
}

module.exports = { cleanTypes, importTypes };
