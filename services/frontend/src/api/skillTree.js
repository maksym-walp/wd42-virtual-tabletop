import api from './client';

const skillTreeApi = {
  async getNodes({ archetype } = {}) {
    const params = new URLSearchParams();
    if (archetype) params.set('archetype', archetype);
    const qs = params.toString();
    const { data } = await api.get(`/api/skill-tree/nodes${qs ? `?${qs}` : ''}`);
    return data.nodes;
  },
  async createNode(payload) {
    const { data } = await api.post('/api/skill-tree/nodes', payload);
    return data.node;
  },
  async updateNode(id, payload) {
    const { data } = await api.put(`/api/skill-tree/nodes/${id}`, payload);
    return data.node;
  },
  // Масове редагування: { ids, set: { cost?, luck_max_bonus?, defense_bonus? }, append_effect? }
  async bulkUpdateNodes(payload) {
    const { data } = await api.patch('/api/skill-tree/nodes/bulk', payload);
    return data.nodes;
  },
  async deleteNode(id) {
    await api.delete(`/api/skill-tree/nodes/${id}`);
  },

  async getEdges({ archetype } = {}) {
    const params = new URLSearchParams();
    if (archetype) params.set('archetype', archetype);
    const qs = params.toString();
    const { data } = await api.get(`/api/skill-tree/edges${qs ? `?${qs}` : ''}`);
    return data.edges;
  },
  async createEdge(payload) {
    const { data } = await api.post('/api/skill-tree/edges', payload);
    return data.edge;
  },
  async updateEdge(id, edge_type) {
    const { data } = await api.patch(`/api/skill-tree/edges/${id}`, { edge_type });
    return data.edge;
  },
  async deleteEdge(id) {
    await api.delete(`/api/skill-tree/edges/${id}`);
  },

  // Per-tab view settings, keyed by archetype. Tabs without a stored row are
  // simply absent — callers fall back to DEFAULT_TREE_SETTINGS.
  async getSettings() {
    const { data } = await api.get('/api/skill-tree/settings');
    return Object.fromEntries(data.settings.map((s) => [s.archetype, s]));
  },
  async updateSettings(archetype, patch) {
    const { data } = await api.put(`/api/skill-tree/settings/${archetype}`, patch);
    return data.settings;
  },

  async getProgress() {
    const { data } = await api.get('/api/skill-tree/progress');
    return data.progress;
  },
  async unlock(nodeId) {
    const { data } = await api.post(`/api/skill-tree/progress/${nodeId}`);
    return data.progress;
  },
  async lock(nodeId) {
    await api.delete(`/api/skill-tree/progress/${nodeId}`);
  },

  async importTree(data) {
    await api.post('/api/skill-tree/import', data);
  },
  // Additive import of one node / a node + its branches. `data`:
  // { nodes, edges, archetype, attach_to_node_id? }
  async importNodes(data) {
    const { data: res } = await api.post('/api/skill-tree/import-nodes', data);
    return res;
  },
};

export default skillTreeApi;
