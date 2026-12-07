// canvas.js — see docs/architecture.md for script order and responsibilities.
/** 切换指定元素的原位展开状态，清理已隐藏的选择和连线起点，然后刷新详情或画布。 */
function toggleExpanded(id) {
  if (expandedNodes.has(id)) expandedNodes.delete(id);
  else expandedNodes.add(id);
  const shown = new Set(visible().map(/* 返回当前项的标识。 */ (n) => n.id));
  picked = new Set([...picked].filter(/* 检查当前项是否属于目标集合。 */ (id) => shown.has(id)));
  if (selected && !shown.has(selected)) {
    selected = null;
    $('panel').hidden = true;
  }
  linkFrom = null;
  linkPointer = null;
  if (selected === id) panel(id);
  else draw();
  if (
    expandedNodes.has(id) &&
    !data.nodes.some(/* 检查该元素是否至少包含一个直接内部元素。 */ (n) => MapTree.parent(n) === id)
  )
    toast('这个元素暂时没有内部内容');
}
/** 根据当前视图重绘元素、包含关系和连线，并同步选择工具、缩放提示与视图记录。 */
function draw() {
  rememberView();
  $('selectionOutline')?.remove();
  updateSelectionUI();
  if ($('zoomSlider')) {
    if (!sliderActive) $('zoomSlider').value = '0';
    $('zoomSlider').setAttribute(
      'aria-valuetext',
      MapTree.zoomLabel(view.k) + '，' + mapName(currentMap),
    );
    $('zoomLevel').textContent = '第 ' + (MapTree.trail(data.nodes, currentMap).length + 1) + ' 级';
    $('zoomHint').textContent = '按钮展开 / 收缩';
  }
  $('world').setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
  $('zoomValue').textContent = MapTree.zoomLabel(view.k);
  $('count').textContent = visible().length + ' 个可见元素';
  $('empty').hidden = !!data.nodes.filter(inMap).length;
  $('empty').replaceChildren(
    document.createTextNode(
      currentMap
        ? '这里是「' + mapName(currentMap) + '」的内部地图。点击顶部记录想法，添加下一层元素。'
        : '从一个问题开始，连接你的知识。点击顶部记录一个想法。',
    ),
  );
  $('edges').replaceChildren();
  $('nodes').replaceChildren();
  const nodes = visible(),
    ids = new Set(nodes.map(/* 返回当前项的标识。 */ (n) => n.id));
  for (const n of nodes) {
    if (n._inline) {
      const parent = nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (p) => p.id === n.mapId);
      if (parent)
        svg(
          'line',
          { x1: parent.x, y1: parent.y, x2: n.x, y2: n.y, class: 'containment-edge' },
          $('edges'),
        );
    }
  }
  data.edges
    .filter(/* 仅保留两端都在当前可见集合中的连线。 */ (e) => ids.has(e.from) && ids.has(e.to))
    .forEach(/* 绘制当前可见连线，使用同一批元素投影计算端点。 */ (e) => drawEdge(e, nodes));
  nodes.forEach(
    /* 为一个可见元素绘制形状、文字、状态和展开按钮，并绑定指针交互。 */ (n) => {
      const color = MapTree.nodeStyle(data, n).color,
        outer = svg(
          'g',
          {
            class: 'node' + (expandedNodes.has(n.id) ? ' expanded-node' : ''),
            transform: `translate(${n.x},${n.y}) scale(${n._scale || 1})`,
            'data-node-id': n.id,
          },
          $('nodes'),
        ),
        g = svg('g', { class: 'node-content' }, outer);
      drawNodeShape(n, color, g);
      const m = n._metrics;
      const typeTrigger = svg(
        'g',
        { class: 'card-inline-trigger card-type-trigger', role: 'button', tabindex: 0, 'aria-label': '修改类型' },
        g,
      );
      svg('circle', { cx: m.left, cy: m.headerY - 4, r: 4, fill: color }, typeTrigger);
      svg(
        'text',
        { x: m.left + 11, y: m.headerY, 'font-size': 9, opacity: 0.72 },
        typeTrigger,
        typeName(n.type),
      );
      svg('title', {}, typeTrigger, '单击修改类型');
      typeTrigger.onpointerdown = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
      };
      typeTrigger.onclick = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
        window.CardInline?.openInlineTypeMenu(n.id, typeTrigger.getBoundingClientRect());
      };

      const statusTrigger = svg(
        'g',
        { class: 'card-inline-trigger card-status-trigger', role: 'button', tabindex: 0, 'aria-label': '修改探索情况' },
        g,
      );
      svg(
        'text',
        { x: -m.left, y: m.headerY, 'text-anchor': 'end', 'font-size': 9, opacity: 0.72 },
        statusTrigger,
        ['○ 待探索', '◐ 理解中', '● 能讲清'][Number(n.status) || 0],
      );
      svg('title', {}, statusTrigger, '单击修改探索情况');
      statusTrigger.onpointerdown = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
      };
      statusTrigger.onclick = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
        window.CardInline?.openInlineStatusMenu(n.id, statusTrigger.getBoundingClientRect());
      };

      const titleText = svg('text', { x: m.left, y: m.titleY, 'font-size': 13, class: 'card-title-editable' }, g);
      m.lines.forEach(
        /* 将排版后的每行内容追加为 SVG 文本行，后续行按固定行高下移。 */ (line, index) =>
          svg('tspan', { x: m.left, dy: index ? 18 : 0 }, titleText, line),
      );
      const linkedMapName = typeof getLinkedMapName === 'function' ? getLinkedMapName(n.linkedMapId) : null;
      if (linkedMapName) {
        const linkSpan = svg('tspan', { class: 'card-map-link', dx: 6 }, titleText, linkedMapName);
        svg('title', {}, linkSpan, `跳转到地图：${linkedMapName}`);
        linkSpan.onpointerdown = (e) => {
          if (tool !== 'pan') return;
          e.preventDefault();
          e.stopPropagation();
        };
        linkSpan.onclick = (e) => {
          if (tool !== 'pan') return;
          e.preventDefault();
          e.stopPropagation();
          void openLinkedMap(n.linkedMapId);
        };
      }
      titleText.onpointerdown = (e) => {
        if (e.target.closest?.('.card-map-link')) return;
        window.CardInline?.handleTitlePointerDown(e, n.id, titleText, g, m);
      };

      const detailBtn = svg(
        'g',
        {
          class: 'card-detail-btn',
          transform: `translate(${m.width / 2 - 22}, ${m.height / 2 - 12})`,
          role: 'button',
          tabindex: 0,
          'aria-label': '详细 ' + n.title,
        },
        g,
      );
      svg(
        'rect',
        { x: -16, y: -8, width: 32, height: 16, rx: 5, class: 'card-detail-bg' },
        detailBtn,
      );
      svg(
        'text',
        { x: 0, y: 3, 'text-anchor': 'middle', 'font-size': 9, class: 'card-detail-label', 'pointer-events': 'none' },
        detailBtn,
        '详细',
      );
      svg('title', {}, detailBtn, '打开卡片详情');
      detailBtn.onpointerdown = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
      };
      detailBtn.onclick = (e) => {
        if (tool !== 'pan') return;
        e.preventDefault();
        e.stopPropagation();
        panel(n.id);
      };
      detailBtn.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          panel(n.id);
        }
      };
      if (n.intent)
        svg(
          'text',
          { x: 0, y: m.height / 2 + 15, 'text-anchor': 'middle', 'font-size': 9 },
          g,
          n.intent,
        );
      if (
        tool === 'belong' &&
        belongSources.length &&
        belongSources.every(
          /* 检查每个待归属元素能否归入当前候选目标。 */ (id) =>
            MapTree.canMove(data.nodes, id, n.id),
        )
      )
        outer.classList.add('belong-target');
      if (n.id === linkFrom) outer.classList.add('link-source');
      if (n.missing) outer.classList.add('missing-resource');
      if (picked.has(n.id)) outer.classList.add('picked');
      /** 把当前元素和按下事件交给选择或拖动流程。 */
      outer.onpointerdown = (e) => startPointer(e, n);
      const childCount = data.nodes.filter(
        /* 筛选当前元素的直接子元素以统计内部数量。 */ (x) => MapTree.parent(x) === n.id,
      ).length;
      if (childCount)
        svg(
          'text',
          {
            x: 0,
            y: m.height / 2 + (n.intent ? 29 : 15),
            'text-anchor': 'middle',
            'font-size': 10,
          },
          g,
          childCount + ' 个内部元素',
        );
      const isOpen = expandedNodes.has(n.id),
        button = svg(
          'g',
          {
            class: 'expand-toggle',
            transform: 'translate(' + (m.width / 2 + 21) + ',0)',
            role: 'button',
            tabindex: 0,
            'aria-label': (isOpen ? '收缩 ' : '展开 ') + n.title,
            'aria-expanded': String(isOpen),
          },
          outer,
        );
      svg('circle', { r: 14, fill: 'var(--panel)', stroke: color, 'stroke-width': 1.5 }, button);
      svg(
        'path',
        {
          d: isOpen ? 'M -5 0 H 5' : 'M -5 0 H 5 M 0 -5 V 5',
          stroke: color,
          'stroke-width': 1.8,
          fill: 'none',
          'pointer-events': 'none',
        },
        button,
      );
      svg('title', {}, button, isOpen ? '收缩内部元素' : '在当前地图展开内部元素');
      /** 阻止展开按钮触发外层卡片拖动或选择。 */
      button.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
      /** 截获展开按钮点击，切换该元素的原位展开状态。 */
      button.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleExpanded(n.id);
      };
      /** 让回车和空格也可操作展开按钮，并阻止画布接收同一按键。 */
      button.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          toggleExpanded(n.id);
        }
      };
    },
  );
  drawSelectionOutline();
  drawLinkPreview();
}

