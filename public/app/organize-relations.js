(() => {
  const clearance = 30;
  const tolerance = 0.000001;
  const lengthTolerance = 0.05;
  const maxCoordinate = 1e12;
  const workLimit = 2_400_000;
  const maxPasses = 3;
  const maxSwapPartners = 5;
  const maxNeighbors = 4;

  const coordinate = (value) => Number.isFinite(value) && Math.abs(value) <= maxCoordinate;
  const byPosition = (a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const validRect = (rect) => rect && [rect.left, rect.top, rect.right, rect.bottom].every(coordinate) &&
    rect.left < rect.right && rect.top < rect.bottom;

  function shifted(rect, dx, dy) {
    return { ...rect, left: rect.left + dx, top: rect.top + dy, right: rect.right + dx, bottom: rect.bottom + dy };
  }

  function overlaps(a, b, gap = 0) {
    return a.left < b.right + gap - tolerance && a.right > b.left - gap + tolerance &&
      a.top < b.bottom + gap - tolerance && a.bottom > b.top - gap + tolerance;
  }

  function inside(rect, { x, y }) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function boundsOf(rects) {
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const rect of rects) {
      bounds.left = Math.min(bounds.left, rect.left);
      bounds.top = Math.min(bounds.top, rect.top);
      bounds.right = Math.max(bounds.right, rect.right);
      bounds.bottom = Math.max(bounds.bottom, rect.bottom);
    }
    return bounds;
  }

  function prepareGroups(groups) {
    const result = new Map();
    for (const group of groups) {
      if (!group || typeof group.id !== 'string' || !group.id || result.has(group.id) ||
        !coordinate(group.x) || !coordinate(group.y) || !Array.isArray(group.rects)) continue;
      const rects = [];
      group.rects.forEach((rect, index) => {
        if (validRect(rect)) rects.push({ ...rect, memberId: group.rectMembers?.[index] });
      });
      if (!rects.length) continue;
      const anchor = validRect(group.anchorRect) ? group.anchorRect : rects.find((rect) => inside(rect, group));
      result.set(group.id, { ...group, originX: group.x, originY: group.y, rects, bounds: boundsOf(rects), anchor });
    }
    return result;
  }

  function prepareEdge(connection, groups) {
    const from = groups.get(connection?.from);
    const to = groups.get(connection?.to);
    if (!from || !to) return null;
    const endpoint = (group, x, y, rect, memberId) => ({
      groupId: group.id, memberId,
      x: coordinate(x) ? x : group.x, y: coordinate(y) ? y : group.y,
      rect: validRect(rect) ? rect : group.anchor,
    });
    const start = endpoint(from, connection.fromX, connection.fromY, connection.fromRect, connection.fromMemberId);
    const end = endpoint(to, connection.toX, connection.toY, connection.toRect, connection.toMemberId);
    if (start.groupId === end.groupId && start.x === end.x && start.y === end.y) return null;
    return { original: connection, start, end };
  }

  function atPosition(endpoint, group) {
    const dx = group.x - group.originX;
    const dy = group.y - group.originY;
    return { ...endpoint, x: endpoint.x + dx, y: endpoint.y + dy,
      rect: endpoint.rect ? shifted(endpoint.rect, dx, dy) : undefined };
  }

  function clipEndpoint(start, end) {
    const { rect } = start;
    if (!rect || !inside(rect, start)) return start;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const fraction = Math.min(1,
      dx ? ((dx > 0 ? rect.right : rect.left) - start.x) / dx : Infinity,
      dy ? ((dy > 0 ? rect.bottom : rect.top) - start.y) / dy : Infinity);
    return { x: start.x + fraction * dx, y: start.y + fraction * dy };
  }

  function pathFor(edge, positions, trace) {
    const start = atPosition(edge.start, positions(edge.start.groupId));
    const end = atPosition(edge.end, positions(edge.end.groupId));
    const traced = trace?.(edge.original, start, end);
    const samples = Array.isArray(traced) && traced.length > 1 && traced.every((p) => p && coordinate(p.x) && coordinate(p.y))
      ? traced : [clipEndpoint(start, end), clipEndpoint(end, start)];
    const points = samples.filter((point, i) => !i || !samePoint(point, samples[i - 1]));
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const { x, y } = points[i];
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.bottom = Math.max(bounds.bottom, y);
      if (i) length += Math.hypot(x - points[i - 1].x, y - points[i - 1].y);
    }
    return { start, end, points, bounds, length };
  }

  function sameEndpoint(a, b) {
    return a.groupId === b.groupId && (a.memberId && b.memberId ? a.memberId === b.memberId :
      a.x === b.x && a.y === b.y);
  }

  const samePoint = (a, b) => Math.abs(a.x - b.x) < tolerance && Math.abs(a.y - b.y) < tolerance;
  const orientation = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const differentSides = (a, b) => (a > tolerance && b < -tolerance) || (b > tolerance && a < -tolerance);

  function traversesSample(a, b, points, index) {
    const point = points[index];
    if (!index || index === points.length - 1 || samePoint(point, a) || samePoint(point, b)) return false;
    return point.x >= Math.min(a.x, b.x) - tolerance && point.x <= Math.max(a.x, b.x) + tolerance &&
      point.y >= Math.min(a.y, b.y) - tolerance && point.y <= Math.max(a.y, b.y) + tolerance &&
      differentSides(orientation(a, b, points[index - 1]), orientation(a, b, points[index + 1]));
  }

  /** 两条线同时在采样点相遇时，四条切线交错才算穿过，切触不计。 */
  function alternatesAtSample(first, i, second, j) {
    if (!i || i === first.length - 1 || !j || j === second.length - 1 || !samePoint(first[i], second[j])) return false;
    const angleAt = (point, center) => Math.atan2(point.y - center.y, point.x - center.x);
    const rays = [
      { angle: angleAt(first[i - 1], first[i]), line: 1 }, { angle: angleAt(first[i + 1], first[i]), line: 1 },
      { angle: angleAt(second[j - 1], second[j]), line: 2 }, { angle: angleAt(second[j + 1], second[j]), line: 2 },
    ].sort((a, b) => a.angle - b.angle);
    return rays.every((ray, index) => {
      const next = rays[(index + 1) % rays.length];
      const separation = index === rays.length - 1 ? next.angle + 2 * Math.PI - ray.angle : next.angle - ray.angle;
      return separation > tolerance && ray.line !== next.line;
    });
  }

  function crosses(first, second) {
    if (!overlaps(first.bounds, second.bounds) || sameEndpoint(first.start, second.start) ||
      sameEndpoint(first.start, second.end) || sameEndpoint(first.end, second.start) ||
      sameEndpoint(first.end, second.end)) return 0;
    for (let i = 1; i < first.points.length; i++) {
      const a = first.points[i - 1];
      const b = first.points[i];
      for (let j = 1; j < second.points.length; j++) {
        const c = second.points[j - 1];
        const d = second.points[j];
        const cSide = orientation(a, b, c);
        const dSide = orientation(a, b, d);
        const aSide = orientation(c, d, a);
        const bSide = orientation(c, d, b);
        if (differentSides(cSide, dSide) && differentSides(aSide, bSide)) return 1;
        if (Math.abs(cSide) < tolerance && traversesSample(a, b, second.points, j - 1)) return 1;
        if (Math.abs(dSide) < tolerance && traversesSample(a, b, second.points, j)) return 1;
        if (Math.abs(aSide) < tolerance && traversesSample(c, d, first.points, i - 1)) return 1;
        if (Math.abs(bSide) < tolerance && traversesSample(c, d, first.points, i)) return 1;
        if (Math.abs(cSide) < tolerance && (alternatesAtSample(first.points, i - 1, second.points, j - 1) ||
          alternatesAtSample(first.points, i, second.points, j - 1))) return 1;
        if (Math.abs(dSide) < tolerance && (alternatesAtSample(first.points, i - 1, second.points, j) ||
          alternatesAtSample(first.points, i, second.points, j))) return 1;
      }
    }
    return 0;
  }

  /** 裁剪线段在卡片内部的参数区间，擦过边界不计为穿越。 */
  function penetrates(a, b, rect) {
    let enter = 0;
    let exit = 1;
    for (const [origin, delta, min, max] of [
      [a.x, b.x - a.x, rect.left, rect.right], [a.y, b.y - a.y, rect.top, rect.bottom],
    ]) {
      if (Math.abs(delta) < tolerance) {
        if (origin <= min + tolerance || origin >= max - tolerance) return false;
        continue;
      }
      const t1 = (min - origin) / delta;
      const t2 = (max - origin) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      exit = Math.min(exit, Math.max(t1, t2));
      if (enter + tolerance >= exit) return false;
    }
    return true;
  }

  function obstructions(path, group) {
    if (!overlaps(path.bounds, group.bounds)) return 0;
    const isEndpointRect = (rect, endpoint) => endpoint.groupId === group.id &&
      (rect.memberId && endpoint.memberId ? rect.memberId === endpoint.memberId : inside(rect, endpoint));
    let count = 0;
    for (const rect of group.rects) {
      if (isEndpointRect(rect, path.start) || isEndpointRect(rect, path.end) || !overlaps(path.bounds, rect)) continue;
      if (path.points.some((point, i) => i > 0 && penetrates(path.points[i - 1], point, rect))) count++;
    }
    return count;
  }

  function moveTo(group, x, y) {
    if (!coordinate(x) || !coordinate(y) || (Math.abs(x - group.x) < tolerance && Math.abs(y - group.y) < tolerance)) return null;
    const dx = x - group.x;
    const dy = y - group.y;
    return { ...group, x, y, bounds: shifted(group.bounds, dx, dy), rects: group.rects.map((rect) => shifted(rect, dx, dy)) };
  }

  function clears(group, other, gap) {
    return !overlaps(group.bounds, other.bounds, gap) ||
      !group.rects.some((a) => other.rects.some((b) => overlaps(a, b, gap)));
  }

  function compareScores(first, second, minimumLengthChange) {
    return first.crossings - second.crossings || first.obstructions - second.obstructions ||
      (Math.abs(first.length - second.length) > minimumLengthChange ? first.length - second.length : 0);
  }

  function indexEdges(edges) {
    const index = new Map();
    edges.forEach((edge, i) => {
      for (const id of new Set([edge.start.groupId, edge.end.groupId])) {
        if (!index.has(id)) index.set(id, []);
        index.get(id).push(i);
      }
    });
    return index;
  }

  /** 用受试移动附近的边和卡片计算分数变化，未改变的部分无需重复计数。 */
  function scoreMove({ moves, changed, groups, paths }) {
    const score = { crossings: 0, obstructions: 0, length: 0 };
    for (const [i, next] of changed) {
      const previous = paths[i];
      score.length += next.length - previous.length;
      for (let j = 0; j < paths.length; j++) {
        if (i === j || (j < i && changed.has(j))) continue;
        score.crossings += crosses(next, changed.get(j) || paths[j]) - crosses(previous, paths[j]);
      }
      for (const group of groups.values()) {
        score.obstructions += obstructions(next, moves.get(group.id) || group) - obstructions(previous, group);
      }
    }
    for (let i = 0; i < paths.length; i++) {
      if (changed.has(i)) continue;
      for (const moved of moves.values()) {
        const path = paths[i];
        score.obstructions += obstructions(path, moved) - obstructions(path, groups.get(moved.id));
      }
    }
    return score;
  }

  function neighboringGroups(group, edgeNumbers, edges, groups, paths) {
    const links = new Map();
    for (const i of edgeNumbers) {
      const { start, end } = paths[i];
      const [source, target] = edges[i].start.groupId === group.id ? [start, end] : [end, start];
      if (target.groupId === group.id) continue;
      if (!links.has(target.groupId)) links.set(target.groupId, { group: groups.get(target.groupId), dx: 0, dy: 0, count: 0 });
      const link = links.get(target.groupId);
      link.dx += target.x - source.x;
      link.dy += target.y - source.y;
      link.count++;
    }
    return [...links.values()].sort((a, b) => b.count - a.count || byPosition(a.group, b.group));
  }

  function* proposals(group, partners, neighbors, gap) {
    for (const partner of partners) yield [[group, partner.x, partner.y], [partner, group.x, group.y]];

    const { x, y, bounds } = group;
    const padding = gap + Math.max(0.001 * gap / clearance, tolerance * 2);
    let dx = 0;
    let dy = 0;
    let count = 0;
    for (const link of neighbors) {
      dx += link.dx;
      dy += link.dy;
      count += link.count;
    }
    for (const fraction of [0.75, 0.4, 0.2]) yield [[group, x + dx / count * fraction, y + dy / count * fraction]];
    for (const link of neighbors.slice(0, maxNeighbors)) {
      const other = link.group.bounds;
      const centeredX = x + link.dx / link.count;
      const centeredY = y + link.dy / link.count;
      yield [[group, x + other.left - padding - bounds.right, centeredY]];
      yield [[group, x + other.right + padding - bounds.left, centeredY]];
      yield [[group, centeredX, y + other.top - padding - bounds.bottom]];
      yield [[group, centeredX, y + other.bottom + padding - bounds.top]];
    }
  }

  /** 先比较交叉与穿卡，再比较连线长度。未参与显式关联的组留在原位。 */
  function calculateOffsets(sourceGroups, connections = [], { trace, gap = clearance } = {}) {
    const spacing = Number.isFinite(gap) && gap >= 0 ? gap : clearance;
    const minimumLengthChange = Math.max(lengthTolerance * spacing / clearance, tolerance);
    const groups = prepareGroups(sourceGroups);
    const edges = connections.map((connection) => prepareEdge(connection, groups)).filter(Boolean);
    const incident = indexEdges(edges);
    const paths = edges.map((edge) => pathFor(edge, (id) => groups.get(id), trace));
    const connected = new Set(edges.filter(({ start, end }) => start.groupId !== end.groupId)
      .flatMap(({ start, end }) => [start.groupId, end.groupId]));
    const movable = [...groups.values()].filter((group) => group.movable && connected.has(group.id)).sort(byPosition);
    const movableIds = new Set(movable.map(({ id }) => id));
    const rectCount = [...groups.values()].reduce((count, group) => count + group.rects.length, 0);
    const zero = { crossings: 0, obstructions: 0, length: 0 };
    let workLeft = workLimit;
    for (let pass = 0; pass < maxPasses && workLeft > 0; pass++) {
      let improved = false;
      const ordered = movable.map(({ id }) => groups.get(id)).sort(byPosition);
      for (let i = 0; i < ordered.length; i++) {
        const { id } = ordered[i];
        const group = groups.get(id);
        const neighbors = neighboringGroups(group, incident.get(id), edges, groups, paths);
        const distance = (part) => Math.hypot(part.x - group.x, part.y - group.y);
        const nearbyIds = ordered.slice(Math.max(0, i - 2 * maxSwapPartners), i + 2 * maxSwapPartners + 1).map((part) => part.id);
        const swapIds = new Set([...nearbyIds, ...neighbors.slice(0, maxNeighbors).map(({ group: neighbor }) => neighbor.id)]);
        const partners = [...swapIds].filter((key) => key !== id && movableIds.has(key)).map((key) => groups.get(key))
          .sort((a, b) => distance(a) - distance(b) || byPosition(a, b)).slice(0, maxSwapPartners);
        let best = null;
        for (const proposal of proposals(group, partners, neighbors, spacing)) {
          if (workLeft <= 0) break;
          const next = proposal.map(([part, x, y]) => moveTo(part, x, y));
          if (next.some((part) => !part)) continue;
          const moves = new Map(next.map((part) => [part.id, part]));
          const movedRectCount = next.reduce((length, part) => length + part.rects.length, 0);
          workLeft -= rectCount + movedRectCount;
          if (next.some((part) => [...groups.values()].some((other) => other.id !== part.id && !clears(part, moves.get(other.id) || other, spacing)))) continue;
          const edgeNumbers = new Set(next.flatMap((part) => incident.get(part.id)));
          const work = edgeNumbers.size * (paths.length + rectCount) + paths.length * movedRectCount;
          if (work > workLeft) continue;
          workLeft -= work;
          const changed = new Map([...edgeNumbers].map((i) => [i, pathFor(edges[i], (key) => moves.get(key) || groups.get(key), trace)]));
          const score = scoreMove({ moves, changed, groups, paths });
          const effort = next.reduce((sum, part) => sum + Math.hypot(part.x - groups.get(part.id).x, part.y - groups.get(part.id).y), 0);
          if (compareScores(score, zero, minimumLengthChange) >= 0) continue;
          const order = best ? compareScores(score, best.score, minimumLengthChange) : -1;
          if (order < 0 || (order === 0 && effort < best.effort)) {
            best = { moves, changed, score, effort };
          }
        }
        if (best) {
          improved = true;
          for (const [key, part] of best.moves) groups.set(key, part);
          for (const [i, path] of best.changed) paths[i] = path;
        }
        if (workLeft <= 0) break;
      }
      if (!improved) break;
    }
    return movable.flatMap(({ id, originX, originY }) => {
      const { x, y } = groups.get(id);
      const dx = x - originX;
      const dy = y - originY;
      return dx || dy ? [{ id, dx, dy }] : [];
    });
  }

  function measure(sourceGroups, connections = [], { trace } = {}) {
    const groups = prepareGroups(sourceGroups);
    const edges = connections.map((connection) => prepareEdge(connection, groups)).filter(Boolean);
    const rectCount = [...groups.values()].reduce((count, group) => count + group.rects.length, 0);
    const pairAndCardWork = (count) => count * ((count - 1) / 2 + rectCount);
    if (pairAndCardWork(edges.length) > workLimit) return null;
    const paths = edges.map((edge) => pathFor(edge, (id) => groups.get(id), trace));
    const segmentCount = paths.reduce((count, path) => count + Math.max(0, path.points.length - 1), 0);
    if (pairAndCardWork(segmentCount) > workLimit) return null;
    const result = { crossings: 0, obstructions: 0, length: 0 };
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i];
      result.length += path.length;
      for (const group of groups.values()) result.obstructions += obstructions(path, group);
      for (let j = 0; j < i; j++) result.crossings += crosses(path, paths[j]);
    }
    return result;
  }

  if (typeof module === 'object' && module.exports) module.exports = { calculateOffsets, measure };
  else window.MapOrganizeRelations = { calculateOffsets, measure };
})();
