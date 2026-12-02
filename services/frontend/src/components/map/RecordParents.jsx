import { Link } from 'react-router-dom';
import { Hexagon } from 'lucide-react';
import { recordHref } from './recordLinks';

// "Входить до": the regions directly containing a location / region.
export default function RecordParents({ parents }) {
  if (!parents?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Входить до:</span>
      {parents.map((p) => (
        <Link key={p.id} to={recordHref('region', p.id)} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-accent hover:bg-surface-hover">
          <Hexagon size={12} /> {p.name}
        </Link>
      ))}
    </div>
  );
}
