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
      svg('circle', { cx: m.left, cy: m.headerY - 4, r: 4, fill: color }, g);
      svg(
        'text',
        { x: m.left + 11, y: m.headerY, 'font-size': 9, opacity: 0.65 },
        g,
        typeName(n.type),
      );
      svg(
        'text',
        { x: -m.left, y: m.headerY, 'text-anchor': 'end', 'font-size': 9, opacity: 0.65 },
        g,
        ['○ 待探索', '◐ 理解中', '● 能讲清'][Number(n.status) || 0],
      );
      const titleText = svg('text', { x: m.left, y: m.titleY, 'font-size': 13 }, g);
      m.lines.forEach(
        /* 将排版后的每行内容追加为 SVG 文本行，后续行按固定行高下移。 */ (line, index) =>
          svg('tspan', { x: m.left, dy: index ? 18 : 0 }, titleText, line),
      );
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

/** 根据元素实际样式和尺寸在 SVG 容器中绘制背景形状，选中详情元素使用更粗边框。 */
function drawNodeShape(n, color, g) {
  const shape = MapTree.nodeStyle(data, n).shape,
    m = n._metrics || metricsFor(n),
    w = m.width / 2,
    h = m.height / 2;
  const common = {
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
    key = shape + '|' + n.title;
  if (!metricCache.has(key)) {
    if (metricCache.size > 4000) metricCache.clear();
    metricCache.set(
      key,
      MapTree.nodeMetrics(
        { ...n, shape },
        measureContext
          ? /* 用当前字体测量给定文本的实际像素宽度。 */ (text) =>
              measureContext.measureText(text).width
          : undefined,
      ),
    );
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
