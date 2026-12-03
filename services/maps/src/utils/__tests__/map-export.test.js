const {
  gridFor, cellOf, cellsOfBbox, makeMetric, bearingDeg, compassOf, pointInPolygons, ringsAdjacent,
  resolveRegionShape, pinShownInYear, buildMapExport,
} = require('../map-export');

describe('grid', () => {
  it('10 columns, rows follow the aspect ratio, cells ~square', () => {
    expect(gridFor(1)).toEqual({ columns: 10, rows: 10 });
    expect(gridFor(2)).toEqual({ columns: 10, rows: 5 });
    expect(gridFor(0.5)).toEqual({ columns: 10, rows: 20 });
    expect(gridFor(undefined)).toEqual({ columns: 10, rows: 10 });
  });

  it('cellOf labels column letter + row number, clamped at the edges', () => {
    const g = gridFor(1);
    expect(cellOf(0, 0, g)).toBe('A1');
    expect(cellOf(0.25, 0.35, g)).toBe('C4');
    expect(cellOf(1, 1, g)).toBe('J10');
  });

  it('cellsOfBbox lists every overlapped cell', () => {
    expect(cellsOfBbox({ min_x: 0.05, min_y: 0.05, max_x: 0.15, max_y: 0.05 }, gridFor(1))).toEqual(['A1', 'B1']);
  });
});

describe('metric + bearing', () => {
  it('uses km with a scale, map_width units without', () => {
    expect(makeMetric({ reference_width: 1000, reference_height: 500, km_per_pixel: 2 }, 2)).toEqual({ unit: 'km', sx: 2000, sy: 1000 });
    expect(makeMetric(null, 2)).toEqual({ unit: 'map_width', sx: 1, sy: 0.5 });
  });

  it('bearing is clockwise from north (up) with y growing downward', () => {
    const m = makeMetric(null, 1);
    expect(Math.round(bearingDeg(m, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.1 }))).toBe(0); // up = north
    expect(Math.round(bearingDeg(m, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.5 }))).toBe(90); // right = east
    expect(compassOf(45)).toBe('пн-сх');
    expect(compassOf(200)).toBe('пд');
    expect(compassOf(359)).toBe('пн');
  });
});

describe('polygons', () => {
  const square = [[0.2, 0.2], [0.6, 0.2], [0.6, 0.6], [0.2, 0.6]];
  const island = [[0.8, 0.8], [0.9, 0.8], [0.85, 0.9]];

  it('point-in-polygon across several parts', () => {
    expect(pointInPolygons(0.4, 0.4, [square, island])).toBe(true);
    expect(pointInPolygons(0.85, 0.83, [square, island])).toBe(true);
    expect(pointInPolygons(0.7, 0.4, [square, island])).toBe(false);
  });

  it('adjacency: touching or near contours yes, far ones no', () => {
    const next = [[0.6, 0.2], [0.9, 0.2], [0.9, 0.6], [0.6, 0.6]];
    const near = [[0.601, 0.2], [0.9, 0.2], [0.9, 0.6], [0.601, 0.6]];
    const far = [[0.7, 0.7], [0.75, 0.7], [0.72, 0.75]];
    expect(ringsAdjacent([square], [next], 1, 0.004)).toBe(true);
    expect(ringsAdjacent([square], [near], 1, 0.004)).toBe(true);
    expect(ringsAdjacent([square], [far], 1, 0.004)).toBe(false);
  });
});

describe('version resolution (mirror of the frontend)', () => {
  const versions = [{ id: 'b', start_year: null }, { id: 'v1', start_year: 100 }, { id: 'v2', start_year: 300 }];
  const shapes = [{ region_version_id: 'v1', polygons: [1] }, { region_version_id: 'b', polygons: [2] }];

  it('picks the shape of the version in force, else the nearest earlier one, else base', () => {
    expect(resolveRegionShape(shapes, versions, 150).region_version_id).toBe('v1');
    expect(resolveRegionShape(shapes, versions, 400).region_version_id).toBe('v1'); // v2 has none -> earlier v1
    expect(resolveRegionShape(shapes, versions, 50).region_version_id).toBe('b');
    expect(resolveRegionShape(shapes, versions, null).region_version_id).toBe('b');
    expect(resolveRegionShape([], versions, 1)).toBeNull();
  });

  it('a pin is hidden by its own version in force, or outside its lifetime', () => {
    const pin = { start_year: 10, end_year: 500, versions: [{ start_year: 200, end_year: 300, is_hidden: true }] };
    expect(pinShownInYear(pin, null)).toBe(true);
    expect(pinShownInYear(pin, 100)).toBe(true);
    expect(pinShownInYear(pin, 250)).toBe(false);
    expect(pinShownInYear(pin, 400)).toBe(true);
    expect(pinShownInYear(pin, 5)).toBe(false);
  });
});

