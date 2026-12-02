import { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import mediaApi, { MAX_UPLOAD_BYTES, ACCEPTED_IMAGE_TYPES } from '../../api/media';
import { inputClass } from '../ui/Field';
import Button from '../ui/Button';
import SmartTextarea from '../ui/SmartTextarea';
import TypeMultiSelect from './TypeMultiSelect';

const KIND_TEXT = {
  location: { name: 'назва локації', types: 'як у локації', typesKeep: 'Типи локації без змін.', image: 'Зображення локації', card: 'картці локації', upload: 'location' },
  region: { name: 'назва регіону', types: 'як у регіону', typesKeep: 'Типи регіону без змін.', image: 'Зображення регіону', card: 'картці регіону', upload: 'region' },
};

// Controlled editor for ONE chronological version of a lore record
// (`kind` 'location' | 'region').
// value = { start_year, end_year, description, gm_note, image_url, name, types }.
// `isBase` (the undated base version): hides the year window and the
// name/types overrides — those live on the record row itself.
export default function RecordVersionFields({ value, onChange, isBase = false, kind = 'location', knownTypes = [] }) {
  const t = KIND_TEXT[kind] || KIND_TEXT.location;
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => onChange({ ...value, ...patch });

  const upload = async (file, entityType, apply, setBusy) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setError('Файл завеликий — максимум 25 МБ'); return; }
    setError('');
    setBusy(true);
    try {
      apply(await mediaApi.upload(file, { entityType }));
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось завантажити зображення');
    } finally {
      setBusy(false);
    }
  };

  // An undated version row is the "base" version — its name / types live on
  // the record itself, so only offer the overrides once it's dated.
  const undated = value.start_year == null || value.start_year === '';
  const showOverrides = !isBase && !undated;

  return (
    <div className="flex flex-col gap-3">
      {!isBase && (
        <div className="flex gap-3">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Починаючи з</span>
            <input
              type="number"
              className={inputClass}
              placeholder="напр. 600"
              value={value.start_year ?? ''}
              onChange={(e) => set({ start_year: e.target.value === '' ? null : e.target.value })}
            />
          </label>
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Завершення</span>
            <input
              type="number"
              className={inputClass}
              placeholder="Порожньо — без межі"
              value={value.end_year ?? ''}
              onChange={(e) => set({ end_year: e.target.value === '' ? null : e.target.value })}
              disabled={undated}
            />
          </label>
        </div>
      )}

      {showOverrides && (
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Назва в цей період</span>
          <input
            className={inputClass}
            placeholder={`Порожньо — ${t.name} без змін`}
            value={value.name || ''}
            onChange={(e) => set({ name: e.target.value || null })}
            maxLength={200}
          />
        </label>
      )}

      {showOverrides && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Типи в цей період</span>
            {value.types == null ? (
              <button type="button" onClick={() => set({ types: [] })} className="text-xs text-accent hover:opacity-80">Змінити</button>
            ) : (
              <button type="button" onClick={() => set({ types: null })} className="text-xs text-text-dim hover:text-accent">↺ {t.types}</button>
            )}
          </div>
          {value.types == null
            ? <p className="text-xs text-text-dim">{t.typesKeep}</p>
            : <TypeMultiSelect value={value.types} onChange={(types) => set({ types })} knownTypes={knownTypes} />}
        </div>
      )}

      <SmartTextarea
        label="Опис"
        hint={`Кнопкою «Посилання» вставте посилання — воно стане клікабельним у ${t.card}.`}
        rows={3}
        placeholder="Опис (бачать усі, хто відкриє запис)"
        value={value.description || ''}
        onChange={(e) => set({ description: e.target.value })}
      />

      <SmartTextarea
        rows={2}
        placeholder="Нотатка майстра (лише для вас)"
        value={value.gm_note || ''}
        onChange={(e) => set({ gm_note: e.target.value })}
      />

      <div>
        <p className="mb-1 text-xs text-text-dim">{t.image}</p>
        <div className="flex flex-wrap items-center gap-2">
          {value.image_url && (
            <div className="relative">
              <img src={value.image_url} alt="" className="h-16 w-16 rounded border border-border object-cover" />
              <button type="button" onClick={() => set({ image_url: null })} aria-label="Видалити зображення" className="absolute -right-1.5 -top-1.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80">
                <X size={12} />
              </button>
            </div>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
            <Upload size={14} /> {uploading ? 'Завантаження…' : (value.image_url ? 'Замінити' : 'Додати зображення')}
          </Button>
        </div>
        <input ref={fileRef} type="file" accept={ACCEPTED_IMAGE_TYPES} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f, t.upload, (url) => set({ image_url: url }), setUploading); }} />
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
