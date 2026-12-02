import { useState } from 'react';
import { Trash2, EyeOff } from 'lucide-react';
import Sheet from '../ui/Sheet';
import Button from '../ui/Button';
import mapsApi from '../../api/maps';
import RegionStyleFields from './RegionStyleFields';
import VisibilityFields, { visibilityFromRow, visibilityPayload } from './VisibilityFields';

// Settings of a region ON THIS MAP (not the region's lore): map-wide fill
// colour/opacity, per-lens overrides (other colour/opacity, or hidden on that
// lens), the name label, and visibility (lenses, campaigns, lifetime).
export default function RegionPlacementEditor({ mapId, placement, lenses, campaigns, onClose, onSaved }) {
  const [style, setStyle] = useState({
    color: placement.color, fill_opacity: Number(placement.fill_opacity),
  });
  const [lensStyles, setLensStyles] = useState(() => ({ ...(placement.lens_styles || {}) }));
  const [showLabel, setShowLabel] = useState(placement.show_label !== false);
  const [visibility, setVisibility] = useState(() => visibilityFromRow(placement));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const setLens = (lensId, patch) => setLensStyles((prev) => {
    const next = { ...(prev[lensId] || {}), ...patch };
    for (const k of Object.keys(next)) if (next[k] == null || next[k] === false) delete next[k];
    const out = { ...prev };
    if (Object.keys(next).length) out[lensId] = next; else delete out[lensId];
    return out;
  });

  const save = async () => {
    setError('');
    const vis = visibilityPayload(visibility);
    if (vis.error) { setError(vis.error); return; }
    setSaving(true);
    try {
      await mapsApi.updateMapRegion(mapId, placement.id, {
        color: style.color,
        fill_opacity: style.fill_opacity,
        lens_styles: lensStyles,
        show_label: showLabel,
        ...vis.value,
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось зберегти');
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirm('Прибрати регіон з цієї мапи разом з його контурами тут? Сам регіон лишиться.')) return;
    setSaving(true);
    try {
      await mapsApi.removeMapRegion(mapId, placement.id);
      onSaved(true);
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось прибрати');
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={`Регіон на мапі: ${placement.region_name}`} size="xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Заливка на цій мапі</p>
            <RegionStyleFields value={style} onChange={setStyle} />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input type="checkbox" className="h-4 w-4 accent-accent" checked={showLabel} onChange={(e) => setShowLabel(e.target.checked)} />
            Показувати назву регіону на мапі
          </label>

          {lenses.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Окремо для шарів</p>
              {lenses.map((lens) => {
                const o = lensStyles[lens.id] || {};
                return (
                  <div key={lens.id} className="rounded-lg border border-border p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-text">{lens.name}</span>
                      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-text-dim">
                        <input type="checkbox" className="h-4 w-4 accent-accent" checked={!!o.hidden} onChange={(e) => setLens(lens.id, { hidden: e.target.checked })} />
                        <EyeOff size={12} /> Приховати на цьому шарі
                      </label>
                    </div>
                    {!o.hidden && (
                      <RegionStyleFields
                        inherit
                        base={style}
                        value={{ color: o.color ?? null, fill_opacity: o.fill_opacity ?? null }}
                        onChange={(v) => setLens(lens.id, v)}
                      />
                    )}
                  </div>
                );
              })}
              <p className="text-xs text-text-dim">↺ повертає значення мапи. Змінені колір чи заливка діють лише на цьому шарі.</p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:w-80 sm:shrink-0 sm:border-l sm:border-border sm:pl-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Видимість на мапі</p>
          <VisibilityFields value={visibility} onChange={setVisibility} lenses={lenses} campaigns={campaigns} noun="Регіон" />
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-danger">{error}</p>}

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button onClick={save} disabled={saving}>{saving ? 'Збереження…' : 'Зберегти'}</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
        <Button variant="danger" size="sm" onClick={remove} disabled={saving}>
          <Trash2 size={14} /> Прибрати з мапи
        </Button>
      </div>
    </Sheet>
  );
}
