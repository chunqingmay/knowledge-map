(() => {
  /** 画布坐标里的卡片边界包含展开按钮和底部两行状态。 */
  function cardBounds(node, hasChildren) {
    const { width, height } = node._metrics;
    const scale = node._scale;
    const footer = (node.intent ? 15 : 0) + (hasChildren ? 15 : 0);
    return {
      left: node.x - (width / 2 + 2) * scale,
      top: node.y - (height / 2 + 2) * scale,
      right: node.x + (width / 2 + 37) * scale,
      bottom: node.y + (height / 2 + footer + 4) * scale,
    };
  }

  function groupProjectedNodes(projected, targets, parents) {
    const groups = new Map();
    const owner = new Map();
    // 投影按父级在前的顺序返回。已选父级包含它的可见后代。
    for (const node of projected) {
      const parentId = node._inline ? MapTree.parent(node) : null;
      const parent = owner.get(parentId);
      let group = parent;
      if (!parent || (targets.has(node.id) && !parent.movable)) {
        group = { id: node.id, x: node.x, y: node.y, movable: targets.has(node.id), members: [] };
        groups.set(node.id, group);
      }
      owner.set(node.id, group);
      group.members.push({ id: node.id, parentId, x: node.x, y: node.y, scale: node._scale,
        rect: cardBounds(node, parents.has(node.id)) });
    }
    return [...groups.values()];
  }

  /** 复用画布的贴边路径，把曲线采样成短线段后计算交叉。 */
  function traceConnections(projected) {
    const nodes = new Map(projected.map((node) => [node.id, { ...node, shape: MapTree.nodeStyle(data, node).shape }]));
    return (edge, start, end) => {
      const from = nodes.get(edge.fromMemberId);
      const to = nodes.get(edge.toMemberId);
      if (!from || !to) return null;
      const route = MapTree.edgeStyle(edge).route;
      const { d } = MapTree.edgeGeometry({ ...from, ...start }, { ...to, ...end }, route);
      const coordinates = d.split(' ').filter((token) => token !== 'M' && token !== 'L' && token !== 'Q').map(Number);
      const points = [];
      for (let i = 0; i < coordinates.length; i += 2) points.push({ x: coordinates[i], y: coordinates[i + 1] });
      if (route !== 'curve') return points;
      const [first, control, last] = points;
      return Array.from({ length: 9 }, (_, i) => {
        const t = i / 8;
        const inv = 1 - t;
        return {
          x: inv * inv * first.x + 2 * inv * t * control.x + t * t * last.x,
          y: inv * inv * first.y + 2 * inv * t * control.y + t * t * last.y,
        };
      });
    };
  }

  function positionChanges(projected, targets, byRelation) {
    const graphNodes = new Map(data.nodes.map((node) => [node.id, node]));
    const parents = new Set(data.nodes.map(MapTree.parent));
    const projectedNodes = new Map(projected.map((node) => [node.id, node]));
    const groups = groupProjectedNodes(projected, targets, parents);
    const trace = byRelation ? traceConnections(projected) : undefined;
    const changes = [];
    for (const { id, dx, dy } of MapOrganizeHierarchy.calculateOffsets(groups, data.edges, { byRelation, trace })) {
      const node = graphNodes.get(id);
      const projection = projectedNodes.get(id);
      if (projection._inline) {
        const before = node.inlineOffset;
        const scale = projection._parentScale;
        const after = { x: (before?.x ?? 0) + dx / scale, y: (before?.y ?? 0) + dy / scale };
        if (Number.isFinite(after.x) && Number.isFinite(after.y)) {
          changes.push({ id, before: { inlineOffset: before }, after: { inlineOffset: after } });
        }
      } else {
        const after = { x: node.x + dx, y: node.y + dy };
        if (Number.isFinite(after.x) && Number.isFinite(after.y)) {
          changes.push({ id, before: { x: node.x, y: node.y }, after });
        }
      }
    }
    return { changes, graphNodes };
  }

  function organize(mode) {
    if (!data || !viewReady) return;
    const selectedOnly = mode === 'selected';
    const byRelation = mode === 'relations';
    const projected = visible({ ignoreSearch: true });
    const targets = new Set(projected.filter((node) => selectedOnly
      ? picked.has(node.id)
      : !node._inline).map((node) => node.id));
    if (!targets.size) {
      toast(selectedOnly ? '请先选中要整理的元素' : '当前层没有可整理的元素');
      return;
    }
    const { changes, graphNodes } = positionChanges(projected, targets, byRelation);
    if (!changes.length) {
      toast(byRelation ? '当前关系布局无需调整' : '元素间距已足够');
      return;
    }
    for (const { id, after } of changes) Object.assign(graphNodes.get(id), after);
    remember({ changes, label: byRelation ? '按关系整理' : '整理位置', mapId: currentMap });
    save();
    draw();
    toast(`已整理 ${changes.length} 个元素，可点击撤销`);
  }

  window.setupMapOrganizeEvents = function setupMapOrganizeEvents() {
    const menu = document.createElement('details');
    menu.id = 'mapOrganize';
    menu.className = 'canvas-menu map-organize-menu';
    const trigger = document.createElement('summary');
    trigger.textContent = '整理';
    const actions = document.createElement('div');
    actions.className = 'menu-content';
    for (const [label, mode] of [['整理当前层', 'layer'], ['整理选中', 'selected'], ['按关系整理', 'relations']]) {
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = label;
      action.addEventListener('click', () => {
        menu.open = false;
        trigger.focus();
        organize(mode);
      });
      actions.append(action);
    }
    menu.append(trigger, actions);
    $('new').after(menu);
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
})();
