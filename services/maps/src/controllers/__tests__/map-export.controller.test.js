jest.mock('../../models/map-pin.model');
jest.mock('../../models/map-region.model');
jest.mock('../../models/map-lens.model');
jest.mock('../../models/location.model');
jest.mock('../../models/region.model');
jest.mock('../../models/collection.model');
jest.mock('../../models/map-export.model');
jest.mock('../../models/map.model');
jest.mock('../../models/campaign-membership.model');

const MapPinModel = require('../../models/map-pin.model');
const MapRegionModel = require('../../models/map-region.model');
const MapLensModel = require('../../models/map-lens.model');
const LocationModel = require('../../models/location.model');
const RegionModel = require('../../models/region.model');
const CollectionModel = require('../../models/collection.model');
const MapExportModel = require('../../models/map-export.model');
const MapModel = require('../../models/map.model');
const CampaignMembershipModel = require('../../models/campaign-membership.model');
const MapExportController = require('../map-export.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}
function mockReq({ query = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { params: { mapId: 'm1' }, query, user, body: {} };
}
const OWNER = { sub: 'gm-1', role: 'game_master' };
const PLAYER = { sub: 'p-1', role: 'user' };
const LENS = '11111111-1111-4111-8111-111111111111';
const map = { id: 'm1', name: 'World', created_by: 'gm-1', is_public: true };

beforeEach(() => {
  jest.clearAllMocks();
  MapModel.findById.mockResolvedValue(map);
  MapLensModel.listByMap.mockResolvedValue([{ id: LENS, name: 'Political', versions: [] }]);
  MapPinModel.listByMap.mockResolvedValue([{
    id: 'p1', location_id: 'l1', location_name: 'Rivertown', x_coordinate: 0.5, y_coordinate: 0.5,
    lens_ids: [], visible_campaign_ids: ['c1'], versions: [],
  }]);
  MapPinModel.listVisibleToPlayer.mockResolvedValue([]);
  MapRegionModel.listByMap.mockResolvedValue([]);
  MapRegionModel.listVisibleToPlayer.mockResolvedValue([]);
  LocationModel.findManyWithVersions.mockResolvedValue([{
    id: 'l1', name: 'Rivertown', created_by: 'gm-1', versions: [{ id: 'v1', start_year: null, gm_note: 'secret' }],
  }]);
  RegionModel.findManyWithVersions.mockResolvedValue([]);
  CollectionModel.findAll.mockResolvedValue([]);
  MapExportModel.relationsBySource.mockResolvedValue(new Map());
  MapExportModel.membersByRegion.mockResolvedValue(new Map());
  MapExportModel.parentsOf.mockResolvedValue(new Map());
  CampaignMembershipModel.memberCampaignIdsForMap.mockResolvedValue([]);
});

describe('MapExportController.export', () => {
  it('404 / 403', async () => {
    MapModel.findById.mockResolvedValue(null);
    const res = mockRes();
    await MapExportController.export(mockReq(), res);
    expect(res.status).toHaveBeenCalledWith(404);

    MapModel.findById.mockResolvedValue({ ...map, is_public: false });
    const res2 = mockRes();
    await MapExportController.export(mockReq({ user: PLAYER }), res2);
    expect(res2.status).toHaveBeenCalledWith(403);
  });

  it.each([
    ['year', { year: 'abc' }],
    ['lens_id', { lens_id: 'nope' }],
    ['aspect', { aspect: '-1' }],
    ['foreign lens', { lens_id: '22222222-2222-4222-8222-222222222222' }],
  ])('400 for a bad %s', async (_n, query) => {
    const res = mockRes();
    await MapExportController.export(mockReq({ query }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('the map owner gets every pin, gm_note and campaign ids', async () => {
    const res = mockRes();
    await MapExportController.export(mockReq({ query: { year: '100', lens_id: LENS, aspect: '1.5' } }), res);
    expect(MapPinModel.listByMap).toHaveBeenCalledWith('m1');
    expect(MapPinModel.listVisibleToPlayer).not.toHaveBeenCalled();
    const out = res.json.mock.calls[0][0];
    expect(out.view).toMatchObject({ year: 100, lens_id: LENS });
    expect(out.locations[0].versions[0].gm_note).toBe('secret');
    expect(out.pins[0].visible_campaign_ids).toEqual(['c1']);
  });

  it('a player only gets what is shown to them, without gm_note or campaign ids', async () => {
    CampaignMembershipModel.memberCampaignIdsForMap.mockResolvedValue(['c1']);
    MapPinModel.listVisibleToPlayer.mockResolvedValue([{
      id: 'p1', location_id: 'l1', location_name: 'Rivertown', x_coordinate: 0.5, y_coordinate: 0.5,
      lens_ids: [], visible_campaign_ids: ['c1'], versions: [],
    }]);
    const res = mockRes();
    await MapExportController.export(mockReq({ user: PLAYER }), res);
    expect(MapPinModel.listVisibleToPlayer).toHaveBeenCalledWith('m1', ['c1'], 'p-1');
    expect(MapPinModel.listByMap).not.toHaveBeenCalled();
    const out = res.json.mock.calls[0][0];
    expect(out.locations[0].versions[0]).not.toHaveProperty('gm_note');
    expect(out.pins[0]).not.toHaveProperty('visible_campaign_ids');
  });

  it('a player sees no pins of a private location without their campaign', async () => {
    const res = mockRes();
    await MapExportController.export(mockReq({ user: PLAYER }), res);
    const out = res.json.mock.calls[0][0];
    expect(out.pins).toEqual([]);
    expect(out.locations).toEqual([]);
  });
});
