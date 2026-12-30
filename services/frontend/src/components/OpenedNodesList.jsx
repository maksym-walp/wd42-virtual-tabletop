import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { isIconUrl } from '../constants/maps';
import SmartTextReader from './SmartTextReader';
import { GrantList, grantName, nodeSpellAccessLines, nodeModifierLines } from './NodeGrants';
import { NodeModifierList } from './NodeModifiersPicker';

// Секції деталей вузла (опис, ефект, модифікатори, гранти, магія, наративна
// умова). Спільні для бічного аркуша вузла та розгорнутої картки у списку.
export function NodeDetails({ node, catalog }) {
  const grants = node.grants || [];
  const grantedItems = grants.filter((g) => g.mode === 'grant');
  const unlockItems = grants.filter((g) => g.mode === 'unlock');
  const effectLines = node.effect || [];
  const modifiers = node.modifiers || [];
  const narrativeLines = node.narrative_condition || [];
  const spellLines = nodeSpellAccessLines(node, catalog);

  return (
    <>
      {node.is_root && <span className="mb-2 block text-xs text-gold">★ Кореневий вузол</span>}

      {node.description && <SmartTextReader text={node.description} className="mb-1 text-sm leading-relaxed text-text-muted" />}

      {effectLines.length > 0 && (
        <div className="mt-2 rounded-md border border-border bg-bg p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Ефект</p>
          <ul className="list-disc space-y-0.5 pl-4 text-sm leading-relaxed text-text-muted">
            {effectLines.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
      )}

      {modifiers.length > 0 && (
        <div className="mt-2 rounded-md border border-accent/30 bg-accent/5 p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Модифікатори кидків</p>
          <div className="text-sm leading-relaxed text-text-muted">
            <NodeModifierList modifiers={modifiers} />
          </div>
        </div>
      )}

      {grantedItems.length > 0 && (
        <div className="mt-2 rounded-md border border-sage/30 bg-sage/5 p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Додає автоматично</p>
          <GrantList grants={grantedItems} catalog={catalog} />
        </div>
      )}

      {unlockItems.length > 0 && (
        <div className="mt-2 rounded-md border border-border bg-bg p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Робить доступним</p>
          <GrantList grants={unlockItems} catalog={catalog} />
        </div>
      )}

      {spellLines.length > 0 && (
        <div className="mt-2 rounded-md border border-border bg-bg p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Відкриває магію</p>
          <ul className="list-disc space-y-0.5 pl-4 text-sm leading-relaxed text-text-muted">
            {spellLines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}

      {narrativeLines.length > 0 && (
        <div className="mt-2 rounded-md border border-accent/30 bg-bg p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">Наративна умова</p>
          <ul className="list-disc space-y-0.5 pl-4 text-sm leading-relaxed text-text-muted">
            {narrativeLines.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}

// Коротка інформація для згорнутої картки: що дає вузол, інакше початок опису.
function shortInfo(node, catalog) {
  const parts = [
    ...(node.effect || []),
    ...nodeModifierLines(node),
    ...(node.grants || []).filter((g) => g.mode === 'grant').map((g) => grantName(g, catalog)),
    ...nodeSpellAccessLines(node, catalog),
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' · ');
  return String(node.description || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function NodeIcon({ icon }) {
  if (!icon) return <span className="h-6 w-6 shrink-0" aria-hidden />;
  return isIconUrl(icon)
    ? <img src={icon} alt="" className="h-6 w-6 shrink-0 object-contain" />
    : <span className="w-6 shrink-0 text-center text-lg leading-6">{icon}</span>;
}

function OpenedNodeCard({ node, catalog }) {
  const [open, setOpen] = useState(false);
  const short = shortInfo(node, catalog);
  return (
    <li className="rounded-md border border-border bg-bg">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-2.5 px-3 py-2 text-left"
      >
        <NodeIcon icon={node.icon} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-text">{node.title}</span>
          {!open && short && (
            <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-text-dim">{short}</span>
          )}
        </span>
        <ChevronDown size={16} className={`mt-1 shrink-0 text-text-dim transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div className={`grid transition-[grid-template-rows] duration-300 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden">
          <div className="px-3 pb-3">
            {open && <NodeDetails node={node} catalog={catalog} />}
          </div>
        </div>
      </div>
    </li>
  );
}

// Блок уже відкритих вузлів дерева розвитку: назва + коротка інформація,
// по кліку розгортається повний опис.
export default function OpenedNodesList({ nodes, catalog }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-surface">
      <h3 className="shrink-0 border-b border-border px-3 py-2 text-xs uppercase tracking-wide text-text-dim">
        Відкриті вузли · {nodes.length}
      </h3>
      {nodes.length === 0 ? (
        <p className="px-3 py-4 text-sm text-text-dim">Поки що немає відкритих вузлів</p>
      ) : (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
          {nodes.map((n) => <OpenedNodeCard key={n.id} node={n} catalog={catalog} />)}
        </ul>
      )}
    </section>
  );
}
