import api from './client';

const BASE = '/api/maps';

// Standalone maps service — independent of campaigns. Access is owner + public
// (created_by / is_public), creation is limited to game_master/admin on the server.
const mapsApi = {
  // Maps the user can see: their own + public (admin: all). Each carries is_owner.
  async list() {
    const { data } = await api.get(`${BASE}/`);
    return data.maps;
  },

  async getMap(id) {
    const { data } = await api.get(`${BASE}/${id}`);
    return data.map;
  },

  async create(payload) {
    const { data } = await api.post(`${BASE}/`, payload);
    return data.map;
  },

  async updateMap(id, payload) {
    const { data } = await api.patch(`${BASE}/${id}`, payload);
    return data.map;
  },

  // Export for AI tools: one JSON with every version of everything the viewer
  // may see + derived spatial facts for the state at `year` on `lensId`.
  async exportMap(id, { year, lensId, aspect } = {}) {
    const params = new URLSearchParams();
    if (year != null) params.set('year', String(year));
    if (lensId) params.set('lens_id', lensId);
    if (aspect) params.set('aspect', String(aspect));
    const qs = params.toString();
    const { data } = await api.get(`${BASE}/${id}/export${qs ? `?${qs}` : ''}`);
    return data;
  },

  async removeMap(id) {
    await api.delete(`${BASE}/${id}`);
  },

  async setMapOwner(id, ownerUsername) {
    const { data } = await api.patch(`${BASE}/${id}/owner`, { owner_username: ownerUsername });
    return data.map;
  },

  // Image layers ("lenses"). Each lens carries a `versions` array
  // ([{ id, year, image_url }], oldest year first, the timeless year=null
  // version last) — its image changes over the years.
  async listLenses(mapId) {
    const { data } = await api.get(`${BASE}/${mapId}/lenses`);
    return data.lenses;
  },

  // payload: { name, image_url, year? } — creates the lens + its first version.
  async addLens(mapId, payload) {
    const { data } = await api.post(`${BASE}/${mapId}/lenses`, payload);
    return data.lens;
  },

  // payload: { name } — rename only.
  async renameLens(mapId, lensId, payload) {
    const { data } = await api.patch(`${BASE}/${mapId}/lenses/${lensId}`, payload);
    return data.lens;
  },

  async removeLens(mapId, lensId) {
    await api.delete(`${BASE}/${mapId}/lenses/${lensId}`);
  },

  // Dated image versions of a lens (the timeline). year is nullable (null =
  // "timeless" fallback image).
  async addLensVersion(mapId, lensId, payload) {
    const { data } = await api.post(`${BASE}/${mapId}/lenses/${lensId}/versions`, payload);
    return data.version;
  },

  async updateLensVersion(mapId, lensId, versionId, payload) {
    const { data } = await api.patch(`${BASE}/${mapId}/lenses/${lensId}/versions/${versionId}`, payload);
    return data.version;
  },

  async removeLensVersion(mapId, lensId, versionId) {
    await api.delete(`${BASE}/${mapId}/lenses/${lensId}/versions/${versionId}`);
  },

  // Pins: a point + a location. Each pin carries its own marker (marker_icon /
  // marker_level), visibility (lens_ids, visible_campaign_ids, start_year /
  // end_year lifetime), its own chronology (`versions`: [{ id, start_year,
  // end_year, marker_icon, marker_level, is_hidden }]) and, joined from the
  // location, location_name / location_types / location_versions (dated
  // name/types overrides). Campaign-scoped visibility is resolved server-side.
  async listPins(mapId) {
    const { data } = await api.get(`${BASE}/${mapId}/pins`);
    return data.pins;
  },

  async addPin(mapId, payload) {
    const { data } = await api.post(`${BASE}/${mapId}/pins`, payload);
    return data.pin;
  },

  // Full replace of the pin's own fields (coords + marker + visibility).
  async updatePin(mapId, pinId, payload) {
    const { data } = await api.patch(`${BASE}/${mapId}/pins/${pinId}`, payload);
    return data.pin;
  },

  async removePin(mapId, pinId) {
    await api.delete(`${BASE}/${mapId}/pins/${pinId}`);
  },

  // payload: { start_year*, end_year?, marker_icon?, marker_level?, is_hidden? }
  async addPinVersion(mapId, pinId, payload) {
    const { data } = await api.post(`${BASE}/${mapId}/pins/${pinId}/versions`, payload);
    return data.version;
  },

  async updatePinVersion(mapId, pinId, versionId, payload) {
    const { data } = await api.patch(`${BASE}/${mapId}/pins/${pinId}/versions/${versionId}`, payload);
    return data.version;
  },

  async removePinVersion(mapId, pinId, versionId) {
    await api.delete(`${BASE}/${mapId}/pins/${pinId}/versions/${versionId}`);
  },

  // Regions placed on a map: style (color, fill_opacity, lens_styles
  // overrides), visibility (lens_ids, visible_campaign_ids, lifetime,
  // show_label), the region's compact versions (region_versions) and the
  // contours per region version (shapes: [{ region_version_id, polygons }]).
  async listMapRegions(mapId) {
    const { data } = await api.get(`${BASE}/${mapId}/regions`);
    return data.regions;
  },

  async addMapRegion(mapId, payload) {
    const { data } = await api.post(`${BASE}/${mapId}/regions`, payload);
    return data.region;
  },

  // Partial update — omitted fields keep their values.
  async updateMapRegion(mapId, mapRegionId, payload) {
    const { data } = await api.patch(`${BASE}/${mapId}/regions/${mapRegionId}`, payload);
    return data.region;
  },

  async removeMapRegion(mapId, mapRegionId) {
    await api.delete(`${BASE}/${mapId}/regions/${mapRegionId}`);
  },

  // polygons: [[[x, y], ...], ...] in normalized 0..1; [] removes the contour.
  async setRegionShape(mapId, mapRegionId, regionVersionId, polygons) {
    const { data } = await api.put(`${BASE}/${mapId}/regions/${mapRegionId}/shapes/${regionVersionId}`, { polygons });
    return data?.shape ?? null;
  },
};