/** 根据元素实际样式和尺寸在 SVG 容器中绘制背景形状，已设色元素整卡着色且保持不透明可读。 */
function drawNodeShape(n, color, g) {
  const shape = MapTree.nodeStyle(data, n).shape,
    type = (data.nodeTypes || []).find((t) => t.id === n.type),
    hasCustomColor = [n.colorOverride, type?.color].some(
      (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c),
    ),
    m = n._metrics || metricsFor(n),
    w = m.width / 2,
    h = m.height / 2;
  const common = {
    class: hasCustomColor ? 'node-shape node-shape-colored' : 'node-shape',
    fill: 'var(--panel)',
    stroke: color,
    'stroke-width': n.id === selected ? 3 : 1.5,
  };
  g.style.setProperty('--node-color', color);
  if (shape === 'ellipse') svg('ellipse', { cx: 0, cy: 0, rx: w, ry: h, ...common }, g);
  else if (shape === 'diamond')
    svg('path', { d: 'M 0 ' + -h + ' L ' + w + ' 0 L 0 ' + h + ' L ' + -w + ' 0 Z', ...common }, g);
  else if (shape === 'hexagon')
    svg(
      'path',
      {
        d:
          'M ' +
          (-w + 18) +
          ' ' +
          -h +
          ' H ' +
          (w - 18) +
          ' L ' +
          w +
          ' 0 L ' +
          (w - 18) +
          ' ' +
          h +
          ' H ' +
          (-w + 18) +
          ' L ' +
          -w +
          ' 0 Z',
        ...common,
      },
      g,
    );
  else
    svg(
      'rect',
      {
        x: -w,
        y: -h,
        width: m.width,
        height: m.height,
        rx: shape === 'rectangle' ? 0 : 12,
        ...common,
      },
      g,
    );
}

