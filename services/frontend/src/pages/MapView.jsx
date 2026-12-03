import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Layers, SlidersHorizontal, Eye, EyeOff, Upload, Trash2, Globe, Lock, Pencil, Check, X as XIcon, MapPin, Plus, Clock, ImageIcon, Ruler, Hexagon, Download, Undo2, Save, Palette, Spline } from 'lucide-react';
import mapsApi from '../api/maps';
import campaignApi from '../api/campaigns';
import mediaApi, { MAX_UPLOAD_BYTES, ACCEPTED_IMAGE_TYPES } from '../api/media';
import {
  datedYears, resolveLensImage, pinVisibleInYear, pinShownInYear, resolvePinTypeKeys,
  mapScale, pathLengthKm, polygonAreaKm2, resolveRegionVersion, resolveRegionStyle, resolveRegionLabel,
} from '../constants/maps';
import useMediaQuery from '../hooks/useMediaQuery';
import MapCanvas from '../components/map/MapCanvas';
import LensSwitcher from '../components/map/LensSwitcher';
import MapControlMenu from '../components/map/MapControlMenu';
import RecordDrawer from '../components/map/RecordDrawer';
import PinForm from '../components/map/PinForm';
import PinEditor from '../components/map/PinEditor';
import AddRegionSheet from '../components/map/AddRegionSheet';
import RegionPlacementEditor from '../components/map/RegionPlacementEditor';
import TimelineSlider from '../components/map/TimelineSlider';
import LensVersionsSheet from '../components/map/LensVersionsSheet';
import MapPreviewSheet from '../components/map/MapPreviewSheet';
import EmptyState from '../components/ui/EmptyState';
import Button from '../components/ui/Button';
import ChangeOwnerControl from '../components/ChangeOwnerControl';
import { inputClass } from '../components/ui/Field';
import { useAuth } from '../context/AuthContext';
import ShareButton from '../components/ShareButton';
import { downloadBlob, downloadJsonFile } from '../utils/downloadJson';
import { renderOverview, loadImage } from '../utils/mapOverviewImage';

