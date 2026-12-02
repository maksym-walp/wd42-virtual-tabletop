// Marker icons are per-PIN (a pin = a point on a map + a location): either an
// uploaded image URL or an emoji. Locations/regions carry only lore.

export const UNTYPED_KEY = 'other';
export const DEFAULT_MARKER_LEVEL = 4;

// Bucket keys for a location's type SET: real values pass through (deduped),
// an empty set collapses to the single UNTYPED_KEY.
export function typeKeysOf(types) {
  const list = (Array.isArray(types) ? types : []).map((t) => t || '').filter(Boolean);
  return list.length ? [...new Set(list)] : [UNTYPED_KEY];
}

// A marker icon value is an image URL when it looks like a path/URL; otherwise
// it's treated as an emoji glyph.
export function isIconUrl(value) {
  return typeof value === 'string' && (value.startsWith('/') || value.startsWith('http'));
}

// Level -> minimum zoom fraction (0..1) at which a marker appears. Level 4 is
// always visible; each lower level needs more zoom.
export function levelThreshold(level) {
  const n = Math.min(4, Math.max(1, Math.round(Number(level) || DEFAULT_MARKER_LEVEL)));
  return (4 - n) * 0.05;
}

// ---- Timeline: lens versions over the years ------------------------------

// The distinct years that have a version image, ascending. A lens's "timeless"
// version (year === null) is not a point on the timeline.
export function datedYears(versions) {
  const years = (versions || []).map((v) => v.year).filter((y) => y != null);
  return [...new Set(years)].sort((a, b) => a - b);
}

// The image_url to show for `year` (a number, or null when there is no active
// year): the newest version at or before `year`; before the first dated
// version, the earliest one; with no dated versions, the timeless one.
export function resolveLensImage(versions, year) {
  if (!versions?.length) return null;
  const dated = versions.filter((v) => v.year != null).sort((a, b) => a.year - b.year);
  if (!dated.length) return versions[0].image_url; // timeless-only lens
  if (year == null) return dated[dated.length - 1].image_url;
  let pick = dated[0];
  for (const v of dated) if (v.year <= year) pick = v;
  return pick.image_url;
}

// A pin / region placement exists in `year` when the year falls inside its
// [start_year, end_year] lifetime (either bound null = unbounded that way).
// year === null (no active year) means "show everything".
export function pinVisibleInYear(pin, year) {
  if (year == null) return true;
  if (pin.start_year != null && year < pin.start_year) return false;
  if (pin.end_year != null && year > pin.end_year) return false;
  return true;
}

// The dated version "governing" `year`: the latest one whose start_year is at
// or before `year`. null when `year` is before every dated version (or unset).
// `versions` may contain an undated (base) entry — it is skipped.
export function datedVersionAt(versions, year) {
  if (year == null || !versions?.length) return null;
  let pick = null;
  for (const v of versions) {
    if (v.start_year != null && v.start_year <= year && (!pick || v.start_year >= pick.start_year)) pick = v;
  }
  return pick;
}

// Like datedVersionAt, but only while the governing version's [start, end]
// window still holds (an ended version no longer applies).
export function activeDatedVersionAt(versions, year) {
  const v = datedVersionAt(versions, year);
  if (!v) return null;
  if (v.end_year != null && year > v.end_year) return null;
  return v;
}

// The pin's own version in force at `year` (icon/level swap or hidden years).
export function pinVersionAt(pin, year) {
  return activeDatedVersionAt(pin.versions, year);
}

// A pin is shown at `year` when inside its lifetime and not hidden by the
// version in force.
export function pinShownInYear(pin, year) {
  if (!pinVisibleInYear(pin, year)) return false;
  return !pinVersionAt(pin, year)?.is_hidden;
}

// The chronological version of a record (location / region) to show for
// `year`: the version governing that year while its [start, end] window still
// holds; once a version has ended it falls back to the base (start_year ===
// null) version. With no year / no dated version → base, then the earliest
// dated one.
export function resolveRecordVersion(versions, year) {
  if (!versions?.length) return null;
  const base = versions.find((v) => v.start_year == null) || null;
  if (year != null) {
    const gov = datedVersionAt(versions, year);
    if (gov) {
      if (gov.end_year == null || year <= gov.end_year) return gov;
      return base || gov;
    }
  }
  const dated = versions
    .filter((v) => v.start_year != null)
    .sort((a, b) => a.start_year - b.start_year);
  return base || dated[0] || null;
}
export const resolveLocationVersion = resolveRecordVersion;

// A pin's effective marker at `year`: the pin's own version overrides icon /
// level; the label follows the location's version name override.
export function resolvePinMarker(pin, year) {
  const pv = pinVersionAt(pin, year);
  const lv = activeDatedVersionAt(pin.location_versions, year);
  return {
    name: lv?.name ?? pin.location_name,
    icon: pv?.marker_icon ?? pin.marker_icon,
    level: pv?.marker_level ?? pin.marker_level,
  };
}

