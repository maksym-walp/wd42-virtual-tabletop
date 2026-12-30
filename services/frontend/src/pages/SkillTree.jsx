import { useState, useEffect, useMemo, useRef } from 'react';
import {
  X, Link2, Plus, Download, Upload, Pencil, Trash2, Maximize2, GitBranch, Palette, Copy, ListChecks,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import skillTreeApi from '../api/skillTree';
import abilitiesApi from '../api/abilities';
import { createCollectionsApi } from '../api/collections';
import mediaApi, { MAX_UPLOAD_BYTES, ACCEPTED_IMAGE_TYPES } from '../api/media';
import NodeGrantsPicker from '../components/NodeGrantsPicker';
import NodeSpellAccessPicker from '../components/NodeSpellAccessPicker';
import CastSkillOptionsPicker from '../components/CastSkillOptionsPicker';
import NodeInspirationPicker, { NodeInspirationList } from '../components/NodeInspirationPicker';
import NodeModifiersPicker, { NodeModifierList } from '../components/NodeModifiersPicker';
import useMagicForms from '../hooks/useMagicForms';
import { downloadJsonFile } from '../utils/downloadJson';
import { buildSkillTreeImportTemplate } from '../utils/skillTreeImportTemplate';
import { ARCHETYPES, ARCHETYPE_COLORS as ARCHETYPE_COLORS_LIGHT, ARCHETYPE_COLORS_DARK } from '../constants/characterSheet';
import { isIconUrl } from '../constants/maps';
import { useTheme } from '../context/ThemeContext';
import useSvgPanZoom from '../hooks/useSvgPanZoom';
import {
  computeLayoutFor, DEFAULT_TREE_SETTINGS, reorderCluster, straightEdgePath, computeFitTransform, ancestorClosure,
} from '../utils/skillTreeLayout';
import Sheet from '../components/ui/Sheet';
import SidePanel, { useSidePanelShift } from '../components/ui/SidePanel';
import { inputClass } from '../components/ui/Field';
import Button from '../components/ui/Button';
import ReqBadge from '../components/ui/ReqBadge';
import SmartTextarea from '../components/ui/SmartTextarea';
import { NodeGainsSummary, GrantList, nodeSpellAccessLines } from '../components/NodeGrants';
import SmartTextReader from '../components/SmartTextReader';
import SkillTreeBackdrop from '../components/SkillTreeBackdrop';
import SkillTreeViewSheet from '../components/SkillTreeViewSheet';

const NODE_R = 24;
const NODE_ICON_SIZE = NODE_R * 1.3; // uploaded-image icon size — stays inside the circle (half-diagonal < NODE_R)
const ARROW_GAP = 6; // extra clearance beyond a node's radius before the arrowhead
const EDGE_HIT_WIDTH = 16; // invisible click target width along an edge, wide enough to hit comfortably
const DRAG_CLICK_THRESHOLD_PX = 5; // movement past this during a node drag suppresses the trailing click

export default function SkillTree() {
  const { user } = useAuth();
  const isGM = user?.role === 'game_master' || user?.role === 'admin';
  const { theme } = useTheme();
  const ARCHETYPE_COLORS = theme === 'dark' ? ARCHETYPE_COLORS_DARK : ARCHETYPE_COLORS_LIGHT;

  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [treeSettings, setTreeSettings] = useState({}); // per-tab { layout, background_url }, keyed by archetype
  const [viewSheetOpen, setViewSheetOpen] = useState(false);

  // Catalogs offered by the node form's "видає / робить доступним" picker and
  // its alternative-cast-skill picker — also resolve names/cards for
  // everyone in view mode. magicForms comes from the admin-edited cache
  // (useMagicForms), the rest from a one-shot fetch.
  const { magicForms } = useMagicForms();
  const [grantCatalogs, setGrantCatalogs] = useState({
    abilities: [], abilityCollections: [],
  });
  useEffect(() => {
    Promise.all([
      abilitiesApi.getAll().catch(() => []),
      createCollectionsApi('/api/abilities/collections/').getAll().catch(() => []),
    ]).then(([abilities, abilityCollections]) => {
      setGrantCatalogs((prev) => ({ ...prev, abilities, abilityCollections }));
    });
  }, []);
  const catalogs = { ...grantCatalogs, magicForms };

  const [activeArchetype, setActiveArchetype] = useState('fighter');
  const [importPrompt, setImportPrompt] = useState(null); // { data } — partial-node import awaiting a parent choice

  const panZoom = useSvgPanZoom({ initial: { x: 120, y: 120, k: 1 } });
  const { transform, setTransform } = panZoom;
  const svgRef = useRef(null);
  const dragMovedRef = useRef(false); // true once a node drag exceeds the click-vs-drag threshold
  const pendingCenterRef = useRef(false); // armed on each (re)load so the next render centers on the root node

  const [selectedNode, setSelectedNode] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [connectMode, setConnectMode] = useState(false);
  const [connectSource, setConnectSource] = useState(null);
  const [dragState, setDragState] = useState(null); // { nodeId, startClientX, startClientY, offsetX, offsetY }
  const [tooltip, setTooltip] = useState(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState(null); // thickens/accents the hovered edge so its clickability reads as obvious

  // Масове редагування (лише режим редагування GM): у режимі вибору — або
  // Shift/Ctrl/⌘-кліком — клік по вузлу додає/прибирає його з вибірки, а
  // «Змінити разом» відкриває форму спільних змін для всіх обраних.
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkIds, setBulkIds] = useState(() => new Set());
  const [bulkFormOpen, setBulkFormOpen] = useState(false);
  const exitBulk = () => { setBulkMode(false); setBulkIds(new Set()); setBulkFormOpen(false); };
  const toggleBulkId = (id) => setBulkIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // Clicking a node in edit mode opens this action menu instead of jumping
  // straight to a panel; clicking an edge opens the settings modal. Both
  // store just the id and look the current object up live each render, so
  // an in-place edit/toggle is reflected immediately without closing/reopening.
  const [actionMenuNodeId, setActionMenuNodeId] = useState(null);
  const [connectionsNodeId, setConnectionsNodeId] = useState(null);
  const [edgeModalId, setEdgeModalId] = useState(null);

  // Layout is always fully derived from the graph — no stored pixel
  // coordinates. `pos_x` on a node is only a manual tie-break rank within its
  // sibling cluster (see utils/skillTreeLayout.js); `pos_y` is unused. The tab's
  // saved setting picks the classic tree or the radial star.
  const activeSettings = { ...DEFAULT_TREE_SETTINGS, ...treeSettings[activeArchetype] };
  const layout = useMemo(
    () => computeLayoutFor(activeSettings.layout, nodes, edges),
    [activeSettings.layout, nodes, edges],
  );
  const { levels, positions, clusterKeyOf } = layout;
  const isStar = layout.mode === 'star';

  // Hovering or selecting a node highlights its chain of prerequisites and
  // dims everything else — skipped mid-drag/connect so it doesn't fight those.
  const highlightSourceId = !connectMode && !dragState ? (tooltip?.node?.id ?? selectedNode?.id) : null;
  const highlightSet = highlightSourceId ? ancestorClosure(highlightSourceId, edges) : null;

  const [nodeForm, setNodeForm] = useState(null);
  useSidePanelShift(!!selectedNode && !nodeForm, setTransform);
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState(null); // { type: 'success' | 'error', text }
  const toastTimeoutRef = useRef(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => setToast(null), 2500);
  };

  const importRef = useRef(null);

  const loadTree = (archetype) => {
    setLoading(true);
    pendingCenterRef.current = true;
    Promise.all([
      skillTreeApi.getNodes({ archetype }),
      skillTreeApi.getEdges({ archetype }),
      skillTreeApi.getSettings().catch(() => ({})), // view settings are cosmetic — the tree still loads without them
    ]).then(([n, e, s]) => {
      setNodes(n);
      setEdges(e);
      setTreeSettings(s);
    }).catch(() => setActionError('Не вдалось завантажити дерево'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadTree('fighter'); }, []);

  // Centers the camera on the root node once a (re)load finishes, so opening
  // the tab never leaves the player staring at empty canvas because the node
  // graph sits away from the fixed default {x:120,y:120} origin.
  useEffect(() => {
    if (!pendingCenterRef.current || loading || !svgRef.current || nodes.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    // The star spreads in every direction, so frame all of it; the tree only
    // needs its root brought into view.
    const fit = isStar ? computeFitTransform(positions, rect.width, rect.height) : null;
    if (fit) {
      setTransform(fit);
    } else {
      const root = nodes.find((n) => n.is_root) || nodes[0];
      const pos = positions.get(root.id) || { x: 0, y: 0 };
      setTransform((t) => ({
        ...t,
        x: rect.width / 2 - pos.x * t.k,
        y: rect.height / 2 - pos.y * t.k,
      }));
    }
    pendingCenterRef.current = false;
  }, [nodes, loading, positions, isStar, setTransform]);

  const handleArchetypeChange = (archetype) => {
    setActiveArchetype(archetype);
    setSelectedNode(null);
    exitBulk();
    setTransform({ x: 120, y: 120, k: 1 });
    loadTree(archetype);
  };

  const handleFitView = () => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const fit = computeFitTransform(positions, rect.width, rect.height);
    if (fit) setTransform(fit);
  };

  // Saves one tab's view settings. Optimistic: the canvas switches layout or
  // background immediately and rolls back if the PUT fails.
  const handleViewSettingsChange = async (patch) => {
    const archetype = activeArchetype;
    const previous = treeSettings[archetype];
    setTreeSettings((prev) => ({ ...prev, [archetype]: { ...DEFAULT_TREE_SETTINGS, ...prev[archetype], ...patch } }));
    if ('layout' in patch) pendingCenterRef.current = true; // reframe once the new layout is in
    try {
      const saved = await skillTreeApi.updateSettings(archetype, patch);
      setTreeSettings((prev) => ({ ...prev, [archetype]: saved }));
    } catch {
      setTreeSettings((prev) => ({ ...prev, [archetype]: previous }));
      setActionError('Не вдалось зберегти налаштування вигляду');
    }
  };

  // Straight edge between two node circles, trimmed to their rims (tree
  // grows upward, but the line just follows the actual direction).
  const edgePathFor = (edge) => {
    const s = positions.get(edge.source_id);
    const d = positions.get(edge.target_id);
    if (!s || !d) return null;
    const path = straightEdgePath(s, d, NODE_R, NODE_R + ARROW_GAP);
    return path ? { path } : null;
  };

  // ── Pan/zoom (mouse-drag/wheel or touch-drag/pinch) ────────────────
  // Node click/drag (below) stopPropagation()s before this ever sees the
  // event when a GM drag actually starts; the tag check is a fallback for
  // when a mousedown/pointerdown on a node bubbles up unhandled (e.g. not in
  // GM edit mode) so it isn't misread as the start of a canvas pan.
  const handleSvgPointerDown = (e) => {
    if (dragState || e.button !== 0) return;
    const tag = e.target.tagName;
    // 'path' is the edge click hit-area (only rendered with real pointer
    // events in edit mode — the always-on visible edge path underneath is
    // pointer-events:none, so it's never `e.target`) — without this, a
    // pointerdown here started a canvas pan before the click ever reached
    // the edge's own handler.
    if (tag === 'circle' || tag === 'text' || tag === 'path') return;
    panZoom.bind.onPointerDown(e);
  };

  const handleSvgPointerMove = (e) => {
    if (dragState) {
      const screenDist = Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY);
      if (screenDist > DRAG_CLICK_THRESHOLD_PX) dragMovedRef.current = true;
      const dx = (e.clientX - dragState.startClientX) / transform.k;
      // The tree only reorders along x; the star lets the node follow the cursor in 2D.
      const dy = isStar ? (e.clientY - dragState.startClientY) / transform.k : 0;
      setDragState((s) => (s ? { ...s, offsetX: dx, offsetY: dy } : s));
      return;
    }
    panZoom.bind.onPointerMove(e);
  };

  // Dragging only ever reorders a node among its own sibling cluster (nodes
  // sharing the exact same parent set) — its level/y never changes, and only
  // the two-or-more members whose rank actually moved get PATCHed.
  const endNodeDrag = async () => {
    if (!dragState) return;
    const { nodeId, offsetX, offsetY } = dragState;
    setDragState(null);
    if (Math.hypot(offsetX, offsetY ?? 0) < 1) return;

    const key = clusterKeyOf(nodeId);
    const clusterMembers = nodes
      .filter((n) => n.id === nodeId || clusterKeyOf(n.id) === key)
      .sort((a, b) => layout.sortKeyOf(a.id) - layout.sortKeyOf(b.id));
    if (clusterMembers.length < 2) return;

    // Where the node was dropped, on the axis siblings are ordered along
    // (x in the tree, clockwise angle in the star).
    const draggedPos = positions.get(nodeId) ?? { x: 0, y: 0 };
    const dropKey = layout.sortKeyAt({ x: draggedPos.x + offsetX, y: draggedPos.y + (offsetY ?? 0) });
    const others = clusterMembers.filter((n) => n.id !== nodeId);
    const dropIndex = others.filter((n) => layout.sortKeyOf(n.id) < dropKey).length;

    const changed = reorderCluster(clusterMembers, nodeId, dropIndex);
    if (changed.length === 0) return;

    setNodes((prev) => prev.map((n) => changed.find((c) => c.id === n.id) || n));
    try {
      await Promise.all(changed.map((n) => skillTreeApi.updateNode(n.id, n)));
    } catch {
      setActionError('Не вдалось зберегти новий порядок вузлів');
    }
  };

  const handleSvgPointerUp = (e) => { endNodeDrag(); panZoom.bind.onPointerUp(e); };
  const handleSvgPointerCancel = (e) => { endNodeDrag(); panZoom.bind.onPointerCancel(e); };

  // ── Node interaction ──────────────────────────────────────────────
  const handleNodeMouseDown = (e, node) => {
    if (!isGM || !editMode || connectMode) return;
    e.stopPropagation();
    dragMovedRef.current = false;
    setDragState({ nodeId: node.id, startClientX: e.clientX, startClientY: e.clientY, offsetX: 0, offsetY: 0 });
  };

  const handleNodeClick = (e, node) => {
    e.stopPropagation();
    // A drag that moved past the threshold shouldn't also open the node —
    // the browser still fires a click after mouseup regardless of movement.
    if (dragMovedRef.current) {
      dragMovedRef.current = false;
      return;
    }
    setTooltip(null);
    if (connectMode) {
      if (!connectSource) {
        setConnectSource(node);
      } else if (connectSource.id !== node.id) {
        doCreateEdge(connectSource.id, node.id);
        setConnectSource(null);
        setConnectMode(false);
      }
      return;
    }
    // Масовий вибір: у режимі вибору будь-який клік, поза ним — Shift/Ctrl/⌘-клік
    // (і тоді режим вмикається сам, щоб з'явилась панель вибірки).
    if (isGM && editMode && (bulkMode || e.shiftKey || e.ctrlKey || e.metaKey)) {
      setBulkMode(true);
      toggleBulkId(node.id);
      return;
    }
    // Edit mode: clicking a node offers a choice of actions instead of
    // jumping straight to a panel — creating a child, editing the node, or
    // editing its connections all start from the same place.
    if (isGM && editMode) {
      setActionMenuNodeId(node.id);
      return;
    }
    setSelectedNode(node);
  };

  const handleNodeEnter = (node) => {
    if (dragState || connectMode) return;
    setTooltip({ node });
  };

  const handleNodeLeave = () => setTooltip(null);

  const handleEdgeClick = (e, edge) => {
    e.stopPropagation();
    if (!isGM || !editMode || connectMode) return;
    setEdgeModalId(edge.id);
  };

  // ── CRUD ──────────────────────────────────────────────────────────
  const doCreateEdge = async (sourceId, targetId) => {
    try {
      const edge = await skillTreeApi.createEdge({ source_id: sourceId, target_id: targetId });
      setEdges((prev) => [...prev, edge]);
    } catch {
      setActionError('Не вдалось створити звʼязок (можливо, вже існує)');
    }
  };

  const handleDeleteEdge = async (edgeId) => {
    try {
      await skillTreeApi.deleteEdge(edgeId);
      setEdges((prev) => prev.filter((e) => e.id !== edgeId));
    } catch {
      setActionError('Не вдалось видалити звʼязок');
    }
  };

  const handleToggleEdgeType = async (edgeId, currentType) => {
    const next = currentType === 'optional' ? 'required' : 'optional';
    try {
      const updated = await skillTreeApi.updateEdge(edgeId, next);
      setEdges((prev) => prev.map((e) => (e.id === edgeId ? updated : e)));
    } catch {
      setActionError('Не вдалось змінити тип звʼязку');
    }
  };

  const openNewNodeForm = () => {
    // Unconnected nodes (no parent yet) share one cluster — rank them after
    // whatever's already waiting to be wired up via "Зʼєднати".
    const orphans = nodes.filter((n) => !n.is_root && !edges.some((e) => e.target_id === n.id));
    const nextPosX = orphans.length ? Math.max(...orphans.map((n) => n.pos_x ?? 0)) + 1 : 0;
    setNodeForm({
      title: '', description: '', icon: '', cost: 1,
      enableNarrative: false, narrative_condition: [],
      effect: [], modifiers: [], grants: [], unlocks_complexity: null, cast_skill_options: [], inspiration_grants: [],
      archetype: activeArchetype, require_both: false,
      pos_x: nextPosX, pos_y: 0,
      luck_max_bonus: 0, defense_bonus: 0,
    });
  };

  // "Створити похідний вузол" action-menu entry: ranks the new child after
  // `parent`'s existing children (its own sibling cluster once the edge is created).
  const openNewChildForm = (parent) => {
    const siblingIds = new Set(edges.filter((e) => e.source_id === parent.id).map((e) => e.target_id));
    const siblings = nodes.filter((n) => siblingIds.has(n.id));
    const nextPosX = siblings.length ? Math.max(...siblings.map((n) => n.pos_x ?? 0)) + 1 : 0;
    setNodeForm({
      title: '', description: '', icon: '', cost: 1,
      enableNarrative: false, narrative_condition: [],
      effect: [], modifiers: [], grants: [], unlocks_complexity: null, cast_skill_options: [], inspiration_grants: [],
      archetype: activeArchetype, require_both: false,
      pos_x: nextPosX, pos_y: 0,
      luck_max_bonus: 0, defense_bonus: 0,
      _parentId: parent.id,
    });
  };

  const openEditNodeForm = (n) => {
    setNodeForm({
      ...n,
      enableNarrative: (n.narrative_condition?.length ?? 0) > 0,
      narrative_condition: n.narrative_condition || [],
      effect: n.effect || [],
      modifiers: n.modifiers || [],
      grants: (n.grants || []).map((g) => ({ item_kind: g.item_kind, item_id: g.item_id, mode: g.mode, form_key: g.form_key ?? null })),
      unlocks_complexity: n.unlocks_complexity ?? null,
      cast_skill_options: n.cast_skill_options || [],
      inspiration_grants: n.inspiration_grants || [],
      archetype: n.archetype || activeArchetype,
      require_both: n.require_both || false,
      luck_max_bonus: n.luck_max_bonus ?? 0,
      defense_bonus: n.defense_bonus ?? 0,
    });
  };

  const handleSaveNode = async () => {
    if (!nodeForm.title.trim()) { setFormError('Назва обовʼязкова'); return; }
    const narrativeValue = nodeForm.enableNarrative
      ? (nodeForm.narrative_condition || []).filter((v) => v.trim() !== '')
      : [];
    if (nodeForm.cost === 0 && narrativeValue.length === 0) {
      setFormError('Вузол повинен мати хоча б один спосіб відкриття');
      return;
    }
    const effectValue = (nodeForm.effect || []).filter((v) => v.trim() !== '');
    const payload = { ...nodeForm, narrative_condition: narrativeValue, effect: effectValue };
    try {
      if (nodeForm.id) {
        const updated = await skillTreeApi.updateNode(nodeForm.id, payload);
        setNodes((prev) => prev.map((n) => (n.id === nodeForm.id ? updated : n)));
        setSelectedNode(updated);
        showToast('success', `Вузол «${updated.title}» оновлено`);
      } else {
        const created = await skillTreeApi.createNode(payload);
        setNodes((prev) => [...prev, created]);
        if (nodeForm._parentId) {
          await doCreateEdge(nodeForm._parentId, created.id);
        }
        showToast('success', `Вузол «${created.title}» створено`);
      }
      setNodeForm(null);
      setFormError('');
    } catch (err) {
      console.error('[skill-tree] failed to save node', err);
      showToast('error', 'Не вдалось зберегти вузол');
      setFormError('Помилка збереження');
    }
  };

  const handleDeleteNode = async (nodeId) => {
    if (!window.confirm('Видалити цей вузол разом з усіма звʼязками і прогресом персонажів?')) return;
    try {
      await skillTreeApi.deleteNode(nodeId);
      setNodes((prev) => prev.filter((n) => n.id !== nodeId));
      setEdges((prev) => prev.filter((e) => e.source_id !== nodeId && e.target_id !== nodeId));
      setSelectedNode(null);
      showToast('success', 'Вузол видалено');
    } catch (err) {
      console.error('[skill-tree] failed to delete node', err);
      setActionError('Не вдалось видалити вузол');
    }
  };

  // Відповідь сервера — оновлені вузли; підміняємо їх на місці, вибірку лишаємо
  // (часто хочеться одразу застосувати ще одну зміну до тих самих вузлів).
  const handleBulkSave = async (payload) => {
    // Вузол могли видалити, поки він був у вибірці — шлемо лише живі id.
    const ids = nodes.filter((n) => bulkIds.has(n.id)).map((n) => n.id);
    const updated = await skillTreeApi.bulkUpdateNodes({ ids, ...payload });
    const byId = new Map(updated.map((n) => [n.id, n]));
    setNodes((prev) => prev.map((n) => byId.get(n.id) || n));
    setSelectedNode((sel) => (sel && byId.get(sel.id)) || sel);
    setBulkFormOpen(false);
    showToast('success', `Оновлено вузлів: ${updated.length}`);
  };

  // ── Export / Import ───────────────────────────────────────────────
  const handleExport = () => {
    downloadJsonFile(
      { nodes, edges, archetype: activeArchetype },
      `skill-tree-${activeArchetype}-${new Date().toISOString().split('T')[0]}.json`,
    );
  };

  const handleCopyTemplate = async () => {
    try {
      await navigator.clipboard.writeText(buildSkillTreeImportTemplate());
      showToast('success', 'Шаблон скопійовано');
    } catch {
      showToast('error', 'Не вдалось скопіювати шаблон');
    }
  };

  // Export one node — optionally with every node reachable from it (its
  // branches). Client-side: we already hold the whole graph.
  const handleExportNode = (node) => {
    const withBranches = window.confirm(
      `Експортувати вузол «${node.title}» разом з усіма похідними гілками?\n\nОК — з гілками, Скасувати — лише цей вузол.`,
    );
    let ids = new Set([node.id]);
    if (withBranches) {
      const queue = [node.id];
      while (queue.length) {
        const cur = queue.shift();
        for (const e of edges) {
          if (e.source_id === cur && !ids.has(e.target_id)) { ids.add(e.target_id); queue.push(e.target_id); }
        }
      }
    }
    const subNodes = nodes.filter((n) => ids.has(n.id));
    const subEdges = edges.filter((e) => ids.has(e.source_id) && ids.has(e.target_id));
    downloadJsonFile(
      { partial: true, archetype: activeArchetype, nodes: subNodes, edges: subEdges },
      `skill-node-${(node.title || 'node').replace(/\s+/g, '-').toLowerCase()}-${new Date().toISOString().split('T')[0]}.json`,
    );
  };

  const reloadTree = async () => {
    const [n, ed] = await Promise.all([
      skillTreeApi.getNodes({ archetype: activeArchetype }),
      skillTreeApi.getEdges({ archetype: activeArchetype }),
    ]);
    pendingCenterRef.current = true;
    setNodes(n); setEdges(ed);
    setSelectedNode(null);
  };

  const handleImport = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
        setActionError('Невірний формат файлу');
        return;
      }
      // Partial documents (a node / a branch) go through the attach-parent
      // dialog; a full document offers whole-tree replace.
      setImportPrompt({ data, mode: data.partial ? 'nodes' : 'choose', attachTo: '' });
    } catch {
      setActionError('Помилка імпорту — перевір формат файлу');
    }
  };

  const doReplaceImport = async (data) => {
    const archetypeLabel = ARCHETYPES[activeArchetype]?.label ?? activeArchetype;
    if (!window.confirm(
      `Замінити ВСЕ дерево «${archetypeLabel}» на ${data.nodes.length} вузлів?\n\nПрогрес персонажів по цьому дереву буде видалено!`
    )) return;
    await skillTreeApi.importTree({ ...data, archetype: activeArchetype });
    await reloadTree();
    setImportPrompt(null);
  };

  const doNodesImport = async (data, attachToNodeId) => {
    try {
      await skillTreeApi.importNodes({
        nodes: data.nodes, edges: data.edges,
        archetype: activeArchetype,
        attach_to_node_id: attachToNodeId || undefined,
      });
      await reloadTree();
      setImportPrompt(null);
      showToast('success', `Додано ${data.nodes.length} вузлів`);
    } catch (err) {
      setActionError(err.response?.data?.message || 'Не вдалось імпортувати вузли');
    }
  };

  // ── Modal derived state (looked up live, so an in-place edit/toggle
  // shows immediately instead of needing the modal reopened) ────────
  const actionMenuNode = nodes.find((n) => n.id === actionMenuNodeId) || null;
  const connectionsNode = nodes.find((n) => n.id === connectionsNodeId) || null;
  const edgeModalEdge = edges.find((e) => e.id === edgeModalId) || null;

  // ── Render ────────────────────────────────────────────────────────
  if (loading) return <div className="px-4 py-16 text-center text-text-dim">Завантаження...</div>;

  return (
    <div className="skill-tree-page flex h-full flex-col">
      {toast && (
        <div
          className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-lg border px-4 py-2 text-sm font-semibold shadow-lg md:bottom-6 ${
            toast.type === 'success'
              ? 'border-sage/50 bg-sage/15 text-sage'
              : 'border-danger/50 bg-danger/15 text-danger'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-bg px-4 py-2.5 sm:px-6">
        <div className="flex flex-1 flex-wrap gap-1.5">
          {Object.entries(ARCHETYPES).map(([key, a]) => (
            <button
              key={key}
              className={`rounded-md border px-3 py-1.5 text-sm transition-colors ${
                activeArchetype === key ? 'border-accent/60 bg-accent/10 text-accent' : 'border-border text-text-dim'
              }`}
              onClick={() => handleArchetypeChange(key)}
            >
              {a.label}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {isGM && editMode && (
            <>
              <IconBtn
                active={connectMode}
                icon={Link2}
                label={connectMode ? (connectSource ? `→ ${connectSource.title}` : 'Вибери вузол') : 'Зʼєднати'}
                onClick={() => { setConnectMode((c) => !c); setConnectSource(null); exitBulk(); }}
              />
              <IconBtn
                active={bulkMode}
                icon={ListChecks}
                label={bulkMode ? `Обрано: ${bulkIds.size}` : 'Вибрати'}
                onClick={() => { if (bulkMode) exitBulk(); else { setBulkMode(true); setConnectMode(false); setConnectSource(null); } }}
                title="Масове редагування: обери кілька вузлів (або Shift/Ctrl-клік)"
              />
              <IconBtn icon={Palette} label="Вигляд" onClick={() => setViewSheetOpen(true)} title="Розкладка та фонове зображення" />
              <IconBtn icon={Plus} label="Вузол" onClick={openNewNodeForm} primary />
              <IconBtn icon={Download} label="Експорт" onClick={handleExport} title="Експорт у JSON" />
              <IconBtn icon={Copy} label="Шаблон" onClick={handleCopyTemplate} title="Скопіювати шаблон імпорту" />
              <label
                className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-text-dim"
                title="Імпорт з JSON"
              >
                <Upload size={15} /> Імпорт
                <input ref={importRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
              </label>
            </>
          )}
          <IconBtn icon={Maximize2} label="Вмістити" onClick={handleFitView} title="Показати все дерево" />
          {isGM && (
            <IconBtn
              active={editMode}
              icon={Pencil}
              label={editMode ? 'Редагування' : 'Редагувати'}
              onClick={() => { setEditMode((m) => !m); setConnectMode(false); setConnectSource(null); exitBulk(); }}
            />
          )}
        </div>
      </div>

      {actionError && (
        <div className="flex shrink-0 items-center justify-between gap-3 bg-danger/15 px-4 py-2 text-sm text-danger sm:px-6">
          {actionError}
          <button onClick={() => setActionError('')} aria-label="Закрити"><X size={16} /></button>
        </div>
      )}

      {/* Canvas + бічна панель вузла: панель відкривається колонкою, а дерево
          стискається й зсувається, а не ховається під вікном. */}
      <div className="flex min-h-0 flex-1">
      <div className="relative min-w-0 flex-1 overflow-hidden bg-surface">
        <SkillTreeBackdrop url={activeSettings.background_url} />
        <svg
          ref={svgRef}
          className="relative h-full w-full touch-none select-none overscroll-contain"
          style={{ cursor: dragState ? 'grabbing' : 'grab' }}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerCancel}
          onPointerLeave={() => { endNodeDrag(); setTooltip(null); setHoveredEdgeId(null); }}
          onWheel={panZoom.bind.onWheel}
          onClick={() => setSelectedNode(null)}
        >
          <defs>
            <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
              <path d="M0,0 L0,6 L8,3 z" fill="var(--color-text-muted)" />
            </marker>
          </defs>

          <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
            {/* Edges */}
            {edges.map((edge) => {
              const pts = edgePathFor(edge);
              if (!pts) return null;
              const isOptional = edge.edge_type === 'optional';
              const dimmed = highlightSet && !(highlightSet.has(edge.source_id) && highlightSet.has(edge.target_id));
              const clickable = isGM && editMode && !connectMode;
              const isHovered = clickable && hoveredEdgeId === edge.id;
              return (
                <g key={edge.id} opacity={dimmed ? 0.15 : 1}>
                  <path
                    d={pts.path}
                    fill="none"
                    stroke={isHovered ? 'var(--color-accent)' : isOptional ? 'var(--color-edge-optional)' : 'var(--color-text-muted)'}
                    strokeWidth={isHovered ? (isOptional ? 2.5 : 3.5) : isOptional ? 1.5 : 2}
                    strokeDasharray={isOptional ? '6,4' : undefined}
                    markerEnd="url(#arrow)"
                    style={{ pointerEvents: 'none' }}
                  />
                  {/* Wide invisible hit area — clicking the thin line itself is
                      fiddly, and this replaces the old inline I/× buttons that
                      used to sit on top of (and get buried under) other edges.
                      Also drives the hover highlight above, so a bolder/accented
                      line signals "this is clickable" before the click happens. */}
                  {clickable && (
                    <path
                      d={pts.path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={EDGE_HIT_WIDTH}
                      style={{ cursor: 'pointer' }}
                      onClick={(e) => handleEdgeClick(e, edge)}
                      onMouseEnter={() => setHoveredEdgeId(edge.id)}
                      onMouseLeave={() => setHoveredEdgeId((id) => (id === edge.id ? null : id))}
                    />
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const pos = positions.get(node.id) || { x: 0, y: 0 };
              const isDragging = dragState?.nodeId === node.id;
              const x = pos.x + (isDragging ? dragState.offsetX : 0);
              const y = pos.y + (isDragging ? dragState.offsetY ?? 0 : 0);
              const selected = selectedNode?.id === node.id;
              const isSrc = connectSource?.id === node.id;
              const inBulk = bulkIds.has(node.id);
              const ac = ARCHETYPE_COLORS[node.archetype];
              const dimmed = highlightSet && !highlightSet.has(node.id);

              const stroke = isSrc ? 'var(--color-accent)'
                : selected ? 'var(--color-gold)'
                : ac?.color || 'var(--color-text-dim)';
              // Stronger tint than the badge's 0.12 alpha — nodes sit on the tan canvas, not the page bg.
              const fill = ac ? ac.bg.replace('0.12', '0.28') : 'var(--color-bg)';
              const textColor = ac?.color || 'var(--color-text)';

              return (
                <g
                  key={node.id}
                  transform={`translate(${x},${y})`}
                  opacity={dimmed ? 0.25 : 1}
                  style={{ cursor: editMode && !connectMode ? (isStar ? 'move' : 'ew-resize') : 'pointer' }}
                  onClick={(e) => handleNodeClick(e, node)}
                  onMouseDown={(e) => handleNodeMouseDown(e, node)}
                  onMouseEnter={() => handleNodeEnter(node)}
                  onMouseLeave={handleNodeLeave}
                >
                  {/* Масова вибірка — пунктирне кільце поза основним колом */}
                  {inBulk && (
                    <circle
                      r={NODE_R + 6}
                      fill="none"
                      stroke="var(--color-accent)"
                      strokeWidth={2.5}
                      strokeDasharray="5,3"
                      style={{ pointerEvents: 'none' }}
                    />
                  )}
                  {/* Main circle */}
                  <circle
                    r={NODE_R}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={selected || isSrc ? 2.5 : 1.5}
                  />

                  {/* Icon (emoji or uploaded image) or initials — the name/cost only show on hover (Tooltip below) */}
                  {isIconUrl(node.icon) ? (
                    <image
                      href={node.icon}
                      x={-NODE_ICON_SIZE / 2} y={-NODE_ICON_SIZE / 2}
                      width={NODE_ICON_SIZE} height={NODE_ICON_SIZE}
                      preserveAspectRatio="xMidYMid slice"
                      style={{ pointerEvents: 'none' }}
                    />
                  ) : (
                    <text
                      x={0} y={node.icon ? 7 : 5}
                      textAnchor="middle"
                      fontSize={node.icon ? 18 : 12}
                      fill={textColor}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      {node.icon || node.title.substring(0, 2)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Панель масової вибірки — зверху ліворуч (праворуч — підказка вузла,
            знизу на мобільному — навігація). */}
        {isGM && editMode && bulkMode && (
          <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-surface px-3 py-2 text-sm shadow-lg">
            <span className="font-semibold text-text">Обрано: {bulkIds.size}</span>
            {bulkIds.size === 0 && <span className="text-xs text-text-dim">клікай по вузлах</span>}
            <button
              type="button"
              className="rounded px-2 py-1 text-xs text-text-dim hover:bg-surface-hover"
              onClick={() => setBulkIds(new Set(nodes.map((n) => n.id)))}
            >
              Усі
            </button>
            {bulkIds.size > 0 && (
              <button
                type="button"
                className="rounded px-2 py-1 text-xs text-text-dim hover:bg-surface-hover"
                onClick={() => setBulkIds(new Set())}
              >
                Очистити
              </button>
            )}
            <Button type="button" size="sm" disabled={bulkIds.size === 0} onClick={() => setBulkFormOpen(true)}>
              Змінити разом
            </Button>
            <button type="button" onClick={exitBulk} aria-label="Вийти з вибору" className="rounded p-1 text-text-dim hover:bg-surface-hover">
              <X size={15} />
            </button>
          </div>
        )}

        {/* Hover tooltip — the only place a node's name/details show now */}
        {tooltip && (
          <Tooltip tooltip={tooltip} nodes={nodes} edges={edges} catalog={catalogs} />
        )}

        {nodes.length === 0 && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-text-dim">
            {isGM ? 'Вмикай «Редагувати» і додавай перший вузол' : 'Дерево розвитку ще порожнє'}
          </div>
        )}

        {/* Layout + background of the active tab */}
        {isGM && (
          <SkillTreeViewSheet
            open={viewSheetOpen}
            onClose={() => setViewSheetOpen(false)}
            tabLabel={ARCHETYPES[activeArchetype]?.label}
            settings={activeSettings}
            onChange={handleViewSettingsChange}
          />
        )}

        {/* Action menu (edit mode node click) */}
        {actionMenuNode && (
          <Sheet open onClose={() => setActionMenuNodeId(null)} title={actionMenuNode.title}>
            <div className="flex flex-col gap-2">
              <MenuAction
                icon={Plus} label="Створити похідний вузол"
                onClick={() => { openNewChildForm(actionMenuNode); setActionMenuNodeId(null); }}
              />
              <MenuAction
                icon={Pencil} label="Редагувати поточний вузол"
                onClick={() => { openEditNodeForm(actionMenuNode); setActionMenuNodeId(null); }}
              />
              <MenuAction
                icon={Link2} label="Редагувати звʼязки"
                onClick={() => { setConnectionsNodeId(actionMenuNode.id); setActionMenuNodeId(null); }}
              />
              <MenuAction
                icon={GitBranch} label="Експортувати вузол"
                onClick={() => { const n = actionMenuNode; setActionMenuNodeId(null); handleExportNode(n); }}
              />
              <div className="mt-2 border-t border-border pt-3">
                <MenuAction
                  icon={Trash2} label="Видалити вузол" danger
                  onClick={() => { setActionMenuNodeId(null); handleDeleteNode(actionMenuNode.id); }}
                />
              </div>
            </div>
          </Sheet>
        )}

        {/* Node connections editor (incoming/outgoing, grouped) */}
        {connectionsNode && (
          <NodeConnectionsModal
            node={connectionsNode}
            nodes={nodes}
            edges={edges}
            onToggle={handleToggleEdgeType}
            onDelete={handleDeleteEdge}
            onClose={() => setConnectionsNodeId(null)}
          />
        )}

        {/* Single-edge settings (canvas edge click) */}
        {edgeModalEdge && (
          <EdgeSettingsModal
            edge={edgeModalEdge}
            sourceTitle={nodes.find((n) => n.id === edgeModalEdge.source_id)?.title ?? '—'}
            targetTitle={nodes.find((n) => n.id === edgeModalEdge.target_id)?.title ?? '—'}
            onToggle={() => handleToggleEdgeType(edgeModalEdge.id, edgeModalEdge.edge_type)}
            onDelete={() => { handleDeleteEdge(edgeModalEdge.id); setEdgeModalId(null); }}
            onClose={() => setEdgeModalId(null)}
          />
        )}
      </div>

      {/* Detail panel (view mode / non-GM) */}
      <NodePanel
        open={!!selectedNode && !nodeForm}
        node={selectedNode}
        nodes={nodes}
        edges={edges}
        level={selectedNode ? levels[selectedNode.id] : undefined}
        isGM={isGM}
        grantCatalogs={catalogs}
        onEdit={openEditNodeForm}
        onDelete={handleDeleteNode}
        onClose={() => setSelectedNode(null)}
      />
      </div>

      {nodeForm && (
        <NodeFormModal
          form={nodeForm}
          error={formError}
          grantCatalogs={catalogs}
          onChange={setNodeForm}
          onSave={handleSaveNode}
          onClose={() => { setNodeForm(null); setFormError(''); }}
        />
      )}

      {bulkFormOpen && (
        <BulkEditModal
          nodes={nodes.filter((n) => bulkIds.has(n.id))}
          archetype={activeArchetype}
          onSave={handleBulkSave}
          onClose={() => setBulkFormOpen(false)}
        />
      )}

      {importPrompt && (
        <ImportModal
          prompt={importPrompt}
          nodes={nodes}
          archetypeLabel={ARCHETYPES[activeArchetype]?.label ?? activeArchetype}
          onChangeAttach={(id) => setImportPrompt((p) => ({ ...p, attachTo: id }))}
          onReplaceAll={() => doReplaceImport(importPrompt.data)}
          onImportNodes={() => doNodesImport(importPrompt.data, importPrompt.attachTo)}
          onClose={() => setImportPrompt(null)}
        />
      )}
    </div>
  );
}

// ── Import dialog: replace the whole tree, or add the document's nodes under
// a chosen parent (branches keep their internal wiring; roots of the set
// attach to the parent). ────────────────────────────────────────────────────
function ImportModal({ prompt, nodes, archetypeLabel, onChangeAttach, onReplaceAll, onImportNodes, onClose }) {
  const { data, mode, attachTo } = prompt;
  const count = data.nodes.length;
  return (
    <Sheet open onClose={onClose} title="Імпорт з JSON">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-dim">
          У файлі: <strong className="text-text">{count}</strong> вузлів, {data.edges.length} звʼязків.
        </p>

        {mode === 'choose' && (
          <button
            type="button"
            onClick={onReplaceAll}
            className="rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-left text-sm text-danger"
          >
            Замінити ВСЕ дерево «{archetypeLabel}»
            <span className="block text-xs text-text-dim">Прогрес персонажів по цьому дереву буде видалено.</span>
          </button>
        )}

        <div className="rounded-md border border-border p-3">
          <p className="mb-2 text-sm font-semibold text-text">Додати вузли у поточне дерево</p>
          <label className="flex flex-col gap-1.5 text-sm text-text-dim">
            Прив'язати до вузла:
            <select
              className={`${inputClass} text-sm`}
              value={attachTo}
              onChange={(e) => onChangeAttach(e.target.value)}
            >
              <option value="">— не прив'язувати (з'єднаю вручну) —</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>{n.title}</option>
              ))}
            </select>
          </label>
          <Button type="button" className="mt-3" onClick={onImportNodes}>
            Додати {count} вузлів
          </Button>
        </div>

        <Button type="button" variant="ghost" onClick={onClose}>Скасувати</Button>
      </div>
    </Sheet>
  );
}

// ── Масове редагування обраних вузлів ──────────────────────────────
// Числові поля перезаписуються новим значенням для всіх (порожнє — без змін);
// ефект лише ДОДАЄТЬСЯ новим пунктом. Назви, описи, існуючі ефекти, наративні
// умови тощо тут навмисно не редагуються.
const isBlankHtml = (html) => !html || !html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

// «Зараз: 3» або «Зараз: різні (1–8)» — щоб було видно, що саме перезапишеться.
function currentValuesHint(nodes, field) {
  const vals = [...new Set(nodes.map((n) => n[field] ?? 0))].sort((a, b) => a - b);
  if (vals.length === 1) return `Зараз: ${vals[0]}`;
  return `Зараз різні: ${vals.length <= 5 ? vals.join(', ') : `${vals[0]}–${vals[vals.length - 1]}`}`;
}

function BulkEditModal({ nodes, archetype, onSave, onClose }) {
  const [values, setValues] = useState({ cost: '', defense_bonus: '', luck_max_bonus: '' });
  const [effect, setEffect] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fields = [
    { key: 'cost', label: 'Ціна (пункти досвіду)', min: 0, hint: '0 — лише наративне відкриття' },
    { key: 'defense_bonus', label: 'Захист (особливі умови)' },
    ...(archetype === 'rogue' ? [{ key: 'luck_max_bonus', label: 'Максимум вдачі' }] : []),
  ];

  const handleSave = async () => {
    const set = {};
    for (const { key, min } of fields) {
      if (values[key] === '') continue;
      const v = Number(values[key]);
      if (!Number.isInteger(v) || (min != null && v < min)) { setError('Значення мають бути цілими числами'); return; }
      set[key] = v;
    }
    const appendEffect = isBlankHtml(effect) ? null : effect;
    if (Object.keys(set).length === 0 && !appendEffect) { setError('Нічого не змінено'); return; }
    setSaving(true);
    setError('');
    try {
      await onSave({ set, ...(appendEffect ? { append_effect: appendEffect } : {}) });
    } catch (err) {
      setError(err.response?.data?.message || 'Не вдалось застосувати зміни');
      setSaving(false);
    }
  };

  return (
    <Sheet open onClose={onClose} size="lg" title={`Змінити разом: ${nodes.length} вузл${nodes.length === 1 ? 'а' : 'ів'}`}>
      <div className="flex flex-col gap-4">
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
          {nodes.map((n) => (
            <span key={n.id} className="rounded bg-surface-hover px-2 py-0.5 text-xs text-text-dim">
              {n.icon && !isIconUrl(n.icon) ? `${n.icon} ` : ''}{n.title}
            </span>
          ))}
        </div>

        <p className="text-xs text-text-dim">
          Порожнє поле — без змін. Заповнене значення запишеться в усі обрані вузли, навіть якщо зараз у них різні.
          Назви, описи, наявні ефекти й наративні умови тут не змінюються.
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {fields.map(({ key, label, min, hint }) => (
            <label key={key} className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">{label}</span>
              <input
                type="number"
                min={min}
                step={1}
                placeholder="без змін"
                value={values[key]}
                onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                className={`${inputClass} min-h-9 py-1.5`}
              />
              <span className="text-xs text-text-dim">{currentValuesHint(nodes, key)}{hint ? ` · ${hint}` : ''}</span>
            </label>
          ))}
        </div>

        <SmartTextarea
          label="Додати новий ефект"
          hint="Допишеться окремим пунктом у кінець ефектів кожного обраного вузла."
          rows={3}
          value={effect}
          onChange={(e) => setEffect(e.target.value)}
        />

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex gap-3">
          <Button onClick={handleSave} disabled={saving}>{saving ? 'Збереження...' : 'Застосувати'}</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
      </div>
    </Sheet>
  );
}

// ── Compact icon toolbar button (skills header) ────────────────────
function IconBtn({ icon: Icon, label, onClick, active, primary, title }) {
  const classes = primary
    ? 'bg-accent text-bg'
    : active
      ? 'border border-accent/50 bg-accent/10 text-accent'
      : 'border border-border text-text-dim';
  return (
    <button
      onClick={onClick}
      title={title}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${classes}`}
    >
      <Icon size={15} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

// ── Action-menu row (node click in edit mode) ──────────────────────
function MenuAction({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md border px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
        danger ? 'border-danger/40 text-danger hover:bg-danger/10' : 'border-border text-text hover:bg-surface-hover'
      }`}
    >
      <Icon size={16} /> {label}
    </button>
  );
}

// ── Tooltip ───────────────────────────────────────────────────────
// Pinned to the canvas's top-right corner rather than floating beside the
// hovered node: next to the node it covered the very prerequisite chain a
// reader is trying to follow.
function Tooltip({ tooltip, nodes, edges, catalog }) {
  const { node } = tooltip;

  const prereqs = edges
    .filter((e) => e.target_id === node.id)
    .map((e) => ({ node: nodes.find((n) => n.id === e.source_id), type: e.edge_type }))
    .filter((x) => x.node);

  return (
    <div className="pointer-events-none absolute right-3 top-3 z-30 max-h-[calc(100%-1.5rem)] w-72 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-lg border border-border bg-surface p-3 shadow-xl">
      <p className="mb-1 font-display text-sm text-accent">{node.title}</p>
      {node.description && <SmartTextReader text={node.description} className="text-xs leading-relaxed text-text-dim" />}
      <NodeGainsSummary node={node} catalog={catalog} />
      {prereqs.length > 0 && (
        <div className="mt-2">
          <TtLabel>Вимоги</TtLabel>
          {prereqs.map(({ node: n, type }) => (
            <p key={n.id} className="flex items-center gap-1.5 text-xs text-text-dim">
              <ReqBadge type={type} />
              {n.title}
            </p>
          ))}
        </div>
      )}
      {node.archetypes?.length > 0 && (
        <div className="mt-2">
          <TtLabel>Архетипи</TtLabel>
          <p className="text-xs leading-relaxed text-accent">{node.archetypes.join(', ')}</p>
        </div>
      )}
      {(node.cost > 0 || node.narrative_condition?.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {node.cost > 0 && (
            <TtBadge>💰 {node.cost} {node.cost === 1 ? 'пункт' : 'пунктів'} досвіду</TtBadge>
          )}
          {node.narrative_condition?.length > 0 && <TtBadge>📖 наратив</TtBadge>}
        </div>
      )}
    </div>
  );
}

function TtLabel({ children }) {
  return <span className="mb-0.5 block text-[0.7rem] uppercase tracking-wide text-text-dim">{children}</span>;
}
function TtBadge({ children }) {
  return <span className="inline-block rounded bg-bg px-2 py-0.5 text-xs text-text-dim">{children}</span>;
}
// ── Node detail panel (view mode / non-GM click) ────────────────────
function NodePanel({ open, node, nodes, edges, level, isGM, grantCatalogs, onEdit, onDelete, onClose }) {
  if (!open || !node) return null;
  const prereqEdges = edges.filter((e) => e.target_id === node.id);
  const prereqs = prereqEdges
    .map((e) => ({ node: nodes.find((n) => n.id === e.source_id), type: e.edge_type }))
    .filter((x) => x.node);

  const hasOptional = prereqEdges.some((e) => e.edge_type === 'optional');
  const hasRequired = prereqEdges.some((e) => e.edge_type !== 'optional');
  const hasNarrative = (node.narrative_condition?.length ?? 0) > 0;
  const grantList = node.grants || [];
  const grantsGrant = grantList.filter((g) => g.mode === 'grant');
  const grantsUnlock = grantList.filter((g) => g.mode === 'unlock');

  return (
    <SidePanel open onClose={onClose} title={node.title}>
      <div className="mb-3 flex items-start gap-3">
        {node.icon && (
          isIconUrl(node.icon)
            ? <img src={node.icon} alt="" className="h-9 w-9 shrink-0 object-contain" />
            : <span className="text-3xl leading-none">{node.icon}</span>
        )}
        <div className="flex flex-wrap gap-1.5">
          {level != null && <Badge>Рівень {level}</Badge>}
          {node.archetypes?.map((a) => <Badge key={a} tone="accent">{a}</Badge>)}
        </div>
      </div>

      {node.description && <SmartTextReader text={node.description} className="mb-1 text-sm leading-relaxed text-text-muted" />}

      {node.effect?.length > 0 && (
        <InfoBlock label="Ефект">
          <ul className="list-disc space-y-1 pl-4">
            {node.effect.map((item, i) => <li key={i}><SmartTextReader text={item} /></li>)}
          </ul>
        </InfoBlock>
      )}

      {node.modifiers?.length > 0 && (
        <InfoBlock label="Модифікатори кидків">
          <NodeModifierList modifiers={node.modifiers} />
        </InfoBlock>
      )}

      {node.inspiration_grants?.length > 0 && (
        <InfoBlock label="Дає натхнення">
          <NodeInspirationList grants={node.inspiration_grants} />
        </InfoBlock>
      )}

      {(node.luck_max_bonus > 0 || node.defense_bonus > 0) && (
        <InfoBlock label="Пасивні бонуси">
          <ul className="list-disc space-y-1 pl-4">
            {node.luck_max_bonus > 0 && <li>+{node.luck_max_bonus} максимум вдачі</li>}
            {node.defense_bonus > 0 && <li>+{node.defense_bonus} захист (особливі умови)</li>}
          </ul>
        </InfoBlock>
      )}

      {hasNarrative && (
        <InfoBlock label="Наративна умова">
          <ul className="list-disc space-y-1 pl-4">
            {node.narrative_condition.map((item, i) => <li key={i}>{item}</li>)}
          </ul>
        </InfoBlock>
      )}

      {grantsGrant.length > 0 && (
        <InfoBlock label="Додає автоматично">
          <GrantList grants={grantsGrant} catalog={grantCatalogs} />
        </InfoBlock>
      )}

      {grantsUnlock.length > 0 && (
        <InfoBlock label="Робить доступним">
          <GrantList grants={grantsUnlock} catalog={grantCatalogs} />
        </InfoBlock>
      )}

      {nodeSpellAccessLines(node, grantCatalogs).length > 0 && (
        <InfoBlock label="Відкриває магію">
          <ul className="list-disc space-y-1 pl-4">
            {nodeSpellAccessLines(node, grantCatalogs).map((line) => <li key={line}>{line}</li>)}
          </ul>
        </InfoBlock>
      )}

      {prereqs.length > 0 && (
        <InfoBlock label={
          <>
            Вимоги
            {hasOptional && hasRequired && <span className="font-normal text-text-dim"> (І + АБО)</span>}
            {hasOptional && !hasRequired && <span className="font-normal text-text-dim"> (будь-яке одне)</span>}
          </>
        }>
          <div className="flex flex-col gap-1.5">
            {prereqs.map(({ node: n, type }) => (
              <span key={n.id} className="flex items-center gap-1.5 text-sm">
                <ReqBadge type={type} />
                <span className="text-text-dim">{n.title}</span>
              </span>
            ))}
          </div>
        </InfoBlock>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {node.cost > 0 && <Badge>💰 {node.cost} {node.cost === 1 ? 'пункт' : 'пунктів'} досвіду</Badge>}
        {hasNarrative && <Badge tone="accent">📖 наратив</Badge>}
      </div>

      {isGM && (
        <div className="mt-4 flex gap-2">
          <Button variant="ghost" onClick={() => onEdit(node)}>Редагувати</Button>
          <Button variant="danger" onClick={() => onDelete(node.id)}><Trash2 size={15} /> Видалити</Button>
        </div>
      )}
    </SidePanel>
  );
}

function InfoBlock({ label, children }) {
  return (
    <div className="mt-2 rounded-md border border-border bg-bg p-3">
      <p className="mb-1 text-xs uppercase tracking-wide text-text-dim">{label}</p>
      <div className="text-sm leading-relaxed text-text-muted">{children}</div>
    </div>
  );
}

function Badge({ tone = 'muted', children }) {
  const tones = {
    muted: 'bg-surface-hover text-text-dim',
    gold: 'bg-gold/15 text-gold',
    accent: 'bg-accent/15 text-accent',
  };
  return <span className={`inline-block rounded px-2 py-0.5 text-xs ${tones[tone]}`}>{children}</span>;
}

// ── Edge row: shared by the per-node connections editor and the
// single-edge settings modal — the other node's name, a required/optional
// toggle, and delete. ───────────────────────────────────────────────
function EdgeRow({ edge, otherTitle, onToggle, onDelete }) {
  const isOptional = edge.edge_type === 'optional';
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-bg px-3 py-2">
      <span className="text-sm text-text">{otherTitle}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggle}
          title={isOptional ? "Опціональний — натисни, щоб зробити обовʼязковим" : "Обов'язковий — натисни, щоб зробити опціональним"}
          className="rounded px-2 py-1 text-xs font-semibold"
          style={{
            background: isOptional ? 'var(--color-node-narrative-bg)' : 'var(--color-node-unlocked-bg)',
            color: isOptional ? 'var(--color-node-narrative)' : 'var(--color-sage)',
          }}
        >
          {isOptional ? 'АБО' : 'І'}
        </button>
        <button type="button" onClick={onDelete} title="Видалити звʼязок" className="rounded p-1.5 text-danger hover:bg-danger/10">
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

// ── Node connections editor: grouped incoming (requirements) / outgoing
// (unlocks) edges for one node ───────────────────────────────────────
function NodeConnectionsModal({ node, nodes, edges, onToggle, onDelete, onClose }) {
  const incoming = edges
    .filter((e) => e.target_id === node.id)
    .map((e) => ({ edge: e, other: nodes.find((n) => n.id === e.source_id) }))
    .filter((x) => x.other);
  const outgoing = edges
    .filter((e) => e.source_id === node.id)
    .map((e) => ({ edge: e, other: nodes.find((n) => n.id === e.target_id) }))
    .filter((x) => x.other);

  return (
    <Sheet open onClose={onClose} title={`Звʼязки: ${node.title}`}>
      <div className="flex flex-col gap-4">
        <ConnectionsSection label="Вхідні (вимоги)" items={incoming} onToggle={onToggle} onDelete={onDelete} />
        <ConnectionsSection label="Вихідні (розблоковує)" items={outgoing} onToggle={onToggle} onDelete={onDelete} />
      </div>
    </Sheet>
  );
}

function ConnectionsSection({ label, items, onToggle, onDelete }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-dim">{label}</p>
      {items.length === 0 ? (
        <p className="text-sm text-text-dim">Немає</p>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map(({ edge, other }) => (
            <EdgeRow
              key={edge.id}
              edge={edge}
              otherTitle={other.title}
              onToggle={() => onToggle(edge.id, edge.edge_type)}
              onDelete={() => onDelete(edge.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Single-edge settings modal (canvas edge click) ──────────────────
function EdgeSettingsModal({ edge, sourceTitle, targetTitle, onToggle, onDelete, onClose }) {
  return (
    <Sheet open onClose={onClose} title="Звʼязок">
      <p className="mb-4 text-sm">
        <span className="text-text-dim">{sourceTitle}</span> <span className="text-text-dim">→</span> <span className="font-semibold text-text">{targetTitle}</span>
      </p>
      <EdgeRow edge={edge} otherTitle={targetTitle} onToggle={onToggle} onDelete={onDelete} />
    </Sheet>
  );
}

// ── Repeatable text-item list (mirrors SpellForm's components editor) ─────
// `rich`: кожен пункт — SmartTextarea (жирний/курсив/кидки/згадки) замість
// звичайного textarea; значення лишаються HTML-рядками в тому самому TEXT[].
function ArrayListField({ label, items, placeholder, onAdd, onRemove, onChangeItem, className = '', rich = false }) {
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">{label}</span>}
      <div className="flex flex-col gap-2">
        {items.map((val, i) => (
          <div key={i} className="flex items-start gap-2">
            {rich ? (
              <SmartTextarea
                className="flex-1"
                rows={3}
                value={val}
                onChange={(e) => onChangeItem(i, e.target.value)}
                placeholder={placeholder ? `${placeholder} ${i + 1}` : undefined}
              />
            ) : (
              <textarea
                rows={3}
                className={`${inputClass} flex-1 resize-y`}
                value={val}
                onChange={(e) => onChangeItem(i, e.target.value)}
                placeholder={placeholder ? `${placeholder} ${i + 1}` : undefined}
              />
            )}
            <button
              type="button"
              onClick={() => onRemove(i)}
              title="Видалити"
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded border border-danger/40 text-danger"
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <button
          type="button" onClick={onAdd}
          className="inline-flex w-fit items-center gap-1.5 rounded border border-dashed border-border px-3 py-1.5 text-sm text-text-dim"
        >
          <Plus size={14} /> Додати пункт
        </button>
      </div>
    </div>
  );
}

// ── Node form modal ───────────────────────────────────────────────
function NodeFormModal({ form, error, grantCatalogs, onChange, onSave, onClose }) {
  const set = (field) => (e) => onChange((f) => ({ ...f, [field]: e.target.value }));
  const hasPoints = form.cost > 0;
  const hasNarrative = !!form.enableNarrative;

  const iconRef = useRef(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [iconError, setIconError] = useState('');

  const handleIconFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setIconError('Файл завеликий — максимум 25 МБ'); return; }
    setIconError('');
    setIconUploading(true);
    try {
      const url = await mediaApi.upload(file, { entityType: 'skill-node-icon' });
      onChange((f) => ({ ...f, icon: url }));
    } catch (err) {
      setIconError(err.response?.data?.message || 'Не вдалось завантажити іконку');
    } finally {
      setIconUploading(false);
    }
  };

  return (
    <Sheet open onClose={onClose} size="xl" title={form.id ? 'Редагувати вузол' : 'Новий вузол'}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[2fr_1fr]">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Назва *</span>
            <input
              autoFocus className={inputClass} value={form.title} onChange={set('title')}
              onKeyDown={(e) => e.key === 'Enter' && onSave()}
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Іконка</span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded border border-border bg-bg text-xl">
                {isIconUrl(form.icon) ? <img src={form.icon} alt="" className="h-7 w-7 object-contain" /> : (form.icon || '—')}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => iconRef.current?.click()} disabled={iconUploading}>
                <Upload size={14} /> {iconUploading ? '…' : 'Своя'}
              </Button>
              <input
                className={`${inputClass} w-16 text-center`}
                placeholder="😀"
                value={isIconUrl(form.icon) ? '' : (form.icon || '')}
                onChange={set('icon')}
                maxLength={8}
              />
              {form.icon && (
                <button type="button" onClick={() => onChange((f) => ({ ...f, icon: '' }))} className="text-xs text-text-dim hover:text-danger">
                  ✕
                </button>
              )}
              <input ref={iconRef} type="file" accept={ACCEPTED_IMAGE_TYPES} className="hidden" onChange={handleIconFile} />
            </div>
            {iconError && <p className="text-xs text-danger">{iconError}</p>}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SmartTextarea label="Опис" rows={2} value={form.description || ''} onChange={set('description')} />
          <ArrayListField
            label="Ефект (текстовий опис)"
            items={form.effect || []}
            placeholder="Ефект"
            rich
            onAdd={() => onChange((f) => ({ ...f, effect: [...(f.effect || []), ''] }))}
            onRemove={(i) => onChange((f) => ({ ...f, effect: f.effect.filter((_, idx) => idx !== i) }))}
            onChangeItem={(i, val) => onChange((f) => ({
              ...f, effect: f.effect.map((v, idx) => (idx === i ? val : v)),
            }))}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Модифікатори кидків</span>
            <p className="text-xs text-text-dim">
              Те, що система застосує сама: перевага, перешкода чи бонус до названої перевірки.
              Збігаються з ефектами станів за правилом 1.1.4.
            </p>
            <NodeModifiersPicker
              value={form.modifiers || []}
              archetype={form.archetype}
              onChange={(modifiers) => onChange((f) => ({ ...f, modifiers }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Вміння</span>
            <p className="text-xs text-text-dim">
              «🎁 Видавати» — відкриття вузла одразу додає запис у лист персонажа.
              «🔓 Доступним» — лише дозволяє додати його вручну.
            </p>
            <NodeGrantsPicker
              catalogs={grantCatalogs}
              value={form.grants || []}
              onChange={(grants) => onChange((f) => ({ ...f, grants }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Магія</span>
            <p className="text-xs text-text-dim">
              Складність заклинань, відкрита на дереві — традицію гравець позначає сам у меню чарів.
            </p>
            <NodeSpellAccessPicker
              value={form}
              onChange={(next) => onChange((f) => ({ ...f, unlocks_complexity: next.unlocks_complexity }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Альтернативна навичка чарування</span>
            <p className="text-xs text-text-dim">
              Для заклинань обраної форми магії гравець може обрати цю навичку замість Чарування.
            </p>
            <CastSkillOptionsPicker
              magicForms={grantCatalogs.magicForms}
              value={form.cast_skill_options || []}
              onChange={(cast_skill_options) => onChange((f) => ({ ...f, cast_skill_options }))}
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Дає натхнення</span>
          <p className="text-xs text-text-dim">
            Персонаж з цим вузлом може давати натхнення товаришам. Серед кількох вузлів одного виду діє найсильніший кубик.
          </p>
          <NodeInspirationPicker
            value={form.inspiration_grants || []}
            onChange={(inspiration_grants) => onChange((f) => ({ ...f, inspiration_grants }))}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.3fr]">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Пасивні бонуси</span>
            <p className="text-xs text-text-dim">
              Додаються автоматично при відкритті вузла — без ситуативного вибору гравця.
            </p>
            <div className="flex flex-wrap gap-4">
              {form.archetype === 'rogue' && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-text-dim">Максимум вдачі (пройдисвіт)</span>
                  <input
                    type="number"
                    value={form.luck_max_bonus ?? 0}
                    onChange={(e) => onChange((f) => ({ ...f, luck_max_bonus: parseInt(e.target.value, 10) || 0 }))}
                    className={`${inputClass} w-24 min-h-9 py-1.5`}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-text-dim">Захист (особливі умови)</span>
                <input
                  type="number"
                  value={form.defense_bonus ?? 0}
                  onChange={(e) => onChange((f) => ({ ...f, defense_bonus: parseInt(e.target.value, 10) || 0 }))}
                  className={`${inputClass} w-24 min-h-9 py-1.5`}
                />
              </label>
            </div>
            <label className="mt-1 flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-text-dim">Дерево</span>
              <span className="text-sm text-accent">{ARCHETYPES[form.archetype]?.label ?? form.archetype}</span>
            </label>
          </div>

          <div className="rounded-lg border border-border bg-bg p-3">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-dim">Способи відкриття</p>

            <div className="mb-3 flex items-center gap-3">
              <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  checked={hasPoints}
                  onChange={(e) => onChange((f) => ({ ...f, cost: e.target.checked ? (f._lastCost || 1) : 0, _lastCost: f.cost || f._lastCost, require_both: e.target.checked ? f.require_both : false }))}
                />
                💰 За пункти досвіду
              </label>
              {hasPoints && (
                <input
                  type="number" min={1}
                  value={form.cost}
                  onChange={(e) => onChange((f) => ({ ...f, cost: Math.max(1, parseInt(e.target.value) || 1) }))}
                  className={`${inputClass} w-20 min-h-9 py-1.5`}
                />
              )}
            </div>

            <div className="flex flex-col items-start gap-2">
              <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  checked={hasNarrative}
                  onChange={(e) => onChange((f) => ({ ...f, enableNarrative: e.target.checked, require_both: e.target.checked ? f.require_both : false }))}
                />
                📖 Наративне
              </label>
              {hasNarrative && (
                <ArrayListField
                  items={form.narrative_condition || []}
                  placeholder="Умова"
                  onAdd={() => onChange((f) => ({ ...f, narrative_condition: [...(f.narrative_condition || []), ''] }))}
                  onRemove={(i) => onChange((f) => ({
                    ...f, narrative_condition: f.narrative_condition.filter((_, idx) => idx !== i),
                  }))}
                  onChangeItem={(i, val) => onChange((f) => ({
                    ...f, narrative_condition: f.narrative_condition.map((v, idx) => (idx === i ? val : v)),
                  }))}
                  className="w-full"
                />
              )}
            </div>

            {hasPoints && hasNarrative && (
              <div className="mt-3 flex gap-4">
                <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-text">
                  <input type="radio" name="unlock_mode" checked={!form.require_both} onChange={() => onChange((f) => ({ ...f, require_both: false }))} />
                  🔀 На вибір
                </label>
                <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-text">
                  <input type="radio" name="unlock_mode" checked={!!form.require_both} onChange={() => onChange((f) => ({ ...f, require_both: true }))} />
                  🔒 Обидва необхідні
                </label>
              </div>
            )}
          </div>
        </div>

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex gap-3">
          <Button onClick={onSave}>Зберегти</Button>
          <Button variant="ghost" onClick={onClose}>Скасувати</Button>
        </div>
      </div>
    </Sheet>
  );
}
