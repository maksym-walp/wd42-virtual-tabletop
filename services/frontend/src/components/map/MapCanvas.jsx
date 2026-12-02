import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, ImageOverlay, Marker, Polyline, Polygon, CircleMarker, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  levelThreshold, isIconUrl, DEFAULT_MARKER_LEVEL, resolvePinMarker,
  resolveRegionShape, resolveRegionStyle, resolveRegionLabel, ringArea, ringCentroid,
} from '../../constants/maps';

// Flat images use L.CRS.Simple: [lat, lng] = [y, x], latitude grows upward.
// Pins are stored normalized (0..1), y measured from the TOP, so we flip y.
function toLatLng(pin, dims) {
  return [dims.h * (1 - pin.y_coordinate), dims.w * pin.x_coordinate];
}

// Same conversion for a plain { x, y } normalized point (ruler/calibration
// picks), rather than a pin row.
function normToLatLng(pt, dims) {
  return [dims.h * (1 - pt.y), dims.w * pt.x];
}

// The marker icon is either an uploaded image URL or an emoji. Both are
// user-supplied, so escape before injecting into the divIcon HTML. Cached by value.
const ICON_CACHE = new Map();
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function buildIcon(iconValue) {
  const value = iconValue || '📍';
  if (!ICON_CACHE.has(value)) {
    const inner = isIconUrl(value)
      ? `<img src="${esc(value)}" class="walp-pin__img" alt=""/>`
      : `<span class="walp-pin__glyph">${esc(value)}</span>`;
    ICON_CACHE.set(value, L.divIcon({ className: 'walp-pin', html: inner, iconSize: [32, 32], iconAnchor: [16, 30] }));
  }
  return ICON_CACHE.get(value);
}

// Fits the image and pins the zoom scale so the fully-zoomed-out view is the
// map's minimum zoom — the basis for the 0..1 zoom fraction used by levels.
//
// MapContainer's `bounds`/`maxBounds` props only seed the Leaflet map at
// construction — react-leaflet v4 never re-applies them on prop change, so
// switching to a lens with different pixel dimensions left the OLD image's
// maxBounds in effect: the view would re-fit to the new image (fitBounds
// below), but panning stayed clamped to the previous, differently-sized
// rectangle, cropping the new image or blocking scroll into parts of it.
// map.setMaxBounds(bounds) is the one call that actually updates it.
function MapController({ bounds }) {
  const map = useMap();
  useEffect(() => {
    const apply = () => {
      map.invalidateSize();
      map.setMaxBounds(bounds);
      const fit = map.getBoundsZoom(bounds, false);
      map.setMinZoom(fit);
      map.setMaxZoom(fit + 8);
      map.fitBounds(bounds, { animate: false });
    };
    apply();
    // A second pass on the next frame: right after a remount the container may
    // not have its final size yet, so the first getBoundsZoom() can be wrong
    // (over-zoomed). rAF runs it again once layout has settled.
    const raf = requestAnimationFrame(apply);
    map.on('resize', apply);
    return () => { cancelAnimationFrame(raf); map.off('resize', apply); };
  }, [map, bounds]);
  return null;
}

// Visibility is driven by each pin's LEVEL (1..4): level 4 shows at any zoom;
// each lower level needs more of the zoom range. Icon + level are resolved per
// `year` — a location version can override them for a stretch of history.
function PinMarkers({ pins, dims, year, onSelect }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoom: () => setZoom(map.getZoom()), zoomend: () => setZoom(map.getZoom()) });

  const min = map.getMinZoom();
  const range = map.getMaxZoom() - min;
  const frac = range > 0 ? Math.min(1, Math.max(0, (zoom - min) / range)) : 0;

  return pins
    .map((p) => ({ pin: p, marker: resolvePinMarker(p, year) }))
    .filter(({ marker }) => frac >= levelThreshold(marker.level ?? DEFAULT_MARKER_LEVEL))
    .map(({ pin, marker }) => (
      <Marker
        key={pin.id}
        position={toLatLng(pin, dims)}
        icon={buildIcon(marker.icon)}
        title={marker.name || undefined}
        keyboard
        eventHandlers={{ click: () => onSelect(pin.location_id, pin.id) }}
      />
    ));
}

