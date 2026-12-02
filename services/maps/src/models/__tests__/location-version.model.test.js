jest.mock('../../config/db');

const pool = require('../../config/db');
const LocationVersionModel = require('../location-version.model');
const RegionVersionModel = require('../region-version.model');

beforeEach(() => jest.clearAllMocks());

describe('record version model', () => {
  it('lists versions oldest year first, base last', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await LocationVersionModel.listByRecord('loc1');
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toMatch(/FROM maps\.location_versions/);
    expect(sql).toMatch(/ORDER BY start_year ASC NULLS LAST/);
    expect(params).toEqual(['loc1']);
  });

  it('add inserts lore + name/types overrides, no marker columns', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ id: 'v1' }] });
    await LocationVersionModel.add('loc1', {
      startYear: 1200, endYear: 1300, description: 'd', gmNote: 'g', imageUrl: null, name: 'Old', types: ['ruin'],
    });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).not.toMatch(/marker/);
    expect(params).toEqual(['loc1', 1200, 1300, 'd', 'g', null, 'Old', ['ruin']]);
  });

  it('update is scoped by version id and record id', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    const out = await LocationVersionModel.update('v1', 'loc1', { startYear: null });
    expect(pool.query.mock.calls[0][0]).toMatch(/WHERE id = \$1 AND location_id = \$2/);
    expect(out).toBeNull();
  });

  it('region versions use region_versions / region_id', async () => {
    pool.query.mockResolvedValueOnce({ rowCount: 1 });
    await RegionVersionModel.remove('v1', 'r1');
    expect(pool.query.mock.calls[0][0]).toMatch(/DELETE FROM maps\.region_versions WHERE id = \$1 AND region_id = \$2/);
  });
});
