// style-tools.js — see docs/architecture.md for script order and responsibilities.
const shapeOptions = [
  ['auto', '跟随类型'],
  ['rounded', '圆角矩形'],
  ['rectangle', '矩形'],
  ['ellipse', '椭圆'],
  ['diamond', '菱形'],
  ['hexagon', '六边形'],
];

/** 按类型标识返回显示名称；类型已删除或为空时显示无类型。 */
function typeName(id) {
  return (
    data.nodeTypes?.find(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === id)?.name ||
    '无类型'
  );
}
/** 清空预览容器，按类型默认颜色与形状绘制图形预览。 */
function drawTypePreview(icon, type) {
  icon.replaceChildren();
  const stroke = /^#[0-9a-f]{6}$/i.test(type.color || '') ? type.color : 'var(--accent)';
  let shape = type.shape;
  if (!shape || shape === 'auto') shape = type.id === 'question' ? 'hexagon' : 'rounded';
  drawShapePreview(icon, shape, { stroke, 'stroke-width': 1.8, fill: 'none' });
}

/** 在给定 SVG 容器中绘制指定形状或跟随类型符号，并应用附加绘图属性。 */
function drawShapePreview(icon, shape, attrs = {}) {
  if (shape === 'ellipse') svg('ellipse', { cx: 40, cy: 20, rx: 28, ry: 15, ...attrs }, icon);
  else if (shape === 'diamond')
    svg('path', { d: 'M 40 3 L 71 20 L 40 37 L 9 20 Z', ...attrs }, icon);
  else if (shape === 'hexagon')
    svg('path', { d: 'M 19 5 H 61 L 73 20 L 61 35 H 19 L 7 20 Z', ...attrs }, icon);
  else if (shape === 'auto')
    svg('path', { d: 'M 27 10 H 53 M 40 10 V 30 M 33 30 H 47', ...attrs }, icon);
  else
    svg(
      'rect',
      { x: 12, y: 5, width: 56, height: 30, rx: shape === 'rectangle' ? 0 : 8, ...attrs },
      icon,
    );
}
/** 创建可编辑的类型目录草稿；保存时校验、记录撤销并清理已删除类型的引用，成功后调用可选回调。 */
function openTypeSettings(afterSave) {
  cancelCardHover();
  cancelCardClose();
  const draft = structuredClone(MapTree.ensureTypes(data)),
    dialog = document.createElement('dialog');
  dialog.className = 'folder-dialog type-settings-dialog';
  const heading = document.createElement('h2');
  heading.textContent = '类型设置';
  const intro = document.createElement('p');
  intro.textContent = '设置每个类型的默认外观。元素单独设置的颜色和形状优先；其余部分跟随类型。';
  const rows = document.createElement('div');
  rows.className = 'type-settings-list';
  const error = document.createElement('p');
  error.className = 'type-settings-error';
  error.setAttribute('role', 'status');
  /** 按当前类型草稿重建名称、形状、颜色和删除控件，更新仅作用于草稿。 */
  function renderRows() {
    rows.replaceChildren();
    if (!draft.length) {
      const empty = document.createElement('p');
      empty.textContent = '还没有类型，点击下方按钮新增。';
      rows.append(empty);
    }
    for (const t of draft) {
      const row = document.createElement('div');
      row.className = 'type-settings-row';
      const preview = svg(
        'svg',
        { viewBox: '0 0 80 40', width: 76, height: 45, 'aria-label': '类型外观预览' },
        row,
      );
      drawTypePreview(preview, t);
      const fields = document.createElement('div');
      fields.className = 'type-settings-fields';
      const nameLabel = document.createElement('label');
      nameLabel.textContent = '名称';
      const name = document.createElement('input');
      name.value = t.name;
      name.setAttribute('aria-label', '类型名称 ' + t.name);
      /** 将输入名称写入类型草稿，尚不修改正式类型目录。 */
      name.oninput = () => {
        t.name = name.value;
      };
      nameLabel.append(name);
      const shapeLabel = document.createElement('label');
      shapeLabel.textContent = '默认形状';
      const shape = document.createElement('select');
      options(shape, [['auto', '默认'], ...shapeOptions.slice(1)]);
      shape.value = t.shape || 'auto';
      shape.setAttribute('aria-label', '默认形状 ' + t.name);
      /** 更新草稿形状并立即重绘此类型预览。 */
      shape.onchange = () => {
        t.shape = shape.value;
        drawTypePreview(preview, t);
      };
      shapeLabel.append(shape);
      const colorLabel = document.createElement('label');
      colorLabel.textContent = '默认颜色';
      const color = document.createElement('input');
      color.type = 'color';
      color.value = t.color || colors[0];
      color.disabled = !t.color;
      color.setAttribute('aria-label', '默认颜色 ' + t.name);
      /** 更新草稿颜色并立即重绘此类型预览。 */
      color.oninput = () => {
        t.color = color.value;
        drawTypePreview(preview, t);
      };
      colorLabel.append(color);
      const followLabel = document.createElement('label');
      followLabel.className = 'type-follow-color';
      const follow = document.createElement('input');
      follow.type = 'checkbox';
      follow.checked = !t.color;
      /** 切换是否跟随默认颜色，同步颜色控件可用状态和预览。 */
      follow.onchange = () => {
        t.color = follow.checked ? null : color.value;
        color.disabled = follow.checked;
        drawTypePreview(preview, t);
      };
      followLabel.append(follow, document.createTextNode('使用默认颜色'));
      fields.append(nameLabel, shapeLabel, colorLabel, followLabel);
      const remove = document.createElement('button');
      remove.className = 'type-settings-remove';
      remove.textContent = '删除';
      remove.title = '删除该类型，保留元素内容';
      /** 只从草稿中移除该类型并刷新编辑列表，保存前不影响地图。 */
      remove.onclick = () => {
        draft.splice(draft.indexOf(t), 1);
        renderRows();
      };
      row.append(fields, remove);
      rows.append(row);
    }
  }
  const add = document.createElement('button');
  add.textContent = '＋ 新增类型';
  /** 生成不重名的新类型草稿项，并刷新可编辑列表。 */
  add.onclick = () => {
    let number = 1;
    while (draft.some(/* 判断当前项的名称是否匹配指定值。 */ (t) => t.name === '新类型 ' + number))
      number++;
    draft.push({ id: uid(), name: '新类型 ' + number, shape: 'rounded', color: null });
    renderRows();
  };
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  /** 关闭当前操作弹窗，不提交本次修改。 */
  cancel.onclick = () => dialog.close();
  const apply = document.createElement('button');
  apply.className = 'primary';
  apply.textContent = '保存设置';
  /** 校验草稿目录，记录旧目录与失效引用以供撤销，应用后保存并通知调用方刷新。 */
  apply.onclick = () => {
    try {
      const catalog = draft.map(
        /* 复制草稿项并去除名称首尾空白，供目录校验与保存。 */ (t) => ({
          ...t,
          name: t.name.trim(),
        }),
      );
      MapTree.validateTypes(catalog);
      const ids = new Set(catalog.map(/* 返回当前项的标识。 */ (t) => t.id)),
        changes = data.nodes
          .filter(/* 找出使用已删除类型的元素。 */ (n) => n.type && !ids.has(n.type))
          .map(
            /* 为失效类型引用生成清空类型的可撤销变更。 */ (n) => ({
              id: n.id,
              before: { type: n.type },
              after: { type: '' },
            }),
          );
      remember({ typeCatalog: structuredClone(data.nodeTypes), typeChanges: changes });
      data.nodeTypes = catalog;
      for (const c of changes)
        Object.assign(
          data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id),
          c.after,
        );
      dialog.close();
      save();
      if (selected) panel(selected);
      else draw();
      afterSave?.();
      toast('类型设置已保存，可撤销');
    } catch (e) {
      error.textContent = e.message;
    }
  };
  actions.append(cancel, apply);
  dialog.append(heading, intro, rows, add, error, actions);
  /** 关闭设置弹窗后移除临时控件，并恢复详情关闭判断。 */
  dialog.onclose = () => {
    dialog.remove();
    scheduleCardClose();
  };
  document.body.append(dialog);
  renderRows();
  dialog.showModal();
}
/** 为工具按钮安装指定类别的悬停面板，绑定打开关闭与选项操作，不修改其他区域的控件。 */
function installFlyout(button, kind) {
  const wrapper = document.createElement('div');
  wrapper.className = 'rail-flyout-host';
  button.before(wrapper);
  wrapper.append(button);
  const flyout = document.createElement('div');
  flyout.className = 'rail-flyout graphic-flyout';
  flyout.setAttribute('role', 'group');
  flyout.setAttribute(
    'aria-label',
    { color: '颜色选项', shape: '形状选项', type: '类型选项', line: '线段选项' }[kind],
  );
  wrapper.append(flyout);
  button.setAttribute('aria-haspopup', 'true');
  /** 刷新选项并切换当前工具悬停面板的展开状态。 */
  button.onclick = () => {
    render();
    wrapper.classList.toggle('open');
  };
  /** 进入当前工具时关闭其他展开面板，并刷新当前选项。 */
  wrapper.onpointerenter = () => {
    document
      .querySelectorAll('.rail-flyout-host.open')
      .forEach(/* 关闭另一个工具的悬停面板。 */ (el) => el.classList.remove('open'));
    render();
  };
  /** 指针离开当前工具区域后关闭其面板。 */
  wrapper.onpointerleave = () => wrapper.classList.remove('open');
  /** 生成并应用选中元素的类型或外观变更，记录撤销，关闭面板后刷新选项。 */
  function apply(field, value) {
    const changes =
      field === 'type'
        ? MapTree.typeChanges(data, [...picked], value)
        : MapTree.appearanceChanges(data.nodes, [...picked], field, value);
    const label = { type: '类型', shape: '形状', colorOverride: '颜色' }[field];
    applyBatch(changes, label);
    wrapper.classList.remove('open');
    render();
  }
  /** 创建带无障碍名称、图形预览及操作回调的选项按钮，追加到当前悬停面板并返回按钮。 */
  function choice(name, draw, action, disabled = !picked.size) {
    const b = document.createElement('button');
    b.className = 'graphic-choice';
    b.title = name;
    b.setAttribute('aria-label', name);
    b.disabled = disabled;
    b.onclick = action;
    const icon = svg(
      'svg',
      {
        viewBox: '0 0 80 40',
        width: 70,
        height: 36,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.8,
        'aria-hidden': 'true',
      },
      b,
    );
    draw(icon);
    flyout.append(b);
    return b;
  }
  /** 根据线路径、线型和方向，在预览容器中绘制对应连线与箭头。 */
  function lineIcon(icon, style) {
    const routes = {
      straight: { path: 'M 8 20 H 72', arrow: 'M 64 14 L 72 20 L 64 26' },
      curve: { path: 'M 8 29 Q 40 0 72 22', arrow: 'M 64 15 L 72 22 L 62 24' },
      elbow: { path: 'M 8 28 H 40 V 12 H 72', arrow: 'M 64 6 L 72 12 L 64 18' },
    };
    const route = routes[style.route] || routes.straight;
    const attrs = { d: route.path };
    if (style.stroke === 'dashed') attrs['stroke-dasharray'] = '7 5';
    if (style.stroke === 'dotted') {
      attrs['stroke-dasharray'] = '1 5';
      attrs['stroke-linecap'] = 'round';
    }
    svg('path', attrs, icon);
    if (style.direction !== 'none') svg('path', { d: route.arrow }, icon);
    if (style.direction === 'both') svg('path', { d: 'M 16 14 L 8 20 L 16 26' }, icon);
  }
  /** 按悬停面板类别重建线型、颜色、形状或类型选项，并同步选择可用状态。 */
  function render() {
    if (!data) return;
    flyout.replaceChildren();
    if (kind === 'line') {
      flyout.classList.add('line-flyout');
      const presets = [
        ['实线', { stroke: 'solid', direction: 'none', route: 'straight' }],
        ['虚线', { stroke: 'dashed', direction: 'none', route: 'straight' }],
        ['点线', { stroke: 'dotted', direction: 'none', route: 'straight' }],
        ['单向箭头', { stroke: 'solid', direction: 'forward', route: 'straight' }],
        ['双向箭头', { stroke: 'solid', direction: 'both', route: 'straight' }],
        ['虚线箭头', { stroke: 'dashed', direction: 'forward', route: 'straight' }],
        ['曲线', { stroke: 'solid', direction: 'none', route: 'curve' }],
        ['曲线箭头', { stroke: 'solid', direction: 'forward', route: 'curve' }],
        ['折线箭头', { stroke: 'solid', direction: 'forward', route: 'elbow' }],
      ];
      for (const [name, style] of presets) {
        const b = choice(
          name,
          /* 按当前预设在线型选项内绘制预览图。 */ (icon) => lineIcon(icon, style),
          /* 记住所选线型、切换连线工具并关闭和刷新面板。 */ () => {
            nextLineStyle = { ...style };
            setTool('link');
            wrapper.classList.remove('open');
            render();
          },
          false,
        );
        b.classList.toggle(
          'chosen',
          tool === 'link' && JSON.stringify(nextLineStyle) === JSON.stringify(style),
        );
      }
    } else if (kind === 'color') {
      const palette = document.createElement('div');
      palette.className = 'flyout-palette';
      for (const color of [...colors, '#e5756b', '#568fdd', '#e3c650', '#6e7c83']) {
        const b = document.createElement('button');
        b.style.background = color;
        b.title = color;
        b.setAttribute('aria-label', '应用颜色 ' + color);
        b.disabled = !picked.size;
        /** 将当前色板颜色应用到所选元素。 */
        b.onclick = () => apply('colorOverride', color);
        palette.append(b);
      }
      flyout.append(palette);
      const input = document.createElement('input');
      input.type = 'color';
      input.title = '自定义颜色';
      input.setAttribute('aria-label', '自定义颜色');
      input.value =
        data.nodes.find(/* 检查当前项是否属于目标集合。 */ (n) => picked.has(n.id))
          ?.colorOverride || colors[0];
      input.disabled = !picked.size;
      /** 将用户挑选的自定义颜色应用到所选元素。 */
      input.onchange = () => apply('colorOverride', input.value);
      flyout.append(input);
      choice(
        '跟随类型默认颜色',
        /* 绘制跟随类型默认颜色的复位图标。 */ (icon) => {
          svg('path', { d: 'M 50 12 A 14 14 0 1 0 51 28 M 50 5 V 14 H 59' }, icon);
        },
        /* 清除选中元素的独立颜色，使其重新跟随类型默认颜色。 */ () => apply('colorOverride', null),
      );
    } else if (kind === 'shape') {
      for (const [value, name] of shapeOptions)
        choice(
          name,
          /* 为形状选项绘制对应图形预览。 */ (icon) => drawShapePreview(icon, value),
          /* 把当前形状选项应用到所选元素。 */ () => apply('shape', value),
        );
    } else {
      choice(
        '无类型',
        /* 绘制表示无类型的图标。 */ (icon) => {
          svg('circle', { cx: 40, cy: 20, r: 14 }, icon);
          svg('path', { d: 'M 30 30 L 50 10' }, icon);
        },
        /* 清空所选元素的类型标签，保留其内容和其他属性。 */ () => apply('type', ''),
      );
      MapTree.ensureTypes(data).forEach(
        /* 创建一个类型选项行，绑定应用与删除该类型的入口。 */ (t, index) => {
          const row = document.createElement('div');
          row.className = 'graphic-type-row';
          const b = choice(
            t.name,
            /* 按该类型默认样式绘制预览。 */ (icon) => {
              drawTypePreview(icon, t);
            },
            /* 将当前类型标签应用到选中元素。 */ () => apply('type', t.id),
          );
          flyout.append(row);
          row.append(b);
          const del = document.createElement('button');
          del.className = 'type-delete-icon';
          iconButton(del, '删除类型 ' + t.name, ['M 7 7 L 17 17 M 17 7 L 7 17']);
          /** 记录目录和引用的撤销副本后删除该类型，清理标签并保存刷新。 */
          del.onclick = () => {
            const changes = MapTree.typeChanges(
              data,
              data.nodes
                .filter(/* 判断当前项的类型是否匹配指定值。 */ (n) => n.type === t.id)
                .map(/* 返回当前项的标识。 */ (n) => n.id),
              '',
            );
            remember({ typeCatalog: structuredClone(data.nodeTypes), typeChanges: changes });
            data.nodeTypes = data.nodeTypes.filter(
              /* 判断当前项的标识是否不同于指定值。 */ (x) => x.id !== t.id,
            );
            for (const c of changes)
              Object.assign(
                data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === c.id),
                c.after,
              );
            if (selected) panel(selected);
            else draw();
            save();
            render();
          };
          row.append(del);
        },
      );
      const add = document.createElement('button');
      add.className = 'graphic-choice';
      iconButton(add, '类型设置', [
        'M 9 3 H 15 L 16 6 L 19 7 L 22 11 L 20 14 L 20 17 L 16 20 L 13 19 L 10 21 L 6 19 L 6 16 L 3 13 L 4 9 L 7 8 Z',
        'M 15 12 A 3 3 0 1 0 9 12 A 3 3 0 1 0 15 12',
      ]);
      /** 关闭类型悬停面板，打开设置，并在保存后刷新类型选项。 */
      add.onclick = () => {
        wrapper.classList.remove('open');
        openTypeSettings(render);
      };
      flyout.append(add);
    }
  }
}