// Centers on a pin when the selected location changes (click or deep-link), and
// zooms in enough to reveal that marker's level. Guarded to fly once per id.
function FocusController({ focusLocationId, pins, dims, year }) {
  const map = useMap();
  const flownFor = useRef(null);
  useEffect(() => {
    if (!focusLocationId) { flownFor.current = null; return; }
    if (flownFor.current === focusLocationId) return;
    const pin = pins.find((p) => p.location_id === focusLocationId);
    if (!pin) return; // pins not loaded yet — re-runs when `pins` changes
    flownFor.current = focusLocationId;
    const min = map.getMinZoom();
    const range = map.getMaxZoom() - min;
    const level = resolvePinMarker(pin, year).level ?? DEFAULT_MARKER_LEVEL;
    const revealZoom = min + (levelThreshold(level) + 0.05) * range;
    map.flyTo(toLatLng(pin, dims), Math.max(map.getZoom(), revealZoom), { duration: 0.6 });
  }, [focusLocationId, pins, dims, year, map]);
  return null;
}

// In placement mode, a map click becomes normalized (0..1) coordinates.
function ClickToPlace({ enabled, dims, onPick }) {
  useMapEvents({
    click(e) {
      if (!enabled) return;
      const x = Math.min(1, Math.max(0, e.latlng.lng / dims.w));
      const y = Math.min(1, Math.max(0, 1 - e.latlng.lat / dims.h));
      onPick({ x, y });
    },
  });
  return null;
}

// Screen-pixel (not world) radius within which a ruler click on the first
// point closes the shape — fixed regardless of zoom, the usual UX for this.
const RULER_CLOSE_SNAP_PX = 14;

// Ruler click capture: accumulates normalized points. Once there are at
// least 3, a click landing within the snap radius of the FIRST point closes
// the shape instead of appending a new one.
function RulerClickCapture({ enabled, dims, points, onPick, onCloseLoop }) {
  const map = useMap();
  useMapEvents({
    click(e) {
      if (!enabled) return;
      if (points.length >= 3) {
        const firstScreen = map.latLngToContainerPoint(normToLatLng(points[0], dims));
        const clickScreen = map.latLngToContainerPoint(e.latlng);
        if (firstScreen.distanceTo(clickScreen) <= RULER_CLOSE_SNAP_PX) {
          onCloseLoop();
          return;
        }
      }
      const x = Math.min(1, Math.max(0, e.latlng.lng / dims.w));
      const y = Math.min(1, Math.max(0, 1 - e.latlng.lat / dims.h));
      onPick({ x, y });
    },
  });
  return null;
}

// Renders the in-progress/finished ruler path: a polyline while open, a
// polygon once the user has explicitly closed it, plus a dot per point.
function RulerPath({ points, closed, dims }) {
  if (!points.length) return null;
  const latlngs = points.map((p) => normToLatLng(p, dims));
  return (
    <>
      {closed
        ? <Polygon positions={latlngs} pathOptions={{ color: '#d4af37', weight: 2, fillOpacity: 0.12 }} />
        : <Polyline positions={latlngs} pathOptions={{ color: '#d4af37', weight: 2 }} />}
      {points.map((p, i) => (
        <CircleMarker key={i} center={normToLatLng(p, dims)} radius={4}
          pathOptions={{ color: '#d4af37', fillColor: '#d4af37', fillOpacity: 1 }} />
      ))}
    </>
  );
}

