import { Link } from 'react-router-dom';
import { RARITIES, artifactHref } from '../constants/artifacts';
import { EQUIPMENT_TYPES } from '../constants/equipment';
import { htmlToPreviewText } from '../utils/richText';
import AuthorBadge from './AuthorBadge';
import CroppedImage from './ui/CroppedImage';

export default function ArtifactCard({ artifact, ...rest }) {
  const rarity = RARITIES[artifact.rarity];

  return (
    <Link
      {...rest}
      to={artifactHref(artifact)}
      className="block overflow-hidden rounded-lg border border-border bg-surface"
      style={{ borderLeft: '4px solid var(--color-accent)' }}
    >
      {artifact.image_url && (
        <div className="aspect-[4/3] w-full overflow-hidden bg-bg">
          <CroppedImage src={artifact.image_url} crop={artifact.image_crop} alt={artifact.name} loading="lazy" />
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-border bg-surface-hover px-3.5 py-2">
        {EQUIPMENT_TYPES[artifact.type] && (
          <span className="rounded border border-accent/40 px-1.5 py-0.5 text-[0.68rem] font-semibold text-accent">
            {EQUIPMENT_TYPES[artifact.type].label}
          </span>
        )}
        {rarity && (
          <span className="rounded border border-border px-1.5 py-0.5 text-[0.68rem] font-semibold text-text-dim">
            {rarity.label}
          </span>
        )}
      </div>

      <h3 className="px-3.5 pb-1 pt-2.5 font-display text-lg text-accent">{artifact.name}</h3>
      {artifact.creator && <p className="px-3.5 pb-1 text-xs italic text-text-dim">Творець: {artifact.creator}</p>}
      <AuthorBadge username={artifact.owner_username} variant="inline" className="px-3.5 pb-1" />

      {artifact.price != null && (
        <div className="my-2 grid grid-cols-1 gap-px border-y border-border bg-border">
          <div className="flex flex-col items-center gap-0.5 bg-surface px-1.5 py-2">
            <span className="text-[0.62rem] uppercase tracking-wide text-text-dim">Ціна</span>
            <span className="text-sm font-semibold text-text">{artifact.price}</span>
          </div>
        </div>
      )}

      {!artifact.image_url && artifact.description && (
        <p className="line-clamp-2 px-3.5 pb-3 text-sm italic leading-snug text-text-dim">{htmlToPreviewText(artifact.description)}</p>
      )}
    </Link>
  );
}
