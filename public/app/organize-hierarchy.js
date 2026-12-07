(() => {
  const commonJs = typeof module === 'object' && module.exports;
  const spacing = commonJs ? require('./organize-layout.js') : window.MapOrganizeLayout;
  const maxExactRects = 512;

  function validRect(rect) {
    return rect && [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
      rect.left < rect.right && rect.top < rect.bottom;
  }

  function translated(rect, dx, dy) {
    if (!rect || (!dx && !dy)) return rect;
    return { left: rect.left + dx, top: rect.top + dy, right: rect.right + dx, bottom: rect.bottom + dy };
  }

  function union(a, b) {
    if (!a || !b) return a || b;
    return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
      right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
  }

  function buildTrees(groups) {
    const members = new Map();
    const trees = groups.map((group) => ({ ...group, roots: [], ordered: [] }));
    for (const tree of trees) {
      tree.members = tree.members.map((node) => {
        const record = { ...node, tree, children: [], ancestors: [], dx: 0, dy: 0 };
        record.rect = validRect(record.rect) ? record.rect : null;
        members.set(record.id, record);
        return record;
      });
    }
    for (const tree of trees) {
      for (const node of tree.members) {
        const parent = members.get(node.parentId);
        if (parent?.tree === tree && parent !== node) {
          node.parent = parent;
          parent.children.push(node);
        } else tree.roots.push(node);
      }
      tree.ordered = [...tree.roots];
      for (let index = 0; index < tree.ordered.length; index++) {
        const node = tree.ordered[index];
        node.depth = node.parent ? node.parent.depth + 1 : 0;
        if (node.parent) node.ancestors.push(node.parent);
        for (let level = 1; node.ancestors[level - 1]?.ancestors[level - 1]; level++) {
          node.ancestors.push(node.ancestors[level - 1].ancestors[level - 1]);
        }
        for (const child of node.children) tree.ordered.push(child);
      }
    }
    return { trees, members };
  }

  function ancestorBy(node, distance) {
    for (let level = 0; distance > 0; level++, distance = Math.floor(distance / 2)) {
      if (distance % 2) node = node.ancestors[level];
    }
    return node;
  }

  /** 找到两个端点第一次分属不同子分支的范围，每条边只做一次分组。 */
  function commonScope(from, to) {
    const difference = from.depth - to.depth;
    let a = difference > 0 ? ancestorBy(from, difference) : from;
    let b = difference < 0 ? ancestorBy(to, -difference) : to;
    if (a === b) return difference > 0
      ? { parent: b, fromAnchor: ancestorBy(from, difference - 1), toAnchor: b }
      : { parent: a, fromAnchor: a, toAnchor: ancestorBy(to, -difference - 1) };
    for (let level = Math.max(a.ancestors.length, b.ancestors.length) - 1; level >= 0; level--) {
      if (a.ancestors[level] && b.ancestors[level] && a.ancestors[level] !== b.ancestors[level]) {
        a = a.ancestors[level];
        b = b.ancestors[level];
      }
    }
    return { parent: a.parent, fromAnchor: a, toAnchor: b };
  }

  function indexEdges(edges, members, byRelation) {
    const outer = [];
    const inner = new Map();
    for (const edge of edges) {
      const from = members.get(edge.from);
      const to = members.get(edge.to);
      if (!from?.rect || !to?.rect || from === to) continue;
      if (byRelation || from.tree !== to.tree) outer.push({ edge, from, to, fromAnchor: from.tree, toAnchor: to.tree });
      if (from.tree !== to.tree || !from.tree.movable) continue;
      const { parent, fromAnchor, toAnchor } = commonScope(from, to);
      if (!parent) continue;
      if (!inner.has(parent)) inner.set(parent, []);
      inner.get(parent).push({ edge, from, to, fromAnchor, toAnchor });
    }
    return { outer, inner };
  }

  function collectFootprints(roots) {
    const rects = [];
    const rectMembers = [];
    const queue = roots.map((node) => ({ node, dx: node.dx, dy: node.dy }));
    for (let index = 0; index < queue.length; index++) {
      const { node, dx, dy } = queue[index];
      if (node.rect) {
        rects.push(translated(node.rect, dx, dy));
        rectMembers.push(node.id);
      }
      for (const child of node.children) {
        if (child.bounds) queue.push({ node: child, dx: dx + child.dx, dy: dy + child.dy });
      }
    }
    return { rects, rectMembers };
  }

  function asBranch(node) {
    return { id: node.id, x: node.x, y: node.y, movable: true, bounds: node.bounds,
      anchorRect: node.rect, cardCount: node.cardCount, roots: [node] };
  }

  function endpointAt(node, anchor, adjustment) {
    let dx = adjustment?.dx || 0;
    let dy = adjustment?.dy || 0;
    for (let member = node; member; member = member.parent) {
      dx += member.dx;
      dy += member.dy;
      if (member === anchor) break;
    }
    return { x: node.x + dx, y: node.y + dy, rect: translated(node.rect, dx, dy) };
  }

  function mapRelation(connection, adjustments) {
    const { edge, from, to, fromAnchor, toAnchor } = connection;
    const a = endpointAt(from, fromAnchor, adjustments.get(fromAnchor.id));
    const b = endpointAt(to, toAnchor, adjustments.get(toAnchor.id));
    return { ...edge, from: fromAnchor.id, to: toAnchor.id, fromMemberId: from.id, toMemberId: to.id,
      fromX: a.x, fromY: a.y, fromRect: a.rect, fromScale: from.scale,
      toX: b.x, toY: b.y, toRect: b.rect, toScale: to.scale };
  }

  function groupedGeometry(parts, exact) {
    return parts.map(({ id, x, y, movable, bounds, anchorRect, cardCount, roots }) => {
      // 宽深分支使用外接矩形预留空间，避免逐级重复展开很大的子树。
      const shapes = exact && roots && cardCount > 1 && cardCount <= maxExactRects
        ? collectFootprints(roots) : { rects: [bounds], rectMembers: [cardCount === 1 ? id : null] };
      return { id, x, y, movable, anchorRect, ...shapes };
    });
  }

  function spacingMoves(parts, connections, gap) {
    const coarse = groupedGeometry(parts, false);
    const moves = spacing.calculateOffsets(coarse, connections, { gap });
    if (!moves.length || !parts.some(({ cardCount }) => cardCount > 1 && cardCount <= maxExactRects)) return moves;
    return spacing.calculateOffsets(groupedGeometry(parts, true), connections, { gap });
  }

  function relationSolver() {
    return commonJs ? require('./organize-relations.js') : window.MapOrganizeRelations;
  }

  function solve(parts, connections, options, gap = spacing.clearance) {
    parts = parts.filter(({ bounds }) => bounds);
    if (parts.length < 2 || !parts.some(({ movable }) => movable)) return { moves: [], optimized: false };
    const links = connections.map(({ fromAnchor, toAnchor }) => ({ from: fromAnchor.id, to: toAnchor.id }));
    const spaced = spacingMoves(parts, links, gap);
    if (!options.byRelation || !links.some(({ from, to }) => from !== to)) return { moves: spaced, optimized: false };

    const adjustments = new Map(spaced.map((move) => [move.id, move]));
    const coordinates = groupedGeometry(parts, true).map((part) => {
      const move = adjustments.get(part.id);
      if (!move) return part;
      const { dx, dy } = move;
      return { ...part, x: part.x + dx, y: part.y + dy, anchorRect: translated(part.anchorRect, dx, dy),
        rects: part.rects.map((rect) => translated(rect, dx, dy)) };
    });
    const relations = connections.map((connection) => mapRelation(connection, adjustments));
    const optimized = relationSolver().calculateOffsets(coordinates, relations, { trace: options.trace, gap });
    for (const move of optimized) {
      const before = adjustments.get(move.id);
      adjustments.set(move.id, { id: move.id, dx: (before?.dx || 0) + move.dx, dy: (before?.dy || 0) + move.dy });
    }
    return { moves: [...adjustments.values()], optimized: optimized.length > 0 };
  }

  /** 从最深的可见分支开始。固定父卡片，先整理其子分支，再将分支作为整体排入外层。 */
  function arrange(groups, edges, options) {
    const { trees, members } = buildTrees(groups);
    const { outer, inner } = indexEdges(edges, members, options.byRelation);
    const moves = new Map();
    const innerOptions = options.outerOnly ? { ...options, byRelation: false } : options;
    let optimizedInside = false;
    for (const tree of trees) {
      for (let index = tree.ordered.length - 1; index >= 0; index--) {
        const node = tree.ordered[index];
        if (tree.movable && node.children.length) {
          const parts = node.children.map(asBranch);
          if (node.rect) parts.push({ id: node.id, x: node.x, y: node.y, movable: false,
            bounds: node.rect, anchorRect: node.rect, cardCount: 1 });
          const gap = Number.isFinite(node.scale) ? spacing.clearance * node.scale : spacing.clearance;
          const inside = solve(parts, inner.get(node) || [], innerOptions, gap);
          optimizedInside ||= inside.optimized;
          for (const move of inside.moves) {
            const child = members.get(move.id);
            child.dx = move.dx;
            child.dy = move.dy;
            if (move.dx || move.dy) moves.set(move.id, move);
          }
        }
        node.bounds = node.rect;
        node.cardCount = node.rect ? 1 : 0;
        for (const child of node.children) {
          node.bounds = union(node.bounds, translated(child.bounds, child.dx, child.dy));
          node.cardCount += child.cardCount;
        }
      }
    }
    const parts = trees.map((tree) => {
      let bounds = null;
      let cardCount = 0;
      for (const root of tree.roots) {
        bounds = union(bounds, root.bounds);
        cardCount += root.cardCount;
      }
      return { id: tree.id, x: tree.x, y: tree.y, movable: tree.movable, roots: tree.roots,
        bounds, cardCount, anchorRect: members.get(tree.id)?.rect };
    });
    for (const move of solve(parts, outer, options).moves) {
      if (move.dx || move.dy) moves.set(move.id, move);
    }
    return { moves: [...moves.values()], optimizedInside };
  }

  function measureMap(groups, edges, moves, trace) {
    const local = new Map(moves.map((move) => [move.id, move]));
    const byId = new Map();
    const children = new Map();
    for (const group of groups) for (const node of group.members) byId.set(node.id, node);
    const queue = [];
    for (const node of byId.values()) {
      if (!byId.has(node.parentId)) {
        queue.push(node);
      } else {
        if (!children.has(node.parentId)) children.set(node.parentId, []);
        children.get(node.parentId).push(node);
      }
    }
    const translations = new Map();
    const cards = new Map();
    for (let index = 0; index < queue.length; index++) {
      const node = queue[index];
      const own = local.get(node.id);
      const inherited = translations.get(node.parentId);
      const dx = (own?.dx || 0) + (inherited?.dx || 0);
      const dy = (own?.dy || 0) + (inherited?.dy || 0);
      translations.set(node.id, { dx, dy });
      if (validRect(node.rect)) cards.set(node.id, { id: node.id, x: node.x + dx, y: node.y + dy,
        rects: [translated(node.rect, dx, dy)], rectMembers: [node.id] });
      for (const child of children.get(node.id) || []) queue.push(child);
    }
    const connections = [];
    for (const edge of edges) {
      const from = cards.get(edge.from);
      const to = cards.get(edge.to);
      if (!from || !to) continue;
      connections.push({ ...edge, fromMemberId: from.id, toMemberId: to.id,
        fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
        fromRect: from.rects[0], toRect: to.rects[0] });
    }
    return relationSolver().measure([...cards.values()], connections, { trace });
  }

  function noWorse(score, baseline) {
    const difference = score.crossings - baseline.crossings || score.obstructions - baseline.obstructions;
    return difference ? difference < 0 : score.length <= baseline.length + 1e-6;
  }

  function calculateOffsets(groups, edges = [], options = {}) {
    const result = arrange(groups, edges, options);
    if (!result.optimizedInside) return result.moves;

    // 局部分支的换位也可能影响穿过它的外部连线。用整图的实际端点检查收益。
    const score = measureMap(groups, edges, result.moves, options.trace);
    if (!score) return arrange(groups, edges, { ...options, outerOnly: true }).moves;
    const hard = arrange(groups, edges, { byRelation: false }).moves;
    const baseline = measureMap(groups, edges, hard, options.trace);
    if (baseline && noWorse(score, baseline)) return result.moves;

    const outer = arrange(groups, edges, { ...options, outerOnly: true }).moves;
    if (!baseline) return outer;
    const outerScore = measureMap(groups, edges, outer, options.trace);
    return outerScore && noWorse(outerScore, baseline) ? outer : hard;
  }

  if (commonJs) module.exports = { calculateOffsets };
  else window.MapOrganizeHierarchy = { calculateOffsets };
})();
