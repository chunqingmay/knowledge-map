(() => {
  const clearance = 30;
  const precision = 0.001;
  const maxCoordinate = 1e12;
  const cellSize = 256;
  const maxIndexedCells = 64;
  const localSearchSteps = 8;
  const packedSearchSteps = 64;
  const directions = [
    [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1],
  ];

  const validCoordinate = (value) => Number.isFinite(value) && Math.abs(value) <= maxCoordinate;

  function boundsOf(rects) {
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const rect of rects) union(bounds, rect);
    return bounds;
  }

  function union(bounds, rect) {
    bounds.left = Math.min(bounds.left, rect.left);
    bounds.top = Math.min(bounds.top, rect.top);
    bounds.right = Math.max(bounds.right, rect.right);
    bounds.bottom = Math.max(bounds.bottom, rect.bottom);
  }

  function overlaps(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function cellRange(rect, size) {
    const left = Math.floor(rect.left / size);
    const top = Math.floor(rect.top / size);
    const right = Math.floor(rect.right / size);
    const bottom = Math.floor(rect.bottom / size);
    return { left, top, right, bottom, size: (right - left + 1) * (bottom - top + 1) };
  }

  /** 为已占用的单张卡片留间距。对展开组逐张判断，组内空隙可供别的元素使用。 */
  class Occupancy {
    constructor(gap, gridSize, rounding) {
      this.gap = gap;
      this.gridSize = gridSize;
      this.rounding = rounding;
      this.bounds = boundsOf([]);
      this.cells = new Map();
      this.rects = [];
      this.large = [];
    }

    add(group, dx = 0, dy = 0) {
      for (const rect of group.rects) {
        const occupied = {
          left: rect.left + dx - this.gap, top: rect.top + dy - this.gap,
          right: rect.right + dx + this.gap, bottom: rect.bottom + dy + this.gap,
          groupId: group.id,
        };
        union(this.bounds, occupied);
        this.rects.push(occupied);
        const range = cellRange(occupied, this.gridSize);
        if (range.size > maxIndexedCells) {
          this.large.push(occupied);
          continue;
        }
        for (let x = range.left; x <= range.right; x++) {
          for (let y = range.top; y <= range.bottom; y++) {
            const key = `${x}:${y}`;
            if (!this.cells.has(key)) this.cells.set(key, []);
            this.cells.get(key).push(occupied);
          }
        }
      }
    }

    visitOverlaps(rect, groupId, visit) {
      const test = (occupied) => occupied.groupId !== groupId && overlaps(rect, occupied) && visit(occupied);
      const range = cellRange(rect, this.gridSize);
      if (range.size > maxIndexedCells) return this.rects.some(test);
      const seen = new Set();
      for (let x = range.left; x <= range.right; x++) {
        for (let y = range.top; y <= range.bottom; y++) {
          const bucket = this.cells.get(`${x}:${y}`);
          if (!bucket) continue;
          for (const occupied of bucket) {
            if (seen.has(occupied)) continue;
            seen.add(occupied);
            if (test(occupied)) return true;
          }
        }
      }
      return this.large.some(test);
    }
  }

  function visitGroupOverlaps(group, dx, dy, occupancy, visit) {
    return group.rects.some((rect) => occupancy.visitOverlaps({
      left: rect.left + dx, top: rect.top + dy, right: rect.right + dx, bottom: rect.bottom + dy,
    }, group.id, (occupied) => visit(rect, occupied)));
  }

  const hasOverlap = (group, dx, dy, occupancy) => visitGroupOverlaps(group, dx, dy, occupancy, () => true);

  /** 沿一个方向跨过所有仍阻挡该位置的卡片，找到这一方向最近的空位。 */
  function searchDirection(group, occupancy, x, y) {
    let distance = 0;
    for (let attempt = 0; attempt < localSearchSteps; attempt++) {
      let next = distance;
      visitGroupOverlaps(group, x * distance, y * distance, occupancy, (rect, obstacle) => {
        const exitX = x > 0 ? obstacle.right - rect.left : x < 0 ? rect.right - obstacle.left : Infinity;
        const exitY = y > 0 ? obstacle.bottom - rect.top : y < 0 ? rect.bottom - obstacle.top : Infinity;
        next = Math.max(next, Math.min(exitX, exitY) + occupancy.rounding);
        return false;
      });
      if (next === distance) return { dx: x * distance, dy: y * distance };
      distance = next;
    }
    const dx = x * distance;
    const dy = y * distance;
    return hasOverlap(group, dx, dy, occupancy) ? null : { dx, dy };
  }

  /** 密集区域沿同样大小的网格逐圈找空位，复用已检查过的位置避免从中心反复扫描。 */
  function searchPackedSpace(group, occupancy, cursors) {
    const { left, top, right, bottom } = group.bounds;
    const minimumStep = occupancy.gridSize;
    const stepX = Math.max(minimumStep, 2 ** Math.ceil(Math.log2(right - left + occupancy.gap + occupancy.rounding)));
    const stepY = Math.max(minimumStep, 2 ** Math.ceil(Math.log2(bottom - top + occupancy.gap + occupancy.rounding)));
    const column = Math.floor(left / stepX);
    const row = Math.floor(top / stepY);
    const key = `${column}:${row}:${stepX}:${stepY}`;
    if (!cursors.has(key)) cursors.set(key, { ring: 1, slot: 0 });
    const cursor = cursors.get(key);
    for (let attempt = 0; attempt < packedSearchSteps; attempt++) {
      const { ring, slot } = cursor;
      const sideLength = ring * 2;
      const offset = slot % sideLength;
      const side = Math.floor(slot / sideLength);
      const slots = [[offset - ring, -ring], [ring, offset - ring], [ring - offset, ring], [-ring, ring - offset]];
      const [x, y] = slots[side];
      cursor.slot++;
      if (cursor.slot === sideLength * 4) {
        cursor.ring++;
        cursor.slot = 0;
      }
      const dx = (column + x) * stepX - left;
      const dy = (row + y) * stepY - top;
      if (!hasOverlap(group, dx, dy, occupancy)) return { dx, dy };
    }
    return null;
  }

  function outsideOccupiedSpace(group, occupancy) {
    const { left, top, right, bottom } = group.bounds;
    const occupied = occupancy.bounds;
    return [
      { dx: occupied.right - left + occupancy.rounding, dy: 0 },
      { dx: 0, dy: occupied.bottom - top + occupancy.rounding },
      { dx: occupied.left - right - occupancy.rounding, dy: 0 },
      { dx: 0, dy: occupied.top - bottom - occupancy.rounding },
    ];
  }

  function nearestPlacement(group, occupancy, positions, neighbors, cursors) {
    const blockers = new Set();
    visitGroupOverlaps(group, 0, 0, occupancy, (_rect, blocker) => {
      blockers.add(blocker.groupId);
      return blockers.size >= 6;
    });
    if (blockers.size === 0) return { dx: 0, dy: 0 };
    const local = directions.map(([x, y]) => searchDirection(group, occupancy, x, y)).filter(Boolean);
    if (!local.length) {
      const packed = searchPackedSpace(group, occupancy, cursors);
      if (packed) local.push(packed);
      local.push(...outsideOccupiedSpace(group, occupancy));
    }
    let best;
    let bestDistance = Infinity;
    let bestCloseness = Infinity;
    for (const candidate of local) {
      const x = group.x + candidate.dx;
      const y = group.y + candidate.dy;
      let reversesOrder = false;
      for (const blocker of blockers) {
        const position = positions.get(blocker);
        if ((group.x - position.originalX) * (x - position.x) < 0 ||
            (group.y - position.originalY) * (y - position.y) < 0) {
          reversesOrder = true;
          break;
        }
      }
      // 只让相近距离的解优先保留原有方位，再用连线长度区分同样合适的位置。
      const distance = Math.hypot(candidate.dx, candidate.dy) + (reversesOrder ? 4 * occupancy.gap / clearance : 0);
      if (distance > bestDistance + occupancy.rounding) continue;
      let closeness = 0;
      for (const adjacent of neighbors || []) {
        const position = positions.get(adjacent);
        closeness += Math.hypot(x - position.x, y - position.y);
      }
      if (distance < bestDistance - occupancy.rounding || closeness < bestCloseness) {
        best = candidate;
        bestDistance = distance;
        bestCloseness = closeness;
      }
    }
    return best;
  }

  function calculateOffsets(groups, connections = [], { gap = clearance } = {}) {
    if (!(Number.isFinite(gap) && gap > 0)) gap = clearance;
    const positions = new Map();
    const prepared = [];
    for (const group of groups) {
      if (!group || typeof group.id !== 'string' || !group.id || positions.has(group.id) ||
          !validCoordinate(group.x) || !validCoordinate(group.y) || !Array.isArray(group.rects)) continue;
      // 极深的展开层级可能因投影精度变成一个点，其余卡片仍有有效轮廓。
      const rects = group.rects.filter((rect) => rect && [rect.left, rect.top, rect.right, rect.bottom].every(validCoordinate) &&
        rect.left < rect.right && rect.top < rect.bottom);
      if (!rects.length) continue;
      positions.set(group.id, { x: group.x, y: group.y, originalX: group.x, originalY: group.y });
      prepared.push({ ...group, rects, bounds: boundsOf(rects) });
    }
    if (!prepared.length) return [];
    prepared.sort((a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1));
    const magnitude = Math.max(gap, ...Object.values(boundsOf(prepared.map(({ bounds }) => bounds))).map(Math.abs));
    // 缩小后的子目录也使用较小的网格，远离原点时仍保持整数索引可安全递增。
    const gridSize = Math.max(cellSize * gap / clearance, magnitude / 2 ** 40, Number.MIN_VALUE);
    const rounding = Math.max(precision * gap / clearance, Number.EPSILON * magnitude * 4);
    const initial = new Occupancy(gap, gridSize, rounding);
    for (const group of prepared) initial.add(group);

    const neighbors = new Map();
    for (const { from, to } of connections) {
      if (from === to || !positions.has(from) || !positions.has(to)) continue;
      if (!neighbors.has(from)) neighbors.set(from, new Set());
      if (!neighbors.has(to)) neighbors.set(to, new Set());
      neighbors.get(from).add(to);
      neighbors.get(to).add(from);
    }

    const occupancy = new Occupancy(gap, gridSize, rounding);
    const pending = [];
    for (const group of prepared) {
      if (group.movable && hasOverlap(group, 0, 0, initial)) pending.push(group);
      else occupancy.add(group);
    }
    const cursors = new Map();
    const offsets = [];
    for (const group of pending) {
      const { dx, dy } = nearestPlacement(group, occupancy, positions, neighbors.get(group.id), cursors);
      occupancy.add(group, dx, dy);
      if (dx === 0 && dy === 0) continue;
      offsets.push({ id: group.id, dx, dy });
      const position = positions.get(group.id);
      position.x += dx;
      position.y += dy;
    }
    return offsets;
  }

  if (typeof module === 'object' && module.exports) module.exports = { calculateOffsets, clearance };
  else window.MapOrganizeLayout = { calculateOffsets, clearance };
})();