// The two lore record kinds (locations, regions) share one API shape.
function recordApi(path, key) {
  const many = `${key}s`;
  return {
    // The catalog: own + public (admin: all). opts: { scope: 'mine'|'canonical'|'user', search }.
    async list(opts = {}) {
      const params = new URLSearchParams();
      if (opts.scope) params.set('scope', opts.scope);
      if (opts.search) params.set('search', opts.search);
      const qs = params.toString();
      const { data } = await api.get(`${BASE}/${path}${qs ? `?${qs}` : ''}`);
      return data[many];
    },
    // Distinct type keys of the visible catalog (type picker suggestions).
    async types() {
      const { data } = await api.get(`${BASE}/${path}/types`);
      return data.types;
    },
    // Full record incl. versions (gm_note only for owner/admin), parents
    // (regions containing it), maps it is placed on; regions also `members`.
    async get(id) {
      const { data } = await api.get(`${BASE}/${path}/${id}`);
      return data[key];
    },
    // payload: base fields ({ name, types, is_public, is_canonical }) plus the
    // first version's fields flattened — the server splits them.
    async create(payload) {
      const { data } = await api.post(`${BASE}/${path}`, payload);
      return data[key];
    },
    async update(id, payload) {
      const { data } = await api.patch(`${BASE}/${path}/${id}`, payload);
      return data[key];
    },
    async setCanonical(id, isCanonical) {
      const { data } = await api.patch(`${BASE}/${path}/${id}/canonical`, { is_canonical: isCanonical });
      return data[key];
    },
    async remove(id) {
      await api.delete(`${BASE}/${path}/${id}`);
    },
    async setOwner(id, ownerUsername) {
      const { data } = await api.patch(`${BASE}/${path}/${id}/owner`, { owner_username: ownerUsername });
      return data[key];
    },
    async exportAll() {
      const { data } = await api.get(`${BASE}/${path}/export`);
      return data;
    },
    async exportOne(id) {
      const { data } = await api.get(`${BASE}/${path}/export?id=${encodeURIComponent(id)}`);
      return data;
    },
    async importMany(records) {
      const { data } = await api.post(`${BASE}/${path}/import`, records);
      return data;
    },
    async addVersion(id, payload) {
      const { data } = await api.post(`${BASE}/${path}/${id}/versions`, payload);
      return data.version;
    },
    async updateVersion(id, versionId, payload) {
      const { data } = await api.patch(`${BASE}/${path}/${id}/versions/${versionId}`, payload);
      return data.version;
    },
    async removeVersion(id, versionId) {
      await api.delete(`${BASE}/${path}/${id}/versions/${versionId}`);
    },
    // "Related" records: { outgoing: [{ id, target_type, target_id, target, label, note }],
    // incoming: [{ id, source_type, source_id, source, label, note }] }.
    async listRelations(id) {
      const { data } = await api.get(`${BASE}/${path}/${id}/relations`);
      return data;
    },
    async addRelation(id, { targetType, targetId, label, note }) {
      const { data } = await api.post(`${BASE}/${path}/${id}/relations`, {
        target_type: targetType, target_id: targetId, label, note,
      });
      return data.relation;
    },
    async updateRelation(id, relationId, { label, note }) {
      const { data } = await api.patch(`${BASE}/${path}/${id}/relations/${relationId}`, { label, note });
      return data.relation;
    },
    async removeRelation(id, relationId) {
      await api.delete(`${BASE}/${path}/${id}/relations/${relationId}`);
    },
  };
}

export const locationsApi = recordApi('locations', 'location');
export const regionsApi = {
  ...recordApi('regions', 'region'),
  // Nesting: member_type 'location' | 'region'.
  async addMember(regionId, memberType, memberId) {
    const { data } = await api.post(`${BASE}/regions/${regionId}/members`, { member_type: memberType, member_id: memberId });
    return data.membership;
  },
  async removeMember(regionId, membershipId) {
    await api.delete(`${BASE}/regions/${regionId}/members/${membershipId}`);
  },
};

// Legacy names still used around the app (entity links, chronology, board).
Object.assign(mapsApi, {
  listLocations: (opts) => locationsApi.list(opts),
  getLocation: (id) => locationsApi.get(id),
  createLocation: (p) => locationsApi.create(p),
  updateLocation: (id, p) => locationsApi.update(id, p),
  removeLocation: (id) => locationsApi.remove(id),
  setLocationOwner: (id, u) => locationsApi.setOwner(id, u),
  exportLocations: () => locationsApi.exportAll(),
  importLocations: (r) => locationsApi.importMany(r),
  addLocationVersion: (id, p) => locationsApi.addVersion(id, p),
  updateLocationVersion: (id, v, p) => locationsApi.updateVersion(id, v, p),
  removeLocationVersion: (id, v) => locationsApi.removeVersion(id, v),
  listRegions: (opts) => regionsApi.list(opts),
  getRegion: (id) => regionsApi.get(id),
});

export default mapsApi;
