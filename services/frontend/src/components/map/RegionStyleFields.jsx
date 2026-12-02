import { DEFAULT_REGION_COLOR, DEFAULT_REGION_OPACITY } from '../../constants/maps';

// Fill colour + opacity of a region contour. value = { color, fill_opacity }.
// `inherit` (a per-lens override): a "як на мапі" toggle per field — null
// means "use the map-wide value".
export default function RegionStyleFields({ value, onChange, inherit = false, base }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const color = value.color ?? (inherit ? base?.color : DEFAULT_REGION_COLOR) ?? DEFAULT_REGION_COLOR;
  const opacity = Number(value.fill_opacity ?? (inherit ? base?.fill_opacity : DEFAULT_REGION_OPACITY) ?? DEFAULT_REGION_OPACITY);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="color"
          value={color}
          onChange={(e) => set({ color: e.target.value })}
          className="h-8 w-10 cursor-pointer rounded border border-border bg-bg"
          aria-label="Колір"
        />
        {inherit && value.color != null && (
          <button type="button" onClick={() => set({ color: null })} className="text-xs text-text-dim hover:text-accent">↺</button>
        )}
      </label>
      <label className="flex flex-1 items-center gap-2 text-sm text-text">
        <span className="text-xs text-text-dim">Заливка</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={opacity}
          onChange={(e) => set({ fill_opacity: Number(e.target.value) })}
          className="flex-1 accent-accent"
        />
        <span className="w-10 text-right tabular-nums text-xs text-text-dim">{Math.round(opacity * 100)}%</span>
        {inherit && value.fill_opacity != null && (
          <button type="button" onClick={() => set({ fill_opacity: null })} className="text-xs text-text-dim hover:text-accent">↺</button>
        )}
      </label>
    </div>
  );
}
