/* 封装地图模型并向浏览器或 Node.js 导出同一组纯计算接口。 */ (function (root) {
  /** 返回元素父级标识，空值统一表示总地图。 */
  const parent = (n) => n.mapId || null;
  /** 从目标元素沿父级追溯，返回由根到目标的路径；缺失父级或发现循环时抛错。 */
  function trail(nodes, id) {
    const result = [],
      seen = new Set();
    while (id) {
      if (seen.has(id)) throw Error('地图层级存在循环');
      seen.add(id);
      const n = nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id);
      if (!n) throw Error('上级地图不存在');
      result.unshift(n);
      id = parent(n);
    }
    return result;
  }
  /** 判断指定元素是否可以归入候选父级；自身、后代和无效层级返回 false，不修改节点。 */
  function canMove(nodes, nodeId, mapId) {
    const n = nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === nodeId);
    if (!n) return false;
    try {
      return !trail(nodes, mapId).some(
        /* 判断当前项的标识是否匹配指定值。 */ (p) => p.id === nodeId,
      );
    } catch {
      return false;
    }
  }
  /** 校验元素标识唯一性和父级树完整性；合法时返回 true，重复、缺失或循环时抛错。 */
  function validate(nodes) {
    const byId = new Map();
    for (const node of nodes) {
      if (byId.has(node.id)) throw Error('卡片 ID 重复');
      byId.set(node.id, node);
    }
    const checked = new Set();
    for (const node of nodes) {
      const lineage = new Set();
      for (let id = node.id; id; id = parent(byId.get(id))) {
        if (checked.has(id)) break;
        if (!byId.has(id)) throw Error('上级地图不存在');
        if (lineage.has(id)) throw Error('地图层级存在循环');
        lineage.add(id);
      }
      for (const id of lineage) checked.add(id);
    }
    return true;
  }
  /** 兼容旧版缩放进出层级的判定，返回进入、退出动作或 null；当前滚轮交互不调用此入口。 */
  function zoomAction(view, nodes, currentMap, cx, cy, entryScale = 1) {
    if (currentMap && view.k <= Math.max(0.08, Math.min(0.4, entryScale * 0.65)))
      return { direction: 'out', id: currentMap };
    if (view.k < 1.8) return null;
    const candidates = nodes.filter(
      /* 判断元素的屏幕范围是否包含缩放锚点，供旧版进入层级判定使用。 */ (n) =>
        Math.abs(n.x * view.k + view.x - cx) <= 120 * view.k &&
        Math.abs(n.y * view.k + view.y - cy) <= 60 * view.k,
    );
    candidates.sort(
      /* 按元素中心与缩放锚点的屏幕距离从近到远排序。 */ (a, b) =>
        Math.hypot(a.x * view.k + view.x - cx, a.y * view.k + view.y - cy) -
        Math.hypot(b.x * view.k + view.x - cx, b.y * view.k + view.y - cy),
    );
    return candidates.length ? { direction: 'in', id: candidates[0].id } : null;
  }
  /** 用射线法判断点是否位于套索多边形内，落在边界上也视为选中。 */
  function insidePolygon(point, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i],
        b = points[j];
      const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
      if (
        Math.abs(cross) < 1e-7 &&
        point.x >= Math.min(a.x, b.x) &&
        point.x <= Math.max(a.x, b.x) &&
        point.y >= Math.min(a.y, b.y) &&
        point.y <= Math.max(a.y, b.y)
      )
        return true;
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      )
        inside = !inside;
    }
    return inside;
  }
  /** 按矩形框或套索区域筛选元素中心，返回区域内元素标识，不修改输入集合。 */
  function enclosed(nodes, points, kind) {
    if (points.length < 2) return [];
    const a = points[0],
      b = points[points.length - 1];
    return nodes
      .filter(
        /* 根据当前手势判断元素中心是否落在矩形范围或套索多边形中。 */ (n) =>
          kind === 'box'
            ? n.x >= Math.min(a.x, b.x) &&
              n.x <= Math.max(a.x, b.x) &&
              n.y >= Math.min(a.y, b.y) &&
              n.y <= Math.max(a.y, b.y)
            : points.length >= 3 && insidePolygon(n, points),
      )
      .map(/* 返回当前项的标识。 */ (n) => n.id);
  }
  /** 从指定标识扩展全部后代，返回涉及的元素和相邻连线；只计算删除范围，不改原地图或磁盘文件。 */
  function deletion(nodes, edges, ids) {
    const removed = new Set(
      ids.filter(
        /* 排除已不存在的删除来源标识。 */ (id) =>
          nodes.some(/* 排除已不存在的删除来源标识。 */ (n) => n.id === id),
      ),
    );
    const children = new Map();
    for (const n of nodes) {
      const p = parent(n);
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(n.id);
    }
    const queue = [...removed];
    for (let i = 0; i < queue.length; i++)
      for (const id of children.get(queue[i]) || [])
        if (!removed.has(id)) {
          removed.add(id);
          queue.push(id);
        }
    return {
      nodes: nodes.filter(/* 检查当前项是否属于目标集合。 */ (n) => removed.has(n.id)),
      edges: edges.filter(
        /* 保留任一端点落在删除范围内的连线，纳入删除计划。 */ (e) =>
          removed.has(e.from) || removed.has(e.to),
      ),
    };
  }
  /** 校验整组选中元素的目标父级，返回最外层选中元素的位置与归属变更；保留组内相对位置，不直接修改节点。
   * @param nodes 完整元素集合；ids 为来源标识，target 为目标父级标识或 null。
   * @returns 最外层来源的 before/after 记录；输入节点保持不变。
   */
  function moveMany(nodes, ids, target) {
    const set = new Set(ids),
      selected = nodes.filter(/* 检查当前项是否属于目标集合。 */ (n) => set.has(n.id));
    if (!selected.length) throw Error('请先选择元素');
    if (
      selected.some(
        /* 检查是否有来源元素无法归入目标，避免只移动部分来源。 */ (n) =>
          !canMove(nodes, n.id, target),
      )
    )
      throw Error('不能移入所选元素自身或其内部');
    const roots = selected.filter(
        /* 只保留没有已选祖先的来源根元素，避免父子重复移动。 */ (n) =>
          !trail(nodes, parent(n)).some(
            /* 只保留没有已选祖先的来源根元素，避免父子重复移动。 */ (p) => set.has(p.id),
          ),
      ),
      others = nodes.filter(
        /* 筛选目标层已有但不属于本次移动集合的元素。 */ (n) =>
          parent(n) === target && !set.has(n.id),
      );
    const minX = Math.min(...roots.map(/* 返回当前项的横坐标。 */ (n) => n.x)),
      minY = Math.min(...roots.map(/* 返回当前项的纵坐标。 */ (n) => n.y));
    const offsetX = others.length
        ? Math.max(...others.map(/* 返回当前项的横坐标。 */ (n) => n.x)) + 280 - minX
        : 0,
      offsetY = others.length ? 220 - minY : 0;
    return roots.map(
      /* 为一个来源根元素生成旧归属、旧位置与新归属、新位置的变更记录。 */ (n) => ({
        id: n.id,
        before: { mapId: parent(n), x: n.x, y: n.y },
        after: { mapId: target, x: n.x + offsetX, y: n.y + offsetY },
      }),
    );
  }
  /** 按屏幕位移和缩放比例计算一组元素的新画布坐标，返回独立结果并保持相对位置。 */
  function translateGroup(origins, dx, dy, scale) {
    return origins.map(
      /* 将屏幕位移除以缩放比例后加到原坐标，生成独立位置结果。 */ (n) => ({
        id: n.id,
        x: n.x + dx / scale,
        y: n.y + dy / scale,
      }),
    );
  }
  /** 校验颜色或形状取值，返回仅作用于指定元素的 before/after 变更，不修改后代。 */
  function appearanceChanges(nodes, ids, field, value) {
    if (field === 'colorOverride') {
      if (value !== null && !/^#[0-9a-f]{6}$/i.test(value)) throw Error('颜色格式不正确');
    } else if (field === 'shape') {
      if (!['auto', 'rounded', 'rectangle', 'ellipse', 'diamond', 'hexagon'].includes(value))
        throw Error('形状不支持');
    } else throw Error('不支持的外观属性');
    const chosen = new Set(ids);
    return nodes
      .filter(/* 检查当前项是否属于目标集合。 */ (n) => chosen.has(n.id))
      .map(
        /* 生成单个元素的属性修改前后记录，缺失值使用兼容默认值。 */ (n) => ({
          id: n.id,
          before: { [field]: n[field] ?? (field === 'shape' ? 'auto' : null) },
          after: { [field]: value },
        }),
      );
  }
  /** 复制指定元素及内部子树、范围内连线和所用类型，返回独立剪贴板对象；文件只保留路径引用。
   * @param data 原地图；ids 为所选根元素标识，副本同时包含其后代。
   * @returns 带格式标识、根标识、节点、内部连线和所用类型的剪贴板对象。
   */
  function copyGraph(data, ids) {
    const plan = deletion(data.nodes, data.edges, ids),
      set = new Set(plan.nodes.map(/* 返回当前项的标识。 */ (n) => n.id)),
      roots = plan.nodes
        .filter(/* 找出复制范围内没有被复制父级的根元素。 */ (n) => !set.has(parent(n)))
        .map(/* 找出复制范围内没有被复制父级的根元素。 */ (n) => n.id);
    return {
      format: 'zhiye-graph-v1',
      roots,
      nodes: structuredClone(plan.nodes),
      edges: structuredClone(
        data.edges.filter(
          /* 仅复制两端都在复制范围内的内部连线。 */ (e) => set.has(e.from) && set.has(e.to),
        ),
      ),
      themes: [],
      nodeTypes: structuredClone(
        (data.nodeTypes || []).filter(
          /* 仅保留复制元素实际使用的类型定义。 */ (t) =>
            plan.nodes.some(/* 仅保留复制元素实际使用的类型定义。 */ (n) => n.type === t.id),
        ),
      ),
    };
  }
  /** 校验并兼容剪贴板内容，为副本及连线分配新标识并重建父级；返回锚点处的节点、连线和根标识，不修改原剪贴板。
   * @param payload 剪贴板对象；target 为新父级，uid 负责生成标识，anchor 为目标画布中心点。
   * @returns 重新编号后的 nodes、edges 和 roots；真实文件仍引用原路径。
   */
  function pasteGraph(payload, target, uid, anchor) {
    if (
      payload?.format !== 'zhiye-graph-v1' ||
      !Array.isArray(payload.nodes) ||
      !payload.nodes.length ||
      !Array.isArray(payload.edges)
    )
      throw Error('剪贴板格式不正确');
    const nodes = structuredClone(payload.nodes);
    mergeContent(nodes);
    retireThemes({ nodes, themes: payload.themes || [], nodeTypes: payload.nodeTypes || [] });
    validate(
      nodes.map(
        /* 为层级校验创建临时副本，将未包含在剪贴板中的外部父级视为根。 */ (n) => ({
          ...n,
          mapId: nodes.some(
            /* 为层级校验创建临时副本，将未包含在剪贴板中的外部父级视为根。 */ (p) =>
              p.id === parent(n),
          )
            ? parent(n)
            : null,
        }),
      ),
    );
    if (
      nodes.some(
        /* 检查剪贴板元素是否缺少合法内容或有限坐标。 */ (n) =>
          typeof n.title !== 'string' || !Number.isFinite(n.x) || !Number.isFinite(n.y),
      )
    )
      throw Error('剪贴板元素不完整');
    const ids = new Map(
        nodes.map(/* 为每个旧元素标识分配一个新标识，建立重映射表。 */ (n) => [n.id, uid()]),
      ),
      roots = nodes.filter(
        /* 找出父级未被包含在剪贴板内的粘贴根元素。 */ (n) => !ids.has(parent(n)),
      ),
      rootIds = new Set(roots.map(/* 返回当前项的标识。 */ (n) => n.id)),
      cx =
        roots.reduce(/* 累加根元素横坐标，供计算粘贴中心使用。 */ (s, n) => s + n.x, 0) /
        roots.length,
      cy =
        roots.reduce(/* 累加根元素纵坐标，供计算粘贴中心使用。 */ (s, n) => s + n.y, 0) /
        roots.length;
    for (const n of nodes) {
      const old = n.id;
      n.id = ids.get(old);
      n.mapId = ids.get(parent(n)) || target;
      if (rootIds.has(old)) {
        n.x += anchor.x - cx;
        n.y += anchor.y - cy;
      }
      if (n.syncRootId) n.syncRootId = ids.get(n.syncRootId) || null;
    }
    return {
      nodes,
      edges: payload.edges
        .filter(/* 丢弃两端不能完整重映射的外部连线。 */ (e) => ids.has(e.from) && ids.has(e.to))
        .map(
          /* 复制连线并分配新标识，将两端替换为副本元素标识。 */ (e) => ({
            ...e,
            id: uid(),
            from: ids.get(e.from),
            to: ids.get(e.to),
          }),
        ),
      roots: [...rootIds].map(/* 将旧根元素标识转换为对应副本标识。 */ (id) => ids.get(id)),
    };
  }
  /** 返回经校验的线型、箭头方向与路径，缺失或无效值使用兼容默认样式。 */
  function edgeStyle(edge) {
    return {
      stroke: ['solid', 'dashed', 'dotted'].includes(edge.stroke) ? edge.stroke : 'solid',
      direction: ['none', 'forward', 'both'].includes(edge.direction) ? edge.direction : 'none',
      route: ['straight', 'curve', 'elbow'].includes(edge.route) ? edge.route : 'straight',
    };
  }
  /** 按两端形状、尺寸和显示比例计算贴边路径与标签位置；返回 SVG 路径和标签坐标，不修改端点。
   * @param a 起点投影；b 为终点投影，route 指定直线、曲线或折线。
   * @returns d 为 SVG 路径，label 为说明文字的画布坐标。
   */
  function edgeGeometry(a, b, route = 'straight') {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy) || 1;
    /** 将从元素中心发出的方向向量裁到形状边界，结合显示比例返回端点坐标。 */
    function bound(n, vx, vy) {
      const shape =
          n.shape && n.shape !== 'auto' ? n.shape : n.type === 'question' ? 'hexagon' : 'rounded',
        metrics = n._metrics || nodeMetrics(n),
        halfWidth = metrics.width / 2,
        halfHeight = metrics.height / 2;
      let t;
      if (shape === 'ellipse') t = 1 / Math.sqrt((vx / halfWidth) ** 2 + (vy / halfHeight) ** 2);
      else if (shape === 'diamond') t = 1 / (Math.abs(vx) / halfWidth + Math.abs(vy) / halfHeight);
      else t = Math.min(halfWidth / (Math.abs(vx) || 1e-9), halfHeight / (Math.abs(vy) || 1e-9));
      return { x: n.x + vx * t * (n._scale || 1), y: n.y + vy * t * (n._scale || 1) };
    }
    const offset = Math.min(70, len * 0.2),
      control = {
        x: (a.x + b.x) / 2 - (dy / len) * offset,
        y: (a.y + b.y) / 2 + (dx / len) * offset,
      };
    const p = route === 'curve' ? bound(a, control.x - a.x, control.y - a.y) : bound(a, dx, dy),
      q = route === 'curve' ? bound(b, control.x - b.x, control.y - b.y) : bound(b, -dx, -dy);
    const mid = (p.x + q.x) / 2;
    return {
      d:
        route === 'curve'
          ? `M ${p.x} ${p.y} Q ${control.x} ${control.y} ${q.x} ${q.y}`
          : route === 'elbow'
            ? `M ${p.x} ${p.y} L ${mid} ${p.y} L ${mid} ${q.y} L ${q.x} ${q.y}`
            : `M ${p.x} ${p.y} L ${q.x} ${q.y}`,
      label:
        route === 'curve'
          ? { x: (p.x + 2 * control.x + q.x) / 4, y: (p.y + 2 * control.y + q.y) / 4 }
          : { x: mid, y: (p.y + q.y) / 2 },
    };
  }
  /** 旧数据缺少类型目录时建立默认目录并保留旧自定义类型，返回可用目录；直接更新传入地图。 */
  function ensureTypes(data) {
    if (!Array.isArray(data.nodeTypes)) {
      data.nodeTypes = [
        { id: 'idea', name: '想法' },
        { id: 'question', name: '问题' },
        { id: 'knowledge', name: '知识' },
        { id: 'resource', name: '资料' },
      ];
      for (const n of data.nodes)
        if (
          n.type &&
          !data.nodeTypes.some(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === n.type)
        )
          data.nodeTypes.push({ id: n.type, name: n.type });
    }
    return data.nodeTypes;
  }
  /** 校验目标类型后生成指定元素的类型变更记录，不修改其他元素。 */
  function typeChanges(data, ids, type) {
    if (
      type &&
      !ensureTypes(data).some(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === type)
    )
      throw Error('类型不存在');
    const set = new Set(ids);
    return data.nodes
      .filter(/* 检查当前项是否属于目标集合。 */ (n) => set.has(n.id))
      .map(
        /* 生成元素类型修改前后记录，供应用和撤销使用。 */ (n) => ({
          id: n.id,
          before: { type: n.type || '' },
          after: { type },
        }),
      );
  }
  /** 根据当前层级与展开集合计算可见元素的显示位置和递减比例，返回投影副本，不改存储坐标。
   * @param nodes 带可选排版尺寸的元素；currentMap 为当前父级，expanded 为展开标识集合。
   * @returns 附带显示坐标、当前比例和父级比例的副本数组。
   */
  function project(nodes, currentMap, expanded) {
    const children = new Map();
    for (const n of nodes) {
      const p = parent(n);
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(n);
    }
    const output = [],
      queue = (children.get(currentMap) || []).map(
        /* 为当前层元素创建顶层显示副本，初始化显示比例。 */ (n) => ({
          ...n,
          _scale: 1,
          _parentScale: 1,
          _inline: false,
        }),
      ),
      seen = new Set();
    for (let i = 0; i < queue.length; i++) {
      const n = queue[i];
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      output.push(n);
      if (!expanded.has(n.id)) continue;
      const items = children.get(n.id) || [],
        cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(items.length)))),
        scale = n._scale * 0.55;
      // Large groups use a single pass over child metrics without expanding function arguments.
      let maxWidth = 0;
      let maxHeight = 0;
      for (const child of items) {
        const metrics = child._metrics || nodeMetrics(child);
        maxWidth = Math.max(maxWidth, metrics.width);
        maxHeight = Math.max(maxHeight, metrics.height);
      }
      const spacingX = Math.max(150, maxWidth * 0.55 + 34);
      const spacingY = Math.max(85, maxHeight * 0.55 + 48);
      const startY = Math.max(125, (n._metrics || nodeMetrics(n)).height / 2 + 68 + maxHeight * 0.275);
      items.forEach(
        /* 按网格位置、父级比例及独立偏移，向显示队列追加子元素投影。 */ (item, index) => {
          const offset = item.inlineOffset || { x: 0, y: 0 };
          queue.push({
            ...item,
            x: n.x + (((index % cols) - (cols - 1) / 2) * spacingX + offset.x) * n._scale,
            y: n.y + (startY + Math.floor(index / cols) * spacingY + offset.y) * n._scale,
            _scale: scale,
            _parentScale: n._scale,
            _inline: true,
          });
        },
      );
    }
    return output;
  }
  /** 校验归属目标，返回需要改变父级的最外层元素变更；保留旧展开偏移供撤销，并清空新偏移。 */
  function belongMany(nodes, ids, target) {
    if (!target || !nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === target))
      throw Error('请选择一个目标元素');
    return moveMany(nodes, ids, target)
      .filter(/* 判断当前项的父级标识是否不同于指定值。 */ (c) => c.before.mapId !== target)
      .map(
        /* 为归属变更补充旧展开偏移的独立副本，并在新归属下清空该偏移。 */ (c) => ({
          ...c,
          before: {
            ...c.before,
            inlineOffset: structuredClone(
              nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id)
                .inlineOffset || null,
            ),
          },
          after: { ...c.after, inlineOffset: null },
        }),
      );
  }
  /** 判断视图平移和比例是否为有限数值且比例大于零。 */
  function validView(v) {
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.k) && v.k > 0;
  }
  /** 根据现存元素清理恢复记录中的层级、展开和选择，返回安全视图副本；无效主视图返回 null。
   * @param data 当前地图；state 为磁盘或浏览器中的候选恢复记录。
   * @returns 清理失效引用后的恢复状态，主视图无效时返回 null。
   */
  function restoreViewState(data, state) {
    if (!state || !validView(state.view)) return null;
    const ids = new Set(data.nodes.map(/* 返回当前项的标识。 */ (n) => n.id)),
      currentMap = state.currentMap && ids.has(state.currentMap) ? state.currentMap : null;
    return {
      currentMap,
      view: { x: state.view.x, y: state.view.y, k: state.view.k },
      expanded: (Array.isArray(state.expanded) ? state.expanded : []).filter(
        /* 检查当前项是否属于目标集合。 */ (id) => ids.has(id),
      ),
      mapViews: (Array.isArray(state.mapViews) ? state.mapViews : []).filter(
        /* 仅恢复结构完整、目标层仍存在且平移缩放有效的分层视图记录。 */ (e) =>
          Array.isArray(e) && e.length === 2 && (e[0] === null || ids.has(e[0])) && validView(e[1]),
      ),
      filter: null,
      search: typeof state.search === 'string' ? state.search : '',
      picked: (Array.isArray(state.picked) ? state.picked : []).filter(
        /* 检查当前项是否属于目标集合。 */ (id) => ids.has(id),
      ),
      savedAt: Number.isFinite(state.savedAt) ? state.savedAt : 0,
    };
  }
  /** 围绕屏幕锚点计算缩放后的平移和比例，合法时返回新视图，数值失效时返回 null。 */
  function scaleView(view, f, cx, cy) {
    const k = view.k * f,
      x = cx - (cx - view.x) * f,
      y = cy - (cy - view.y) * f;
    return validView({ x, y, k }) ? { x, y, k } : null;
  }
  /** 将正比例格式化为百分比；极大或极小值用科学计数法显示。 */
  function zoomLabel(k) {
    const p = k * 100;
    if (Number.isFinite(p) && p >= 0.01 && p <= 1e6)
      return p.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
    const [m, e] = k.toExponential(2).split('e');
    return m + 'e' + (Number(e) + 2) + '%';
  }
  /** 按元素单独设置、类型默认和系统默认的优先级，返回最终颜色与形状。 */
  function nodeStyle(data, node) {
    const type = (data.nodeTypes || []).find(
        /* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === node.type,
      ),
      shapes = ['rounded', 'rectangle', 'ellipse', 'diamond', 'hexagon'];
    const color =
      [node.colorOverride, type?.color].find(
        /* 选择格式有效的十六进制颜色，忽略损坏或空的覆盖值。 */ (c) =>
          typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c),
      ) || '#a5ada7';
    const shape = shapes.includes(node.shape)
      ? node.shape
      : shapes.includes(type?.shape)
        ? type.shape
        : node.type === 'question'
          ? 'hexagon'
          : 'rounded';
    return { color, shape };
  }
  /** 校验类型目录的标识、名称、颜色和形状；合法时返回 true，否则抛出可显示的错误。 */
  function validateTypes(types) {
    if (!Array.isArray(types)) throw Error('类型目录格式不正确');
    const ids = new Set(),
      names = new Set();
    for (const t of types) {
      if (typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw Error('类型标识重复或无效');
      ids.add(t.id);
      if (typeof t.name !== 'string' || !t.name.trim() || names.has(t.name.trim()))
        throw Error('类型名称不能为空或重复');
      names.add(t.name.trim());
      if (t.color != null && !/^#[0-9a-f]{6}$/i.test(t.color)) throw Error('类型颜色不正确');
      if (
        t.shape != null &&
        !['auto', 'rounded', 'rectangle', 'ellipse', 'diamond', 'hexagon'].includes(t.shape)
      )
        throw Error('类型形状不正确');
    }
    return true;
  }
  /** 按固定内容宽度和测量函数排版多行文字，返回形状尺寸与内部文字坐标；无测量函数时使用字符宽度估算。
   * @param node 元素内容和形状；measure 为可选的文字像素测量函数。
   * @returns 固定宽度、自适应高度、换行结果及文字布局坐标。
   */
  function nodeMetrics(node, measure) {
    measure =
      measure ||
      /* 在没有浏览器测量函数时，估算整段文字的像素宽度。 */ ((text) =>
        Array.from(text).reduce(
          /* 按西文和其他字符的估算宽度逐字累加。 */ (s, c) =>
            s + (/[\u0020-\u007e]/.test(c) ? 7.2 : 13),
          0,
        ));
    const title = String(node.title || ''),
      paragraphs = title.split(/\r?\n/),
      contentWidth = 176,
      lines = [];
    for (const paragraph of paragraphs) {
      let line = '';
      for (const char of Array.from(paragraph)) {
        if (line && measure(line + char) > contentWidth) {
          lines.push(line);
          line = char;
        } else line += char;
      }
      lines.push(line);
    }
    const innerHeight = 68 + Math.max(0, lines.length - 1) * 18,
      shape =
        node.shape && node.shape !== 'auto'
          ? node.shape
          : node.type === 'question'
            ? 'hexagon'
            : 'rounded',
      width =
        contentWidth +
        34 +
        (shape === 'ellipse' ? 40 : shape === 'diamond' ? 100 : shape === 'hexagon' ? 28 : 0),
      headerY = -innerHeight / 2 + 25,
      titleY = -innerHeight / 2 + 49,
      maxY = Math.max(
        Math.abs(headerY - 9),
        Math.abs(titleY - 13),
        Math.abs(titleY + (lines.length - 1) * 18 + 3),
      ),
      height =
        shape === 'ellipse'
          ? Math.max(
              innerHeight + 32,
              Math.ceil((2 * maxY) / Math.sqrt(1 - ((contentWidth / 2 + 12) / (width / 2)) ** 2)),
            )
          : shape === 'diamond'
            ? Math.max(
                innerHeight + 64,
                Math.ceil((2 * maxY) / (1 - (contentWidth / 2 + 12) / (width / 2))),
              )
            : innerHeight;
    return { width, height, contentWidth, lines, headerY, titleY, left: -contentWidth / 2 };
  }
  /** 将已知的旧详情分离到 description，保留用户自行编辑过的标题。 */
  function mergeContent(nodes) {
    let changed = 0;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const { title, outlineTitle, outlinePosition } = node;
      const position = typeof outlinePosition === 'string' ? outlinePosition : '';
      const legacyTitle = typeof outlineTitle === 'string' && outlineTitle && position &&
        title === outlineTitle + '\n' + position;
      const hasNote = Object.hasOwn(node, 'note');
      const hasDetails = typeof node.description === 'string';
      if (!legacyTitle && !hasNote && (hasDetails || !position)) continue;
      if (legacyTitle) node.title = outlineTitle;
      let details = hasDetails ? node.description : position;
      if (hasNote) {
        let note = String(node.note ?? '').trim();
        const heading = typeof node.title === 'string' ? node.title.trim() : '';
        if (heading && (note === heading || note.startsWith(heading + '\n'))) {
          note = note.slice(heading.length).trim();
        }
        if (note && note !== details.trim()) details = details ? details + '\n\n' + note : note;
        delete node.note;
      }
      node.description = details;
      changed++;
    }
    return changed;
  }
  /** 移除旧主题，将仍有效的主题颜色保留为元素颜色；直接更新地图和视图，返回是否有迁移。 */
  function retireThemes(data) {
    const themes = new Map(
      (data.themes || []).map(
        /* 建立旧主题标识与主题定义的索引，供迁移颜色使用。 */ (t) => [t.id, t],
      ),
    );
    let changed = themes.size > 0;
    for (const n of data.nodes) {
      if (n.theme) {
        const type = (data.nodeTypes || []).find(
            /* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === n.type,
          ),
          color = themes.get(n.theme)?.color;
        if (!n.colorOverride && !type?.color && /^#[0-9a-f]{6}$/i.test(color || ''))
          n.colorOverride = color;
      }
      if (Object.prototype.hasOwnProperty.call(n, 'theme')) {
        delete n.theme;
        changed = true;
      }
    }
    data.themes = [];
    if (data.uiState) data.uiState.filter = null;
    return changed;
  }
  const api = {
    parent,
    trail,
    canMove,
    validate,
    zoomAction,
    insidePolygon,
    enclosed,
    deletion,
    moveMany,
    translateGroup,
    appearanceChanges,
    copyGraph,
    pasteGraph,
    edgeStyle,
    edgeGeometry,
    ensureTypes,
    typeChanges,
    project,
    belongMany,
    validView,
    restoreViewState,
    scaleView,
    zoomLabel,
    nodeStyle,
    validateTypes,
    nodeMetrics,
    mergeContent,
    retireThemes,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.MapTree = api;
})(globalThis);