/** 使用值和名称组成的选项列表替换下拉框内容。 */
function options(el, items) {
  el.replaceChildren();
  items.forEach(
    /* 将一组值和名称建立为下拉选项，并追加到目标控件。 */ ([value, name]) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = name;
      el.append(o);
    },
  );
}

/** 创建指定 SVG 标签、设置属性与可选文字，追加到父容器并返回新元素。 */
function svg(tag, attrs, parent, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  parent.append(e);
  return e;
}
const metricCache = new Map(),
  measureContext = document.createElement('canvas').getContext('2d');
if (measureContext) measureContext.font = '13px Segoe UI, Microsoft YaHei, sans-serif';
/** 按形状和内容缓存元素尺寸；可用时以浏览器实际字体测量，避免每次重绘重复排版。 */
function metricsFor(n) {
  const shape = MapTree.nodeStyle(data, n).shape,
    linkedName = typeof getLinkedMapName === 'function' ? getLinkedMapName(n.linkedMapId) : null,
    key = shape + '|' + n.title + '|' + (linkedName || '');
  if (!metricCache.has(key)) {
    if (metricCache.size > 4000) metricCache.clear();
    const base = MapTree.nodeMetrics(
      { ...n, shape },
      measureContext
        ? /* 用当前字体测量给定文本的实际像素宽度。 */ (text) =>
            measureContext.measureText(text).width
        : undefined,
    );
    if (linkedName) {
      const lastLine = base.lines[base.lines.length - 1] || '';
      const measure = measureContext
        ? (text) => measureContext.measureText(text).width
        : (text) => text.length * 11;
      const neededWidth = Math.ceil(measure(lastLine + ' ' + linkedName) + 56);
      const width = Math.max(base.width, neededWidth);
      metricCache.set(key, {
        ...base,
        width,
        left: -width / 2 + 16,
      });
    } else {
      metricCache.set(key, base);
    }
  }
  return metricCache.get(key);
}
/** 将当前层与已展开后代投影到画布，再按搜索文字筛选；返回附带尺寸和显示比例的元素。 */
function visible({ ignoreSearch = false } = {}) {
  const q = ignoreSearch ? '' : $('search').value.trim().toLowerCase();
  return MapTree.project(
    data.nodes.map(
      /* 为元素投影副本补充排版尺寸，保留原节点数据。 */ (n) => ({ ...n, _metrics: metricsFor(n) }),
    ),
    currentMap,
    expandedNodes,
  ).filter(
    /* 保留内容包含搜索文字的可见元素；搜索为空时全部保留。 */ (n) =>
      !q || n.title.toLowerCase().includes(q),
  );
}
