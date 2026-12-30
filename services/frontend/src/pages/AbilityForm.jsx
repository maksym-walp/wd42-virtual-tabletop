import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../api/client';
import abilitiesApi from '../api/abilities';
import skillTreeApi from '../api/skillTree';
import npcsApi from '../api/npcs';
import equipmentApi from '../api/equipment';
import { ARCHETYPES } from '../constants/characterSheet';
import { DURATION_UNITS, ABILITY_FORM_FIELDS, pickAbilityFormFields } from '../constants/abilities';
import { COLLECTION_DOMAINS } from '../collectionsDomains';
import Field, { inputClass } from '../components/ui/Field';
import SmartTextarea from '../components/ui/SmartTextarea';
import ImageUploadField from '../components/ui/ImageUploadField';
import Button from '../components/ui/Button';
import { useAuth } from '../context/AuthContext';
import NodePrerequisitePicker from '../components/NodePrerequisitePicker';
import CollectionMembershipPicker from '../components/CollectionMembershipPicker';
import KindSwitch from '../components/KindSwitch';
import AuthorField from '../components/AuthorField';
import EntryFormsSection from '../components/EntryFormsSection';
import RelatedEntryPicker from '../components/RelatedEntryPicker';
import SpellComponentsField from '../components/SpellComponentsField';
import {
  componentsToState, cloneComponentRows, createMissingComponentItems, serializeComponentRows,
} from '../utils/componentRows';
import useEntryForms from '../hooks/useEntryForms';

import { MANEUVER_CHECKS } from '../constants/maneuvers';
import { SKILL_TARGETS } from '../constants/nodeModifiers';
import { DAMAGE_DICE, MAX_DAMAGE_DICE_COUNT } from '../constants/spellbook';

const ARCHETYPE_KEYS = ['fighter', 'spellcaster', 'rogue'];
const domain = COLLECTION_DOMAINS.abilities;

const EMPTY = {
  // За замовчуванням вміння доступне всім трьом архетипам — зняти зайві простіше, ніж обрати з нуля.
  name: '', archetypes: [...ARCHETYPE_KEYS], mechanical_desc: '', narrative_desc: '', is_public: true, is_canonical: true,
  is_maneuver: false, maneuver_skill: '', maneuver_check: 'none', resist_skill: '',
  action_cost: 1, damage_die: '', damage_dice_count: 1, duration_value: '', duration_unit: 'instant', components: [],
  lore_creator: '', lore_creator_npc_id: null,
  prerequisite_node_ids: [], prerequisite_logic: 'or',
  image_url: '', image_crop: null,
  collectionIds: [],
  // Додаткові рівневі форми — { kind, id } + повні знімки ABILITY_FORM_FIELDS;
  // основна форма — це поля вище.
  forms: [],
};

// Серверна форма → стан редактора ('' замість null для інпутів).
function formToState(src) {
  return {
    ...src,
    mechanical_desc: src.mechanical_desc || '',
    narrative_desc: src.narrative_desc || '',
    lore_creator: src.lore_creator || '',
    lore_creator_npc_id: src.lore_creator_npc_id ?? null,
    duration_value: src.duration_value ?? '',
    duration_unit: src.duration_unit || 'instant',
    components: componentsToState(src.components),
    action_cost: src.action_cost ?? 1,
    damage_die: src.damage_die || '',
    damage_dice_count: src.damage_dice_count ?? 1,
  };
}

// Нова форма починається як копія основної. kind — завжди 'primitive' чи
// 'perfected' (id = kind).
function newForm(kind, source) {
  return {
    ...pickAbilityFormFields(source),
    kind,
    id: kind,
    components: cloneComponentRows(source.components),
  };
}

