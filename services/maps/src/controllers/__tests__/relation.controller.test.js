jest.mock('../../models/relation.model');
jest.mock('../../models/location.model');
jest.mock('../../models/region.model');

const RelationModel = require('../../models/relation.model');
const LocationModel = require('../../models/location.model');
const RegionModel = require('../../models/region.model');
const { createRelationController } = require('../relation.controller');

const Ctrl = createRelationController('location');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}
function mockReq({ body = {}, params = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { body, params, query: {}, user };
}

const PLAYER = { sub: 'p-1', role: 'user' };
const LOC = '11111111-1111-4111-8111-111111111111';
const REG = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  jest.clearAllMocks();
  LocationModel.findById.mockImplementation(async (id) => ({ id, created_by: 'gm-1' }));
  RegionModel.findById.mockResolvedValue({ id: REG, created_by: 'gm-1' });
});

describe('relations', () => {
  it('list: 403 for a player who cannot read the source', async () => {
    LocationModel.findById.mockResolvedValue({ id: LOC, created_by: 'gm-1', is_public: false });
    LocationModel.isPlacedOnReadableMap.mockResolvedValue(false);
    const res = mockRes();
    await Ctrl.list(mockReq({ params: { id: LOC }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('list returns outgoing + incoming', async () => {
    RelationModel.listOutgoing.mockResolvedValue([{ id: 'o' }]);
    RelationModel.listIncoming.mockResolvedValue([{ id: 'i' }]);
    const res = mockRes();
    await Ctrl.list(mockReq({ params: { id: LOC } }), res);
    expect(RelationModel.listOutgoing).toHaveBeenCalledWith('location', LOC, 'gm-1', false);
    expect(res.json).toHaveBeenCalledWith({ outgoing: [{ id: 'o' }], incoming: [{ id: 'i' }] });
  });

  it('add: 400 for a self link or missing label', async () => {
    const res = mockRes();
    await Ctrl.add(mockReq({ params: { id: LOC }, body: { target_type: 'location', target_id: LOC, label: 'x' } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = mockRes();
    await Ctrl.add(mockReq({ params: { id: LOC }, body: { target_type: 'region', target_id: REG, label: ' ' } }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it('add: 201 to a region, 409 on a duplicate', async () => {
    RelationModel.add.mockResolvedValueOnce({ id: 'rel1' }).mockResolvedValueOnce(null);
    const body = { target_type: 'region', target_id: REG, label: 'столиця', note: 'n' };
    const res = mockRes();
    await Ctrl.add(mockReq({ params: { id: LOC }, body }), res);
    expect(RelationModel.add).toHaveBeenCalledWith({
      sourceKind: 'location', sourceId: LOC, targetKind: 'region', targetId: REG,
      label: 'столиця', note: 'n', createdBy: 'gm-1',
    });
    expect(res.status).toHaveBeenCalledWith(201);
    const res2 = mockRes();
    await Ctrl.add(mockReq({ params: { id: LOC }, body }), res2);
    expect(res2.status).toHaveBeenCalledWith(409);
  });

  it('add: 403 for a non-owner of the source', async () => {
    const res = mockRes();
    await Ctrl.add(mockReq({ params: { id: LOC }, body: { target_type: 'region', target_id: REG, label: 'x' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
