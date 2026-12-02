jest.mock('../../models/region.model');
jest.mock('../../models/region-version.model');
jest.mock('../../models/location.model');

const RegionModel = require('../../models/region.model');
const RegionVersionModel = require('../../models/region-version.model');
const LocationModel = require('../../models/location.model');
const RegionController = require('../region.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}
function mockReq({ body = {}, params = {}, query = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { body, params, query, user };
}

const PLAYER = { sub: 'p-1', role: 'user' };
const LOC_ID = '11111111-1111-4111-8111-111111111111';
const SUB_ID = '22222222-2222-4222-8222-222222222222';
const region = { id: 'r1', created_by: 'gm-1', name: 'Kingdom', types: [], is_public: false, is_canonical: true };

beforeEach(() => {
  jest.clearAllMocks();
  RegionModel.findById.mockResolvedValue(region);
});

describe('RegionController.create / getOne', () => {
  it('creates a region with its base version', async () => {
    RegionModel.create.mockResolvedValue(region);
    RegionVersionModel.add.mockResolvedValue({ id: 'v1', start_year: null });
    const res = mockRes();
    await RegionController.create(mockReq({ body: { name: 'Kingdom', description: '<p>x</p>' } }), res);
    expect(RegionModel.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kingdom', isCanonical: true }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0]).toHaveProperty('region');
  });

  it('getOne adds members, parents and maps', async () => {
    RegionModel.findByIdWithVersions.mockResolvedValue({ ...region, versions: [] });
    RegionModel.listMembers.mockResolvedValue([{ kind: 'location', id: LOC_ID }]);
    RegionModel.listParents.mockResolvedValue([]);
    RegionModel.listMaps.mockResolvedValue([{ map_id: 'm1' }]);
    const res = mockRes();
    await RegionController.getOne(mockReq({ params: { id: 'r1' } }), res);
    const out = res.json.mock.calls[0][0].region;
    expect(out.members).toEqual([{ kind: 'location', id: LOC_ID }]);
    expect(out.maps).toEqual([{ map_id: 'm1' }]);
  });
});

describe('RegionController members', () => {
  it('403 for a non-owner', async () => {
    const res = mockRes();
    await RegionController.addMember(mockReq({
      params: { id: 'r1' }, body: { member_type: 'location', member_id: LOC_ID }, user: PLAYER,
    }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('400 for a bad member_type / id', async () => {
    const res = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'npc', member_id: LOC_ID } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'location', member_id: 'x' } }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it('404 for someone else\'s private location', async () => {
    LocationModel.findById.mockResolvedValue({ id: LOC_ID, created_by: 'other', is_public: false });
    const res = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'location', member_id: LOC_ID } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('adds a location', async () => {
    LocationModel.findById.mockResolvedValue({ id: LOC_ID, created_by: 'gm-1' });
    RegionModel.addMember.mockResolvedValue({ id: 'mm1' });
    const res = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'location', member_id: LOC_ID } }), res);
    expect(RegionModel.addMember).toHaveBeenCalledWith('r1', { locationId: LOC_ID });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('400 when nesting would create a cycle', async () => {
    RegionModel.findById.mockImplementation(async (id) => (id === 'r1' ? region : { id, created_by: 'gm-1' }));
    RegionModel.isDescendantOrSelf.mockResolvedValue(true);
    const res = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'region', member_id: SUB_ID } }), res);
    expect(RegionModel.isDescendantOrSelf).toHaveBeenCalledWith(SUB_ID, 'r1');
    expect(res.status).toHaveBeenCalledWith(400);
    expect(RegionModel.addMember).not.toHaveBeenCalled();
  });

  it('409 when already a member', async () => {
    RegionModel.findById.mockImplementation(async (id) => (id === 'r1' ? region : { id, created_by: 'gm-1' }));
    RegionModel.isDescendantOrSelf.mockResolvedValue(false);
    RegionModel.addMember.mockResolvedValue(null);
    const res = mockRes();
    await RegionController.addMember(mockReq({ params: { id: 'r1' }, body: { member_type: 'region', member_id: SUB_ID } }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('removeMember 204', async () => {
    RegionModel.removeMember.mockResolvedValue(true);
    const res = mockRes();
    await RegionController.removeMember(mockReq({ params: { id: 'r1', membershipId: 'mm1' } }), res);
    expect(RegionModel.removeMember).toHaveBeenCalledWith('r1', 'mm1');
    expect(res.status).toHaveBeenCalledWith(204);
  });
});
