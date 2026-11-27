import { Link } from 'react-router-dom';
import { ARMOR_WEIGHTS, weaponSkillLabel } from '../constants/equipment';
import { RARITIES } from '../constants/artifacts';
import { htmlToPreviewText } from '../utils/richText';
import AuthorBadge from './AuthorBadge';
import CroppedImage from './ui/CroppedImage';
import { StatGrid, StatBox } from './StatGrid';

export default function EquipmentCard({ item, ...rest }) {
  // Каталог показує мініатюру (400px webp) замість оригіналу — менше даних
  // на список карток; старі записи без thumbnail_url падають на оригінал.
  const thumbnail = item.thumbnail_url || item.image_url;

  return (
    <Link
      {...rest}
      to={`/equipment/${item.id}`}
      className="block overflow-hidden rounded-lg border border-border bg-surface"
      style={{ borderLeft: '4px solid var(--color-accent)' }}
    >
      {thumbnail && (
        <div className="aspect-[4/3] w-full overflow-hidden bg-bg">
          <CroppedImage src={thumbnail} crop={item.image_crop} alt={item.name} loading="lazy" />
        </div>
      )}

      <h3 className="px-3.5 pb-1 pt-2.5 font-display text-lg text-accent">{item.name}</h3>
      {item.is_artifact && (
        <p className="px-3.5 pb-1 text-xs italic text-gold">
          Артефакт{item.rarity && RARITIES[item.rarity] ? ` · ${RARITIES[item.rarity].label}` : ''}
          {item.creator ? ` · творець: ${item.creator}` : ''}
        </p>
      )}
      <AuthorBadge username={item.owner_username} variant="inline" className="px-3.5 pb-1" />

      {(item.damage_die || item.skill || item.defense_value != null || item.armor_weight || item.heal_die || item.price != null) && (
        <StatGrid className="grid-cols-3">
          {item.damage_die && <StatBox label="Шкода" value={item.damage_die} />}
          {item.skill && <StatBox label="Навичка" value={weaponSkillLabel(item.skill)} />}
          {item.defense_value != null && <StatBox label="Захист" value={item.defense_value} />}
          {item.armor_weight && <StatBox label="Вага" value={ARMOR_WEIGHTS[item.armor_weight]?.label} />}
          {item.heal_die && <StatBox label="Зцілення" value={`d${item.heal_die}`} />}
          {item.portions && <StatBox label="Порцій" value={item.portions} />}
          {item.price != null && <StatBox label="Ціна" value={item.price} />}
        </StatGrid>
      )}

      {!thumbnail && item.description && (
        <p className="line-clamp-2 px-3.5 pb-3 text-sm italic leading-snug text-text-dim">{htmlToPreviewText(item.description)}</p>
      )}
    </Link>
  );
}
