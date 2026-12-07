// selection.js — see docs/architecture.md for script order and responsibilities.
/** 把指针的屏幕位置换算为当前画布坐标，返回 x、y。 */
function worldPoint(e) {
  const r = $('map').getBoundingClientRect();
  return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
}
/** 根据工具处理按下事件，进入单选、多选、框选、连线或归属流程，并记录拖动起始位置。 */
function startPointer(e, n) {
  cancelCardHover();
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  window.getSelection()?.removeAllRanges();
  if (tool === 'belong') {
    if (n) applyBelong(n.id);
    else toast('请点击作为上级的目标元素，Esc 取消');
    return;
  }
  if (tool === 'link') {
    if (!n) {
      linkFrom = null;
      linkPointer = null;
      draw();
      return;
    }
    if (!linkFrom) {
      linkFrom = n.id;
      linkPointer = { x: n.x, y: n.y };
      toast('再点击目标元素建立连线');
      draw();
    } else if (n.id === linkFrom) {
      toast('请选择另一个元素');
    } else {
      const from = linkFrom;
      linkFrom = null;
      linkPointer = null;
      draw();
      const edge = { id: uid(), from, to: n.id, label: '有关联', ...nextLineStyle };
      data.edges.push(edge);
      remember({ added: { nodes: [], edges: [edge.id] }, label: '新建连线', mapId: currentMap });
      save();
      draw();
    }
    return;
  }
  if (tool !== 'pan' && !(n && picked.has(n.id) && !e.shiftKey && !e.ctrlKey)) {
    const point = worldPoint(e);
    selectionGesture = { kind: tool, points: [point, point], base: e.shiftKey ? [...picked] : [] };
    if (!e.shiftKey) picked.clear();
    selected = null;
    $('panel').hidden = true;
    $('map').setPointerCapture(e.pointerId);
    draw();
    return;
  }
  if (n && (e.shiftKey || e.ctrlKey || e.metaKey)) {
    if (picked.has(n.id)) picked.delete(n.id);
    else picked.add(n.id);
    selected = null;
    $('panel').hidden = true;
    draw();
    return;
  }
  if (n && !picked.has(n.id)) {
    picked.clear();
    picked.add(n.id);
  }
  if (!n) {
    picked.clear();
    selected = null;
    $('panel').hidden = true;
  }
  drag = n
    ? { node: n, startX: e.clientX, startY: e.clientY, x: n.x, y: n.y, moved: false }
    : { startX: e.clientX, startY: e.clientY, x: view.x, y: view.y };
  if (n) {
    drag.origins = visible()
      .filter(
        /* 仅保留已选且没有已选祖先的元素，避免拖动父子时重复位移。 */ (x) =>
          picked.has(x.id) &&
          !MapTree.trail(data.nodes, MapTree.parent(x)).some(
            /* 检查当前项是否属于目标集合。 */ (p) => picked.has(p.id),
          ),
      )
      .map(
        /* 保存每个拖动根元素的位置、展开偏移和父级比例，供位移换算与撤销使用。 */ (x) => ({
          id: x.id,
          inline: x._inline,
          parentScale: x._parentScale,
          x: x._inline
            ? data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === x.id)
                .inlineOffset?.x || 0
            : x.x,
          y: x._inline
            ? data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === x.id)
                .inlineOffset?.y || 0
            : x.y,
        }),
      );
    if (drag.origins.length > 1) {
      selected = null;
      $('panel').hidden = true;
    }
  }
  $('map').classList.add('dragging');
  $('map').setPointerCapture(e.pointerId);
  draw();
}
/** 按当前手势绘制矩形框或套索轮廓，轮廓不截获画布点击。 */
function drawSelectionOutline() {
  if (!selectionGesture) return;
  const points = selectionGesture.points,
    g = svg('g', { id: 'selectionOutline', 'pointer-events': 'none' }, $('world'));
  if (selectionGesture.kind === 'box') {
    const a = points[0],
      b = points[points.length - 1];
    svg(
      'rect',
      {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
        class: 'selection-shape',
        'vector-effect': 'non-scaling-stroke',
      },
      g,
    );
  } else
    svg(
      'path',
      {
        d:
          points
            .map(
              /* 把套索采样点转换为 SVG 路径片段，首点移动、后续点连线。 */ (p, i) =>
                (i ? 'L' : 'M') + p.x + ' ' + p.y,
            )
            .join(' ') + ' Z',
        class: 'selection-shape',
        'vector-effect': 'non-scaling-stroke',
      },
      g,
    );
}
/** 切换当前工具，结束旧拖动并重置连线及无关归属状态，然后刷新画布。 */
function setTool(value) {
  cancelCardHover();
  cancelDrag();
  if (value !== 'belong') belongSources = [];
  linkFrom = null;
  linkPointer = null;
  tool = value;
  $('map').classList.toggle('selecting', tool !== 'pan');
  draw();
}
/** 清空单选和多选，隐藏详情并刷新画布。 */
function clearSelection() {
  picked.clear();
  selected = null;
  $('panel').hidden = true;
  draw();
}

