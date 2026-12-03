import { useAuth } from '../../context/AuthContext';
import { inputClass } from '../ui/Field';
import TypeMultiSelect from './TypeMultiSelect';

// Controlled editor for a lore record's BASE fields (a location or a region):
// value = { name, types[], is_public, is_canonical }. The time-varying lore
// (description, gm_note, image, per-period name/types overrides) lives on
// chronological versions — see RecordVersionFields. `knownTypes` feeds the
// type picker (types already on this map / in the catalog).
export default function RecordFields({ value, onChange, knownTypes = [] }) {
  const { user } = useAuth();
  const canCanon = user?.role === 'admin' || user?.role === 'game_master';
  const set = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-3">
      <input className={inputClass} placeholder="Назва*" value={value.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} />

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Типи / категорії (для фільтра)</span>
        <TypeMultiSelect value={value.types || []} onChange={(types) => set({ types })} knownTypes={knownTypes} />
      </label>

      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            className="h-4 w-4 accent-accent"
            checked={!!value.is_public}
            onChange={(e) => set({ is_public: e.target.checked })}
          />
          Публічний запис
        </label>
        {canCanon && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              className="h-4 w-4 accent-gold"
              checked={value.is_canonical !== false}
              onChange={(e) => set({ is_canonical: e.target.checked })}
            />
            Канонічний
          </label>
        )}
      </div>
      <p className="-mt-1 text-xs text-text-dim">
        {value.is_public
          ? 'Публічний запис бачать усі, а його мітки й контури — усі, хто бачить мапу (або лише вибрані для мітки кампанії).'
          : 'Приватний запис бачите лише ви. Його мітки й контури інші побачать тільки на мапі з кампанії, вибраної для цієї мітки чи контуру.'}
      </p>
    </div>
  );
}
