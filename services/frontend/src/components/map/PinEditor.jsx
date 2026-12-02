import { useRef, useState } from 'react';
import { Plus, Trash2, Clock, EyeOff } from 'lucide-react';
import Sheet from '../ui/Sheet';
import Button from '../ui/Button';
import Field, { inputClass } from '../ui/Field';
import mapsApi from '../../api/maps';
import MarkerFields from './MarkerFields';
import VisibilityFields, { readYearInput, visibilityFromRow, visibilityPayload } from './VisibilityFields';

const emptyVersion = (key) => ({
  _key: key, id: null, start_year: '', end_year: '', marker_icon: null, marker_level: null, is_hidden: false,
});

// Edit sheet for an existing PIN (not its location): marker, visibility
// (lenses, campaigns, lifetime) and the pin's own chronology — dated versions
// inside the lifetime that swap the icon / level or hide the pin.
export default function PinEditor({ mapId, pin, lenses, campaigns, onClose, onSaved }) {
  const keySeq = useRef(1);
  const [marker, setMarker] = useState({ marker_icon: pin.marker_icon || null, marker_level: pin.marker_level ?? null });
  const [visibility, setVisibility] = useState(() => visibilityFromRow(pin));
  const [versions, setVersions] = useState(() => (pin.versions || []).map((v) => ({
    _key: keySeq.current++, id: v.id,
    start_year: String(v.start_year), end_year: v.end_year != null ? String(v.end_year) : '',
    marker_icon: v.marker_icon || null, marker_level: v.marker_level ?? null, is_hidden: !!v.is_hidden,
  })));
  const originalIds = useRef((pin.versions || []).map((v) => v.id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const setVersion = (key, patch) => setVersions((prev) => prev.map((v) => (v._key === key ? { ...v, ...patch } : v)));

  const save = async () => {
    setError('');
    const vis = visibilityPayload(visibility);
    if (vis.error) { setError(vis.error); return; }
    const versionPayloads = [];
    for (const v of versions) {
      const s = readYearInput(v.start_year);
      const e = readYearInput(v.end_year);
      if (s == null) { setError('У кожної версії мітки має бути рік початку'); return; }
      if (Number.isNaN(s) || Number.isNaN(e)) { setError('Рік має бути цілим числом'); return; }
      if (e != null && s > e) { setError('Рік завершення раніше за рік початку'); return; }
      versionPayloads.push([v, {
        start_year: s, end_year: e,
        marker_icon: v.marker_icon || null, marker_level: v.marker_level ?? null, is_hidden: !!v.is_hidden,
      }]);
    }

    setSaving(true);
    try {
      await mapsApi.updatePin(mapId, pin.id, {
        x_coordinate: pin.x_coordinate,
        y_coordinate: pin.y_coordinate,
        min_zoom: pin.min_zoom,
        max_zoom: pin.max_zoom,
        marker_icon: marker.marker_icon || null,
        marker_level: marker.marker_level ?? null,
        ...vis.value,
      });
      const kept = new Set(versions.filter((v) => v.id).map((v) => v.id));
      for (const id of originalIds.current) {
        if (!kept.has(id)) await mapsApi.removePinVersion(mapId, pin.id, id);
      }
      for (const [v, payload] of versionPayloads) {
        if (v.id) await mapsApi.updatePinVersion(mapId, pin.id, v.id, payload);
        else await mapsApi.addPinVersion(mapId, pin.id, payload);
      }
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось зберегти мітку');
      setSaving(false);
    }
  };

  const del = async () => {
    if (!confirm('Прибрати мітку з мапи? Сама локація лишиться.')) return;
    setSaving(true);
    try {
      await mapsApi.removePin(mapId, pin.id);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось видалити мітку');
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={`Мітка: ${pin.location_name}`} size="xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
        <div className="flex flex-1 flex-col gap-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Іконка</p>
          <MarkerFields value={marker} onChange={setMarker} />

          <div className="flex flex-col gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Хронологічні версії мітки</p>
            <p className="-mt-2 text-xs text-text-dim">
              Діють усередині строку мітки: з року «від» до «до» (порожньо — до наступної версії) міняють іконку
              чи рівень або ховають мітку.
            </p>
            {versions.map((v) => (
              <div key={v._key} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-text-muted">
                    <Clock size={13} /> {v.start_year !== '' ? `Від ${v.start_year} р.` : 'Нова версія'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVersions((prev) => prev.filter((x) => x._key !== v._key))}
                    aria-label="Видалити версію"
                    className="p-1 text-text-dim hover:text-danger"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <div className="mb-3 flex gap-3">
                  <Field label="Від" className="flex-1">
                    <input type="number" className={inputClass} value={v.start_year} onChange={(e) => setVersion(v._key, { start_year: e.target.value })} placeholder="рік*" />
                  </Field>
                  <Field label="До" className="flex-1">
                    <input type="number" className={inputClass} value={v.end_year} onChange={(e) => setVersion(v._key, { end_year: e.target.value })} placeholder="—" />
                  </Field>
                </div>
                <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={v.is_hidden}
                    onChange={(e) => setVersion(v._key, { is_hidden: e.target.checked })}
                  />
                  <EyeOff size={14} className="text-text-dim" /> Приховати мітку в ці роки
                </label>
                {!v.is_hidden && (
                  <MarkerFields
                    inherit
                    value={{ marker_icon: v.marker_icon, marker_level: v.marker_level }}
                    onChange={(m) => setVersion(v._key, m)}
                  />
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setVersions((prev) => [...prev, emptyVersion(keySeq.current++)])}
              className="self-start"
            >
              <Plus size={14} /> Додати версію мітки
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:w-80 sm:shrink-0 sm:border-l sm:border-border sm:pl-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Видимість мітки</p>
          <VisibilityFields value={visibility} onChange={setVisibility} lenses={lenses} campaigns={campaigns} />
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-danger">{error}</p>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button onClick={save} disabled={saving}>{saving ? 'Збереження…' : 'Зберегти'}</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
        <Button variant="danger" size="sm" onClick={del} disabled={saving}>
          <Trash2 size={14} /> Прибрати мітку
        </Button>
      </div>
    </Sheet>
  );
}