/** 将按钮内容替换为指定 SVG 路径图标，同时设置悬停名称与无障碍名称。 */
function iconButton(button, name, paths) {
  button.replaceChildren();
  button.title = name;
  button.setAttribute('aria-label', name);
  const icon = svg(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 21,
      height: 21,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.6,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    button,
  );
  for (const d of paths) svg('path', { d }, icon);
}

/** 按最终显示区域统一创建选择工具、批量操作和外观工具，并安装对应事件和悬停选项。 */
function setupToolbars() {
  const toolbar = document.createElement('div');
  toolbar.className = 'selection-toolbar';
  toolbar.setAttribute('aria-label', '画布工具');

  const rail = document.createElement('div');
  rail.className = 'tool-rail';
  rail.setAttribute('role', 'toolbar');
  rail.setAttribute('aria-label', '选择与外观工具');
  const selectionTools = document.createElement('div');
  selectionTools.className = 'rail-selection';
  const appearanceTools = document.createElement('div');
  appearanceTools.className = 'rail-appearance';
  rail.append(selectionTools, appearanceTools);
  document.querySelector('main').append(toolbar, rail);

  // 按最终显示区域定义控件，共用创建流程，避免先创建、再搬动和覆盖事件。
  const groups = [
    {
      parent: toolbar,
      items: [
        {
          id: 'tool-pan',
          text: '↖ 浏览',
          /** 切换到浏览工具，允许选择元素或拖动画布。 */
          action: () => setTool('pan'),
        },
        { id: 'selectionCount', tag: 'span' },
        { id: 'copyPicked', text: '复制', action: copyButton },
        { id: 'pastePicked', text: '粘贴', action: pasteButton },
        { id: 'batchMove', text: '↗ 移动到…', action: batchMove },
        { id: 'clearPicked', text: '取消选择', action: clearSelection },
        {
          id: 'deletePicked',
          text: '删除所选',
          /** 请求删除当前多选集合，由删除确认弹窗处理范围。 */
          action: () => requestDelete([...picked]),
        },
        { id: 'undoDelete', text: '↶ 撤销操作', action: undoDeletion },
      ],
    },
    {
      parent: selectionTools,
      items: [
        {
          id: 'tool-lasso',
          text: '套索选择',
          /** 切换到此控件对应的画布操作工具。 */
          action: () => setTool('lasso'),
          icon: [
            'M 7 18 C 0 17 1 6 9 4 C 17 1 24 8 20 14 C 17 20 6 19 7 14 C 8 11 13 14 11 18 C 10 21 7 22 5 21',
          ],
        },
        {
          id: 'tool-box',
          text: '框选',
          /** 切换到此控件对应的画布操作工具。 */
          action: () => setTool('box'),
          icon: [
            'M 8 3 H 4 V 7 M 11 3 H 14 M 17 3 H 21 V 7 M 21 10 V 14 M 21 17 V 21 H 17 M 14 21 H 10 M 7 21 H 3 V 17 M 3 14 V 10',
          ],
        },
      ],
    },
    {
      parent: appearanceTools,
      items: [
        {
          id: 'batchTheme',
          text: '颜色：仅修改选中元素',
          flyout: 'color',
          icon: [
            'M 12 3 C 6 3 2 7 2 12 C 2 18 7 21 12 21 H 14 C 16 21 16 18 14 17 C 12 15 15 14 18 14 C 23 14 22 7 18 5 C 16 4 14 3 12 3 Z',
            'M 7 9 H 7.1 M 12 7 H 12.1 M 17 9 H 17.1 M 6 14 H 6.1',
          ],
        },
        {
          id: 'batchShape',
          text: '形状：仅修改选中元素',
          flyout: 'shape',
          icon: ['M 3 4 H 13 V 14 H 3 Z', 'M 16 10 L 22 16 L 16 22 L 10 16 Z'],
        },
        {
          id: 'batchType',
          text: '类型：仅修改选中元素',
          flyout: 'type',
          icon: ['M 4 4 H 20 V 20 H 4 Z', 'M 8 9 H 16 M 12 9 V 16'],
        },
        {
          id: 'tool-link',
          text: '连线：点击起点与终点',
          flyout: 'line',
          icon: ['M 4 18 L 18 4 M 11 4 H 18 V 11', 'M 3 17 H 7 V 21 H 3 Z'],
        },
        {
          id: 'tool-belong',
          text: '属于：将选中元素归入目标元素',
          action: beginBelong,
          icon: ['M 8 4 H 20 V 16 M 4 8 H 16 V 20 H 4 Z', 'M 10 14 L 20 4 M 14 4 H 20 V 10'],
        },
      ],
    },
  ];

  for (const { parent, items } of groups) {
    for (const { id, text, action, icon, flyout, tag = 'button' } of items) {
      const element = document.createElement(tag);
      element.id = id;
      if (icon) iconButton(element, text, icon);
      else if (text) element.textContent = text;
      if (action) element.onclick = action;
      parent.append(element);
      if (flyout) installFlyout(element, flyout);
    }
  }
}