// Regions placed on the map: the contour of the region version in force at
// `year` (resolveRegionShape), styled per active lens (map colour/opacity with
// lens overrides), optional name label at the biggest part's centroid. Not
// interactive while another tool is capturing clicks — a click on a polygon
// would otherwise also select the region.
function RegionPolygons({ regions, dims, year, lensId, interactive, selectedId, onSelect }) {
  return regions.map((placement) => {
    const shape = resolveRegionShape(placement, year);
    if (!shape?.polygons?.length) return null;
    const style = resolveRegionStyle(placement, lensId);
    if (style.hidden) return null;
    const { name } = resolveRegionLabel(placement, year);
    const rings = shape.polygons.map((ring) => ring.map(([x, y]) => normToLatLng({ x, y }, dims)));
    const biggest = shape.polygons.reduce((best, r) => (ringArea(r) > ringArea(best) ? r : best), shape.polygons[0]);
    const [cx, cy] = ringCentroid(biggest);
    const selected = placement.id === selectedId;
    return (
      <Polygon
        key={`${placement.id}-${interactive ? 'i' : 'n'}`}
        positions={rings}
        interactive={interactive}
        bubblingMouseEvents={false}
        pathOptions={{
          color: style.color,
          weight: selected ? 3 : 1.5,
          opacity: 0.9,
          fillColor: style.color,
          fillOpacity: style.opacity,
          dashArray: selected ? '6 4' : undefined,
        }}
        eventHandlers={interactive ? { click: () => onSelect(placement) } : undefined}
      >
        {placement.show_label && name && (
          <Tooltip
            permanent
            direction="center"
            className="walp-region-label"
            position={normToLatLng({ x: cx, y: cy }, dims)}
            interactive={false}
          >
            {name}
          </Tooltip>
        )}
      </Polygon>
    );
  });
}

const VERTEX_ICON = L.divIcon({ className: 'walp-vertex', iconSize: [12, 12], iconAnchor: [6, 6] });

// Region contour editing: finished parts (`rings`, closed) with draggable
// vertices, plus the part being drawn (`current`, open) — clicks append to it
// and a click near its first point (>= 3 points) closes it into a new part.
function RegionDraft({ draft, dims, color, onPick, onCloseRing, onMoveVertex, onRemoveVertex }) {
  const map = useMap();
  useMapEvents({
    click(e) {
      const pts = draft.current;
      if (pts.length >= 3) {
        const firstScreen = map.latLngToContainerPoint(normToLatLng(pts[0], dims));
        if (firstScreen.distanceTo(map.latLngToContainerPoint(e.latlng)) <= RULER_CLOSE_SNAP_PX) {
          onCloseRing();
          return;
        }
      }
      const x = Math.min(1, Math.max(0, e.latlng.lng / dims.w));
      const y = Math.min(1, Math.max(0, 1 - e.latlng.lat / dims.h));
      onPick({ x, y });
    },
  });
  const toLL = (p) => normToLatLng(p, dims);
  return (
    <>
      {draft.rings.map((ring, ri) => (
        <Polygon
          key={`ring-${ri}`}
          positions={ring.map(toLL)}
          interactive={false}
          pathOptions={{ color, weight: 2, fillColor: color, fillOpacity: 0.2 }}
        />
      ))}
      {draft.rings.map((ring, ri) => ring.map((p, pi) => (
        <Marker
          key={`v-${ri}-${pi}`}
          position={toLL(p)}
          icon={VERTEX_ICON}
          draggable
          eventHandlers={{
            dragend: (e) => {
              const ll = e.target.getLatLng();
              onMoveVertex(ri, pi, {
                x: Math.min(1, Math.max(0, ll.lng / dims.w)),
                y: Math.min(1, Math.max(0, 1 - ll.lat / dims.h)),
              });
            },
            contextmenu: () => onRemoveVertex(ri, pi),
          }}
        />
      )))}
      {draft.current.length > 0 && (
        <>
          <Polyline positions={draft.current.map(toLL)} pathOptions={{ color, weight: 2, dashArray: '4 4' }} />
          {draft.current.map((p, i) => (
            <CircleMarker
              key={`c-${i}`}
              center={toLL(p)}
              radius={i === 0 ? 6 : 4}
              interactive={false}
              pathOptions={{ color, fillColor: color, fillOpacity: 1 }}
            />
          ))}
        </>
      )}
    </>
  );
}

