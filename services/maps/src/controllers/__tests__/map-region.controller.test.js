jest.mock('../../models/map-region.model');
jest.mock('../../models/region.model');
jest.mock('../../models/region-version.model');
jest.mock('../../models/collection.model');
jest.mock('../../models/map.model');
jest.mock('../../models/map-lens.model');
jest.mock('../../models/campaign-membership.model');

const MapRegionModel = require('../../models/map-region.model');
const RegionModel = require('../../models/region.model');
const RegionVersionModel = require('../../models/region-version.model');
const CollectionModel = require('../../models/collection.model');
const MapModel = require('../../models/map.model');
const MapLensModel = require('../../models/map-lens.model');
const CampaignMembershipModel = require('../../models/campaign-membership.model');
const MapRegionController = require('../map-region.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}
function mockReq({ body = {}, params = {}, query = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { body, params, query, user };
}

const PLAYER = { sub: 'p-1', role: 'user' };
const LENS = '11111111-1111-4111-8111-111111111111';
const REGION_ID = '33333333-3333-4333-8333-333333333333';
const ownMap = { id: 'm1', created_by: 'gm-1', is_public: true, name: 'World' };

beforeEach(() => {
  jest.clearAllMocks();
  MapModel.findById.mockResolvedValue(ownMap);
  MapLensModel.listByMap.mockResolvedValue([{ id: LENS }]);
  RegionModel.findById.mockResolvedValue({ id: REGION_ID, created_by: 'gm-1' });
  MapRegionModel.findById.mockResolvedValue({
    id: 'mr1', map_id: 'm1', region_id: REGION_ID, color: '#112233', fill_opacity: '0.40',
    lens_styles: {}, lens_ids: [], visible_campaign_ids: [], start_year: null, end_year: null, show_label: true,
  });
  MapRegionModel.findOneWithDetails.mockResolvedValue({ id: 'mr1' });
});

describe('MapRegionController.list', () => {
  it('owner gets every placement; player gets the campaign-filtered list', async () => {
    MapRegionModel.listByMap.mockResolvedValue([]);
    const res = mockRes();
    await MapRegionController.list(mockReq({ params: { mapId: 'm1' } }), res);
    expect(MapRegionModel.listByMap).toHaveBeenCalledWith('m1');

    CampaignMembershipModel.memberCampaignIdsForMap.mockResolvedValue(['c1']);
    MapRegionModel.listVisibleToPlayer.mockResolvedValue([]);
    const res2 = mockRes();
    await MapRegionController.list(mockReq({ params: { mapId: 'm1' }, user: PLAYER }), res2);
    expect(MapRegionModel.listVisibleToPlayer).toHaveBeenCalledWith('m1', ['c1'], 'p-1');
  });
});

describe('MapRegionController.add', () => {
  it('403 for a non-owner of the map', async () => {
    const res = mockRes();
    await MapRegionController.add(mockReq({ params: { mapId: 'm1' }, body: { region_id: REGION_ID }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('applies defaults and adds the region to the map collection', async () => {
    MapRegionModel.add.mockResolvedValue({ id: 'mr1' });
    const res = mockRes();
    await MapRegionController.add(mockReq({ params: { mapId: 'm1' }, body: { region_id: REGION_ID } }), res);
    expect(MapRegionModel.add).toHaveBeenCalledWith('m1', {
      regionId: REGION_ID, color: '#d4af37', fillOpacity: 0.25, lensIds: [], visibleCampaignIds: [],
      lensStyles: {}, startYear: null, endYear: null, showLabel: true,
    });
    expect(CollectionModel.addToMapCollection).toHaveBeenCalledWith(ownMap, 'region', REGION_ID);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('409 when already on the map', async () => {
    MapRegionModel.add.mockResolvedValue(null);
    const res = mockRes();
    await MapRegionController.add(mockReq({ params: { mapId: 'm1' }, body: { region_id: REGION_ID } }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it.each([
    ['bad colour', { color: 'red' }],
    ['opacity > 1', { fill_opacity: 2 }],
    ['foreign lens style', { lens_styles: { '99999999-9999-4999-8999-999999999999': { color: '#000000' } } }],
    ['bad lens style colour', { lens_styles: { [LENS]: { color: 'nope' } } }],
  ])('400 for %s', async (_n, extra) => {
    const res = mockRes();
    await MapRegionController.add(mockReq({ params: { mapId: 'm1' }, body: { region_id: REGION_ID, ...extra } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe('MapRegionController.update', () => {
  it('merges omitted fields from the existing placement and cleans lens styles', async () => {
    const res = mockRes();
    await MapRegionController.update(mockReq({
      params: { mapId: 'm1', mapRegionId: 'mr1' },
      body: { lens_styles: { [LENS]: { fill_opacity: 0.6, hidden: false } } },
    }), res);
    expect(MapRegionModel.update).toHaveBeenCalledWith('mr1', 'm1', expect.objectContaining({
      color: '#112233', fillOpacity: 0.4, lensStyles: { [LENS]: { fill_opacity: 0.6 } },
    }));
  });
});

describe('MapRegionController shapes', () => {
  const params = { mapId: 'm1', mapRegionId: 'mr1', regionVersionId: 'rv1' };

  it('404 for a version of another region', async () => {
    RegionVersionModel.findById.mockResolvedValue(null);
    const res = mockRes();
    await MapRegionController.setShape(mockReq({ params, body: { polygons: [] } }), res);
    expect(RegionVersionModel.findById).toHaveBeenCalledWith('rv1', REGION_ID);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('400 for a ring with fewer than 3 points / out-of-range coords', async () => {
    RegionVersionModel.findById.mockResolvedValue({ id: 'rv1' });
    const res = mockRes();
    await MapRegionController.setShape(mockReq({ params, body: { polygons: [[[0, 0], [1, 1]]] } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = mockRes();
    await MapRegionController.setShape(mockReq({ params, body: { polygons: [[[0, 0], [1, 1], [1.2, 0]]] } }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it('saves a valid contour', async () => {
    RegionVersionModel.findById.mockResolvedValue({ id: 'rv1' });
    MapRegionModel.setShape.mockResolvedValue({ polygons: [] });
    const ring = [[0.1, 0.1], [0.5, 0.1], [0.3, 0.4]];
    const res = mockRes();
    await MapRegionController.setShape(mockReq({ params, body: { polygons: [ring] } }), res);
    expect(MapRegionModel.setShape).toHaveBeenCalledWith('mr1', 'rv1', [ring]);
  });

  it('an empty polygon list removes the contour', async () => {
    RegionVersionModel.findById.mockResolvedValue({ id: 'rv1' });
    const res = mockRes();
    await MapRegionController.setShape(mockReq({ params, body: { polygons: [] } }), res);
    expect(MapRegionModel.removeShape).toHaveBeenCalledWith('mr1', 'rv1');
    expect(res.status).toHaveBeenCalledWith(204);
  });
});