// A pin's effective type bucket keys at `year`: a location version's `types`
// override (non-null, may be []) wins over the base `location_types`.
export function resolvePinTypeKeys(pin, year) {
  const v = activeDatedVersionAt(pin.location_versions, year);
  const types = (v && v.types != null) ? v.types : pin.location_types;
  return typeKeysOf(types);
}

// ---- Regions on a map -------------------------------------------------

export const DEFAULT_REGION_COLOR = '#d4af37';
export const DEFAULT_REGION_OPACITY = 0.25;

// The region version in force at `year` (see resolveRecordVersion), from the
// placement's compact region_versions.
export function resolveRegionVersion(placement, year) {
  return resolveRecordVersion(placement.region_versions, year);
}

// The contour to draw at `year`: the shape of the version in force; when that
// version has no contour on this map, the contour of the nearest EARLIER
// version that has one (borders persist until redrawn), then the base
// version's, then any.
export function resolveRegionShape(placement, year) {
  const shapes = placement.shapes || [];
  if (!shapes.length) return null;
  const byVersion = new Map(shapes.map((s) => [s.region_version_id, s]));
  const versions = placement.region_versions || [];
  const current = resolveRegionVersion(placement, year);
  if (current && byVersion.has(current.id)) return byVersion.get(current.id);
  const base = versions.find((v) => v.start_year == null);
  const startOf = current?.start_year ?? null;
  const earlier = versions
    .filter((v) => v.start_year != null && (startOf == null ? false : v.start_year < startOf) && byVersion.has(v.id))
    .sort((a, b) => b.start_year - a.start_year);
  if (earlier.length) return byVersion.get(earlier[0].id);
  if (base && byVersion.has(base.id)) return byVersion.get(base.id);
  return shapes[0];
}

// Effective { color, opacity, hidden } of a placement on the given lens.
export function resolveRegionStyle(placement, lensId) {
  const o = (lensId && placement.lens_styles?.[lensId]) || {};
  return {
    color: o.color || placement.color || DEFAULT_REGION_COLOR,
    opacity: Number(o.fill_opacity ?? placement.fill_opacity ?? DEFAULT_REGION_OPACITY),
    hidden: !!o.hidden,
  };
}

// The region's name and type keys at `year`.
export function resolveRegionLabel(placement, year) {
  const v = resolveRegionVersion(placement, year);
  return {
    name: v?.name ?? placement.region_name,
    typeKeys: typeKeysOf(v && v.types != null ? v.types : placement.region_types),
  };
}

// Area-weighted centroid of a ring of [x, y] points (label anchor).
export function ringCentroid(ring) {
  let a = 0; let cx = 0; let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-12) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

// Normalized area of a ring (to pick the biggest part for the label).
export function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    sum += x0 * y1 - x1 * y0;
  }
  return Math.abs(sum) / 2;
}

// ---- Ruler: distance and area measurement -------------------------------
//
// Lenses may share a normalized (0..1) coordinate space while differing in
// native pixel resolution (same aspect ratio). To stay valid across lens
// switches, a map's scale is calibrated against — and always converted
// through — the pixel dimensions of whichever image was active at
// calibration time (`referenceWidth`/`referenceHeight`), never the
// currently displayed lens's own natural size.

// A map's scale fields as `{ kmPerPixel, referenceWidth, referenceHeight }`,
// or null when the map has none calibrated yet.
export function mapScale(map) {
  if (!map?.scale_km_per_pixel || !map.scale_reference_width || !map.scale_reference_height) return null;
  return {
    kmPerPixel: map.scale_km_per_pixel,
    referenceWidth: map.scale_reference_width,
    referenceHeight: map.scale_reference_height,
  };
}

// Real-world km between two normalized (0..1) points, via the scale's
// reference pixel dimensions.
export function segmentKm(a, b, scale) {
  const dxPx = (b.x - a.x) * scale.referenceWidth;
  const dyPx = (b.y - a.y) * scale.referenceHeight;
  return Math.sqrt(dxPx * dxPx + dyPx * dyPx) * scale.kmPerPixel;
}

// Total length of the point-to-point path, plus (when `closed`) the segment
// back to the first point — i.e. the perimeter of a closed shape.
export function pathLengthKm(points, scale, closed) {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += segmentKm(points[i], points[i + 1], scale);
  if (closed) total += segmentKm(points[points.length - 1], points[0], scale);
  return total;
}

// Enclosed area in km² of a closed polygon (shoelace formula in the scale's
// reference pixel space, then converted by kmPerPixel²).
export function polygonAreaKm2(points, scale) {
  if (points.length < 3) return 0;
  const px = points.map((p) => ({ x: p.x * scale.referenceWidth, y: p.y * scale.referenceHeight }));
  let sum = 0;
  for (let i = 0; i < px.length; i++) {
    const a = px[i];
    const b = px[(i + 1) % px.length];
    sum += a.x * b.y - b.x * a.y;
  }
  const areaPx2 = Math.abs(sum) / 2;
  return areaPx2 * scale.kmPerPixel * scale.kmPerPixel;
}