describe('buildMapExport', () => {
  const map = { id: 'm1', name: 'World', is_public: true, scale_km_per_pixel: 0.5, scale_reference_width: 1000, scale_reference_height: 1000 };
  const pin = (n, x, y, extra = {}) => ({
    id: `p${n}`, location_id: `l${n}`, location_name: `Loc${n}`, x_coordinate: x, y_coordinate: y,
    lens_ids: [], visible_campaign_ids: ['c1'], versions: [], start_year: null, end_year: null, ...extra,
  });
  const region = {
    id: 'r1', name: 'Kingdom', types: ['країна'], is_public: true, created_by: 'owner',
    versions: [{ id: 'rv0', start_year: null, description: 'd', gm_note: 'secret' }],
  };
  const placement = {
    id: 'pl1', region_id: 'r1', region_name: 'Kingdom', color: '#aa0000', fill_opacity: '0.30', lens_styles: {},
    lens_ids: [], visible_campaign_ids: [], start_year: null, end_year: null, show_label: true,
    shapes: [{ region_version_id: 'rv0', polygons: [[[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]]] }],
  };
  const base = (over = {}) => buildMapExport({
    map,
    lenses: [{ id: 'len1', name: 'Political', versions: [{ year: 100, image_url: '/uploads/a.png' }] }],
    pins: [pin(1, 0.2, 0.2), pin(2, 0.4, 0.4), pin(3, 0.9, 0.9)],
    placements: [placement],
    locations: new Map([['l1', { id: 'l1', name: 'Loc1', created_by: 'owner', versions: [] }],
      ['l2', { id: 'l2', name: 'Loc2', created_by: 'owner', versions: [] }],
      ['l3', { id: 'l3', name: 'Loc3', created_by: 'owner', versions: [] }]]),
    regions: new Map([['r1', region]]),
    canSeeGmNote: () => true,
    isMapWriter: true,
    collections: [{ id: 'c9', name: 'World', map_id: 'm1', items: [{ kind: 'location', id: 'l1' }, { kind: 'location', id: 'zzz' }] }],
    relations: { location: new Map(), region: new Map() },
    members: new Map(),
    parents: { location: new Map(), region: new Map() },
    view: { year: null, lensId: 'len1', aspect: 1 },
    now: '2026-01-01T00:00:00.000Z',
    ...over,
  });

  it('numbers pins, derives cell / km / containing region / nearest', () => {
    const out = base();
    expect(out.schema_version).toBe(1);
    const [p1, p2, p3] = out.pins;
    expect(p1).toMatchObject({ n: 1, cell: 'C3', km: { x: 100, y: 100 }, px: { x: 200, y: 200 } });
    expect(p1.region_containing).toEqual({ id: 'r1', name: 'Kingdom' });
    expect(p3.region_containing).toBeNull();
    expect(p1.nearest[0]).toMatchObject({ pin_n: 2, bearing: 'пд-сх', distance_unit: 'km' });
    expect(p1.nearest[0].distance).toBeCloseTo(Math.hypot(0.2, 0.2) * 500, 1);
    expect(p2.nearest[0].pin_n).toBe(1);
  });

  it('regions carry area, centroid, bbox, cells and contained pins', () => {
    const [r] = base().regions;
    expect(r.placement.area_km2).toBeCloseTo(0.4 * 0.4 * 500 * 500, 0);
    expect(r.placement.centroid).toMatchObject({ x: 0.3, y: 0.3 });
    expect(r.placement.contains_pins).toEqual([1, 2]);
    expect(r.placement.in_overview).toBe(true);
    expect(r.placement.cells).toContain('B2');
  });

  it('without a scale: km/px/area are null and distances are map_width units', () => {
    const out = base({ map: { ...map, scale_km_per_pixel: null } });
    expect(out.pins[0].km).toBeNull();
    expect(out.pins[0].nearest[0].distance_unit).toBe('map_width');
    expect(out.regions[0].placement.area_km2).toBeNull();
    expect(out.map.scale_note).toMatch(/no calibrated scale/);
  });

  it('a lens the pin is not on keeps it in the JSON but not in the overview', () => {
    const out = base({ pins: [pin(1, 0.2, 0.2, { lens_ids: ['other'] }), pin(2, 0.4, 0.4)] });
    expect(out.pins.map((p) => p.in_overview)).toEqual([false, true]);
    expect(out.pins[1].nearest).toEqual([]); // the hidden pin is not a neighbour
  });

  it('strips gm_note and visible_campaign_ids for non-privileged viewers', () => {
    const out = base({ canSeeGmNote: () => false, isMapWriter: false });
    expect(out.regions[0].versions[0]).not.toHaveProperty('gm_note');
    expect(out.pins[0]).not.toHaveProperty('visible_campaign_ids');
    expect(out.regions[0].placement).not.toHaveProperty('visible_campaign_ids');
    expect(base().regions[0].versions[0].gm_note).toBe('secret');
  });

  it('collections keep only exported records, the map collection always', () => {
    const [c] = base().collections;
    expect(c.items).toEqual([{ kind: 'location', id: 'l1' }]);
  });

  it('lists every in-world year used anywhere, sorted', () => {
    const out = base({ pins: [pin(1, 0.2, 0.2, { start_year: -50, versions: [{ start_year: 300, end_year: 400, is_hidden: false }] })] });
    expect(out.map.years).toEqual([-50, 100, 300, 400]);
  });
});
