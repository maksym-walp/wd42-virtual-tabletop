import equipmentApi from './api/equipment';
import abilitiesApi from './api/abilities';
import spellbookApi from './api/spellbook';
import npcsApi from './api/npcs';
import bestiaryApi from './api/bestiary';
import { locationsApi, regionsApi } from './api/maps';
import { createCollectionsApi } from './api/collections';
import { EQUIPMENT_TYPES } from './constants/equipment';
import { RARITIES } from './constants/artifacts';
import { natureLabels } from './constants/spellbook';

// One config per catalog service that owns a `collections` module —
// drives the generic CollectionsList/CollectionForm/CollectionView pages
// so each domain doesn't need its own near-identical copies.
export const COLLECTION_DOMAINS = {
  equipment: {
    title: 'Спорядження',
    basePath: '/equipment',
    itemLabel: 'предметів',
    collectionsApi: createCollectionsApi('/api/equipment/collections/'),
    catalogApi: equipmentApi,
    itemIdField: 'item_id',
    // Артефакти — теж вид спорядження (item.type === 'artifact'), але з
    // власною View/Form-парою (/equipment/artifacts/:id), тож посилання на
    // них іде окремо від решти трьох видів, які веде спільний EquipmentView.
    itemLink: (item) => (item.type === 'artifact' ? `/equipment/artifacts/${item.id}` : `/equipment/${item.id}`),
    itemMeta: (item) => [
      EQUIPMENT_TYPES[item.type]?.label,
      item.damage_die,
      item.defense_value != null ? `захист ${item.defense_value}` : null,
      item.heal_die ? `зцілення d${item.heal_die}` : null,
      item.portions ? `порцій: ${item.portions}` : null,
      RARITIES[item.rarity]?.label,
      item.creator,
    ].filter(Boolean).join(' · '),
    // Equipment items have no prerequisite_node_ids concept of their own
    // (unlike abilities/spells), so equipment collections don't
    // carry a skill-tree node dependency either — nothing for it to inherit into.
    supportsPrerequisites: false,
    // Equipment has four browsable lists (one per type-table, artifacts
    // included since 51-merge-artifacts-into-equipment.sql) alongside
    // Колекції, same reason compendium overrides this — see getDomainTabs().
    tabs: [
      { to: '/equipment/weapon', label: 'Зброя' },
      { to: '/equipment/armor', label: 'Обладунки' },
      { to: '/equipment/items', label: 'Предмети' },
      { to: '/equipment/artifacts', label: 'Артефакти' },
      { to: '/equipment/potions', label: 'Зілля' },
      { to: '/equipment/collections', label: 'Колекції' },
    ],
    // The five kinds a creation form's "Тип" row (KindSwitch) can offer.
    // weapon/armor/item share a table-switching form (EquipmentForm) and so
    // can switch in place; artifact/collection each live on their own page
    // with their own field set, so switching to them is always a navigation
    // to a fresh "new" form rather than a local state change.
    kindSwitch: [
      { key: 'weapon',     label: 'Зброя',      newPath: '/equipment/new?type=weapon' },
      { key: 'armor',      label: 'Обладунок',  newPath: '/equipment/new?type=armor' },
      { key: 'item',       label: 'Предмет',    newPath: '/equipment/new?type=item' },
      { key: 'artifact',   label: 'Артефакт',   newPath: '/equipment/artifacts/new' },
      { key: 'potion',     label: 'Зілля',      newPath: '/equipment/new?type=potion' },
      { key: 'collection', label: 'Колекція',   newPath: '/equipment/collections/new' },
    ],
  },
  abilities: {
    title: 'Вміння',
    basePath: '/abilities',
    itemLabel: 'записів',
    collectionsApi: createCollectionsApi('/api/abilities/collections/'),
    catalogApi: abilitiesApi,
    itemIdField: 'item_id',
    itemLink: (item) => `/abilities/${item.id}`,
    itemMeta: (item) => (item.archetypes || []).join(', '),
    supportsPrerequisites: true,
    // Single browsable list (вміння, маневри — since 72-merge-maneuvers-into-
    // ability-entries.sql — are just abilities with is_maneuver=true) plus
    // Колекції, same pattern as spellbook below.
    tabs: [
      { to: '/abilities', label: 'Вміння', end: true },
      { to: '/abilities/collections', label: 'Колекції' },
    ],
    kindSwitch: [
      { key: 'ability',    label: 'Вміння',    newPath: '/abilities/new' },
      { key: 'collection', label: 'Колекція',  newPath: '/abilities/collections/new' },
    ],
  },
  spellbook: {
    title: 'Заклинання',
    basePath: '/spellbook',
    itemLabel: 'заклинань',
    collectionsApi: createCollectionsApi('/api/spellbook/collections/'),
    catalogApi: spellbookApi,
    itemIdField: 'spell_id',
    itemLink: (item) => `/spellbook/${item.id}`,
    itemMeta: (item) => natureLabels(item.nature),
    // Spells depend on the tree only through opened traditions and
    // complexity (character-sheet spell-access.model.js), not on nodes.
    supportsPrerequisites: false,
    // Traditions used to be a plain button off to the side, linking out to
    // what felt like a separate page — now it's a tab alongside Колекції,
    // same reasoning as equipment/compendium's multi-tab override below.
    tabs: [
      { to: '/spellbook', label: 'Заклинання', end: true },
      { to: '/spellbook/traditions', label: 'Традиції' },
      { to: '/spellbook/collections', label: 'Колекції' },
    ],
    // Traditions are admin/game_master-only to create (TraditionForm itself
    // enforces this) — callers filter the 'tradition' entry out for users
    // without that role instead of hardcoding the check here.
    kindSwitch: [
      { key: 'spell',      label: 'Заклинання', newPath: '/spellbook/new' },
      { key: 'tradition',  label: 'Традиція',   newPath: '/spellbook/traditions/new' },
      { key: 'collection', label: 'Колекція',   newPath: '/spellbook/collections/new' },
    ],
  },
  // Компендіум — вікі-довідник (види/підвиди/раси/народи) без власних
  // колекцій: збірки є лише в бестіарію та НІПів. Види (species) і Раси
  // (races) переглядаються одним злитим списком — див.
  // CompendiumTaxonomyList.jsx — хоча на бекенді це два окремі каталоги.
  // Немає collectionsApi, тож CollectionsList/Form/View сюди не підключені.
  compendium: {
    title: 'Компендіум',
    basePath: '/compendium',
    tabs: [
      { to: '/compendium', label: 'Народи та види', end: true },
    ],
    kindSwitch: [
      { key: 'species', label: 'Вид',  newPath: '/compendium/species/new' },
      { key: 'race',    label: 'Раса', newPath: '/compendium/races/new' },
    ],
  },
  bestiary: {
    title: 'Бестіарій',
    basePath: '/bestiary',
    itemLabel: 'істот',
    collectionsApi: createCollectionsApi('/api/bestiary/collections/'),
    catalogApi: { getAll: () => bestiaryApi.list() },
    itemIdField: 'creature_id',
    itemLink: (item) => `/bestiary/${item.id}`,
    itemMeta: () => '',
    supportsPrerequisites: false,
    // No "official vs community" concept here (unlike equipment/spellbook/
    // abilities) — no is_canonical column, no /canonical endpoint.
    supportsCanonical: false,
    kindSwitch: [
      { key: 'creature',   label: 'Істота',   newPath: '/bestiary/new' },
      { key: 'collection', label: 'Колекція', newPath: '/bestiary/collections/new' },
    ],
  },
  npcs: {
    title: 'НІПи',
    basePath: '/npcs',
    itemLabel: 'НІПів',
    collectionsApi: createCollectionsApi('/api/npcs/collections/'),
    catalogApi: { getAll: () => npcsApi.list() },
    itemIdField: 'npc_id',
    itemLink: (item) => `/npcs/${item.id}`,
    itemMeta: () => '',
    supportsPrerequisites: false,
    supportsCanonical: false,
    // NPCs and their factions browse side by side, alongside Колекції.
    tabs: [
      { to: '/npcs', label: 'НІПи', end: true },
      { to: '/npcs/factions', label: 'Фракції' },
      { to: '/npcs/collections', label: 'Колекції' },
    ],
    kindSwitch: [
      { key: 'npc',        label: 'НІП',      newPath: '/npcs/new' },
      { key: 'faction',    label: 'Фракція',  newPath: '/npcs/factions/new' },
      { key: 'collection', label: 'Колекція', newPath: '/npcs/collections/new' },
    ],
  },
  // Мапи: колекції тримають і локації, і регіони разом (item.kind). Кожна
  // мапа має власну автоколекцію (collection.map_id), куди сервіс сам додає
  // всі закріплені на ній локації й розміщені регіони.
  maps: {
    title: 'Мапи',
    basePath: '/maps',
    itemLabel: 'записів',
    collectionsApi: createCollectionsApi('/api/maps/collections/'),
    catalogApi: {
      getAll: async () => {
        const [locations, regions] = await Promise.all([locationsApi.list(), regionsApi.list()]);
        return [
          ...locations.map((l) => ({ ...l, kind: 'location' })),
          ...regions.map((r) => ({ ...r, kind: 'region' })),
        ].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
      },
    },
    itemIdField: 'item_id',
    itemLink: (item) => (item.kind === 'region' ? `/regions/${item.id}` : `/locations/${item.id}`),
    itemMeta: (item) => [item.kind === 'region' ? 'Регіон' : 'Локація', ...(item.types || [])].join(' · '),
    supportsPrerequisites: false,
    tabs: [
      { to: '/maps', label: 'Мапи', end: true },
      { to: '/maps/locations', label: 'Локації' },
      { to: '/maps/regions', label: 'Регіони' },
      { to: '/maps/collections', label: 'Колекції' },
    ],
    kindSwitch: [
      { key: 'collection', label: 'Колекція', newPath: '/maps/collections/new' },
    ],
  },
};

// The tab bar every catalog service shows (CatalogTabs) — a domain with a
// single browsable list just gets [catalog, Колекції]; equipment/abilities/
// spellbook/compendium/npcs override this via their own `tabs` above.
export function getDomainTabs(domainKey) {
  const domain = COLLECTION_DOMAINS[domainKey];
  return domain.tabs || [
    { to: domain.basePath, label: domain.title, end: true },
    { to: `${domain.basePath}/collections`, label: 'Колекції' },
  ];
}
