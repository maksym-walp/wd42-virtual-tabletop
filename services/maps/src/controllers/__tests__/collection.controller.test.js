jest.mock('../../models/collection.model');
jest.mock('../../models/location.model');
jest.mock('../../models/region.model');

const CollectionModel = require('../../models/collection.model');
const LocationModel = require('../../models/location.model');
const RegionModel = require('../../models/region.model');
const CollectionController = require('../collection.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}
function mockReq({ body = {}, params = {}, query = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { body, params, query, user };
}

const PLAYER = { sub: 'p-1', role: 'user' };
const ID = '11111111-1111-4111-8111-111111111111';
const own = { id: 'c1', created_by: 'gm-1', is_public: false, is_canonical: false };

beforeEach(() => {
  jest.clearAllMocks();
  CollectionModel.findRaw.mockResolvedValue(own);
});

describe('CollectionController', () => {
  it('list passes search/scope and a valid map_id', async () => {
    CollectionModel.findAll.mockResolvedValue([]);
    const res = mockRes();
    await CollectionController.list(mockReq({ query: { scope: 'mine', map_id: ID } }), res);
    expect(CollectionModel.findAll).toHaveBeenCalledWith('gm-1', false, { search: undefined, scope: 'mine', mapId: ID });
  });

  it('create: canonical by default for a GM, never for a player', async () => {
    CollectionModel.create.mockResolvedValue({ id: 'c1' });
    await CollectionController.create(mockReq({ body: { name: 'Set' } }), mockRes());
    expect(CollectionModel.create).toHaveBeenCalledWith('gm-1', expect.objectContaining({ isCanonical: true }));
    await CollectionController.create(mockReq({ body: { name: 'Set', is_canonical: true }, user: PLAYER }), mockRes());
    expect(CollectionModel.create).toHaveBeenLastCalledWith('p-1', expect.objectContaining({ isCanonical: false }));
  });

  it('update 404 for a non-owner', async () => {
    const res = mockRes();
    await CollectionController.update(mockReq({ params: { id: 'c1' }, body: { name: 'X' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('addItem resolves the kind by lookup (location first, then region)', async () => {
    LocationModel.findById.mockResolvedValue(null);
    RegionModel.findById.mockResolvedValue({ id: ID, created_by: 'gm-1' });
    CollectionModel.addItem.mockResolvedValue({ id: 'i1' });
    const res = mockRes();
    await CollectionController.addItem(mockReq({ params: { id: 'c1' }, body: { item_id: ID } }), res);
    expect(CollectionModel.addItem).toHaveBeenCalledWith('c1', 'region', ID);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('addItem 404 for someone else\'s private record', async () => {
    LocationModel.findById.mockResolvedValue({ id: ID, created_by: 'x', is_public: false });
    const res = mockRes();
    await CollectionController.addItem(mockReq({ params: { id: 'c1' }, body: { item_id: ID } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(CollectionModel.addItem).not.toHaveBeenCalled();
  });

  it('import skips nested items for a non-GM', async () => {
    CollectionModel.findAll.mockResolvedValue([]);
    CollectionModel.create.mockResolvedValue({ id: 'c9' });
    const res = mockRes();
    await CollectionController.import(mockReq({
      body: { name: 'Pack', items: [{ kind: 'location', name: 'A' }] }, user: PLAYER,
    }), res);
    expect(LocationModel.bulkImport).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ items_skipped: 1 }));
  });

  it('import splits items by kind for a GM', async () => {
    CollectionModel.findAll.mockResolvedValue([]);
    CollectionModel.create.mockResolvedValue({ id: 'c9' });
    LocationModel.bulkImport.mockResolvedValue({ ids: ['l1'] });
    RegionModel.bulkImport.mockResolvedValue({ ids: ['r1'] });
    const res = mockRes();
    await CollectionController.import(mockReq({
      body: [{ name: 'Pack', items: [{ kind: 'location', name: 'A' }, { kind: 'region', name: 'B' }] }],
    }), res);
    expect(CollectionModel.addItem).toHaveBeenCalledWith('c9', 'location', 'l1');
    expect(CollectionModel.addItem).toHaveBeenCalledWith('c9', 'region', 'r1');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ imported_items: 2 }));
  });
});
