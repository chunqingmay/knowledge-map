((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MapColor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const DEFAULT_PALETTE = ['#8ab5a0', '#b7a2cf', '#dfb57e', '#82accc', '#d698a8', '#a7b878'];

  function parentIdOf(node) {
    if (!node || typeof node !== 'object') return null;
    if (typeof node.mapId === 'string' && node.mapId) return node.mapId;
    if (typeof node.parentId === 'string' && node.parentId) return node.parentId;
    return null;
  }

  /** 计算每个节点所在层级（顶层为 0），带环保护，避免异常数据导致死循环。 */
  function computeDepths(nodes) {
    const byId = new Map();
    for (const node of nodes) {
      if (node && typeof node.id === 'string') byId.set(node.id, node);
    }
    const depths = new Map();
    for (const node of nodes) {
      if (!node || typeof node.id !== 'string' || depths.has(node.id)) continue;
      const chain = [];
      const visiting = new Set();
      let current = node;
      let baseDepth = 0;
      while (current && typeof current.id === 'string') {
        if (depths.has(current.id)) {
          baseDepth = depths.get(current.id) + 1;
          break;
        }
        if (visiting.has(current.id)) {
          baseDepth = 0;
          break;
        }
        visiting.add(current.id);
        chain.push(current.id);
        const parentId = parentIdOf(current);
        if (!parentId || !byId.has(parentId)) {
          baseDepth = 0;
          break;
        }
        current = byId.get(parentId);
      }
      for (let i = chain.length - 1; i >= 0; i--) {
        depths.set(chain[i], baseDepth + (chain.length - 1 - i));
      }
    }
    return depths;
  }

  /**
   * 按层级生成颜色变更列表：同层级颜色相同，相邻层级颜色不同。
   * @param {Array} nodes 地图节点列表
   * @param {Array<string>} palette 颜色列表（至少 2 种不同颜色）
   * @param {{ startOffset?: number }} options 初始颜色偏移
   */
  function calculateHierarchyColors(nodes, palette = DEFAULT_PALETTE, options = {}) {
    const validPalette = (Array.isArray(palette) ? palette : DEFAULT_PALETTE)
      .filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));
    const usablePalette = validPalette.length >= 2 ? validPalette : DEFAULT_PALETTE;
    const rawOffset = Number.isInteger(options.startOffset)
      ? options.startOffset
      : Math.floor(Math.random() * usablePalette.length);
    const offset = ((rawOffset % usablePalette.length) + usablePalette.length) % usablePalette.length;

    const depths = computeDepths(nodes);
    const changes = [];
    let maxDepth = -1;
    for (const node of nodes) {
      if (!node || typeof node.id !== 'string') continue;
      const depth = depths.get(node.id) ?? 0;
      if (depth > maxDepth) maxDepth = depth;
      const nextColor = usablePalette[(offset + depth) % usablePalette.length];
      const previousColor = node.colorOverride ?? null;
      if (previousColor !== nextColor) {
        changes.push({
          id: node.id,
          before: { colorOverride: previousColor },
          after: { colorOverride: nextColor },
        });
      }
    }
    return { changes, levelCount: maxDepth + 1, offset, paletteSize: usablePalette.length };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    let lastOffset = null;

    function colorByHierarchy() {
      if (!data || !viewReady) return;
      if (!Array.isArray(data.nodes) || !data.nodes.length) {
        toast('当前地图没有可涂色的元素');
        return;
      }
      const palette = typeof colors !== 'undefined' && Array.isArray(colors) && colors.length >= 2
        ? colors
        : DEFAULT_PALETTE;
      const startOffset = lastOffset === null
        ? Math.floor(Math.random() * palette.length)
        : (lastOffset + 1) % palette.length;
      const { changes, levelCount, offset } = calculateHierarchyColors(data.nodes, palette, { startOffset });
      lastOffset = offset;
      if (!changes.length) {
        toast('当前层级颜色无需调整');
        return;
      }
      const byId = new Map(data.nodes.map((node) => [node.id, node]));
      for (const { id, after } of changes) Object.assign(byId.get(id), after);
      remember({ changes, label: '按层级涂色', mapId: currentMap });
      save();
      draw();
      toast(`已按层级涂色 ${changes.length} 个元素（共 ${levelCount} 层），可点击撤销`);
    }

    window.setupMapColorEvents = function setupMapColorEvents() {
      const menu = document.createElement('details');
      menu.id = 'mapColor';
      menu.className = 'canvas-menu map-color-menu';
      const trigger = document.createElement('summary');
      trigger.textContent = '涂色';
      const actions = document.createElement('div');
      actions.className = 'menu-content';
      const byHierarchy = document.createElement('button');
      byHierarchy.type = 'button';
      byHierarchy.textContent = '按层级涂色';
      byHierarchy.addEventListener('click', () => {
        menu.open = false;
        trigger.focus();
        colorByHierarchy();
      });
      actions.append(byHierarchy);
      menu.append(trigger, actions);
      const anchor = document.getElementById('mapOrganize') || $('new');
      anchor.after(menu);
      document.addEventListener('pointerdown', (event) => {
        if (menu.open && !menu.contains(event.target)) menu.open = false;
      });
      menu.addEventListener('keydown', (event) => {
        if (menu.open && event.key === 'Escape') {
          menu.open = false;
          event.stopPropagation();
          trigger.focus();
        }
      });
    };
  }

  return { DEFAULT_PALETTE, computeDepths, calculateHierarchyColors };
});
