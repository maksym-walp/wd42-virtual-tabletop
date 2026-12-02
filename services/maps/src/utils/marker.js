// A pin's marker icon is either an image URL (uploaded / external / legacy
// preset) or a short emoji glyph; its level (1–4) is the zoom tier at which it
// appears (4 = always, 1 = only when zoomed in close).
const MARKER_ICON_URL_PREFIXES = ['/uploads/', '/map-markers/', 'https://'];

function isAllowedMarkerIcon(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) return false;
  if (MARKER_ICON_URL_PREFIXES.some((p) => value.startsWith(p))) return true;
  // Otherwise treat it as an emoji: short and not a path.
  return value.length <= 16 && !value.includes('/') && !value.includes('\\');
}

function isValidMarkerLevel(value) {
  return value === undefined || value === null
    || (Number.isInteger(value) && value >= 1 && value <= 4);
}

// -> { icon, level } (each null when omitted/empty) or { error }.
function readMarker(body) {
  const icon = body.marker_icon;
  if (icon !== undefined && icon !== null && icon !== '' && !isAllowedMarkerIcon(icon)) {
    return { error: 'Некоректне посилання на іконку мітки' };
  }
  if (!isValidMarkerLevel(body.marker_level)) {
    return { error: 'Рівень мітки має бути цілим числом від 1 до 4' };
  }
  return { icon: icon || null, level: body.marker_level ?? null };
}

module.exports = { isAllowedMarkerIcon, isValidMarkerLevel, readMarker };
