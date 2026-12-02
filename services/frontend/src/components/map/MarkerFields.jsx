import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import mediaApi, { MAX_UPLOAD_BYTES, ACCEPTED_IMAGE_TYPES } from '../../api/media';
import { isIconUrl, DEFAULT_MARKER_LEVEL } from '../../constants/maps';
import { inputClass } from '../ui/Field';
import Button from '../ui/Button';
import MarkerIcon from './MarkerIcon';

// A pin's marker: icon (uploaded image or emoji) + visibility level (zoom
// tier). value = { marker_icon, marker_level }. `inherit` (a pin version):
// empty values mean "as the pin", and a level click toggles off.
export default function MarkerFields({ value, onChange, inherit = false }) {
  const markerRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => onChange({ ...value, ...patch });

  const upload = async (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setError('Файл завеликий — максимум 25 МБ'); return; }
    setError('');
    setUploading(true);
    try {
      set({ marker_icon: await mediaApi.upload(file, { entityType: 'marker-icon' }) });
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось завантажити зображення');
    } finally {
      setUploading(false);
    }
  };

  const emojiValue = isIconUrl(value.marker_icon) ? '' : (value.marker_icon || '');
  const activeLevel = inherit ? value.marker_level : (value.marker_level ?? DEFAULT_MARKER_LEVEL);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded border border-border bg-bg">
          <MarkerIcon icon={value.marker_icon} size={26} />
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={() => markerRef.current?.click()} disabled={uploading}>
          <Upload size={14} /> {uploading ? 'Завантаження…' : 'Своя іконка'}
        </Button>
        <input
          className={`${inputClass} w-24 text-center`}
          placeholder="😀 emoji"
          value={emojiValue}
          onChange={(e) => set({ marker_icon: e.target.value || null })}
          maxLength={8}
        />
        {value.marker_icon && (
          <button type="button" onClick={() => set({ marker_icon: null })} className="text-xs text-text-dim hover:text-danger">
            Очистити
          </button>
        )}
        <input
          ref={markerRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES}
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f); }}
        />
      </div>
      <p className="text-xs text-text-dim">
        {inherit
          ? 'Порожньо — іконка мітки без змін.'
          : 'Своя іконка: PNG, SVG або WebP · прозорий фон · ~64×64 px. Або встав emoji.'}
      </p>

      <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">Рівень видимості (масштаб)</p>
      <div className="flex gap-1">
        {[4, 3, 2, 1].map((lvl) => (
          <button
            key={lvl}
            type="button"
            onClick={() => set({ marker_level: inherit && value.marker_level === lvl ? null : lvl })}
            className={`h-8 w-8 rounded border text-sm font-semibold ${activeLevel === lvl ? 'border-gold bg-gold/20 text-gold' : 'border-border text-text-dim hover:bg-surface-hover'}`}
          >
            {lvl}
          </button>
        ))}
      </div>
      <p className="text-xs text-text-dim">
        {inherit ? 'Порожньо — рівень мітки без змін.' : '4 — видно на всіх масштабах · 1 — лише при значному приближенні.'}
      </p>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
