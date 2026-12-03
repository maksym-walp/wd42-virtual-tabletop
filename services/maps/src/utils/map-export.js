// "Export for AI": turns the pre-fetched rows of one map into a single,
// self-describing JSON document plus ready-made spatial facts (which region a
// pin is in, nearest neighbours with distance + bearing, region adjacency…).
// LLMs are poor at geometry from raw coordinates, so the derived facts are the
// point of this module. Pure (no DB) — the model/controller feed it.
//
// The version-resolution helpers (datedVersionAt … resolveRegionShape) mirror
// services/frontend/src/constants/maps.js on purpose: the overview image is
// drawn on the client from this JSON, so both sides must pick the same
// version/contour for a given year. Keep them in step.

const COLUMNS = 10;
const NEAREST_COUNT = 5;
const ADJACENT_FRACTION = 0.004; // of the map diagonal
const COMPASS = ['пн', 'пн-сх', 'сх', 'пд-сх', 'пд', 'пд-зх', 'зх', 'пн-зх'];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const round = (v, d = 6) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- grid ---------------------------------------------------------------

// 10 columns (A–J); rows chosen so cells are roughly square for `aspect`
// (image width / height).
function gridFor(aspect) {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  return { columns: COLUMNS, rows: clamp(Math.round(COLUMNS / a), 1, 40) };
}

const colLabel = (i) => String.fromCharCode(65 + i);

function cellOf(x, y, grid) {
  const col = clamp(Math.floor(x * grid.columns), 0, grid.columns - 1);
  const row = clamp(Math.floor(y * grid.rows), 0, grid.rows - 1);
  return `${colLabel(col)}${row + 1}`;
}

function cellsOfBbox(bbox, grid) {
  const c0 = clamp(Math.floor(bbox.min_x * grid.columns), 0, grid.columns - 1);
  const c1 = clamp(Math.floor(bbox.max_x * grid.columns), 0, grid.columns - 1);
  const r0 = clamp(Math.floor(bbox.min_y * grid.rows), 0, grid.rows - 1);
  const r1 = clamp(Math.floor(bbox.max_y * grid.rows), 0, grid.rows - 1);
  const cells = [];
  for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) cells.push(`${colLabel(c)}${r + 1}`);
  return cells;
}

// ---- metric space -------------------------------------------------------

// Normalized (0..1) -> real units. With a calibrated scale: km. Without: units
// of "map width" (so distances stay comparable, just not in km).
function makeMetric(scale, aspect) {
  if (scale) {
    return {
      unit: 'km',
      sx: scale.reference_width * scale.km_per_pixel,
      sy: scale.reference_height * scale.km_per_pixel,
    };
  }
  return { unit: 'map_width', sx: 1, sy: 1 / aspect };
}

const dist = (m, a, b) => Math.hypot((b.x - a.x) * m.sx, (b.y - a.y) * m.sy);

