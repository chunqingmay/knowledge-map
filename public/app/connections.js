// connections.js — see docs/architecture.md for script order and responsibilities.
/** 将待归属的最外层选中元素归入目标，记录撤销并原位展开目标，保留子树与连线。 */
function applyBelong(target) {
  try {
    const changes = MapTree.belongMany(data.nodes, belongSources, target);
    if (!changes.length) return toast('所选元素已经属于该目标');
    const name = data.nodes.find(
      /* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === target,
    ).title;
    applyBatch(changes, '批量归属');
    expandedNodes.add(target);
    picked = new Set(changes.map(/* 返回当前项的标识。 */ (c) => c.id));
    setTool('pan');
    draw();
    toast('已将 ' + changes.length + ' 个元素归入「' + name + '」，可撤销');
  } catch (e) {
    toast(e.message);
  }
}
/** 显示可用父级选择，确认后批量移动所选根元素及子树，记录撤销并切换到目标地图。 */
function batchMove() {
  if (!picked.size) return;
  const ids = [...picked],
    { d, content, apply, hint } = batchDialog('移动到其他地图');
  hint.textContent += ' 内部内容随元素一起移动，关系保留。';
  const select = document.createElement('select');
  const choices = [
    ['', typeof getMapCollectionName === 'function' ? getMapCollectionName() : 'knowledge'],
    ...data.nodes
      .filter(
        /* 筛选能够接纳全部来源元素的候选父级。 */ (n) =>
          ids.every(
            /* 检查单个来源归入候选目标是否会造成无效层级。 */ (id) =>
              MapTree.canMove(data.nodes, id, n.id),
          ),
      )
      .map(/* 将候选元素转换为标识和完整地图路径选项。 */ (n) => [n.id, mapPath(n.id)]),
  ].filter(/* 排除元素当前所在的地图，避免重复移动。 */ ([id]) => (id || null) !== currentMap);
  options(select, choices);
  content.append(select);
  if (!choices.length) {
    apply.disabled = true;
    hint.textContent = '没有可移动的目标，请先在其他位置添加一个元素。';
  }
  /** 按选中的父级应用整组移动，关闭弹窗并切换、选中新位置。 */
  apply.onclick = () => {
    try {
      const target = select.value || null,
        changes = MapTree.moveMany(data.nodes, ids, target);
      applyBatch(changes, '移动层级');
      d.close();
      enterMap(target);
      picked = new Set(changes.map(/* 返回当前项的标识。 */ (c) => c.id));
      setTool('pan');
      $('fit').click();
      toast('已移动 ' + changes.length + ' 个元素及其内部内容');
    } catch (e) {
      toast(e.message);
    }
  };
  d.showModal();
}
/** 按端点形状及平均显示比例绘制连线、箭头、文字和固定点击区，并绑定编辑入口。 */
function drawEdge(edge, nodes) {
  const a = nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === edge.from),
    b = nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === edge.to);
  if (!a || !b) return;
  // 跨层连线取两端的平均比例，线宽、箭头和文字使用同一套尺寸。
  const edgeScale = ((a._scale || 1) + (b._scale || 1)) / 2,
    arrowId = 'edgeArrow-' + edgeScale,
    style = MapTree.edgeStyle(edge),
    geo = MapTree.edgeGeometry(
      { ...a, shape: MapTree.nodeStyle(data, a).shape },
      { ...b, shape: MapTree.nodeStyle(data, b).shape },
      style.route,
    );
  if (style.direction !== 'none' && !$(arrowId)) {
    const marker = svg(
      'marker',
      {
        id: arrowId,
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 9.1 * edgeScale,
        markerHeight: 9.1 * edgeScale,
        orient: 'auto-start-reverse',
        // 独立于描边，避免线宽缩放叠乘，以及悬停加粗时箭头突然变大。
        markerUnits: 'userSpaceOnUse',
      },
      $('map').querySelector('defs'),
    );
    svg('path', { d: 'M 1 1 L 9 5 L 1 9 Z', fill: 'var(--muted)' }, marker);
  }
  const g = svg('g', { class: 'edge-group', style: `--edge-scale: ${edgeScale}` }, $('edges')),
    attrs = { d: geo.d, class: 'edge edge-visible', fill: 'none' };
  if (style.stroke === 'dashed') attrs['stroke-dasharray'] = `${9 * edgeScale} ${6 * edgeScale}`;
  if (style.stroke === 'dotted') {
    attrs['stroke-dasharray'] = `${edgeScale} ${6 * edgeScale}`;
    attrs['stroke-linecap'] = 'round';
  }
  if (style.direction !== 'none') attrs['marker-end'] = `url(#${arrowId})`;
  if (style.direction === 'both') attrs['marker-start'] = `url(#${arrowId})`;
  svg('path', attrs, g);
  const hit = svg('path', { d: geo.d, class: 'edge-hit' }, g);
  const label = svg(
    'text',
    {
      x: 0,
      y: -9,
      transform: `translate(${geo.label.x},${geo.label.y}) scale(${edgeScale})`,
      'text-anchor': 'middle',
      class: 'edge-label',
    },
    g,
    edge.label || '有关联',
  );
  for (const el of [hit, label]) {
    /** 阻止连线点击区和文字触发画布选择或拖动。 */
    el.onpointerdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    /** 点击连线或说明文字时打开该连线的编辑弹窗。 */
    el.onclick = (e) => {
      e.stopPropagation();
      editConnection(edge.from, edge.to, edge);
    };
  }
  svg('title', {}, g, '点击编辑连线：' + (edge.label || '有关联'));
}
/** 在连线起点与当前指针之间绘制临时引导线，重绘前移除旧预览。 */
function drawLinkPreview() {
  $('linkPreview')?.remove();
  if (!linkFrom || !linkPointer) return;
  const n = visible().find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === linkFrom);
  if (n)
    svg(
      'path',
      {
        id: 'linkPreview',
        d: `M ${n.x} ${n.y} L ${linkPointer.x} ${linkPointer.y}`,
        fill: 'none',
        stroke: 'var(--accent)',
        'stroke-width': 2,
        'stroke-dasharray': '6 5',
        'pointer-events': 'none',
      },
      $('world'),
    );
}
/** 打开新建或编辑连线的弹窗；确认后写入关系和样式并记录撤销，端点失效时中止。 */
function editConnection(from, to, existing = null, initial = '') {
  if (from === to) return;
  const source = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === from),
    target = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === to);
  if (!source || !target) return;
  const { d, content, apply, hint } = batchDialog(existing ? '编辑连线' : '建立连线');
  hint.textContent = source.title + ' → ' + target.title;
  const label = document.createElement('input');
  label.placeholder = '关系文字，例如：支持、影响、引出';
  label.setAttribute('aria-label', '关系文字');
  label.value = existing?.label || initial;
  content.append(label);
  const fields = {};
  for (const [key, name, items] of [
    [
      'stroke',
      '线段种类',
      [
        ['solid', '实线'],
        ['dashed', '虚线'],
        ['dotted', '点线'],
      ],
    ],
    [
      'direction',
      '箭头',
      [
        ['none', '无箭头'],
        ['forward', '单向箭头'],
        ['both', '双向箭头'],
      ],
    ],
    [
      'route',
      '路径',
      [
        ['straight', '直线'],
        ['curve', '曲线'],
        ['elbow', '折线'],
      ],
    ],
  ]) {
    const wrapper = document.createElement('label');
    wrapper.textContent = name;
    const select = document.createElement('select');
    select.setAttribute('aria-label', name);
    options(select, items);
    select.value = MapTree.edgeStyle(existing || {})[key];
    wrapper.append(select);
    content.append(wrapper);
    fields[key] = select;
  }
  apply.textContent = existing ? '保存连线' : '建立连线';
  /** 再次校验端点，写入新建或编辑结果，保存撤销记录并刷新详情和画布。 */
  apply.onclick = () => {
    if (
      !data.nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === from) ||
      !data.nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === to)
    ) {
      d.close();
      return toast('端点已不存在');
    }
    const values = {
      label: label.value.trim() || '有关联',
      stroke: fields.stroke.value,
      direction: fields.direction.value,
      route: fields.route.value,
    };
    if (existing) {
      const live = data.edges.find(
        /* 判断当前项的标识是否匹配指定值。 */ (e) => e.id === existing.id,
      );
      if (!live) {
        d.close();
        return;
      }
      remember({
        edgeChanges: [
          { id: live.id, before: { label: live.label || '', ...MapTree.edgeStyle(live) } },
        ],
      });
      Object.assign(live, values);
    } else {
      const e = { id: uid(), from, to, ...values };
      data.edges.push(e);
      remember({ added: { nodes: [], edges: [e.id] }, mapId: currentMap, label: '新建连线' });
    }
    $('relation').value = '';
    d.close();
    save();
    if (selected) panel(selected);
    else draw();
    toast(existing ? '连线已更新' : '连线已建立');
  };
  if (existing) {
    const remove = document.createElement('button');
    remove.className = 'danger';
    remove.textContent = '删除这条连线';
    /** 删除正在编辑的连线，保留撤销记录并关闭弹窗。 */
    remove.onclick = () => {
      removeConnection(existing);
      d.close();
    };
    content.append(remove);
  }
  d.showModal();
  label.focus();
}
