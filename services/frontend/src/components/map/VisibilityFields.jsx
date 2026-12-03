import Field, { inputClass } from '../ui/Field';
import MultiSelectDropdown from '../ui/MultiSelectDropdown';

// Where/when a pin or a placed region shows: lenses, campaigns and its
// lifetime. value = { lens_ids, visible_campaign_ids, start_year, end_year }
// (years kept as the raw input strings while editing).
export default function VisibilityFields({ value, onChange, lenses = [], campaigns = [], noun = 'Мітка' }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const lensOptions = lenses.map((l) => ({ key: l.id, label: l.name }));
  const campaignOptions = campaigns.map((c) => ({ key: c.id, label: c.name }));

  return (
    <div className="flex flex-col gap-3">
      <Field label="Видима на шарах" hint="Порожньо — видима на всіх шарах мапи.">
        <MultiSelectDropdown options={lensOptions} value={value.lens_ids} onChange={(lens_ids) => set({ lens_ids })} placeholder="Усі шари" />
      </Field>

      <Field
        label="Видима в кампаніях"
        hint="Порожньо — видима всім, хто бачить мапу, але лише якщо сам запис публічний. Приватну локацію чи регіон бачать тільки учасники вибраних тут кампаній."
      >
        <MultiSelectDropdown
          options={campaignOptions}
          value={value.visible_campaign_ids}
          onChange={(visible_campaign_ids) => set({ visible_campaign_ids })}
          placeholder="Усі кампанії"
        />
      </Field>

      <div className="flex gap-3">
        <Field label={`${noun} існує з`} className="flex-1" hint="Порожньо — без нижньої межі.">
          <input type="number" className={inputClass} value={value.start_year} onChange={(e) => set({ start_year: e.target.value })} placeholder="—" />
        </Field>
        <Field label="до" className="flex-1" hint="Порожньо — без верхньої межі.">
          <input type="number" className={inputClass} value={value.end_year} onChange={(e) => set({ end_year: e.target.value })} placeholder="—" />
        </Field>
      </div>
    </div>
  );
}

// '' -> null, else the integer, or NaN when malformed.
export function readYearInput(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isInteger(n) ? n : NaN;
}

// Validates + converts VisibilityFields' value. -> { value } or { error }.
export function visibilityPayload(v) {
  const start = readYearInput(v.start_year);
  const end = readYearInput(v.end_year);
  if (Number.isNaN(start) || Number.isNaN(end)) return { error: 'Рік має бути цілим числом' };
  if (start != null && end != null && start > end) return { error: 'Рік початку пізніший за рік завершення' };
  return {
    value: {
      lens_ids: v.lens_ids || [],
      visible_campaign_ids: v.visible_campaign_ids || [],
      start_year: start,
      end_year: end,
    },
  };
}

export function visibilityFromRow(row, fallbackLensIds = []) {
  return {
    lens_ids: row?.lens_ids || fallbackLensIds,
    visible_campaign_ids: row?.visible_campaign_ids || [],
    start_year: row?.start_year != null ? String(row.start_year) : '',
    end_year: row?.end_year != null ? String(row.end_year) : '',
  };
}