/** 保留当前多选作为归属来源，切换到目标选择模式，不改变元素位置。 */
function beginBelong() {
  if (!picked.size) return;
  const sources = [...picked];
  setTool('belong');
  belongSources = sources;
  selected = null;
  $('panel').hidden = true;
  draw();
  toast('请点击上级目标元素；Esc 取消');
}

/** 同步已选数量、批量操作可用状态、撤销按钮和当前工具高亮。 */
function updateSelectionUI() {
  if (!$('selectionCount')) return;
  $('selectionCount').textContent = '已选 ' + picked.size + ' 项';
  $('deletePicked').disabled = !picked.size;
  $('undoDelete').disabled = !undoStack.length;
  for (const id of ['batchTheme', 'batchShape', 'batchMove', 'copyPicked', 'tool-belong'])
    if ($(id)) $(id).disabled = !picked.size;
  for (const t of ['pan', 'box', 'lasso', 'link', 'belong'])
    $('tool-' + t).classList.toggle('active', tool === t);
}
/** 在删除或撤销后清除过期选择，更新导航、画布并保存地图。 */
function refreshAfterDelete() {
  selected = null;
  picked.clear();
  $('panel').hidden = true;
  navigation();
  draw();
  save();
}
/** 计算所选元素、后代和连线的删除范围并请求确认；确认后保存撤销副本，仅删除地图记录。 */
function requestDelete(ids) {
  const roots = [...new Set(ids)].filter(
    /* 只保留地图中仍存在的待删除标识。 */ (id) =>
      data.nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id),
  );
  if (!roots.length) return;
  const plan = MapTree.deletion(data.nodes, data.edges, roots);
  const dialog = document.createElement('dialog');
  dialog.className = 'folder-dialog delete-dialog';
  const title = document.createElement('h2');
  title.textContent = '删除 ' + roots.length + ' 个选中元素？';
  const detail = document.createElement('p');
  detail.textContent =
    '将删除 ' +
    plan.nodes.length +
    ' 个元素（其中内部元素 ' +
    (plan.nodes.length - roots.length) +
    ' 个）及 ' +
    plan.edges.length +
    ' 条关联。';
  const hint = document.createElement('p');
  hint.textContent = '本地文件和文件夹不会被删除。删除后可撤销；关闭或刷新页面后撤销记录会清空。';
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  /** 关闭当前操作弹窗，不提交本次修改。 */
  cancel.onclick = () => dialog.close();
  const remove = document.createElement('button');
  remove.textContent = '确认删除';
  remove.className = 'danger confirm-delete';
  /** 确认后重新计算删除范围，先存撤销副本再移除地图记录，不删除真实文件。 */
  remove.onclick = () => {
    const latest = MapTree.deletion(data.nodes, data.edges, roots),
      ids = new Set(latest.nodes.map(/* 返回当前项的标识。 */ (n) => n.id));
    remember({ nodes: structuredClone(latest.nodes), edges: structuredClone(latest.edges) });
    data.nodes = data.nodes.filter(/* 保留不在本次删除范围内的元素。 */ (n) => !ids.has(n.id));
    data.edges = data.edges.filter(
      /* 保留两端均未被删除的连线。 */ (e) => !ids.has(e.from) && !ids.has(e.to),
    );
    dialog.close();
    refreshAfterDelete();
    toast('已删除 ' + latest.nodes.length + ' 个元素，可点击撤销');
  };
  actions.append(cancel, remove);
  dialog.append(title, detail, hint, actions);
  /** 移除已关闭的临时弹窗，避免保留无用控件。 */
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}
/** 撤销最近一次类型、添加、连线、属性、移动或删除操作，并同步地图和视图。 */
function undoDeletion() {
  const record = undoStack.pop();
  if (!record) return;
  if (record.typeCatalog) {
    data.nodeTypes = record.typeCatalog;
    for (const c of record.typeChanges || []) {
      const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id);
      if (n) Object.assign(n, c.before);
    }
    refreshAfterDelete();
    toast('已撤销类型修改');
    return;
  }
  if (record.added) {
    for (const id of record.added.types || [])
      if (
        !data.nodes.some(
          /* 检查被撤销粘贴的类型是否仍被其他现存元素使用。 */ (n) =>
            n.type === id && !record.added.nodes.includes(n.id),
        )
      )
        data.nodeTypes = data.nodeTypes.filter(
          /* 判断当前项的标识是否不同于指定值。 */ (t) => t.id !== id,
        );
    const ids = new Set(record.added.nodes);
    data.nodes = data.nodes.filter(/* 保留撤销新增范围之外的元素。 */ (n) => !ids.has(n.id));
    data.edges = data.edges.filter(
      /* 保留既不连接新增元素、也不属于本次新增记录的连线。 */ (e) =>
        !ids.has(e.from) && !ids.has(e.to) && !record.added.edges.includes(e.id),
    );
    if (
      currentMap &&
      !data.nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === currentMap)
    )
      enterMap(record.mapId || null);
    refreshAfterDelete();
    toast('已撤销' + record.label);
    return;
  }
  if (record.edgeChanges) {
    for (const c of record.edgeChanges) {
      const e = data.edges.find(/* 判断当前项的标识是否匹配指定值。 */ (e) => e.id === c.id);
      if (e) Object.assign(e, c.before);
    }
    save();
    draw();
    toast('已撤销连线修改');
    return;
  }
  if (record.changes) {
    for (const c of record.changes) {
      const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id);
      if (n) Object.assign(n, c.before);
    }
    if (record.mapId !== undefined && record.mapId !== currentMap) enterMap(record.mapId);
    refreshAfterDelete();
    toast('已撤销' + record.label);
    return;
  }
  const nodeIds = new Set(data.nodes.map(/* 返回当前项的标识。 */ (n) => n.id));
  data.nodes.push(
    ...record.nodes.filter(
      /* 只恢复当前地图尚未包含的元素，避免重复标识。 */ (n) => !nodeIds.has(n.id),
    ),
  );
  const edgeIds = new Set(data.edges.map(/* 返回当前项的标识。 */ (e) => e.id));
  data.edges.push(
    ...record.edges.filter(/* 只恢复当前地图尚未包含的连线。 */ (e) => !edgeIds.has(e.id)),
  );
  refreshAfterDelete();
  toast('已撤销删除');
}
/** 删除一条地图连线并记录可撤销副本，然后保存并刷新当前详情。 */
function removeConnection(edge) {
  remember({ nodes: [], edges: [structuredClone(edge)] });
  data.edges = data.edges.filter(/* 判断当前项的标识是否不同于指定值。 */ (e) => e.id !== edge.id);
  save();
  panel(selected);
}
/** 将操作加入会话撤销栈，只保留最近 30 次记录。 */
function remember(record) {
  undoStack.push(record);
  if (undoStack.length > 30) undoStack.shift();
}
/** 从拖动起点和当前位置生成撤销记录，仅在实际位置变化时入栈。 */
function rememberDrag(action) {
  const changes = action.origins.map(
    /* 将拖动起点与当前坐标转换为一条可撤销的位置变更，展开元素使用局部偏移。 */ (p) => {
      const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === p.id);
      return {
        id: p.id,
        before: p.inline ? { inlineOffset: { x: p.x, y: p.y } } : { x: p.x, y: p.y },
        after: p.inline ? { inlineOffset: structuredClone(n.inlineOffset) } : { x: n.x, y: n.y },
      };
    },
  );
  if (
    changes.some(
      /* 判断变更前后的坐标或偏移是否实际不同。 */ (c) =>
        JSON.stringify(c.before) !== JSON.stringify(c.after),
    )
  )
    remember({ changes, label: '移动位置', mapId: currentMap });
  updateSelectionUI();
}
/** 应用一组 before/after 属性变更，先保存独立撤销记录，再更新元素、隐藏详情并保存重绘。
 * @param changes 元素属性变更；label 为撤销说明，extra 为需随记录保存的附加信息。
 * @returns 无返回值；修改地图、会话撤销栈和选择状态，并安排持久化。
 */
