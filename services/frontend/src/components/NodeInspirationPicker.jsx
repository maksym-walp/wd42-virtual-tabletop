import { Plus, Trash2 } from 'lucide-react';
import { inputClass } from './ui/Field';
import { DAMAGE_DICE } from '../constants/characterSheet';
import { INSPIRATION_KINDS, INSPIRATION_LABEL } from '../constants/inspiration';

// Уміння вузла давати натхнення (skill_tree.nodes.inspiration_grants).
// value: [{ id, kind, die, count }]
export default function NodeInspirationPicker({ value = [], onChange }) {
  const update = (id, patch) => onChange(value.map((g) => (g.id === id ? { ...g, ...patch } : g)));

  return (
    <div className="flex flex-col gap-2">
      {value.map((g) => (
        <div key={g.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-bg p-2.5">
          <select
            className={`${inputClass} min-w-0 flex-1`} value={g.kind} aria-label="Вид натхнення"
            onChange={(e) => update(g.id, { kind: e.target.value })}
          >
            {INSPIRATION_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label} ({k.hint})</option>)}
          </select>
          <input
            type="number" min={1} max={10} className={`${inputClass} !w-20`} value={g.count} aria-label="Кількість кубиків"
            onChange={(e) => update(g.id, { count: parseInt(e.target.value, 10) || 1 })}
          />
          <select
            className={`${inputClass} !w-24`} value={g.die} aria-label="Ранг кубика"
            onChange={(e) => update(g.id, { die: e.target.value })}
          >
            {DAMAGE_DICE.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <button
            type="button" aria-label="Прибрати натхнення"
            onClick={() => onChange(value.filter((x) => x.id !== g.id))}
            className="rounded p-1.5 text-text-dim hover:bg-surface-hover hover:text-danger"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...value, { id: crypto.randomUUID(), kind: 'combat', die: 'd6', count: 1 }])}
        className="inline-flex items-center gap-1.5 self-start rounded border border-border px-2.5 py-1.5 text-xs font-semibold text-text-dim hover:bg-surface-hover hover:text-text"
      >
        <Plus size={14} /> Натхнення
      </button>
    </div>
  );
}

export function NodeInspirationList({ grants = [] }) {
  return (
    <ul className="list-disc space-y-1 pl-4">
      {grants.map((g) => (
        <li key={g.id}>{INSPIRATION_LABEL[g.kind] ?? g.kind} натхнення: {g.count > 1 ? g.count : ''}{g.die}</li>
      ))}
    </ul>
  );
}
