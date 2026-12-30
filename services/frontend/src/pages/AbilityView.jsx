import { useState, useEffect } from 'react';
import { MANEUVER_CHECK_LABEL } from '../constants/maneuvers';
import { TARGET_LABELS } from '../constants/nodeModifiers';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../api/client';
import { ARCHETYPES, ARCHETYPE_COLORS as ARCHETYPE_COLORS_LIGHT, ARCHETYPE_COLORS_DARK } from '../constants/characterSheet';
import { formatDuration, abilityForms } from '../constants/abilities';
import { recordView, removeView } from '../utils/recentlyViewed';
import Button from '../components/ui/Button';
import ReqBadge from '../components/ui/ReqBadge';
import AuthorBadge from '../components/AuthorBadge';
import CanonicalSwitch from '../components/CanonicalSwitch';
import ComponentsList from '../components/ComponentsList';
import SmartTextReader from '../components/SmartTextReader';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import ShareButton from '../components/ShareButton';
import ExportRecordButton from '../components/ExportRecordButton';
import CroppedImage from '../components/ui/CroppedImage';

export default function AbilityView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { theme } = useTheme();
  const ARCHETYPE_COLORS = theme === 'dark' ? ARCHETYPE_COLORS_DARK : ARCHETYPE_COLORS_LIGHT;
  const [ability, setAbility] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [settingCanonical, setSettingCanonical] = useState(false);
  // ?form=<key> — відкрити одразу конкретну форму (посилання з дерева розвитку).
  const [searchParams] = useSearchParams();
  const [activeForm, setActiveForm] = useState(searchParams.get('form') || 'main');

  useEffect(() => {
    api.get(`/api/abilities/${id}`)
      .then(({ data }) => {
        setAbility(data.ability);
        setActiveForm(searchParams.get('form') || 'main');
        recordView({ type: 'ability', id, name: data.ability.name, href: `/abilities/${id}`, image_url: data.ability.image_url, image_crop: data.ability.image_crop });
      })
      .catch(() => navigate('/abilities', { replace: true }))
      .finally(() => setLoading(false));
  }, [id]);

  const handleDelete = async () => {
    if (!confirm('Видалити це вміння?')) return;
    setDeleting(true);
    try {
      await api.delete(`/api/abilities/${id}`);
      removeView('ability', id);
      navigate('/abilities');
    } catch {
      setDeleting(false);
    }
  };

  const handleSetCanonical = async (isCanonical) => {
    setSettingCanonical(true);
    try {
      const { data } = await api.patch(`/api/abilities/${id}/canonical`, { is_canonical: isCanonical });
      setAbility((prev) => ({ ...prev, is_canonical: data.ability.is_canonical }));
    } finally {
      setSettingCanonical(false);
    }
  };

  const handleSetOwner = async (ownerUsername) => {
    const { data } = await api.patch(`/api/abilities/${id}/owner`, { owner_username: ownerUsername });
    // PATCH /owner повертає голий рядок (без owner_username/is_owner/joins) —
    // оновлюємо лише власника.
    setAbility((prev) => ({ ...prev, user_id: data.ability.user_id, owner_username: ownerUsername, is_owner: data.ability.user_id === user?.id }));
  };

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;
  if (!ability) return null;

  const isAdmin = user?.role === 'admin';
  const canManageCanonical = isAdmin || user?.role === 'game_master';
  const forms = abilityForms(ability);
  // Поля форми (тривалість, описи, автор) — з обраної форми; решта — з ability.
  const shown = forms.find((f) => f.key === activeForm) ?? forms.find((f) => f.key === 'main');

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-24 sm:px-6 md:pb-8">
      <Link to="/abilities" className="mb-4 inline-flex items-center gap-1.5 text-sm text-text-dim">
        <ArrowLeft size={15} /> Вміння
      </Link>

      {/* Той самий макет, що в заклинань: ліворуч — лор (назва, автор, форми,
          наративний опис), праворуч — механіка. На мобільному — одна колонка. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-6">
        <div className="overflow-hidden rounded-lg border border-border bg-surface lg:sticky lg:top-4 lg:self-start">
          {ability.image_url && (
            <div className="aspect-[16/9] w-full overflow-hidden bg-bg">
              <CroppedImage src={ability.image_url} crop={ability.image_crop} alt={ability.name} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-hover px-4 py-2.5">
            {(ability.archetypes ?? []).map((a) => (
              <span
                key={a}
                className="rounded border px-2 py-0.5 text-xs font-bold uppercase tracking-wide"
                style={{ borderColor: ARCHETYPE_COLORS[a]?.color, color: ARCHETYPE_COLORS[a]?.color }}
              >
                {ARCHETYPES[a]?.label ?? a}
              </span>
            ))}
            {ability.is_maneuver && (
              <span className="rounded border border-gold/60 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-gold">
                Маневр · {formatDuration(shown.duration_value, shown.duration_unit)}
              </span>
            )}
            <span className={`text-xs italic ${ability.is_canonical ? 'text-gold' : 'text-text-dim'}`}>
              {ability.is_canonical ? 'канонічне' : 'спільнота'}
            </span>
            {ability.is_public && <span className="text-xs italic text-text-dim">публічне</span>}
          </div>

          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
            <h1 className="font-display text-3xl text-accent">{ability.name}</h1>
            <div className="mt-1 flex shrink-0 items-center">
              <ExportRecordButton url={`/api/abilities/export?id=${id}`} filename={`ability_${id}.json`} />
              <ShareButton />
            </div>
          </div>
          <AuthorBadge
            username={ability.owner_username}
            size="sm"
            className="px-5 pb-2"
            onChangeOwner={isAdmin ? handleSetOwner : undefined}
          />

          {shown.lore_creator && (
            <p className="px-5 pb-3 text-sm text-text-dim">
              Творець:{' '}
              {shown.lore_creator_npc_id
                ? <Link to={`/npcs/${shown.lore_creator_npc_id}`} className="text-accent hover:underline">{shown.lore_creator}</Link>
                : <span className="text-text">{shown.lore_creator}</span>}
            </p>
          )}

          {forms.length > 1 && (
            <Section title="Форми">
              <div className="flex flex-wrap gap-1.5">
                {forms.map((f) => (
                  <button
                    key={f.key} type="button"
                    onClick={() => setActiveForm(f.key)}
                    className={`rounded border px-3 py-1 text-xs font-semibold transition-colors ${
                      shown.key === f.key ? 'border-accent bg-accent/10 text-accent' : 'border-border text-text-dim'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </Section>
          )}

          {shown.narrative_desc && (
            <Section title="Наративний опис">
              <SmartTextReader text={shown.narrative_desc} className="text-[0.95rem] italic leading-relaxed text-text-dim" />
            </Section>
          )}
        </div>

        <div className="self-start overflow-hidden rounded-lg border border-border bg-surface">
          {forms.length > 1 && (
            <div className="border-b border-border bg-surface-hover px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-text-dim">
              {shown.label}
            </div>
          )}

          <div className="grid grid-cols-2 gap-px border-b border-border bg-border">
            <SheetStat label="Тип" value={ability.is_maneuver ? 'Маневр' : 'Вміння'} />
            <SheetStat label="Тривалість" value={formatDuration(shown.duration_value, shown.duration_unit)} />
            {ability.is_maneuver && (
              <>
                <SheetStat label="Вартість" value={`${shown.action_cost ?? ability.action_cost ?? 1} д.`} />
                <SheetStat label="Шкода" value={shown.damage_die ? `${shown.damage_dice_count ?? 1}${shown.damage_die}` : '—'} />
                <SheetStat label="Перевірка" value={MANEUVER_CHECK_LABEL[ability.maneuver_check] ?? '—'} />
                <SheetStat label="Навички" value={[ability.maneuver_skill, ability.resist_skill].filter(Boolean).map((k) => TARGET_LABELS[k] ?? k).join(' → ') || '—'} />
              </>
            )}
          </div>

          {shown.components?.length > 0 && (
            <Section title="Компоненти">
              <ComponentsList components={shown.components} />
            </Section>
          )}

          {shown.mechanical_desc && (
            <Section title="Механічний опис">
              <SmartTextReader text={shown.mechanical_desc} className="text-[0.95rem] leading-relaxed text-text" />
            </Section>
          )}

          {ability.prerequisite_nodes?.length > 0 && (
            <Section title="Вимоги дерева розвитку">
              <div className="flex flex-col gap-1.5">
                {ability.prerequisite_nodes.map((n) => (
                  <span key={n.id} className="flex items-center gap-1.5 text-sm text-text">
                    <ReqBadge type={ability.prerequisite_logic === 'and' ? 'required' : 'optional'} />
                    {n.title}
                  </span>
                ))}
              </div>
            </Section>
          )}

          {(ability.is_owner || isAdmin || canManageCanonical) && (
            <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-4">
              {(ability.is_owner || isAdmin) && (
                <>
                  <Button variant="ghost" to={`/abilities/${id}/edit`}>Редагувати</Button>
                  <Button variant="danger" onClick={handleDelete} disabled={deleting}>
                    {deleting ? 'Видалення...' : 'Видалити'}
                  </Button>
                </>
              )}
              {canManageCanonical && (
                <CanonicalSwitch
                  className="ml-auto"
                  checked={!!ability.is_canonical}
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
      <span className="text-sm font-semibold text-text">{value || '—'}</span>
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