function applyBatch(changes, label, extra = {}) {
  if (!changes.length) return;
  remember({ changes: structuredClone(changes), label, mapId: currentMap, ...extra });
  for (const c of changes) {
    const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id);
    if (n) Object.assign(n, c.after);
  }
  save();
  filter = null;
  selected = null;
  $('panel').hidden = true;
  navigation();
  draw();
}
/** 创建带说明、内容区和确认取消按钮的操作弹窗，返回控件引用；由调用方决定何时显示。 */
function batchDialog(title) {
  const d = document.createElement('dialog');
  d.className = 'folder-dialog';
  const h = document.createElement('h2');
  h.textContent = title;
  const hint = document.createElement('p');
  hint.textContent = '已选 ' + picked.size + ' 个元素。操作可以撤销。';
  const content = document.createElement('div'),
    actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  /** 关闭当前操作弹窗，不提交本次修改。 */
  cancel.onclick = () => d.close();
  const apply = document.createElement('button');
  apply.className = 'primary';
  apply.textContent = '应用';
  actions.append(cancel, apply);
  d.append(h, hint, content, actions);
  /** 移除已关闭的临时弹窗，避免保留无用控件。 */
  d.onclose = () => d.remove();
  document.body.append(d);
  return { d, content, apply, hint };
}
