jest.mock('../../config/db');

const pool = require('../../config/db');
const LocationModel = require('../location.model');
const RegionModel = require('../region.model');

beforeEach(() => jest.clearAllMocks());

describe('record model (locations)', () => {
  it('create inserts base fields incl. public/canonical flags, never marker or lore fields', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ id: 'loc1' }] });
    await LocationModel.create({
      createdBy: 'u1', name: 'Rivertown', types: ['city'], isPublic: true, isCanonical: true,
    });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO maps\.locations/);
    expect(sql).not.toMatch(/marker_icon|description|gm_note/);
    expect(params).toEqual(['u1', 'Rivertown', ['city'], true, true]);
  });

  it('create defaults omitted fields', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ id: 'loc1' }] });
    await LocationModel.create({ createdBy: 'u1', name: 'Nowhere' });
    expect(pool.query.mock.calls[0][1]).toEqual(['u1', 'Nowhere', [], false, false]);
  });

  it('listVisible: own + public (admin bypass), with nested versions', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await LocationModel.listVisible('u1', false);
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/\$2::bool OR r\.created_by = \$1 OR r\.is_public = true/);
    expect(sql).toMatch(/maps\.location_versions/);
    expect(params).toEqual(['u1', false]);
  });

  it('listVisible narrows by scope and search', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await LocationModel.listVisible('u1', false, { scope: 'canonical', search: ' rive ' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/r\.is_canonical = true/);
    expect(sql).toMatch(/r\.name ILIKE \$3/);
    expect(params).toEqual(['u1', false, '%rive%']);
  });

  it('isPlacedOnReadableMap: own map, or a public map whose pin lists one of the user\'s campaigns', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    const ok = await LocationModel.isPlacedOnReadableMap('loc1', 'u1');
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/maps\.map_pins/);
    expect(sql).toMatch(/pm\.created_by = \$2/);
    // a private record is reachable through a public map only via a listed campaign
    expect(sql).toMatch(/pm\.is_public = true AND pl\.visible_campaign_ids && ARRAY\(/);
    expect(sql).toMatch(/campaigns\.campaign_maps/);
    expect(params).toEqual(['loc1', 'u1']);
    expect(ok).toBe(true);
  });

  it('update writes name/types/flags', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ id: 'loc1' }] });
    await LocationModel.update('loc1', { name: 'A', types: ['x'], isPublic: false, isCanonical: true });
    expect(pool.query.mock.calls[0][1]).toEqual(['loc1', 'A', ['x'], false, true]);
  });

  it('distinctTypes unions base and version types of visible records', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ type: 'city' }, { type: 'ruin' }] });
    const types = await LocationModel.distinctTypes('u1', false);
    expect(pool.query.mock.calls[0][0]).toMatch(/unnest\(v\.types\)/);
    expect(types).toEqual(['city', 'ruin']);
  });

  it('setOwner null when nothing matched', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    expect(await LocationModel.setOwner('loc1', 'ghost')).toBeNull();
  });
});

describe('record model (regions)', () => {
  it('uses the regions tables and map_regions placements', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await RegionModel.isPlacedOnReadableMap('r1', 'u1');
    expect(pool.query.mock.calls[0][0]).toMatch(/maps\.map_regions/);
    expect(pool.query.mock.calls[0][0]).toMatch(/FROM maps\.regions r/);
  });

  it('isDescendantOrSelf short-circuits on the same id', async () => {
    expect(await RegionModel.isDescendantOrSelf('r1', 'r1')).toBe(true);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('isDescendantOrSelf walks region_members recursively', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    expect(await RegionModel.isDescendantOrSelf('country', 'province')).toBe(true);
    expect(pool.query.mock.calls[0][0]).toMatch(/WITH RECURSIVE/);
    expect(pool.query.mock.calls[0][1]).toEqual(['country', 'province']);
  });
});