export default function AbilityForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = Boolean(id);
  const { user } = useAuth();
  const canManageCanonical = user?.role === 'admin' || user?.role === 'game_master';

  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [nodes, setNodes] = useState([]);
  const [collections, setCollections] = useState([]);
  const [collectionsLoaded, setCollectionsLoaded] = useState(false);
  const initialCollectionIds = useRef([]);
  const membershipInitialized = useRef(false);
  const [related, setRelated] = useState([]);
  const initialRelatedIds = useRef([]);

  const [npcs, setNpcs] = useState([]);
  const [equipmentItems, setEquipmentItems] = useState([]);
  const formsEditor = useEntryForms({ form, setForm, fields: ABILITY_FORM_FIELDS, newForm });
  const { allForms, activeEntry, current, patchForm, patchFormAt } = formsEditor;

  useEffect(() => {
    skillTreeApi.getNodes().then(setNodes).catch(() => {});
  }, []);

  useEffect(() => {
    npcsApi.list().then(setNpcs).catch(() => {});
  }, []);

  useEffect(() => {
    equipmentApi.getAll().then(setEquipmentItems).catch(() => {});
  }, []);

  useEffect(() => {
    domain.collectionsApi.getAll()
      .then((all) => setCollections(all.filter((c) => c.is_owner)))
      .catch(() => {})
      .finally(() => setCollectionsLoaded(true));
  }, []);

  useEffect(() => {
    if (!isEdit) return;
    api.get(`/api/abilities/${id}`)
      .then(({ data }) => {
        const a = data.ability;
        setForm((f) => ({
          ...f,
          name: a.name, archetypes: a.archetypes || [],
          mechanical_desc: a.mechanical_desc || '', narrative_desc: a.narrative_desc || '', is_public: a.is_public,
          is_maneuver: a.is_maneuver || false,
          maneuver_skill: a.maneuver_skill || '',
          maneuver_check: a.maneuver_check || 'none',
          resist_skill: a.resist_skill || '',
          action_cost: a.action_cost ?? 1,
          damage_die: a.damage_die || '',
          damage_dice_count: a.damage_dice_count ?? 1,
          duration_value: a.duration_value ?? '',
          duration_unit: a.duration_unit || 'instant',
          components: componentsToState(a.components),
          lore_creator: a.lore_creator || '',
          lore_creator_npc_id: a.lore_creator_npc_id ?? null,
          prerequisite_node_ids: a.prerequisite_node_ids || [],
          prerequisite_logic: a.prerequisite_logic || 'or',
          image_url: a.image_url || '', image_crop: a.image_crop || null,
          forms: (a.forms || []).map(formToState),
        }));
      })
      .catch(() => navigate('/abilities'))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (!isEdit) return;
    abilitiesApi.getRelated(id)
      .then((list) => {
        initialRelatedIds.current = list.map((r) => r.id);
        setRelated(list);
      })
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!isEdit || membershipInitialized.current || loading || !collectionsLoaded) return;
    const memberIds = collections.filter((c) => (c.items || []).some((it) => it.id === id)).map((c) => c.id);
    initialCollectionIds.current = memberIds;
    setForm((f) => ({ ...f, collectionIds: memberIds }));
    membershipInitialized.current = true;
  }, [isEdit, loading, collectionsLoaded, collections, id]);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const reconcileCollections = async (itemId) => {
    const before = initialCollectionIds.current;
    const after = form.collectionIds;
    const toAdd = after.filter((cid) => !before.includes(cid));
    const toRemove = before.filter((cid) => !after.includes(cid));
    await Promise.all([
      ...toAdd.map((cid) => domain.collectionsApi.addItem(cid, domain.itemIdField, itemId)),
      ...toRemove.map((cid) => domain.collectionsApi.removeItem(cid, itemId)),
    ]);
  };

  const reconcileRelated = async (abilityId) => {
    const before = initialRelatedIds.current;
    const after = related.map((r) => r.id);
    const toAdd = after.filter((rid) => !before.includes(rid));
    const toRemove = before.filter((rid) => !after.includes(rid));
    await Promise.all([
      ...toAdd.map((rid) => abilitiesApi.addRelated(abilityId, rid)),
      ...toRemove.map((rid) => abilitiesApi.removeRelated(abilityId, rid)),
    ]);
  };

  const toggleArchetype = (key) => {
    setForm((f) => ({
      ...f,
      archetypes: f.archetypes.includes(key)
        ? f.archetypes.filter((a) => a !== key)
        : [...f.archetypes, key],
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Вкажи назву вміння'); return; }
    if (form.archetypes.length === 0) { setError('Обери хоча б один архетип'); return; }
    setSaving(true);
    setError('');
    try {
      const createdIds = await createMissingComponentItems([form, ...form.forms].map((l) => l.components));
      const serializeForm = (src) => ({
        ...pickAbilityFormFields(src),
        components: serializeComponentRows(src.components, createdIds),
        duration_value: src.duration_value === '' || src.duration_value == null ? null : Number(src.duration_value),
      });
      const { collectionIds, forms, ...rest } = form;
      const payload = {
        ...rest,
        ...serializeForm(form),
        forms: forms.map((f) => ({ ...serializeForm(f), kind: f.kind, id: f.id })),
        image_url: form.image_url || null,
        image_crop: form.image_url ? (form.image_crop || null) : null,
      };
      if (isEdit) {
        await api.put(`/api/abilities/${id}`, payload);
        await reconcileCollections(id);
        await reconcileRelated(id);
        navigate(`/abilities/${id}`);
      } else {
        const { data } = await api.post('/api/abilities/', payload);
        await reconcileCollections(data.ability.id);
        await reconcileRelated(data.ability.id);
        navigate(`/abilities/${data.ability.id}`);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Помилка збереження');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;

  // Поля "Механіка й описи"+"Автор" для ОДНІЄЇ форми — раз на мобільному
  // (активна вкладка), раз на колонку в десктопній сітці.
  const renderFormFields = (entry, patch) => (
    <>
      {form.is_maneuver && (
        <div className="mb-4 flex flex-wrap gap-3">
          <Field label="Вартість у діях">
            <select className={inputClass} value={entry.action_cost ?? 1} onChange={(e) => patch({ action_cost: Number(e.target.value) })}>
              {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="Кубик шкоди">
            <select className={inputClass} value={entry.damage_die ?? ''} onChange={(e) => patch({ damage_die: e.target.value })}>
              <option value="">Без шкоди</option>
              {DAMAGE_DICE.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          {entry.damage_die && (
            <Field label="Кількість кубиків">
              <input
                type="number" min={1} max={MAX_DAMAGE_DICE_COUNT} className={inputClass} value={entry.damage_dice_count ?? 1}
                onChange={(e) => patch({ damage_dice_count: Number(e.target.value) || 1 })}
              />
            </Field>
          )}
        </div>
      )}
      <Field label="Тривалість" className="mb-4">
        <div className="flex gap-2">
          {entry.duration_unit !== 'instant' && entry.duration_unit !== 'permanent' && (
            <input
              type="number" min={1} className={`${inputClass} !w-20 shrink-0`} value={entry.duration_value}
              onChange={(e) => patch({ duration_value: e.target.value })}
            />
          )}
          <select className={`${inputClass} min-w-0 flex-1`} value={entry.duration_unit} onChange={(e) => patch({ duration_unit: e.target.value })}>
            {Object.entries(DURATION_UNITS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
      </Field>
      <Field label="Компоненти" className="mb-4">
        <SpellComponentsField
          components={entry.components}
          onChange={(next) => patch({ components: next })}
          equipmentItems={equipmentItems}
        />
      </Field>
      <SmartTextarea
        label="Механічний опис" className="mb-4"
        value={entry.mechanical_desc} onChange={(e) => patch({ mechanical_desc: e.target.value })}
        rows={4}
        placeholder="Що відбувається механічно, коли персонаж використовує це вміння..."
      />
      <SmartTextarea
        label="Наративний опис" className="mb-4"
        value={entry.narrative_desc} onChange={(e) => patch({ narrative_desc: e.target.value })}
        rows={3}
        placeholder="Як це виглядає та відчувається у світі гри..."
      />
      <AuthorField
        name={entry.lore_creator}
        npcId={entry.lore_creator_npc_id}
        onChange={({ name, npc_id }) => patch({ lore_creator: name, lore_creator_npc_id: npc_id })}
        npcs={npcs}
        label="Творець"
        hint="Необов'язкове лорне поле — вкажи ім'я персонажа з бестіарію або впиши довільне"
      />
    </>
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 pb-32 sm:px-6 md:pb-8 lg:max-w-6xl">
      <Link to="/abilities" className="mb-3 inline-flex items-center gap-1.5 text-sm text-text-dim">
        <ArrowLeft size={15} /> Вміння
      </Link>

      <h1 className="mb-6 font-display text-2xl text-accent">
        {isEdit ? 'Редагування вміння' : 'Нове вміння'}
      </h1>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <FormSection title="Загальне">
          <Field label="Тип" className="mb-4">
            <KindSwitch kinds={domain.kindSwitch} active="ability" />
          </Field>

          <Field label="Назва" className="mb-4">
            <input type="text" className={inputClass} value={form.name} onChange={set('name')} required maxLength={200} />
          </Field>

          <Field label="Доступно архетипам" className="mb-4">
            <div className="flex flex-wrap gap-3">
              {ARCHETYPE_KEYS.map((key) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={form.archetypes.includes(key)}
                    onChange={() => toggleArchetype(key)}
                    className="h-5 w-5 accent-accent"
                  />
                  {ARCHETYPES[key].label}
                </label>
              ))}
            </div>
          </Field>

          <label className="mb-4 flex cursor-pointer items-center gap-2.5 text-sm text-text">
            <input
              type="checkbox" checked={form.is_maneuver}
              onChange={(e) => setForm((f) => ({ ...f, is_maneuver: e.target.checked }))}
              className="h-5 w-5 accent-accent"
            />
            Може бути використано як маневр (дія в бою)
          </label>

          {form.is_maneuver && (
            <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Спосіб перевірки">
                <select className={inputClass} value={form.maneuver_check} onChange={set('maneuver_check')}>
                  {MANEUVER_CHECKS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </Field>
              {form.maneuver_check !== 'none' && (
                <Field label="Навичка виконавця">
                  <select className={inputClass} value={form.maneuver_skill} onChange={set('maneuver_skill')} required>
                    <option value="">— оберіть —</option>
                    {SKILL_TARGETS.map((s) => <option key={s.key} value={s.key}>{s.group} · {s.label}</option>)}
                  </select>
                </Field>
              )}
              {['resist', 'contest'].includes(form.maneuver_check) && (
                <Field label="Навичка цілі">
                  <select className={inputClass} value={form.resist_skill} onChange={set('resist_skill')} required>
                    <option value="">— оберіть —</option>
                    {SKILL_TARGETS.map((s) => <option key={s.key} value={s.key}>{s.group} · {s.label}</option>)}
                  </select>
                </Field>
              )}
            </div>
          )}

          <ImageUploadField
            value={form.image_url}
            onChange={(url) => setForm((f) => ({ ...f, image_url: url }))}
            crop={form.image_crop}
            onCropChange={(crop) => setForm((f) => ({ ...f, image_crop: crop }))}
            entityType="item"
          />
        </FormSection>

        <FormSection title="Форми">
          <EntryFormsSection forms={formsEditor} fieldsHint="Тривалість, компоненти, описи й автор нижче" />
        </FormSection>

        <FormSection title={allForms.length > 1 ? `Механіка й описи · ${activeEntry.label}` : 'Механіка й описи'}>
          <div className="lg:hidden">{renderFormFields(current, patchForm)}</div>
          {allForms.length > 1 ? (
            <div className={`hidden gap-6 lg:grid ${allForms.length === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}`}>
              {allForms.map((f) => (
                <div key={f.key} className="min-w-0">
                  <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
                    <span className="text-sm font-bold text-accent">{f.label}</span>
                    {f.key !== 'main' && (
                      <button
                        type="button"
                        onClick={() => formsEditor.removeForm(f.key, f.label)}
                        className="text-xs text-text-dim hover:text-danger"
                      >
                        Видалити
                      </button>
                    )}
                  </div>
                  {renderFormFields(f, (patch) => patchFormAt(f.key, patch))}
                </div>
              ))}
            </div>
          ) : (
            <div className="hidden lg:block">{renderFormFields(current, patchForm)}</div>
          )}
        </FormSection>

        <FormSection title="Рівноцінні / альтернативні">
          <RelatedEntryPicker
            serviceKey="abilities"
            excludeId={id}
            value={related}
            onChange={setRelated}
            label="Додати вміння"
          />
        </FormSection>

        <FormSection title="Вимоги дерева розвитку">
          <NodePrerequisitePicker
            nodes={nodes.filter((n) => form.archetypes.includes(n.archetype))}
            value={form}
            onChange={(next) => setForm((f) => ({ ...f, ...next }))}
          />
        </FormSection>

        <FormSection title="Колекції">
          <CollectionMembershipPicker
            collections={collections}
            basePath={domain.basePath}
            value={form.collectionIds}
            onChange={(ids) => setForm((f) => ({ ...f, collectionIds: ids }))}
          />
        </FormSection>

        <FormSection title="Налаштування">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-text">
            <input
              type="checkbox" checked={form.is_public}
              onChange={(e) => setForm((f) => ({ ...f, is_public: e.target.checked }))}
              className="h-5 w-5 accent-accent"
            />
            Публічне — видиме всім гравцям
          </label>
          {/* Лише при створенні — далі канонічність перемикається на сторінці запису. */}
          {!isEdit && canManageCanonical && (
            <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-sm text-text">
              <input
                type="checkbox" checked={form.is_canonical}
                onChange={(e) => setForm((f) => ({ ...f, is_canonical: e.target.checked }))}
                className="h-5 w-5 accent-accent"
              />
              Канонічне — офіційне вміння світу
            </label>
          )}
        </FormSection>

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 flex justify-end gap-3 border-t border-border bg-surface px-4 py-3 md:static md:border-0 md:bg-transparent md:px-0 md:py-0">
          <Button type="button" variant="ghost" to={isEdit ? `/abilities/${id}` : '/abilities'}>
            Скасувати
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Збереження...' : 'Зберегти'}
          </Button>
        </div>
      </form>
    </div>
  );
}

function FormSection({ title, children }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="border-b border-border bg-bg px-4 py-2">
        <span className="text-xs font-bold uppercase tracking-wide text-text-dim">{title}</span>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}
