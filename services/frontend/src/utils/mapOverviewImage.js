// Зменшене зображення мапи з накладеною сіткою для експорту «для ШІ».
// Малює ЛИШЕ з даних JSON-експорту (GET /api/maps/:id/export), тож картинка
// й JSON завжди сходяться: та сама сітка (стовпці A–J, рядки 1..n), ті самі
// номери міток `n`, ті самі контури регіонів, що діють на обраний рік.
//
// Розмір фіксований (довша сторона ≤ 1568 px) — більше моделі й так
// зменшують самі, а менші файли дешевші за токенами.

const MAX_SIDE = 1568;
const GRID_COLOR = 'rgba(255, 255, 255, 0.55)';
const GRID_SHADOW = 'rgba(0, 0, 0, 0.45)';
const PIN_FILL = '#b3261e';

function hexWithAlpha(hex, alpha) {
  const m = /^#([0-9a-f]{6})/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0xd4af37;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Стиль розміщення на активному шарі: перевизначення шару поверх стилю мапи.
function regionStyle(placement, lensId) {
  const o = (lensId && placement.lens_styles?.[lensId]) || {};
  return {
    color: o.color || placement.color || '#d4af37',
    opacity: Number(o.fill_opacity ?? placement.fill_opacity ?? 0.25),
  };
}

function regionLabel(region) {
  const p = region.placement;
  const version = (region.versions || []).find((v) => v.id === p.shown_version_id);
  return version?.name || region.name;
}

function drawGrid(ctx, w, h, grid) {
  const cw = w / grid.columns;
  const ch = h / grid.rows;
  ctx.save();
  ctx.lineWidth = 1;
  for (let c = 1; c < grid.columns; c += 1) {
    for (const [color, off] of [[GRID_SHADOW, 1], [GRID_COLOR, 0]]) {
      ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(c * cw + off, 0); ctx.lineTo(c * cw + off, h); ctx.stroke();
    }
  }
  for (let r = 1; r < grid.rows; r += 1) {
    for (const [color, off] of [[GRID_SHADOW, 1], [GRID_COLOR, 0]]) {
      ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(0, r * ch + off); ctx.lineTo(w, r * ch + off); ctx.stroke();
    }
  }
  // Блідий напис клітинки (A1, B1…) у лівому верхньому куті кожної клітинки.
  ctx.font = `600 ${Math.max(10, Math.round(Math.min(cw, ch) * 0.16))}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.columns; c += 1) {
      const label = `${String.fromCharCode(65 + c)}${r + 1}`;
      const x = c * cw + 4; const y = r * ch + 3;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'; ctx.fillText(label, x + 1, y + 1);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'; ctx.fillText(label, x, y);
    }
  }
  ctx.restore();
}

function drawRegions(ctx, w, h, data) {
  const lensId = data.view.lens_id;
  for (const region of data.regions) {
    const p = region.placement;
    if (!p.in_overview) continue;
    const shape = p.shapes.find((s) => s.region_version_id === p.shown_shape_version_id) || p.shapes[0];
    if (!shape?.polygons?.length) continue;
    const { color, opacity } = regionStyle(p, lensId);
    ctx.save();
    ctx.beginPath();
    for (const ring of shape.polygons) {
      ring.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * w, y * h) : ctx.lineTo(x * w, y * h)));
      ctx.closePath();
    }
    ctx.fillStyle = hexWithAlpha(color, opacity);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = hexWithAlpha(color, 0.95);
    ctx.stroke();
    if (p.show_label !== false && p.centroid) {
      ctx.font = '700 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const text = regionLabel(region);
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)'; ctx.strokeText(text, p.centroid.x * w, p.centroid.y * h);
      ctx.fillStyle = '#fff'; ctx.fillText(text, p.centroid.x * w, p.centroid.y * h);
    }
    ctx.restore();
  }
}

function drawPins(ctx, w, h, data) {
  const radius = 11;
  ctx.save();
  ctx.font = '700 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const pin of data.pins) {
    if (!pin.in_overview) continue;
    const x = pin.x * w; const y = pin.y * h;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = PIN_FILL; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillText(String(pin.n), x, y + 0.5);
  }
  ctx.restore();
}

function drawCaption(ctx, w, h, data) {
  const { map, view } = data;
  const text = [map.name, view.year != null ? `${view.year} р.` : null, view.lens_name].filter(Boolean).join(' · ');
  ctx.save();
  ctx.font = '600 13px sans-serif';
  ctx.textBaseline = 'middle';
  const pad = 8;
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.fillRect(0, h - 26, tw + pad * 2, 26);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, pad, h - 13);
  ctx.restore();
}

// -> { blob, width, height } (JPEG). `image` — завантажений HTMLImageElement
// (crossOrigin='anonymous', інакше canvas «заб'ється» і toBlob кине помилку).
export async function renderOverview({ image, data }) {
  const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);

  drawRegions(ctx, w, h, data);
  drawGrid(ctx, w, h, data.view.grid);
  drawPins(ctx, w, h, data);
  drawCaption(ctx, w, h, data);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.85);
  });
  return { blob, width: w, height: h };
}

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не вдалось завантажити зображення мапи'));
    img.src = url;
  });
}
