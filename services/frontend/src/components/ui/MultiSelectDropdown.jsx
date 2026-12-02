import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Plus, Search } from 'lucide-react';
import { inputClass } from './Field';

// Closed-by-default dropdown for picking several values out of a fixed list
// (e.g. weapon grips) — a native <select multiple> renders as an always-open
// listbox, which doesn't fit a form laid out around single-line fields, and
// an always-open checkbox list takes space even when unused. This stays
// collapsed to one line until opened, same overlay-close pattern as the
// Navbar/BottomNav dropdowns (fixed inset-0 + onClick).
//
// The popover is portaled into document.body instead of living inline: an
// inline `absolute` popover gets clipped by the first ancestor with
// `overflow-hidden` (e.g. EquipmentForm's FormSection card), which cut the
// checkbox list off mid-list. Portaling escapes that entirely; position is
// tracked via the trigger button's live viewport rect (recomputed on
// scroll/resize while open) since `fixed` positioning no longer benefits
// from the button's own offset parent.
//
// Optional extras (used by the map type picker):
// - `searchable` — a filter box at the top of the popover;
// - `onCreate(text)` — when the typed text matches no option, a
//   "+ Додати «…»" row creates it (the caller adds it to options/value).
export default function MultiSelectDropdown({
  options, value, onChange, placeholder = 'Не обрано', searchable = false, onCreate, createLabel = 'Додати',
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState(null);
  const [query, setQuery] = useState('');
  const buttonRef = useRef(null);

  useEffect(() => { if (!open) setQuery(''); }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateRect = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (r) setRect({ top: r.bottom + 6, left: r.left, width: r.width });
    };
    updateRect();
    // capture: true — #app-scroll (the actual scrolling element) doesn't
    // bubble its own 'scroll' event, but capture-phase listening on window
    // still sees it on the way down to the target.
    window.addEventListener('scroll', updateRect, true);
    window.addEventListener('resize', updateRect);
    return () => {
      window.removeEventListener('scroll', updateRect, true);
      window.removeEventListener('resize', updateRect);
    };
  }, [open]);

  const toggle = (key) => {
    onChange(value.includes(key) ? value.filter((v) => v !== key) : [...value, key]);
  };

  const q = query.trim().toLowerCase();
  const visibleOptions = q ? options.filter((o) => String(o.label).toLowerCase().includes(q)) : options;
  const canCreate = !!onCreate && !!q && !options.some((o) => String(o.label).toLowerCase() === q);
  const create = () => {
    const text = query.trim();
    if (!text) return;
    onCreate(text);
    setQuery('');
  };

  const label = value.length
    ? options.filter((o) => value.includes(o.key)).map((o) => o.label).join(', ')
    : placeholder;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`${inputClass} flex items-center justify-between gap-2 text-left ${value.length ? 'text-text' : 'text-text-dim'}`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown size={16} className={`shrink-0 text-text-dim transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && rect && createPortal(
        <>
          {/* z above the modal layer (Sheet/Drawer are z-50): portaled to
              <body>, this popover would otherwise paint behind an open Sheet
              and look like an empty list. */}
          <div className="fixed inset-0 z-[55]" onClick={() => setOpen(false)} />
          <div
            className="fixed z-[60] max-h-64 overflow-y-auto rounded-lg border border-border bg-surface shadow-xl"
            style={{ top: rect.top, left: rect.left, width: rect.width }}
          >
            {(searchable || onCreate) && (
              <div className="sticky top-0 flex items-center gap-2 border-b border-border bg-surface px-3 py-2">
                <Search size={14} className="shrink-0 text-text-dim" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (canCreate) create();
                      else if (visibleOptions.length === 1) toggle(visibleOptions[0].key);
                    } else if (e.key === 'Escape') {
                      setOpen(false);
                    }
                  }}
                  placeholder={onCreate ? 'Пошук або новий…' : 'Пошук…'}
                  className="min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-text-dim focus:outline-none"
                />
              </div>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={create}
                className="flex w-full items-center gap-2.5 border-b border-border px-3.5 py-2.5 text-left text-sm text-accent hover:bg-surface-hover"
              >
                <Plus size={14} /> {createLabel} «{query.trim()}»
              </button>
            )}
            {visibleOptions.length === 0 && !canCreate && (
              <div className="px-3.5 py-2.5 text-sm text-text-dim">Нічого не знайдено</div>
            )}
            {visibleOptions.map((o) => (
              <label
                key={o.key}
                className="flex cursor-pointer items-center gap-2.5 border-b border-border px-3.5 py-2.5 text-sm text-text last:border-b-0 hover:bg-surface-hover"
              >
                <input
                  type="checkbox"
                  checked={value.includes(o.key)}
                  onChange={() => toggle(o.key)}
                  className="h-4 w-4 accent-accent"
                />
                {o.label}
              </label>
            ))}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
