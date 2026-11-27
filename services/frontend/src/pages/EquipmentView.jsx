import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../api/client';
import { RARITIES } from '../constants/artifacts';
import { EQUIPMENT_TYPES, EQUIPMENT_ENDPOINTS, EQUIPMENT_TYPE_PATHS, weaponSkillLabel, ARMOR_WEIGHTS } from '../constants/equipment';
import usePotionOptions, { portionsWord } from '../hooks/usePotionOptions';
import useWeaponOptions from '../hooks/useWeaponOptions';
import { recordView, removeView } from '../utils/recentlyViewed';
import Button from '../components/ui/Button';
import SmartTextReader from '../components/SmartTextReader';
import AuthorBadge from '../components/AuthorBadge';
import CanonicalSwitch from '../components/CanonicalSwitch';
import { useAuth } from '../context/AuthContext';
import ShareButton from '../components/ShareButton';
import ExportRecordButton from '../components/ExportRecordButton';
import CroppedImage from '../components/ui/CroppedImage';
import { NodeModifierList } from '../components/NodeModifiersPicker';

export default function EquipmentView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { weaponTypesMap, weaponGripsMap } = useWeaponOptions();
  const potionOptions = usePotionOptions();
  const [item, setItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [settingCanonical, setSettingCanonical] = useState(false);

  // Читаємо зі спільного зрізу по всіх чотирьох таблицях: у посиланні лише
  // голий id, вид наперед невідомий — він приходить у відповіді як `type`, і
  // вже за ним ідуть подальші записи.
  useEffect(() => {
    api.get(`/api/equipment/${id}`)
      .then(({ data }) => {
        // Артефакти мають власну View/Form-пару (інші поля — creator/rarity
        // замість зброї/обладунку), тож будь-яке пряме посилання на
        // /equipment/:id артефакта (старе закладка тощо) переадресовуємо туди.
        if (data.item.type === 'artifact') {
          navigate(`/equipment/artifacts/${id}`, { replace: true });
          return;
        }
        setItem(data.item);
        recordView({ type: 'equipment', id, name: data.item.name, href: `/equipment/${id}`, image_url: data.item.image_url, image_crop: data.item.image_crop });
      })
      .catch(() => navigate('/equipment', { replace: true }))
      .finally(() => setLoading(false));
  }, [id]);

  const handleDelete = async () => {
    if (!confirm('Видалити цей предмет?')) return;
    setDeleting(true);
    try {
      await api.delete(`${EQUIPMENT_ENDPOINTS[item.type]}/${id}`);
      removeView('equipment', id);
      navigate(`/equipment/${EQUIPMENT_TYPE_PATHS[item.type]}`);
    } catch {
      setDeleting(false);
    }
  };

  const handleSetCanonical = async (isCanonical) => {
    setSettingCanonical(true);
    try {
      const { data } = await api.patch(`${EQUIPMENT_ENDPOINTS[item.type]}/${id}/canonical`, { is_canonical: isCanonical });
      setItem((prev) => ({ ...prev, is_canonical: data.item.is_canonical }));
    } finally {
      setSettingCanonical(false);
    }
  };

  const handleSetOwner = async (ownerUsername) => {
    const { data } = await api.patch(`${EQUIPMENT_ENDPOINTS[item.type]}/${id}/owner`, { owner_username: ownerUsername });
    // PATCH /owner повертає голий рядок (без owner_username/is_owner/joins) —
    // оновлюємо лише власника.
    setItem((prev) => ({ ...prev, user_id: data.item.user_id, owner_username: ownerUsername, is_owner: data.item.user_id === user?.id }));
  };

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;
  if (!item) return null;

  const isAdmin = user?.role === 'admin';
  const canManageCanonical = isAdmin || user?.role === 'game_master';
  const type = EQUIPMENT_TYPES[item.type] || EQUIPMENT_TYPES.item;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-24 sm:px-6 md:pb-8">
      <Link to={`/equipment/${EQUIPMENT_TYPE_PATHS[item.type]}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-text-dim">
        <ArrowLeft size={15} /> {type.label}
      </Link>

      {/* Макет як у заклинань: ліворуч — зображення, назва, автор; праворуч —
          характеристики й опис. На мобільному — одна колонка. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-6">
        <div className="overflow-hidden rounded-lg border border-border bg-surface lg:sticky lg:top-4 lg:self-start">
          {item.image_url && (
            <div className="aspect-[16/9] w-full overflow-hidden bg-bg">
              <CroppedImage src={item.image_url} crop={item.image_crop} alt={item.name} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface-hover px-4 py-2.5">
            <span className="rounded border border-border px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-text-dim">
              {type.label}
            </span>
            <span className={`text-xs italic ${item.is_canonical ? 'text-gold' : 'text-text-dim'}`}>
              {item.is_canonical ? 'канонічне' : 'спільнота'}
            </span>
            {item.is_public && <span className="text-xs italic text-text-dim">публічне</span>}
          </div>

          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
            <h1 className="font-display text-3xl text-accent">{item.name}</h1>
            <div className="mt-1 flex shrink-0 items-center">
              <ExportRecordButton url={`/api/equipment/export?id=${id}`} filename={`equipment_${id}.json`} />
              <ShareButton />
            </div>
          </div>
          <AuthorBadge
            username={item.owner_username}
            size="sm"
            className="px-5 pb-4"
            onChangeOwner={isAdmin ? handleSetOwner : undefined}
          />
        </div>

        <div className="self-start overflow-hidden rounded-lg border border-border bg-surface">
          <div className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-3">
            {item.is_artifact && <SheetStat label="Артефакт" value={RARITIES[item.rarity]?.label ?? 'Так'} />}
            {item.is_artifact && item.creator && <SheetStat label="Творець" value={item.creator} />}
            {item.damage_die && <SheetStat label="Кубик шкоди" value={item.damage_die} />}
            {item.skill && <SheetStat label="Навичка" value={weaponSkillLabel(item.skill)} />}
            {item.weapon_type && <SheetStat label="Тип зброї" value={weaponTypesMap[item.weapon_type]?.label ?? item.weapon_type} />}
            {item.weapon_grip?.length > 0 && (
              <SheetStat
                label="Особливості"
                value={item.weapon_grip.map((g) => weaponGripsMap[g]?.label ?? g).join(', ')}
              />
            )}
            {item.defense_value != null && <SheetStat label="Пасивний захист" value={item.defense_value} />}
            {item.armor_weight && <SheetStat label="Вага" value={ARMOR_WEIGHTS[item.armor_weight]?.label} />}
            {item.type === 'potion' && (
              <>
                <SheetStat label="Ефект" value={potionOptions.effectsMap[item.effect]?.label ?? item.effect} />
                <SheetStat label="Рівень" value={`${potionOptions.tiersMap[item.potion_tier]?.label ?? item.potion_tier} · d${item.heal_die} за порцію`} />
                <SheetStat label="Розмір" value={`${potionOptions.sizesMap[item.potion_size]?.label ?? item.potion_size} · ${item.portions} ${portionsWord(item.portions)}`} />
              </>
            )}
            {item.price != null && <SheetStat label="Орієнтовна вартість" value={item.price} />}
          </div>

          {item.description && (
            <Section title="Опис">
              <SmartTextReader text={item.description} className="text-[0.95rem] leading-relaxed text-text" />
            </Section>
          )}

          {item.type === 'weapon' && item.modifiers?.length > 0 && (
            <Section title="Модифікатори влучання">
              <div className="text-sm"><NodeModifierList modifiers={item.modifiers} /></div>
            </Section>
          )}

          {item.used_in_spells?.length > 0 && (
            <Section title="Використовується у">
              <div className="flex flex-col gap-1.5">
                {item.used_in_spells.map((s) => (
                  <Link key={s.id} to={`/spellbook/${s.id}`} className="text-sm text-accent hover:underline">
                    {s.name}
                  </Link>
                ))}
              </div>
            </Section>
          )}

          {(item.is_owner || isAdmin || canManageCanonical) && (
            <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-4">
              {(item.is_owner || isAdmin) && (
                <>
                  <Button variant="ghost" to={`/equipment/${id}/edit`}>Редагувати</Button>
                  <Button variant="danger" onClick={handleDelete} disabled={deleting}>
                    {deleting ? 'Видалення...' : 'Видалити'}
                  </Button>
                </>
              )}
              {canManageCanonical && (
                <CanonicalSwitch
                  className="ml-auto"
                  checked={!!item.is_canonical}
                  disabled={settingCanonical}
                  onChange={handleSetCanonical}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SheetStat({ label, value }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-3 py-2">
      <span className="text-[0.65rem] font-semibold uppercase tracking-wide text-text-dim">
        {label}
      </span>
      <span className="text-sm font-semibold text-text">{value ?? '—'}</span>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="border-t border-border">
      <div className="bg-bg px-5 py-2">
        <span className="text-xs font-bold uppercase tracking-wide text-text-dim">{title}</span>
      </div>
      <div className="px-5 py-3.5">{children}</div>
    </div>
  );
}