export default function MapView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedLocationId = searchParams.get('location');
  const selectedPinId = searchParams.get('pin');
  const selectedRegionId = searchParams.get('region');
  // Opened from a campaign: no timeline slider — the view is pinned to the
  // campaign's in-fiction year (resolved to the closest lens version).
  const campaignId = searchParams.get('campaign_id');

  const [map, setMap] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);

  const [lenses, setLenses] = useState([]);
  const [activeLensId, setActiveLensId] = useState(null);
  const [pins, setPins] = useState([]);
  const [regions, setRegions] = useState([]); // region placements on this map
  const [hiddenTypes, setHiddenTypes] = useState(() => new Set());
  const [hiddenRegionTypes, setHiddenRegionTypes] = useState(() => new Set());

  // Timeline. `year` drives the slider (standalone view); `campaignYear` is the
  // fixed year when opened from a campaign.
  const [year, setYear] = useState(null);
  const [campaignYear, setCampaignYear] = useState(null);
  const [versionsLensId, setVersionsLensId] = useState(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  // Pin authoring (owner only)
  const [placing, setPlacing] = useState(false);
  const [pendingCoords, setPendingCoords] = useState(null);
  const [editingPin, setEditingPin] = useState(null);
  const [myCampaigns, setMyCampaigns] = useState([]);

  // Regions (owner only): add a region to the map, edit its placement
  // (style / visibility), draw its contour for a region version.
  const [addingRegion, setAddingRegion] = useState(false);
  const [editingPlacement, setEditingPlacement] = useState(null);
  // { placementId, versionId, rings: [[{x,y}]] (closed parts), current: [{x,y}] (part being drawn) }
  const [draft, setDraft] = useState(null);
  const [draftSaving, setDraftSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Scale calibration (owner only) — click two reference points on the
  // currently displayed image, then enter the real distance between them.
  const [calibrating, setCalibrating] = useState(false);
  const [calibPoints, setCalibPoints] = useState([]);
  const [calibDims, setCalibDims] = useState(null); // pixel size of the image currently on screen
  const [calibKm, setCalibKm] = useState('');
  const [calibSaving, setCalibSaving] = useState(false);
  const [calibError, setCalibError] = useState('');

  // Ruler (all participants) — ephemeral, local-only polyline/polygon
  // measurement. Never persisted or synced.
  const [measuring, setMeasuring] = useState(false);
  const [rulerPoints, setRulerPoints] = useState([]);
  const [rulerClosed, setRulerClosed] = useState(false);

  const isOwner = Boolean(map?.is_owner);
  // Wide layout: lens switcher goes in the header, timeline is a vertical rail
  // on the left. Narrow: lens switcher + type filter share a row, timeline
  // stays a horizontal bar at the bottom.
  const wide = useMediaQuery('(min-width: 768px)');

  const refreshPins = () => mapsApi.listPins(id).then(setPins).catch(() => {});
  const refreshLenses = () => mapsApi.listLenses(id).then(setLenses).catch(() => {});
  const refreshRegions = () => mapsApi.listMapRegions(id).then(setRegions).catch(() => {});

  // Campaign context: pin the view to the campaign's current in-fiction year.
  useEffect(() => {
    if (!campaignId) { setCampaignYear(null); return; }
    campaignApi.getOne(campaignId)
      .then((c) => setCampaignYear(c?.current_year ?? null))
      .catch(() => setCampaignYear(null));
  }, [campaignId]);

  // The owner's own campaigns (is_gm — not ones they merely play in) power the
  // pin / region "Visible in campaigns" picker.
  useEffect(() => {
    if (!isOwner) return;
    campaignApi.list().then((all) => setMyCampaigns(all.filter((c) => c.is_gm))).catch(() => {});
  }, [isOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pin (if any) for the currently open location on THIS map — lets the
  // drawer offer "remove pin".
  const selectedPin = useMemo(
    () => (selectedLocationId
      ? (pins.find((p) => p.id === selectedPinId && p.location_id === selectedLocationId)
        || pins.find((p) => p.location_id === selectedLocationId))
      : null),
    [pins, selectedLocationId, selectedPinId],
  );
  const selectedPlacement = useMemo(
    () => (selectedRegionId ? regions.find((r) => r.region_id === selectedRegionId) : null),
    [regions, selectedRegionId],
  );

  // One load per map id: fetch the map, then its lenses + pins. Kept off `map`
  // state so later setMap (rename / public toggle) doesn't refetch or reset filters.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setHiddenTypes(new Set());
    setHiddenRegionTypes(new Set());
    setActiveLensId(null);
    setDraft(null);
    mapsApi.getMap(id)
      .then((m) => {
        if (!alive) return null;
        setMap(m);
        return Promise.all([mapsApi.listLenses(id), mapsApi.listPins(id), mapsApi.listMapRegions(id).catch(() => [])]);
      })
      .then((res) => {
        if (!alive || !res) return;
        const [ls, ps, rs] = res;
        setLenses(ls);
        setActiveLensId(ls[0]?.id ?? null);
        setPins(ps);
        setRegions(rs);
      })
      .catch((err) => {
        if (alive) setError(err.response?.status === 403 ? 'У вас немає доступу до цієї мапи' : 'Не вдалось завантажити мапу');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id]);

  const activeLens = useMemo(
    () => lenses.find((l) => l.id === activeLensId) || lenses[0] || null,
    [lenses, activeLensId],
  );

  // Years that have a version image on the active lens, ascending.
  const timelineYears = useMemo(() => datedYears(activeLens?.versions), [activeLens?.versions]);
  const campaignMode = Boolean(campaignId);
  // The slider shows only in the standalone view, and only when the lens spans
  // more than one year.
  const hasTimeline = !campaignMode && timelineYears.length >= 2;

  // When the active lens changes, snap the slider to its latest year.
  useEffect(() => {
    setYear(timelineYears.length ? timelineYears[timelineYears.length - 1] : null);
  }, [activeLens?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The year the map is currently showing: fixed campaign year, slider year, or
  // none (a lens with no timeline).
  const currentYear = campaignMode ? campaignYear : hasTimeline ? year : null;
  const activeImageUrl = useMemo(
    () => resolveLensImage(activeLens?.versions, currentYear),
    [activeLens?.versions, currentYear],
  );
  // Pin year-window filtering only kicks in when a year is actually active.
  const filterYear = (hasTimeline || (campaignMode && campaignYear != null)) ? currentYear : null;

  // Empty lens_ids means "not restricted to specific lenses" (see
  // 61-map-pins-lens-campaign-visibility.sql) — a pin with none set still
  // renders on every lens, only an explicit, non-matching list hides it.
  // A pin also drops out when the active year falls outside its own
  // [start_year, end_year] lifetime, or when the pin's own version in force
  // hides it. The location's versions only change its label/types.
  // filterYear === null disables all year checks.
  const pinsOnActiveLens = useMemo(
    () => pins.filter((p) =>
      (!p.lens_ids?.length || p.lens_ids.includes(activeLens?.id))
      && pinShownInYear(p, filterYear)),
    [pins, activeLens?.id, filterYear],
  );

  // Regions: same lens / lifetime rules, plus the per-lens "hidden" override.
  const regionsOnActiveLens = useMemo(
    () => regions.filter((r) =>
      (!r.lens_ids?.length || r.lens_ids.includes(activeLens?.id))
      && pinVisibleInYear(r, filterYear)
      && !resolveRegionStyle(r, activeLens?.id).hidden),
    [regions, activeLens?.id, filterYear],
  );

  // Types already used on this map (locations + regions, base and every
  // version) — the type picker's suggestions while editing from the map.
  const mapKnownTypes = useMemo(() => {
    const acc = new Set();
    for (const p of pins) {
      (p.location_types || []).forEach((t) => acc.add(t));
      (p.location_versions || []).forEach((v) => (v.types || []).forEach((t) => acc.add(t)));
    }
    for (const r of regions) {
      (r.region_types || []).forEach((t) => acc.add(t));
      (r.region_versions || []).forEach((v) => (v.types || []).forEach((t) => acc.add(t)));
    }
    return [...acc].sort((a, b) => a.localeCompare(b, 'uk'));
  }, [pins, regions]);

  // A location can carry several types (and they can change per version), so
  // each pin lands in every one of its resolved type buckets.
  const typeBuckets = useMemo(() => {
    const acc = new Map();
    for (const p of pinsOnActiveLens) {
      for (const key of resolvePinTypeKeys(p, filterYear)) {
        acc.set(key, (acc.get(key) || 0) + 1);
      }
    }
    return [...acc.entries()].map(([key, count]) => ({ key, count }));
  }, [pinsOnActiveLens, filterYear]);

  // Shown unless every one of the pin's types is hidden.
  const visiblePins = useMemo(
    () => pinsOnActiveLens.filter((p) =>
      resolvePinTypeKeys(p, filterYear).some((k) => !hiddenTypes.has(k))),
    [pinsOnActiveLens, hiddenTypes, filterYear],
  );

  const toggleType = (key) => setHiddenTypes((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const regionTypeBuckets = useMemo(() => {
    const acc = new Map();
    for (const r of regionsOnActiveLens) {
      for (const key of resolveRegionLabel(r, filterYear).typeKeys) acc.set(key, (acc.get(key) || 0) + 1);
    }
    return [...acc.entries()].map(([key, count]) => ({ key, count }));
  }, [regionsOnActiveLens, filterYear]);

  const visibleRegions = useMemo(
    () => regionsOnActiveLens.filter((r) =>
      (!draft || r.id !== draft.placementId)
      && resolveRegionLabel(r, filterYear).typeKeys.some((k) => !hiddenRegionTypes.has(k))),
    [regionsOnActiveLens, hiddenRegionTypes, filterYear, draft],
  );

  const toggleRegionType = (key) => setHiddenRegionTypes((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const selectLocation = (locationId, pinId) => setSearchParams(
    locationId ? { location: locationId, ...(pinId ? { pin: pinId } : {}) } : {},
    { replace: false },
  );
  const selectRegion = (placement) => setSearchParams(placement ? { region: placement.region_id } : {}, { replace: false });

  const saveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === map.name) { setEditingName(false); return; }
    try {
      const updated = await mapsApi.updateMap(id, { name: trimmed });
      setMap(updated);
      setEditingName(false);
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при перейменуванні');
    }
  };

  const togglePublic = async () => {
    try {
      const updated = await mapsApi.updateMap(id, { is_public: !map.is_public });
      setMap(updated);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось змінити видимість');
    }
  };

  const handleSetOwner = async (ownerUsername) => {
    setMap(await mapsApi.setMapOwner(id, ownerUsername));
  };

  const handleDelete = async () => {
    if (!confirm(`Видалити мапу «${map.name}»? Шари та мітки буде видалено. Це незворотно.`)) return;
    try {
      await mapsApi.removeMap(id);
      navigate('/maps');
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка при видаленні мапи');
    }
  };

  const handleUploadLens = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setError('Файл завеликий — максимум 25 МБ'); return; }

    const name = (prompt('Назва шару (напр. Політична, Географічна):', `Шар ${lenses.length + 1}`) || '').trim();
    if (!name) return;

    // Optional year for the first version — blank means a "timeless" image.
    const yearRaw = (prompt('Рік цього зображення (необовʼязково — залиште порожнім):', '') || '').trim();
    let firstYear;
    if (yearRaw !== '') {
      firstYear = Number(yearRaw);
      if (!Number.isInteger(firstYear)) { setError('Рік має бути цілим числом'); return; }
    }

    setError('');
    setUploading(true);
    try {
      const image_url = await mediaApi.upload(file, { entityType: 'map-lenses', entityId: id });
      const lens = await mapsApi.addLens(id, { name, image_url, year: firstYear });
      setLenses((prev) => [...prev, lens]);
      setActiveLensId(lens.id);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось завантажити шар');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveLens = async (lensId) => {
    if (!confirm('Видалити цей шар?')) return;
    const previous = lenses;
    setLenses((prev) => prev.filter((l) => l.id !== lensId));
    if (activeLensId === lensId) setActiveLensId(null);
    try {
      await mapsApi.removeLens(id, lensId);
    } catch {
      setLenses(previous);
      setError('Не вдалось видалити шар');
    }
  };

  // Export for AI tools: map.json (every version of everything the viewer may
  // see + derived spatial facts for the state shown now) and a downsized
  // overview image of that state with a labelled grid and numbered pins. The
  // image is drawn in the browser from the JSON, so the two always match. If
  // the image can't be built (huge layer, CORS), the JSON is still downloaded.
  const handleExportForAi = async () => {
    setExporting(true);
    setError('');
    try {
      let image = null;
      try {
        image = activeImageUrl ? await loadImage(activeImageUrl) : null;
      } catch { /* JSON-only fallback below */ }
      const aspect = image ? image.naturalWidth / image.naturalHeight : undefined;
      const data = await mapsApi.exportMap(id, { year: filterYear, lensId: activeLens?.id, aspect });
      const slug = (map.name || 'map').trim().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'map';
      const prefix = `${slug}_${filterYear != null ? filterYear : 'all'}`;
      if (image) {
        try {
          const { blob } = await renderOverview({ image, data });
          data.view.image_file = `${prefix}_overview.jpg`;
          downloadJsonFile(data, `${prefix}_map.json`);
          downloadBlob(blob, data.view.image_file);
          return;
        } catch { /* fall through to JSON only */ }
      }
      downloadJsonFile(data, `${prefix}_map.json`);
      setError('Зображення зібрати не вдалось (завелике або недоступне) — завантажено лише JSON.');
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось зробити експорт');
    } finally {
      setExporting(false);
    }
  };

  // Only one map input mode (place pin / calibrate / ruler / contour) is
  // active at a time — each entry point switches the others off first.
  const startPlacing = () => { setCalibrating(false); setMeasuring(false); setDraft(null); setPlacing(true); };

  const cancelCalibration = () => {
    setCalibrating(false);
    setCalibPoints([]);
    setCalibKm('');
    setCalibError('');
  };
  const startCalibrating = () => {
    setPlacing(false); setMeasuring(false); setDraft(null);
    setCalibPoints([]); setCalibKm(''); setCalibError('');
    setCalibrating(true);
  };
  const handleCalibPick = (pt) => setCalibPoints((prev) => (prev.length < 2 ? [...prev, pt] : prev));
  const calibPixelDistance = useMemo(() => {
    if (calibPoints.length !== 2 || !calibDims) return null;
    const dx = (calibPoints[1].x - calibPoints[0].x) * calibDims.w;
    const dy = (calibPoints[1].y - calibPoints[0].y) * calibDims.h;
    return Math.sqrt(dx * dx + dy * dy);
  }, [calibPoints, calibDims]);
  const submitCalibration = async () => {
    const km = Number(calibKm);
    if (!Number.isFinite(km) || km <= 0) { setCalibError('Вкажіть додатну відстань у км'); return; }
    if (!calibPixelDistance || calibPixelDistance < 5) {
      setCalibError('Точки занадто близько — оберіть точки, що більш віддалені одна від одної');
      return;
    }
    setCalibSaving(true);
    setCalibError('');
    try {
      const updated = await mapsApi.updateMap(id, {
        scale_km_per_pixel: km / calibPixelDistance,
        scale_reference_width: calibDims.w,
        scale_reference_height: calibDims.h,
      });
      setMap(updated);
      cancelCalibration();
    } catch (err) {
      setCalibError(err.response?.data?.message || 'Не вдалось зберегти масштаб');
    } finally {
      setCalibSaving(false);
    }
  };

  const clearRuler = () => { setRulerPoints([]); setRulerClosed(false); };
  const startMeasuring = () => { setPlacing(false); setCalibrating(false); setDraft(null); clearRuler(); setMeasuring(true); };
  const toggleMeasuring = () => { if (measuring) { setMeasuring(false); clearRuler(); } else startMeasuring(); };
  const handleRulerPick = (pt) => setRulerPoints((prev) => [...prev, pt]);
  const handleRulerCloseLoop = () => setRulerClosed(true);

  const scale = useMemo(() => mapScale(map), [map]);
  const rulerTotalKm = useMemo(
    () => (scale && rulerPoints.length >= 2 ? pathLengthKm(rulerPoints, scale, rulerClosed) : 0),
    [scale, rulerPoints, rulerClosed],
  );
  const rulerAreaKm2 = useMemo(
    () => (scale && rulerClosed ? polygonAreaKm2(rulerPoints, scale) : null),
    [scale, rulerPoints, rulerClosed],
  );

  // ---- Region contour drawing (owner) -----------------------------------
  const ringsOf = (placement, versionId) => {
    const shape = (placement.shapes || []).find((sh) => sh.region_version_id === versionId);
    return (shape?.polygons || []).map((ring) => ring.map(([x, y]) => ({ x, y })));
  };
  const startDraft = (placement, versionId) => {
    setPlacing(false); setCalibrating(false); setMeasuring(false); clearRuler();
    const vid = versionId
      || resolveRegionVersion(placement, filterYear)?.id
      || placement.region_versions?.[0]?.id;
    if (!vid) { setError('У регіону немає версій'); return; }
    setDraft({ placementId: placement.id, versionId: vid, rings: ringsOf(placement, vid), current: [] });
    setSearchParams({}, { replace: false });
  };
  const draftPlacement = draft ? regions.find((r) => r.id === draft.placementId) : null;
  const draftPick = (pt) => setDraft((d) => ({ ...d, current: [...d.current, pt] }));
  const draftCloseRing = () => setDraft((d) => (d.current.length >= 3
    ? { ...d, rings: [...d.rings, d.current], current: [] } : d));
  const draftMoveVertex = (ri, pi, pt) => setDraft((d) => ({
    ...d, rings: d.rings.map((r, i) => (i === ri ? r.map((p, j) => (j === pi ? pt : p)) : r)),
  }));
  const draftRemoveVertex = (ri, pi) => setDraft((d) => ({
    ...d, rings: d.rings.map((r, i) => (i === ri && r.length > 3 ? r.filter((_, j) => j !== pi) : r)),
  }));
  const draftUndo = () => setDraft((d) => {
    if (d.current.length) return { ...d, current: d.current.slice(0, -1) };
    if (d.rings.length) return { ...d, rings: d.rings.slice(0, -1), current: d.rings[d.rings.length - 1] };
    return d;
  });
  const draftRemoveLastRing = () => setDraft((d) => (d.current.length
    ? { ...d, current: [] } : { ...d, rings: d.rings.slice(0, -1) }));
  const draftSwitchVersion = (vid) => setDraft((d) => ({
    ...d, versionId: vid, rings: ringsOf(draftPlacement, vid), current: [],
  }));
  const draftAreaKm2 = useMemo(() => {
    if (!draft || !scale) return null;
    const rings = draft.current.length >= 3 ? [...draft.rings, draft.current] : draft.rings;
    if (!rings.length) return null;
    return rings.reduce((sum, r) => sum + polygonAreaKm2(r, scale), 0);
  }, [draft, scale]);
  const saveDraft = async () => {
    if (!draft) return;
    if (draft.current.length > 0 && draft.current.length < 3) {
      setError('Незамкнена частина контуру має менше 3 точок — додайте точки або скасуйте її');
      return;
    }
    const rings = draft.current.length >= 3 ? [...draft.rings, draft.current] : draft.rings;
    setDraftSaving(true);
    try {
      await mapsApi.setRegionShape(id, draft.placementId, draft.versionId, rings.map((r) => r.map((p) => [p.x, p.y])));
      await refreshRegions();
      setDraft(null);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось зберегти контур');
    } finally {
      setDraftSaving(false);
    }
  };

  // Escape cancels whichever map input mode is currently active.
  useEffect(() => {
    if (!placing && !calibrating && !measuring && !draft) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (calibrating) cancelCalibration();
      else if (measuring) { setMeasuring(false); clearRuler(); }
      else if (placing) setPlacing(false);
      else if (draft) {
        if (draft.current.length) setDraft((d) => ({ ...d, current: [] }));
        else setDraft(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [placing, calibrating, measuring, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  // Click on the map (in placement mode) → open the pin form at those coords.
  const handleMapClick = (coords) => {
    setPlacing(false);
    setPendingCoords(coords);
  };

  const handlePinSaved = async () => {
    setPendingCoords(null);
    await refreshPins();
  };

  // Shared by both LensSwitcher slots (header tabs on wide, dropdown on narrow).
  const lensSwitcherProps = {
    lenses,
    activeLensId: activeLens?.id ?? null,
    isOwner,
    uploading,
    onSelect: setActiveLensId,
    onManageVersions: setVersionsLensId,
    onRemoveLens: handleRemoveLens,
    onAddLens: () => fileRef.current?.click(),
  };

  // The type-filter toggle lists (locations, then regions) — reused in the
  // wide left rail (wrapped in a card) and the narrow dropdown menu (bare).
  // Each group has "hide all" / "show all" so a single type can be isolated
  // without clicking through every other one.
  const filterGroup = (title, Icon, buckets, hidden, setHidden, toggle) => {
    if (!buckets.length) return null;
    const allHidden = buckets.every(({ key }) => hidden.has(key));
    const noneHidden = buckets.every(({ key }) => !hidden.has(key));
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-dim">
          <Icon size={13} />
          <span className="flex-1">{title}</span>
          <button
            type="button"
            onClick={() => setHidden(new Set(buckets.map((b) => b.key)))}
            disabled={allHidden}
            title="Сховати всі"
            aria-label={`Сховати всі: ${title}`}
            className="rounded p-1 hover:bg-surface-hover hover:text-text disabled:opacity-30"
          >
            <EyeOff size={13} />
          </button>
          <button
            type="button"
            onClick={() => setHidden(new Set())}
            disabled={noneHidden}
            title="Показати всі"
            aria-label={`Показати всі: ${title}`}
            className="rounded p-1 hover:bg-surface-hover hover:text-text disabled:opacity-30"
          >
            <Eye size={13} />
          </button>
        </div>
        {buckets.map(({ key, count }) => {
          const on = !hidden.has(key);
          return (
            <button key={key} onClick={() => toggle(key)} aria-pressed={on}
              className={`flex items-center gap-2 rounded-md px-2 py-1 text-xs transition-colors hover:bg-surface-hover ${on ? 'text-text' : 'text-text-dim line-through'}`}>
              {on ? <Eye size={13} /> : <EyeOff size={13} />}
              <span className="flex-1 text-left">{key === 'other' ? 'Без типу' : key}</span>
              <span className="tabular-nums text-text-dim">{count}</span>
            </button>
          );
        })}
      </div>
    );
  };
  const hasFilters = typeBuckets.length > 0 || regionTypeBuckets.length > 0;
  const typeFilterList = (
    <div className="flex flex-col gap-3">
      {filterGroup('Типи локацій', MapPin, typeBuckets, hiddenTypes, setHiddenTypes, toggleType)}
      {filterGroup('Регіони', Hexagon, regionTypeBuckets, hiddenRegionTypes, setHiddenRegionTypes, toggleRegionType)}
    </div>
  );
  const typeFilterPanel = hasFilters ? (
    <div className="pointer-events-auto rounded-lg border border-border bg-surface/95 p-2 shadow-lg backdrop-blur">
      {typeFilterList}
    </div>
  ) : null;

  // Map-side actions in the record drawer (map owner only).
  const pinActions = isOwner && selectedPin ? (
    <Button variant="ghost" size="sm" onClick={() => setEditingPin(selectedPin)}>
      <MapPin size={14} /> Редагувати мітку
    </Button>
  ) : null;
  const regionActions = isOwner && selectedPlacement ? (
    <>
      <Button variant="ghost" size="sm" onClick={() => setEditingPlacement(selectedPlacement)}>
        <Palette size={14} /> Стиль і видимість
      </Button>
      <Button variant="ghost" size="sm" onClick={() => startDraft(selectedPlacement)}>
        <Spline size={14} /> Контур
      </Button>
    </>
  ) : null;

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження…</div>;
  if (error && !map) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="mb-4 text-danger">{error}</p>
        <Link to="/maps" className="text-sm text-accent">← До списку мап</Link>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header — single row: back · title · (spacer) · public · delete */}
      <div className="shrink-0 border-b border-border px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Link to="/maps" className="inline-flex items-center gap-1 text-sm text-accent">
            <ArrowLeft size={15} /> Мапи
          </Link>
          <div className="flex items-center gap-2">
            {editingName ? (
              <>
                <input
                  autoFocus
                  className={`${inputClass} font-display text-lg`}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setEditingName(false); }}
                  maxLength={200}
                />
                <button onClick={saveName} aria-label="Зберегти" className="p-1.5 text-sage"><Check size={18} /></button>
                <button onClick={() => setEditingName(false)} aria-label="Скасувати" className="p-1.5 text-text-dim"><XIcon size={18} /></button>
              </>
            ) : (
              <>
                <h1 className="m-0 font-display text-xl font-bold text-text">{map.name}</h1>
                <ShareButton />
                {isOwner && (
                  <button onClick={() => { setNameDraft(map.name); setEditingName(true); }} aria-label="Перейменувати" className="p-1 text-text-dim hover:text-accent">
                    <Pencil size={15} />
                  </button>
                )}
              </>
            )}
          </div>
          {/* Wide screens: the lenses live here in the header as a tab strip
              that stretches across the free space. */}
          {wide && activeLens && (
            <div className="min-w-0 flex-1">
              <LensSwitcher {...lensSwitcherProps} variant="tabs" />
            </div>
          )}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {activeLens && !measuring && (
              <button
                onClick={toggleMeasuring}
                disabled={!scale}
                title={scale ? 'Рулетка: вимірювання відстані й площі' : 'Власник ще не встановив масштаб мапи'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Ruler size={13} /> Рулетка
              </button>
            )}
            {activeLens && (
              <button
                onClick={handleExportForAi}
                disabled={exporting}
                title="JSON з усіма даними мапи + зменшене зображення з сіткою — для роботи з ШІ"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-hover disabled:opacity-50"
              >
                <Download size={13} /> {exporting ? 'Експорт…' : 'Експорт для ШІ'}
              </button>
            )}
            {isOwner && activeLens && !placing && (
              <Button size="sm" onClick={startPlacing}>
                <Plus size={15} /> Додати мітку
              </Button>
            )}
            {isOwner && activeLens && !draft && (
              <Button size="sm" variant="ghost" onClick={() => setAddingRegion(true)}>
                <Hexagon size={15} /> Додати регіон
              </Button>
            )}
            {isOwner && activeLens && !calibrating && (
              <button
                onClick={startCalibrating}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-hover"
                title="Визначити масштаб мапи для рулетки"
              >
                <Ruler size={13} /> {map.scale_km_per_pixel ? 'Масштаб' : 'Встановити масштаб'}
              </button>
            )}
            {isOwner ? (
              <button
                onClick={togglePublic}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-hover"
                title="Перемкнути видимість"
              >
                {map.is_public ? <Globe size={13} /> : <Lock size={13} />}
                {map.is_public ? 'Публічна' : 'Приватна'}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-text-dim">
                {map.is_public ? <Globe size={13} /> : <Lock size={13} />}
                {map.is_public ? 'Публічна' : 'Приватна'}
              </span>
            )}
            {isOwner && (
              <button
                onClick={() => setPreviewOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-text-muted hover:bg-surface-hover"
                title="Зображення для картки мапи в каталозі"
              >
                <ImageIcon size={13} /> Прев'ю
              </button>
            )}
            {isOwner && (
              <Button variant="danger" size="sm" onClick={handleDelete}>
                <Trash2 size={14} /> Видалити
              </Button>
            )}
          </div>
        </div>
        {isAdmin && (
          <div className="mt-2 flex justify-end">
            <ChangeOwnerControl onSubmit={handleSetOwner} />
          </div>
        )}
        {error && map && <p className="mt-2 text-sm text-danger">{error}</p>}
      </div>

      {/* Map area */}
      <div className={`relative isolate flex-1 min-h-0 ${placing || calibrating || draft || (measuring && !rulerClosed) ? 'map-placing' : ''}`}>
        {!activeLens ? (
          <div className="grid h-full place-items-center p-6">
            <EmptyState icon="🖼" title="У цієї мапи немає шарів-зображень"
              action={isOwner ? (
                <Button size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  <Upload size={14} /> {uploading ? 'Завантаження…' : 'Додати шар'}
                </Button>
              ) : null}>
              {isOwner ? 'Завантажте зображення мапи як перший шар.' : 'Власник ще не додав зображення мапи.'}
            </EmptyState>
          </div>
        ) : (
          <>
            <MapCanvas
              key={id}
              imageUrl={activeImageUrl}
              pins={visiblePins}
              year={filterYear}
              focusLocationId={selectedLocationId}
              onSelect={selectLocation}
              regions={visibleRegions}
              activeLensId={activeLens?.id}
              selectedRegionId={selectedPlacement?.id}
              onSelectRegion={selectRegion}
              draft={draft}
              draftColor={draftPlacement ? resolveRegionStyle(draftPlacement, activeLens?.id).color : undefined}
              onDraftPick={draftPick}
              onDraftCloseRing={draftCloseRing}
              onDraftMoveVertex={draftMoveVertex}
              onDraftRemoveVertex={draftRemoveVertex}
              placing={placing}
              onMapClick={isOwner ? handleMapClick : undefined}
              calibrating={calibrating}
              calibPoints={calibPoints}
              onCalibPick={isOwner ? handleCalibPick : undefined}
              measuring={measuring}
              rulerPoints={rulerPoints}
              rulerClosed={rulerClosed}
              onRulerPick={handleRulerPick}
              onRulerCloseLoop={handleRulerCloseLoop}
              onDimsChange={setCalibDims}
            />

            {/* Placement hint — floating, centred at the top */}
            {isOwner && placing && (
              <div className="pointer-events-auto absolute left-1/2 top-3 z-[1000] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-gold/60 bg-surface/95 px-3 py-2 text-sm text-text shadow-lg backdrop-blur">
                <MapPin size={15} className="text-gold" />
                Клікніть на мапі…
                <button onClick={() => setPlacing(false)} className="ml-1 text-text-dim hover:text-danger" aria-label="Скасувати">
                  <XIcon size={15} />
                </button>
              </div>
            )}

            {/* Calibration hint — floating, centred at the top */}
            {isOwner && calibrating && (
              <div className="pointer-events-auto absolute left-1/2 top-3 z-[1000] flex -translate-x-1/2 flex-col items-center gap-2 rounded-lg border border-gold/60 bg-surface/95 px-3 py-2 text-sm text-text shadow-lg backdrop-blur">
                {calibPoints.length < 2 ? (
                  <div className="flex items-center gap-2">
                    <Ruler size={15} className="text-gold" />
                    {calibPoints.length === 0 ? 'Клікніть першу точку еталонного відрізка…' : 'Клікніть другу точку…'}
                    <button onClick={cancelCalibration} className="ml-1 text-text-dim hover:text-danger" aria-label="Скасувати">
                      <XIcon size={15} />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="text-xs text-text-dim">
                      Відстань на зображенні: {calibPixelDistance != null ? Math.round(calibPixelDistance) : '?'} px
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        autoFocus
                        type="number"
                        min="0"
                        step="any"
                        placeholder="Реальна відстань, км"
                        value={calibKm}
                        onChange={(e) => setCalibKm(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') submitCalibration(); }}
                        className={`${inputClass} w-40`}
                      />
                      <Button size="sm" onClick={submitCalibration} disabled={calibSaving}>
                        {calibSaving ? 'Збереження…' : 'Калібрувати'}
                      </Button>
                      <button onClick={cancelCalibration} className="text-text-dim hover:text-danger" aria-label="Скасувати">
                        <XIcon size={15} />
                      </button>
                    </div>
                    {calibError && <p className="text-xs text-danger">{calibError}</p>}
                  </div>
                )}
              </div>
            )}

            {/* Ruler readout — floating, centred at the top. Local/ephemeral only. */}
            {measuring && (
              <div className="pointer-events-auto absolute left-1/2 top-3 z-[1000] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-gold/60 bg-surface/95 px-3 py-2 text-sm text-text shadow-lg backdrop-blur">
                <Ruler size={15} className="text-gold" />
                {rulerPoints.length === 0 ? (
                  <span className="text-text-dim">Клікніть на мапі, щоб почати вимірювання…</span>
                ) : (
                  <span className="tabular-nums">
                    {rulerTotalKm.toFixed(2)} км{rulerClosed ? ' (периметр)' : ''}
                    {rulerAreaKm2 != null && <> · площа {rulerAreaKm2.toFixed(2)} км²</>}
                  </span>
                )}
                {rulerPoints.length > 0 && (
                  <button onClick={clearRuler} className="text-text-dim hover:text-danger" title="Очистити вимірювання">
                    <XIcon size={15} />
                  </button>
                )}
                <button onClick={toggleMeasuring} className="text-xs font-semibold text-accent hover:underline">
                  Готово
                </button>
              </div>
            )}

            {/* Contour drawing toolbar — floating, centred at the top. */}
            {draft && draftPlacement && (
              <div className="pointer-events-auto absolute left-1/2 top-3 z-[1000] flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-col gap-2 rounded-lg border border-gold/60 bg-surface/95 px-3 py-2 text-sm text-text shadow-lg backdrop-blur">
                <div className="flex flex-wrap items-center gap-2">
                  <Spline size={15} className="text-gold" />
                  <span className="font-semibold">{draftPlacement.region_name}</span>
                  <select
                    className={`${inputClass} w-auto py-1 text-xs`}
                    value={draft.versionId}
                    onChange={(e) => draftSwitchVersion(e.target.value)}
                    aria-label="Версія регіону"
                  >
                    {(draftPlacement.region_versions || []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.start_year == null ? 'Базова версія' : `Від ${v.start_year} р.${v.end_year != null ? ` до ${v.end_year}` : ''}`}
                        {v.name ? ` — ${v.name}` : ''}
                        {(draftPlacement.shapes || []).some((sh) => sh.region_version_id === v.id) ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-xs text-text-dim">
                  {draft.current.length === 0
                    ? 'Клікайте точки на мапі; клік по першій точці замикає частину. Вершини можна перетягувати, правий клік — видалити.'
                    : `Точок у частині: ${draft.current.length}${draft.current.length >= 3 ? ' — клікніть першу точку, щоб замкнути' : ''}`}
                  {' · '}частин: {draft.rings.length}
                  {draftAreaKm2 != null && <> · площа {draftAreaKm2.toFixed(2)} км²</>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={draftUndo} disabled={!draft.current.length && !draft.rings.length}>
                    <Undo2 size={14} /> Крок назад
                  </Button>
                  <Button size="sm" variant="ghost" onClick={draftRemoveLastRing} disabled={!draft.current.length && !draft.rings.length}>
                    <Trash2 size={14} /> Прибрати частину
                  </Button>
                  <Button size="sm" onClick={saveDraft} disabled={draftSaving}>
                    <Save size={14} /> {draftSaving ? 'Збереження…' : 'Зберегти контур'}
                  </Button>
                  <button onClick={() => setDraft(null)} className="text-xs font-semibold text-text-dim hover:text-danger">
                    Скасувати
                  </button>
                </div>
              </div>
            )}

            {/* Narrow: two dropdown buttons instead of the full panels. */}
            {!wide && (activeLens || hasFilters) && (
              <div className="pointer-events-none absolute inset-x-2 top-2 z-[1000] flex justify-end gap-2">
                {activeLens && (
                  <MapControlMenu icon={Layers} label="Шари">
                    <LensSwitcher {...lensSwitcherProps} variant="menu" />
                  </MapControlMenu>
                )}
                {hasFilters && (
                  <MapControlMenu icon={SlidersHorizontal} label="Типи">
                    {typeFilterList}
                  </MapControlMenu>
                )}
              </div>
            )}

            {/* Wide: a left rail — vertical timeline over the type filter. */}
            {wide && (hasTimeline || hasFilters) && (
              <div className="no-scrollbar pointer-events-auto absolute left-3 top-1/2 z-[1000] flex max-h-[calc(100%-1.5rem)] -translate-y-1/2 flex-col gap-2 overflow-y-auto">
                {hasTimeline && (
                  <TimelineSlider
                    min={timelineYears[0]}
                    max={timelineYears[timelineYears.length - 1]}
                    value={year}
                    ticks={timelineYears}
                    onChange={setYear}
                    orientation="vertical"
                  />
                )}
                {typeFilterPanel}
              </div>
            )}

            {/* Narrow: horizontal timeline pinned to the bottom. */}
            {!wide && hasTimeline && (
              <TimelineSlider
                min={timelineYears[0]}
                max={timelineYears[timelineYears.length - 1]}
                value={year}
                ticks={timelineYears}
                onChange={setYear}
                orientation="horizontal"
              />
            )}

            {campaignMode && campaignYear != null && (
              <div className="pointer-events-none absolute bottom-4 left-1/2 z-[1000] -translate-x-1/2 rounded-lg border border-border bg-surface/95 px-3 py-1.5 text-xs font-semibold text-text-dim shadow-lg backdrop-blur">
                <span className="flex items-center gap-1.5"><Clock size={12} /> Рік кампанії: <span className="tabular-nums text-gold">{campaignYear}</span></span>
              </div>
            )}
          </>
        )}
      </div>

      {previewOpen && (
        <MapPreviewSheet map={map} onSaved={setMap} onClose={() => setPreviewOpen(false)} />
      )}

      {versionsLensId && (
        <LensVersionsSheet
          mapId={id}
          lens={lenses.find((l) => l.id === versionsLensId) || { id: versionsLensId, name: '', versions: [] }}
          onChanged={refreshLenses}
          onClose={() => setVersionsLensId(null)}
        />
      )}

      {selectedLocationId && !selectedRegionId && (
        <RecordDrawer
          kind="location"
          recordId={selectedLocationId}
          year={filterYear}
          knownTypes={mapKnownTypes}
          mapActions={pinActions}
          onRecordUpdated={refreshPins}
          onClose={() => selectLocation(null)}
        />
      )}

      {selectedRegionId && (
        <RecordDrawer
          kind="region"
          recordId={selectedRegionId}
          year={filterYear}
          knownTypes={mapKnownTypes}
          mapActions={regionActions}
          onRecordUpdated={refreshRegions}
          onClose={() => selectRegion(null)}
        />
      )}

      {pendingCoords && (
        <PinForm
          mapId={id}
          coords={pendingCoords}
          lenses={lenses}
          campaigns={myCampaigns}
          activeLensId={activeLens?.id}
          knownTypes={mapKnownTypes}
          onSaved={handlePinSaved}
          onClose={() => setPendingCoords(null)}
        />
      )}

      {editingPin && (
        <PinEditor
          mapId={id}
          pin={editingPin}
          lenses={lenses}
          campaigns={myCampaigns}
          onClose={() => setEditingPin(null)}
          onSaved={async () => {
            const pinId = editingPin.id;
            setEditingPin(null);
            const fresh = await mapsApi.listPins(id).catch(() => null);
            if (fresh) {
              setPins(fresh);
              // The pin was removed from the map — close its drawer.
              if (!fresh.some((p) => p.id === pinId)) selectLocation(null);
            }
          }}
        />
      )}

      {addingRegion && (
        <AddRegionSheet
          mapId={id}
          excludeRegionIds={regions.map((r) => r.region_id)}
          knownTypes={mapKnownTypes}
          onClose={() => setAddingRegion(false)}
          onPlaced={async (placement) => {
            setAddingRegion(false);
            const fresh = await mapsApi.listMapRegions(id).catch(() => null);
            if (fresh) setRegions(fresh);
            const p = (fresh || []).find((r) => r.id === placement.id) || placement;
            startDraft(p);
          }}
        />
      )}

      {editingPlacement && (
        <RegionPlacementEditor
          mapId={id}
          placement={editingPlacement}
          lenses={lenses}
          campaigns={myCampaigns}
          onClose={() => setEditingPlacement(null)}
          onSaved={async (removed) => {
            setEditingPlacement(null);
            if (removed) selectRegion(null);
            await refreshRegions();
          }}
        />
      )}

      <input ref={fileRef} type="file" accept={ACCEPTED_IMAGE_TYPES} className="hidden" onChange={handleUploadLens} />
    </div>
  );
}