export default function MapCanvas({
  imageUrl, pins, year = null, focusLocationId, onSelect, placing = false, onMapClick,
  calibrating = false, calibPoints = [], onCalibPick,
  measuring = false, rulerPoints = [], rulerClosed = false, onRulerPick, onRulerCloseLoop,
  onDimsChange,
  regions = [], activeLensId = null, selectedRegionId = null, onSelectRegion,
  draft = null, draftColor = '#d4af37', onDraftPick, onDraftCloseRing, onDraftMoveVertex, onDraftRemoveVertex,
}) {
  // url + pixel size are committed together, on load — never a render where the
  // overlay URL and the bounds belong to different images (that mismatch was
  // what left a freshly-scrubbed timeline image drawn inside the previous
  // image's rectangle: over-zoomed and impossible to pan).
  const [img, setImg] = useState(null); // { url, w, h }
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!imageUrl) return undefined;
    let alive = true;
    setImgError(false);
    const probe = new Image();
    probe.onload = () => { if (alive) setImg({ url: imageUrl, w: probe.naturalWidth || 1000, h: probe.naturalHeight || 1000 }); };
    probe.onerror = () => { if (alive) setImgError(true); };
    probe.src = imageUrl;
    return () => { alive = false; };
  }, [imageUrl]);

  // Bounds change only when the pixel size does — so scrubbing between
  // same-size timeline versions keeps the current pan/zoom instead of
  // re-fitting on every drag step.
  const bounds = useMemo(() => (img ? [[0, 0], [img.h, img.w]] : null), [img?.w, img?.h]);

  // Lets the owner's scale calibration record the pixel size of whichever
  // image is on screen when they pick the reference points.
  useEffect(() => {
    if (img && onDimsChange) onDimsChange({ w: img.w, h: img.h });
  }, [img?.w, img?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  if (imgError) {
    return <div className="grid h-full place-items-center px-6 text-center text-sm text-danger">Не вдалось завантажити зображення мапи</div>;
  }
  if (!img || !bounds) {
    return <div className="grid h-full place-items-center text-sm text-text-dim">Завантаження мапи…</div>;
  }

  return (
    <MapContainer
      // Remount on a pixel-size change: react-leaflet v4 reads bounds / maxBounds
      // / min-max zoom only at construction, and re-applying them by hand after a
      // big size jump (e.g. a 1024px timeline version to a 12288px one) left the
      // map fitted for the old image — over-zoomed, unpannable. A fresh mount
      // seeds Leaflet with the right bounds; same-size scrubbing keeps the key
      // stable, so pan/zoom is preserved there.
      key={`${img.w}x${img.h}`}
      crs={L.CRS.Simple}
      bounds={bounds}
      maxBounds={bounds}
      maxBoundsViscosity={1.0}
      minZoom={-8}
      maxZoom={8}
      zoomSnap={0}
      zoomDelta={0.6}
      attributionControl={false}
      className="h-full w-full"
    >
      {/* Keyed by url: react-leaflet v4's ImageOverlay updater doesn't call
          setUrl on prop change, so switching image must remount the overlay. */}
      <ImageOverlay key={img.url} url={img.url} bounds={bounds} />
      <MapController bounds={bounds} />
      <RegionPolygons
        regions={regions}
        dims={img}
        year={year}
        lensId={activeLensId}
        interactive={!placing && !measuring && !calibrating && !draft && !!onSelectRegion}
        selectedId={selectedRegionId}
        onSelect={(p) => onSelectRegion?.(p)}
      />
      <PinMarkers pins={pins} dims={img} year={year} onSelect={onSelect} />
      <FocusController focusLocationId={focusLocationId} pins={pins} dims={img} year={year} />
      {onMapClick && <ClickToPlace enabled={placing} dims={img} onPick={onMapClick} />}
      {onCalibPick && <ClickToPlace enabled={calibrating && calibPoints.length < 2} dims={img} onPick={onCalibPick} />}
      {calibrating && <RulerPath points={calibPoints} closed={false} dims={img} />}
      {onRulerPick && (
        <RulerClickCapture
          enabled={measuring && !rulerClosed}
          dims={img}
          points={rulerPoints}
          onPick={onRulerPick}
          onCloseLoop={onRulerCloseLoop}
        />
      )}
      {measuring && <RulerPath points={rulerPoints} closed={rulerClosed} dims={img} />}
      {draft && (
        <RegionDraft
          draft={draft}
          dims={img}
          color={draftColor}
          onPick={onDraftPick}
          onCloseRing={onDraftCloseRing}
          onMoveVertex={onDraftMoveVertex}
          onRemoveVertex={onDraftRemoveVertex}
        />
      )}
    </MapContainer>
  );
}
