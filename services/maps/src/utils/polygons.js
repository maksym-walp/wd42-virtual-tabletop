// A region's contour on one map, for one region version: an array of rings
// (several parts — islands), each ring an array of [x, y] points in the map's
// normalized 0..1 space (y from the top), at least 3 points, not closed (the
// last point is implicitly joined to the first).
const MAX_RINGS = 50;
const MAX_POINTS = 5000;

function isCoord(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

// -> { value: number[][][] } (coords rounded to 6 decimals) or { error }.
function readPolygons(raw) {
  if (!Array.isArray(raw)) return { error: 'polygons має бути масивом контурів' };
  if (raw.length > MAX_RINGS) return { error: `Забагато частин контуру (максимум ${MAX_RINGS})` };
  let total = 0;
  const rings = [];
  for (const ring of raw) {
    if (!Array.isArray(ring) || ring.length < 3) {
      return { error: 'Кожна частина контуру має містити щонайменше 3 точки' };
    }
    total += ring.length;
    if (total > MAX_POINTS) return { error: `Забагато точок контуру (максимум ${MAX_POINTS})` };
    const clean = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length !== 2 || !isCoord(pt[0]) || !isCoord(pt[1])) {
        return { error: 'Точки контуру мають бути парами [x, y] у межах 0..1' };
      }
      clean.push([Math.round(pt[0] * 1e6) / 1e6, Math.round(pt[1] * 1e6) / 1e6]);
    }
    rings.push(clean);
  }
  return { value: rings };
}

module.exports = { readPolygons, MAX_RINGS, MAX_POINTS };