// Clockwise from north, y grows downward on the map.
function bearingDeg(m, a, b) {
  const dx = (b.x - a.x) * m.sx;
  const dy = (b.y - a.y) * m.sy;
  return (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
}
const compassOf = (deg) => COMPASS[Math.round(deg / 45) % 8];

// ---- polygon geometry (rings are arrays of [x, y], normalized) ---------

function ringAreaMetric(ring, m) {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    sum += (x0 * m.sx) * (y1 * m.sy) - (x1 * m.sx) * (y0 * m.sy);
  }
  return Math.abs(sum) / 2;
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const pointInPolygons = (x, y, rings) => rings.some((r) => pointInRing(x, y, r));

function bboxOf(rings) {
  let min_x = Infinity; let min_y = Infinity; let max_x = -Infinity; let max_y = -Infinity;
  for (const r of rings) {
    for (const [x, y] of r) {
      if (x < min_x) min_x = x; if (x > max_x) max_x = x;
      if (y < min_y) min_y = y; if (y > max_y) max_y = y;
    }
  }
  return { min_x, min_y, max_x, max_y };
}

// Area-weighted centroid of the biggest ring (label anchor).
function centroidOf(rings, m) {
  const ring = rings.reduce((best, r) => (ringAreaMetric(r, m) > ringAreaMetric(best, m) ? r : best), rings[0]);
  let a = 0; let cx = 0; let cy = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-12) {
    return { x: ring.reduce((s, p) => s + p[0], 0) / ring.length, y: ring.reduce((s, p) => s + p[1], 0) / ring.length };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

// Distances for adjacency are measured in "width units" so the threshold is
// the same on every map regardless of calibration.
function segSegDist(a, b, c, d) {
  const ptSeg = (p, s, e) => {
    const vx = e[0] - s[0]; const vy = e[1] - s[1];
    const len2 = vx * vx + vy * vy;
    const t = len2 === 0 ? 0 : clamp(((p[0] - s[0]) * vx + (p[1] - s[1]) * vy) / len2, 0, 1);
    return Math.hypot(p[0] - (s[0] + t * vx), p[1] - (s[1] + t * vy));
  };
  const orient = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  if (orient(a, b, c) !== orient(a, b, d) && orient(c, d, a) !== orient(c, d, b)) return 0;
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
}

function ringsAdjacent(ringsA, ringsB, aspect, threshold) {
  const w = (p) => [p[0], p[1] / aspect];
  const bboxA = bboxOf(ringsA); const bboxB = bboxOf(ringsB);
  const tx = threshold; const ty = threshold * aspect;
  if (bboxA.max_x + tx < bboxB.min_x || bboxB.max_x + tx < bboxA.min_x
    || bboxA.max_y + ty < bboxB.min_y || bboxB.max_y + ty < bboxA.min_y) return false;
  for (const ra of ringsA) {
    for (let i = 0; i < ra.length; i += 1) {
      const a0 = w(ra[i]); const a1 = w(ra[(i + 1) % ra.length]);
      for (const rb of ringsB) {
        for (let j = 0; j < rb.length; j += 1) {
          if (segSegDist(a0, a1, w(rb[j]), w(rb[(j + 1) % rb.length])) <= threshold) return true;
        }
      }
    }
  }
  return false;
}

// ---- version resolution (mirror of frontend constants/maps.js) ---------

function datedVersionAt(versions, year) {
  if (year == null || !versions?.length) return null;
  let pick = null;
  for (const v of versions) {
    if (v.start_year != null && v.start_year <= year && (!pick || v.start_year >= pick.start_year)) pick = v;
  }
  return pick;
}

function activeDatedVersionAt(versions, year) {
  const v = datedVersionAt(versions, year);
  if (!v) return null;
  if (v.end_year != null && year > v.end_year) return null;
  return v;
}

function resolveRecordVersion(versions, year) {
  if (!versions?.length) return null;
  const base = versions.find((v) => v.start_year == null) || null;
  if (year != null) {
    const gov = datedVersionAt(versions, year);
    if (gov) {
      if (gov.end_year == null || year <= gov.end_year) return gov;
      return base || gov;
    }
  }
  const dated = versions.filter((v) => v.start_year != null).sort((a, b) => a.start_year - b.start_year);
  return base || dated[0] || null;
}

function yearInRange(row, year) {
  if (year == null) return true;
  if (row.start_year != null && year < row.start_year) return false;
  if (row.end_year != null && year > row.end_year) return false;
  return true;
}

function pinShownInYear(pin, year) {
  if (!yearInRange(pin, year)) return false;
  return !activeDatedVersionAt(pin.versions, year)?.is_hidden;
}

// The contour in force at `year`: the shape of the region version in force;
// when that version has none on this map, the nearest EARLIER version's, then
// the base version's, then any.
function resolveRegionShape(shapes, regionVersions, year) {
  if (!shapes?.length) return null;
  const byVersion = new Map(shapes.map((s) => [s.region_version_id, s]));
  const current = resolveRecordVersion(regionVersions, year);
  if (current && byVersion.has(current.id)) return byVersion.get(current.id);
  const base = (regionVersions || []).find((v) => v.start_year == null);
  const startOf = current?.start_year ?? null;
  const earlier = (regionVersions || [])
    .filter((v) => v.start_year != null && startOf != null && v.start_year < startOf && byVersion.has(v.id))
    .sort((a, b) => b.start_year - a.start_year);
  if (earlier.length) return byVersion.get(earlier[0].id);
  if (base && byVersion.has(base.id)) return byVersion.get(base.id);
  return shapes[0];
}

const onLens = (row, lensId) => !lensId || !row.lens_ids?.length || row.lens_ids.includes(lensId);

// ---- the export ---------------------------------------------------------

const README = [
  'Export of one interactive fantasy map: locations, regions and the pins/contours that place them on the map, plus ready-made spatial facts.',
  'Coordinates: x,y are normalized 0..1 over the map image, x from the LEFT, y from the TOP. "px" and "km" are measured from the top-left corner (km only when the map has a calibrated scale; otherwise distances are in "map_width" units).',
  'Grid: the overview image is overlaid with a labelled grid; columns are letters A.., rows are numbers 1.. ("cell": "C4"). Pins are drawn on the image as circles with their number "n".',
  'A location is lore (versions over in-world years). A pin places a location on the map (icon, zoom level, lens/campaign visibility, lifetime, own versions that may hide it). A region is lore plus polygon contours per region version.',
  'Everything is already filtered to what the exporting user may see. "in_overview" says whether a pin/region is drawn on the attached image (year + lens in "view"). Years are in-world years and may be negative.',
  'Derived facts: "region_containing" (narrowest region around a pin), "nearest" (closest pins with distance and compass bearing, north = up), "adjacent_regions" (contours that touch or nearly touch), "area_km2", "centroid", "bbox", "cells".',
  'Records reference each other by id (pins -> location_id, collections/relations/members -> ids); each location/region appears once under "locations"/"regions".',
];

// input: {
//   map, lenses, pins, placements (map_regions rows with shapes),
//   locations (Map id -> row with versions), regions (Map id -> row with versions),
//   canSeeGmNote(record) -> bool, isMapWriter,
//   collections, relations: { location: Map, region: Map }, members: Map regionId -> [..],
//   parents: { location: Map, region: Map },
//   view: { year, lensId, aspect }, now
// }
function buildMapExport(input) {
  const {
    map, lenses, pins, placements, locations, regions, canSeeGmNote, isMapWriter,
    collections, relations, members, parents, view = {}, now,
  } = input;

  const scale = (map.scale_km_per_pixel && map.scale_reference_width && map.scale_reference_height)
    ? {
      km_per_pixel: Number(map.scale_km_per_pixel),
      reference_width: Number(map.scale_reference_width),
      reference_height: Number(map.scale_reference_height),
    }
    : null;
  const aspect = Number.isFinite(view.aspect) && view.aspect > 0
    ? view.aspect
    : (scale ? scale.reference_width / scale.reference_height : 1);
  const year = view.year ?? null;
  const lensId = view.lensId ?? null;
  const grid = gridFor(aspect);
  const metric = makeMetric(scale, aspect);
  const lensName = (lenses || []).find((l) => l.id === lensId)?.name ?? null;

  const stripNote = (rec, versions) => (canSeeGmNote(rec) ? versions : versions.map(({ gm_note, ...rest }) => rest));
  const cleanVersion = (v) => ({
    id: v.id, start_year: v.start_year, end_year: v.end_year, name: v.name, types: v.types,
    description: v.description, ...(v.gm_note !== undefined ? { gm_note: v.gm_note } : {}), image_url: v.image_url,
  });

  // --- regions placed on the map (resolved contour at `year`) -------------
  const regionEntries = (placements || []).map((pl) => {
    const rec = regions.get(pl.region_id);
    const versions = rec?.versions || [];
    const shape = resolveRegionShape(pl.shapes, versions, year);
    const rings = (shape?.polygons || []).filter((r) => Array.isArray(r) && r.length >= 3);
    const hiddenOnLens = !!(lensId && pl.lens_styles?.[lensId]?.hidden);
    const inOverview = rings.length > 0 && onLens(pl, lensId) && yearInRange(pl, year) && !hiddenOnLens;
    return { pl, rec, versions, rings, inOverview, shape };
  });
  const overviewRegions = regionEntries.filter((e) => e.inOverview);

  // --- pins -----------------------------------------------------------------
  const pinEntries = (pins || []).map((p, i) => ({
    p, n: i + 1,
    inOverview: onLens(p, lensId) && pinShownInYear(p, year),
  }));
  const metricPoint = (p) => ({ x: Number(p.x_coordinate), y: Number(p.y_coordinate) });
  const overviewPins = pinEntries.filter((e) => e.inOverview);

  const pinOut = pinEntries.map(({ p, n, inOverview }) => {
    const pt = metricPoint(p);
    const containing = overviewRegions
      .filter((e) => pointInPolygons(pt.x, pt.y, e.rings))
      .map((e) => ({ id: e.pl.region_id, name: resolveRecordVersion(e.versions, year)?.name || e.rec?.name, area: e.rings.reduce((s, r) => s + ringAreaMetric(r, metric), 0) }))
      .sort((a, b) => a.area - b.area);
    const nearest = overviewPins
      .filter((o) => o.n !== n)
      .map((o) => {
        const q = metricPoint(o.p);
        const d = dist(metric, pt, q);
        const deg = bearingDeg(metric, pt, q);
        return { pin_n: o.n, location_id: o.p.location_id, d, deg };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, NEAREST_COUNT)
      .map((o) => ({
        pin_n: o.pin_n,
        location_id: o.location_id,
        distance: round(o.d, 3),
        distance_unit: metric.unit,
        bearing_deg: Math.round(o.deg),
        bearing: compassOf(o.deg),
      }));
    const loc = locations.get(p.location_id);
    const name = resolveRecordVersion(loc?.versions, year)?.name || p.location_name;
    return {
      n,
      id: p.id,
      location_id: p.location_id,
      name,
      x: round(pt.x),
      y: round(pt.y),
      cell: cellOf(pt.x, pt.y, grid),
      px: scale ? { x: Math.round(pt.x * scale.reference_width), y: Math.round(pt.y * scale.reference_height) } : null,
      km: scale ? { x: round(pt.x * metric.sx, 3), y: round(pt.y * metric.sy, 3) } : null,
      marker_icon: p.marker_icon ?? null,
      marker_level: p.marker_level ?? null,
      lens_ids: p.lens_ids || [],
      ...(isMapWriter ? { visible_campaign_ids: p.visible_campaign_ids || [] } : {}),
      start_year: p.start_year ?? null,
      end_year: p.end_year ?? null,
      versions: (p.versions || []).map((v) => ({
        start_year: v.start_year, end_year: v.end_year, marker_icon: v.marker_icon,
        marker_level: v.marker_level, is_hidden: v.is_hidden,
      })),
      in_overview: inOverview,
      region_containing: containing[0] ? { id: containing[0].id, name: containing[0].name } : null,
      regions_containing: containing.map((c) => c.id),
      nearest,
    };
  });

  // --- regions out ----------------------------------------------------------
  const threshold = ADJACENT_FRACTION * Math.hypot(1, 1 / aspect);
  const regionOut = regionEntries.map((e) => {
    const { pl, rec, versions, rings, inOverview, shape } = e;
    const bbox = rings.length ? bboxOf(rings) : null;
    const centroid = rings.length ? centroidOf(rings, metric) : null;
    const adjacent = rings.length && inOverview
      ? overviewRegions
        .filter((o) => o !== e && ringsAdjacent(rings, o.rings, aspect, threshold))
        .map((o) => o.pl.region_id)
      : [];
    return {
      id: pl.region_id,
      placement_id: pl.id,
      name: rec?.name ?? pl.region_name,
      color: pl.color,
      fill_opacity: Number(pl.fill_opacity),
      lens_styles: pl.lens_styles || {},
      lens_ids: pl.lens_ids || [],
      ...(isMapWriter ? { visible_campaign_ids: pl.visible_campaign_ids || [] } : {}),
      start_year: pl.start_year ?? null,
      end_year: pl.end_year ?? null,
      show_label: pl.show_label !== false,
      in_overview: inOverview,
      shown_version_id: resolveRecordVersion(versions, year)?.id ?? null,
      shown_shape_version_id: shape?.region_version_id ?? null,
      shapes: (pl.shapes || []).map((s) => ({
        region_version_id: s.region_version_id,
        start_year: versions.find((v) => v.id === s.region_version_id)?.start_year ?? null,
        polygons: s.polygons,
      })),
      area_km2: scale && rings.length ? round(rings.reduce((s, r) => s + ringAreaMetric(r, metric), 0), 3) : null,
      centroid: centroid ? { x: round(centroid.x), y: round(centroid.y), cell: cellOf(centroid.x, centroid.y, grid) } : null,
      bbox: bbox ? { min_x: round(bbox.min_x), min_y: round(bbox.min_y), max_x: round(bbox.max_x), max_y: round(bbox.max_y) } : null,
      cells: bbox ? cellsOfBbox(bbox, grid) : [],
      adjacent_regions: adjacent,
      contains_pins: inOverview
        ? pinOut.filter((po) => po.regions_containing.includes(pl.region_id)).map((po) => po.n)
        : [],
    };
  });

  // --- lore records ---------------------------------------------------------
  const recordOut = (rec, kind) => ({
    id: rec.id,
    name: rec.name,
    types: rec.types || [],
    is_public: !!rec.is_public,
    is_canonical: !!rec.is_canonical,
    owner_username: rec.owner_username ?? null,
    versions: stripNote(rec, rec.versions || []).map(cleanVersion),
    parents: (parents[kind].get(rec.id) || []).map((g) => ({ id: g.id, name: g.name })),
    relations: (relations[kind].get(rec.id) || []),
    ...(kind === 'region' ? { members: members.get(rec.id) || [] } : {}),
  });

  const exportedIds = {
    location: new Set(pinEntries.map((e) => e.p.location_id)),
    region: new Set(regionEntries.map((e) => e.pl.region_id)),
  };
  const collectionOut = (collections || [])
    .map((c) => ({
      id: c.id,
      name: c.name,
      map_id: c.map_id ?? null,
      is_public: !!c.is_public,
      is_canonical: !!c.is_canonical,
      items: (c.items || []).filter((i) => exportedIds[i.kind]?.has(i.id)).map((i) => ({ kind: i.kind, id: i.id })),
    }))
    .filter((c) => c.items.length > 0 || c.map_id === map.id);

  const years = new Set();
  const addYear = (y) => { if (y !== null && y !== undefined) years.add(y); };
  for (const l of lenses || []) (l.versions || []).forEach((v) => addYear(v.year));
  for (const p of pins || []) { addYear(p.start_year); addYear(p.end_year); (p.versions || []).forEach((v) => { addYear(v.start_year); addYear(v.end_year); }); }
  for (const pl of placements || []) { addYear(pl.start_year); addYear(pl.end_year); }
  for (const rec of [...locations.values(), ...regions.values()]) (rec.versions || []).forEach((v) => { addYear(v.start_year); addYear(v.end_year); });

  const cellLabels = [];
  for (let r = 1; r <= grid.rows; r += 1) for (let c = 0; c < grid.columns; c += 1) cellLabels.push(`${colLabel(c)}${r}`);

  return {
    schema_version: 1,
    exported_at: now,
    readme: README,
    map: {
      id: map.id,
      name: map.name,
      is_public: !!map.is_public,
      scale,
      scale_note: scale ? null : 'Map has no calibrated scale: km/px/area fields are null; distances are in map_width units.',
      lenses: (lenses || []).map((l) => ({
        id: l.id, name: l.name, versions: (l.versions || []).map((v) => ({ year: v.year, image_url: v.image_url })),
      })),
      years: [...years].sort((a, b) => a - b),
    },
    view: {
      year,
      lens_id: lensId,
      lens_name: lensName,
      image_file: view.imageFile ?? null,
      grid: { columns: grid.columns, rows: grid.rows, cell_labels: cellLabels },
      coordinate_system: 'x: 0..1 from left, y: 0..1 from top; cell = column letter + row number; distances in ' + metric.unit,
      distance_unit: metric.unit,
    },
    locations: [...exportedIds.location].map((id) => locations.get(id)).filter(Boolean).map((r) => recordOut(r, 'location')),
    pins: pinOut,
    regions: regionOut.map((ro) => ({ ...recordOut(regions.get(ro.id) || { id: ro.id, name: ro.name, versions: [] }, 'region'), placement: ro })),
    collections: collectionOut,
  };
}

module.exports = {
  COLUMNS, gridFor, cellOf, cellsOfBbox, makeMetric, bearingDeg, compassOf, ringAreaMetric, pointInRing,
  pointInPolygons, bboxOf, centroidOf, ringsAdjacent, datedVersionAt, activeDatedVersionAt,
  resolveRecordVersion, pinShownInYear, resolveRegionShape, buildMapExport,
};
