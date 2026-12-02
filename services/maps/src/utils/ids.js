const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(v) {
  return typeof v === 'string' && UUID_RE.test(v);
}

// Plain arrays of UUID strings; omitted entirely means "no restriction" ([]).
function readIdArray(value, fieldLabel) {
  if (value === undefined || value === null) return { value: [] };
  if (!Array.isArray(value) || !value.every(isUuid)) {
    return { error: `${fieldLabel} має бути масивом UUID` };
  }
  return { value: [...new Set(value)] };
}

module.exports = { UUID_RE, isUuid, readIdArray };
