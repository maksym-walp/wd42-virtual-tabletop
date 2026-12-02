jest.mock('../../models/location.model');
jest.mock('../../models/location-version.model');

const LocationModel = require('../../models/location.model');
const LocationVersionModel = require('../../models/location-version.model');
const LocationController = require('../location.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn(), send: jest.fn() };
}
function mockReq({ body = {}, params = {}, query = {}, user = { sub: 'gm-1', role: 'game_master' } } = {}) {
  return { body, params, query, user };
}

const OWNER = { sub: 'gm-1', role: 'game_master' };
const PLAYER = { sub: 'p-1', role: 'user' };
const ADMIN = { sub: 'a-1', role: 'admin' };
const baseLocation = { id: 'loc1', created_by: 'gm-1', name: 'Rivertown', types: ['city'], is_public: false, is_canonical: true };

beforeEach(() => {
  jest.clearAllMocks();
  LocationModel.create.mockResolvedValue(baseLocation);
  LocationModel.listParents.mockResolvedValue([]);
  LocationModel.listMaps.mockResolvedValue([]);
  LocationVersionModel.add.mockResolvedValue({ id: 'v1', start_year: null, description: null, gm_note: null, image_url: null });
});

describe('LocationController.create', () => {
  it('403 for a non-GM/non-admin', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({ body: { name: 'X' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(LocationModel.create).not.toHaveBeenCalled();
  });

  it('400 without a name / with an over-long type', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({ body: { name: '  ' } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = mockRes();
    await LocationController.create(mockReq({ body: { name: 'X', types: ['a'.repeat(51)] } }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it('201 — base fields (+ canonical by default for a GM) and the first version', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({
      body: { name: '  Rivertown  ', gm_note: 'secret', description: 'A town', types: ['city'], is_public: true },
    }), res);
    expect(LocationModel.create).toHaveBeenCalledWith({
      createdBy: 'gm-1', name: 'Rivertown', types: ['city'], isPublic: true, isCanonical: true,
    });
    expect(LocationVersionModel.add).toHaveBeenCalledWith('loc1', {
      startYear: null, endYear: null, description: 'A town', gmNote: 'secret', imageUrl: null, name: null, types: null,
    });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('a GM may opt out of canonical', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({ body: { name: 'X', is_canonical: false } }), res);
    expect(LocationModel.create).toHaveBeenCalledWith(expect.objectContaining({ isCanonical: false }));
  });

  it('ignores legacy marker fields', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({ body: { name: 'X', marker_icon: '🏰', marker_level: 2 } }), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(LocationModel.create.mock.calls[0][0]).not.toHaveProperty('markerIcon');
  });

  it('400 when start_year is after end_year', async () => {
    const res = mockRes();
    await LocationController.create(mockReq({ body: { name: 'X', start_year: 5, end_year: 1 } }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe('LocationController.getOne — visibility', () => {
  const withVersions = {
    ...baseLocation,
    versions: [{ id: 'v1', start_year: null, gm_note: 'secret' }, { id: 'v2', start_year: 1300, gm_note: 'later' }],
  };

  it('404 when missing', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue(null);
    const res = mockRes();
    await LocationController.getOne(mockReq({ params: { id: 'x' } }), res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('owner sees gm_note without a map check, plus parents and maps', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue(withVersions);
    LocationModel.listParents.mockResolvedValue([{ id: 'r1', name: 'Kingdom' }]);
    const res = mockRes();
    await LocationController.getOne(mockReq({ params: { id: 'loc1' }, user: OWNER }), res);
    expect(LocationModel.isPlacedOnReadableMap).not.toHaveBeenCalled();
    const loc = res.json.mock.calls[0][0].location;
    expect(loc.versions.map((v) => v.gm_note)).toEqual(['secret', 'later']);
    expect(loc.parents).toEqual([{ id: 'r1', name: 'Kingdom' }]);
  });

  it('player reads a PUBLIC location without gm_note and without a map check', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue({ ...withVersions, is_public: true });
    const res = mockRes();
    await LocationController.getOne(mockReq({ params: { id: 'loc1' }, user: PLAYER }), res);
    expect(LocationModel.isPlacedOnReadableMap).not.toHaveBeenCalled();
    const loc = res.json.mock.calls[0][0].location;
    expect(loc.versions.every((v) => !('gm_note' in v))).toBe(true);
  });

  it('player reads a private location pinned on a readable map', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue(withVersions);
    LocationModel.isPlacedOnReadableMap.mockResolvedValue(true);
    const res = mockRes();
    await LocationController.getOne(mockReq({ params: { id: 'loc1' }, user: PLAYER }), res);
    expect(LocationModel.isPlacedOnReadableMap).toHaveBeenCalledWith('loc1', 'p-1');
    expect(res.status).not.toHaveBeenCalled();
  });

  it('403 for a private location on no readable map', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue(withVersions);
    LocationModel.isPlacedOnReadableMap.mockResolvedValue(false);
    const res = mockRes();
    await LocationController.getOne(mockReq({ params: { id: 'loc1' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe('LocationController.list / types', () => {
  it('lists the visible catalog, stripping gm_note on rows the viewer cannot write', async () => {
    LocationModel.listVisible.mockResolvedValue([
      { id: 'a', created_by: 'p-1', versions: [{ id: 'v', gm_note: 'mine' }] },
      { id: 'b', created_by: 'gm-1', is_public: true, versions: [{ id: 'w', gm_note: 'theirs' }] },
    ]);
    const res = mockRes();
    await LocationController.list(mockReq({ user: PLAYER, query: { scope: 'canonical', search: 'x' } }), res);
    expect(LocationModel.listVisible).toHaveBeenCalledWith('p-1', false, { scope: 'canonical', search: 'x' });
    const [a, b] = res.json.mock.calls[0][0].locations;
    expect(a.versions[0].gm_note).toBe('mine');
    expect(b.versions[0]).not.toHaveProperty('gm_note');
  });

  it('types returns the distinct type keys', async () => {
    LocationModel.distinctTypes.mockResolvedValue(['city']);
    const res = mockRes();
    await LocationController.types(mockReq(), res);
    expect(res.json).toHaveBeenCalledWith({ types: ['city'] });
  });
});

describe('LocationController.export / import', () => {
  it('export strips server-only fields and per-version ids', async () => {
    LocationModel.listByOwner.mockResolvedValue([{
      id: 'loc1', created_by: 'gm-1', created_at: 'x', updated_at: 'y', name: 'A', types: [],
      versions: [{ id: 'v1', start_year: null, gm_note: 'g' }],
    }]);
    const res = mockRes();
    await LocationController.export(mockReq(), res);
    expect(res.json).toHaveBeenCalledWith([{ name: 'A', types: [], versions: [{ start_year: null, gm_note: 'g' }] }]);
  });

  it('export ?id= 403 for someone who cannot write it', async () => {
    LocationModel.findByIdWithVersions.mockResolvedValue({ ...baseLocation, versions: [] });
    const res = mockRes();
    await LocationController.export(mockReq({ query: { id: 'loc1' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('import 403 for a non-GM, 400 for a non-array', async () => {
    const res = mockRes();
    await LocationController.import(mockReq({ body: [], user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    const res2 = mockRes();
    await LocationController.import(mockReq({ body: {} }), res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it('import maps records through the sanitizers', async () => {
    LocationModel.bulkImport.mockResolvedValue({ created: 1, updated: 1, ids: ['a', 'b'] });
    const res = mockRes();
    await LocationController.import(mockReq({ body: [{ name: 'A' }] }), res);
    const opts = LocationModel.bulkImport.mock.calls[0][2];
    expect(opts.toBase({ name: ' A ', types: ['x', 5], is_public: true, marker_icon: '🏰' }))
      .toEqual({ name: 'A', types: [], isPublic: true, isCanonical: true });
    expect(opts.toVersion({ start_year: '1200', name: 'Old', types: ['ruin'] })).toEqual({
      startYear: 1200, endYear: null, description: null, gmNote: null, name: 'Old', types: ['ruin'],
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ imported: 2, created: 1, updated: 1 });
  });
});

describe('LocationController.update / canonical / remove / owner', () => {
  beforeEach(() => LocationModel.findById.mockResolvedValue(baseLocation));

  it('update 403 for a non-owner', async () => {
    const res = mockRes();
    await LocationController.update(mockReq({ params: { id: 'loc1' }, body: { name: 'B' }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('update keeps omitted flags', async () => {
    LocationModel.update.mockResolvedValue({ id: 'loc1' });
    const res = mockRes();
    await LocationController.update(mockReq({ params: { id: 'loc1' }, body: { name: 'B', types: ['town'] } }), res);
    expect(LocationModel.update).toHaveBeenCalledWith('loc1', {
      name: 'B', types: ['town'], isPublic: false, isCanonical: true,
    });
  });

  it('setCanonical: 403 for a plain user, 200 for the GM owner', async () => {
    const res = mockRes();
    await LocationController.setCanonical(mockReq({ params: { id: 'loc1' }, body: { is_canonical: false }, user: PLAYER }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    LocationModel.setCanonical.mockResolvedValue({ id: 'loc1', is_canonical: false });
    const res2 = mockRes();
    await LocationController.setCanonical(mockReq({ params: { id: 'loc1' }, body: { is_canonical: false } }), res2);
    expect(LocationModel.setCanonical).toHaveBeenCalledWith('loc1', false);
  });

  it('remove 204 for the owner', async () => {
    const res = mockRes();
    await LocationController.remove(mockReq({ params: { id: 'loc1' } }), res);
    expect(LocationModel.remove).toHaveBeenCalledWith('loc1');
    expect(res.status).toHaveBeenCalledWith(204);
  });

  it('setOwner is admin-only', async () => {
    const res = mockRes();
    await LocationController.setOwner(mockReq({ params: { id: 'loc1' }, body: { owner_username: 'x' } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    LocationModel.setOwner.mockResolvedValue({ id: 'loc1' });
    const res2 = mockRes();
    await LocationController.setOwner(mockReq({ params: { id: 'loc1' }, body: { owner_username: ' x ' }, user: ADMIN }), res2);
    expect(LocationModel.setOwner).toHaveBeenCalledWith('loc1', 'x');
  });
});
