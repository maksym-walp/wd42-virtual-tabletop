jest.mock('../../models/node.model');

const NodeModel = require('../../models/node.model');
const NodeController = require('../node.controller');

function mockRes() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

beforeEach(() => jest.clearAllMocks());

describe('NodeController.list', () => {
  it('calls NodeModel.findAll with archetype undefined when no query param is given', async () => {
    NodeModel.findAll.mockResolvedValue([]);
    const req = { query: {} };
    const res = mockRes();
    await NodeController.list(req, res);
    expect(NodeModel.findAll).toHaveBeenCalledWith({ archetype: undefined });
  });

  it('passes archetype through when ?archetype= is given', async () => {
    NodeModel.findAll.mockResolvedValue([]);
    const req = { query: { archetype: 'fighter' } };
    const res = mockRes();
    await NodeController.list(req, res);
    expect(NodeModel.findAll).toHaveBeenCalledWith({ archetype: 'fighter' });
  });

  it('returns the nodes from the model as JSON', async () => {
    const nodes = [{ id: 'n1' }, { id: 'n2' }];
    NodeModel.findAll.mockResolvedValue(nodes);
    const req = { query: {} };
    const res = mockRes();
    await NodeController.list(req, res);
    expect(res.json).toHaveBeenCalledWith({ nodes });
  });
});

describe('NodeController.create', () => {
  // No validation currently exists on create — this documents actual current
  // behavior: the raw req.body is forwarded to the model as-is, even empty.
  it('forwards req.body straight to NodeModel.create with no validation', async () => {
    NodeModel.create.mockResolvedValue({ id: 'n1' });
    const req = { body: {} };
    const res = mockRes();
    await NodeController.create(req, res);
    expect(NodeModel.create).toHaveBeenCalledWith({});
  });

  it('returns 201 with the created node on success', async () => {
    NodeModel.create.mockResolvedValue({ id: 'n1', title: 'Test' });
    const req = { body: { title: 'Test' } };
    const res = mockRes();
    await NodeController.create(req, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ node: { id: 'n1', title: 'Test' } });
  });

  it('rethrows unrelated errors instead of swallowing them (no try/catch in this controller)', async () => {
    const err = new Error('unexpected');
    NodeModel.create.mockRejectedValue(err);
    const req = { body: { title: 'Test' } };
    const res = mockRes();
    await expect(NodeController.create(req, res)).rejects.toBe(err);
  });
});

describe('NodeController.update', () => {
  it('returns 404 when the model finds nothing to update', async () => {
    NodeModel.update.mockResolvedValue(null);
    const req = { params: { id: 'missing' }, body: { title: 'X' } };
    const res = mockRes();
    await NodeController.update(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ message: 'Вузол не знайдено' });
  });

  it('returns 200 with the updated node on success', async () => {
    NodeModel.update.mockResolvedValue({ id: 'n1', title: 'Updated' });
    const req = { params: { id: 'n1' }, body: { title: 'Updated' } };
    const res = mockRes();
    await NodeController.update(req, res);
    expect(NodeModel.update).toHaveBeenCalledWith('n1', { title: 'Updated' });
    expect(res.json).toHaveBeenCalledWith({ node: { id: 'n1', title: 'Updated' } });
  });

  it('rethrows unrelated errors instead of swallowing them', async () => {
    const err = new Error('unexpected');
    NodeModel.update.mockRejectedValue(err);
    const req = { params: { id: 'n1' }, body: {} };
    const res = mockRes();
    await expect(NodeController.update(req, res)).rejects.toBe(err);
  });
});

describe('NodeController.remove', () => {
  it('returns 404 when nothing was deleted', async () => {
    NodeModel.delete.mockResolvedValue(false);
    const req = { params: { id: 'missing' } };
    const res = mockRes();
    await NodeController.remove(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ message: 'Вузол не знайдено' });
  });

  it('returns a success message when deletion succeeds', async () => {
    NodeModel.delete.mockResolvedValue(true);
    const req = { params: { id: 'n1' } };
    const res = mockRes();
    await NodeController.remove(req, res);
    expect(res.json).toHaveBeenCalledWith({ message: 'Видалено' });
  });

  it('rethrows unrelated errors instead of swallowing them', async () => {
    const err = new Error('unexpected');
    NodeModel.delete.mockRejectedValue(err);
    const req = { params: { id: 'n1' } };
    const res = mockRes();
    await expect(NodeController.remove(req, res)).rejects.toBe(err);
  });
});

describe('NodeController.bulkUpdate', () => {
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';

  it('forwards only the provided numeric fields and the appended effect', async () => {
    NodeModel.bulkUpdate.mockResolvedValue([{ id: A }, { id: B }]);
    const req = { body: { ids: [A, B, A], set: { cost: 3, luck_max_bonus: 2 }, append_effect: 'Новий ефект' } };
    const res = mockRes();
    await NodeController.bulkUpdate(req, res);
    expect(NodeModel.bulkUpdate).toHaveBeenCalledWith([A, B], {
      cost: 3, luck_max_bonus: 2, appendEffect: 'Новий ефект',
    });
    expect(res.json).toHaveBeenCalledWith({ nodes: [{ id: A }, { id: B }] });
  });

  it('rejects an empty selection', async () => {
    const res = mockRes();
    await NodeController.bulkUpdate({ body: { ids: [], set: { cost: 1 } } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(NodeModel.bulkUpdate).not.toHaveBeenCalled();
  });

  it('rejects non-uuid ids', async () => {
    const res = mockRes();
    await NodeController.bulkUpdate({ body: { ids: ['x'], set: { cost: 1 } } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('rejects a request with nothing to change', async () => {
    const res = mockRes();
    await NodeController.bulkUpdate({ body: { ids: [A], set: {} } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(NodeModel.bulkUpdate).not.toHaveBeenCalled();
  });

  it('rejects non-integer or negative cost', async () => {
    for (const cost of [-1, 1.5, '3']) {
      const res = mockRes();
      await NodeController.bulkUpdate({ body: { ids: [A], set: { cost } } }, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
    expect(NodeModel.bulkUpdate).not.toHaveBeenCalled();
  });

  it('rejects a blank appended effect', async () => {
    const res = mockRes();
    await NodeController.bulkUpdate({ body: { ids: [A], append_effect: '   ' } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('ignores fields outside the whitelist (title, description, narrative_condition)', async () => {
    NodeModel.bulkUpdate.mockResolvedValue([{ id: A }]);
    const res = mockRes();
    await NodeController.bulkUpdate({
      body: { ids: [A], set: { defense_bonus: 1, title: 'x', description: 'y', narrative_condition: ['z'] } },
    }, res);
    expect(NodeModel.bulkUpdate).toHaveBeenCalledWith([A], { defense_bonus: 1 });
  });
});
