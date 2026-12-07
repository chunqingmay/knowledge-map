// workspace.js — see docs/architecture.md for script order and responsibilities.
/** 显示指定元素的内容、归属、连线和文件信息；空标识关闭面板，中文组词期间不重建当前编辑控件。
 * @param id 详情元素标识，传 null 关闭；不会用悬停改写多选集合。
 * @returns 无返回值；更新详情控件、当前详情标识及画布。
 */
function panel(id) {
  if (id && id === selected && composingInDetails && !$('panel').hidden) return;
  if (!id) {
    composingInDetails = false;
    imeGraceUntil = 0;
    cancelCardClose();
  }
  selected = id;
  const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id);
  $('panel').hidden = !n;
  if (!n) {
    draw();
    return;
  }
  if (!visible().some(/* 判断当前项的标识是否匹配指定值。 */ (x) => x.id === n.id)) {
    enterMap(MapTree.parent(n));
    selected = id;
    $('panel').hidden = false;
  }
  options($('type'), [
    ['', '无类型'],
    ...MapTree.ensureTypes(data).map(
      /* 将类型目录转换为下拉选项的标识和名称。 */ (t) => [t.id, t.name],
    ),
  ]);
  for (const k of ['title', 'description', 'type', 'status', 'intent'])
    $(k).value = n[k] ?? (k === 'status' ? '0' : '');
  document.getElementById('mapControls')?.remove();
  const controls = document.createElement('div');
  controls.id = 'mapControls';
  {
    const open = document.createElement('button');
    open.textContent = expandedNodes.has(n.id) ? '收缩内部元素' : '在当前地图展开';
    open.className = 'primary';
    /** 在当前画布展开或收缩详情元素的内部内容。 */
    open.onclick = () => toggleExpanded(n.id);
    controls.append(open);
  }
  const label = document.createElement('label');
  label.textContent = '所在地图';
  const dest = document.createElement('select');
  options(dest, [
    ['', typeof getMapCollectionName === 'function' ? getMapCollectionName() : 'knowledge'],
    ...data.nodes
      .filter(
        /* 筛选不会导致自身或后代循环的可用父级。 */ (x) => MapTree.canMove(data.nodes, n.id, x.id),
      )
      .map(/* 将可用父级转换为标识和完整路径选项。 */ (x) => [x.id, mapPath(x.id)]),
  ]);
  dest.value = n.mapId || '';
  /** 确认父级合法后改变当前元素归属与位置，保存并切换至目标层重新显示详情。 */
  dest.onchange = () => {
    const target = dest.value || null;
    if (!MapTree.canMove(data.nodes, n.id, target)) return toast('不能移入自身或自己的下级');
    n.mapId = target;
    Object.assign(n, place(null, target));
    save();
    enterMap(target);
    panel(n.id);
    toast('已移动，原有连接保留');
  };
  label.append(dest);
  controls.append(label);
  const linkLabel = document.createElement('label');
  linkLabel.textContent = '链接地图';
  const linkSelect = document.createElement('select');
  linkSelect.id = 'linkedMapSelect';
  const currentId = typeof getMapCollectionId === 'function' ? getMapCollectionId() : null;
  const availableMaps = (typeof getMapCollectionMaps === 'function' ? getMapCollectionMaps() : [])
    .filter((entry) => entry.id !== currentId);
  const linkItems = [['', '不链接'], ...availableMaps.map((entry) => [entry.id, entry.name])];
  if (n.linkedMapId && !availableMaps.some((entry) => entry.id === n.linkedMapId)) {
    linkItems.push([n.linkedMapId, '（目标地图已删除）']);
  }
  options(linkSelect, linkItems);
  linkSelect.value = n.linkedMapId || '';
  linkSelect.onchange = () => {
    const nextMapId = linkSelect.value || null;
    const prevMapId = n.linkedMapId || null;
    if (nextMapId === prevMapId) return;
    if (nextMapId) n.linkedMapId = nextMapId;
    else delete n.linkedMapId;
    remember({
      changes: [{ id: n.id, before: { linkedMapId: prevMapId }, after: { linkedMapId: nextMapId } }],
      label: '链接地图',
      mapId: currentMap,
    });
    save();
    draw();
    toast(nextMapId ? '已设置地图超链接' : '已取消地图超链接');
  };
  linkLabel.append(linkSelect);
  controls.append(linkLabel);
  $('resource').before(controls);
  $('type').disabled = false;
  options(
    $('target'),
    data.nodes
      .filter(/* 判断当前项的标识是否不同于指定值。 */ (x) => x.id !== id)
      .map(
        /* 为连线候选显示内容，跨层目标附带父级路径。 */ (x) => [
          x.id,
          (MapTree.parent(x) === currentMap ? '' : '[' + mapPath(MapTree.parent(x)) + '] ') +
            x.title,
        ],
      ),
  );
  $('connections').replaceChildren();
  data.edges
    .filter(/* 筛选以详情元素为任一端点的连线。 */ (e) => e.from === id || e.to === id)
    .forEach(
      /* 为一条相关连线创建关系文字、跳转、样式编辑与移除操作。 */ (e) => {
        const other = data.nodes.find(
          /* 判断当前项的标识是否匹配指定值。 */ (x) => x.id === (e.from === id ? e.to : e.from),
        );
        if (!other) return;
        const d = document.createElement('div');
        d.className = 'connection';
        const s = document.createElement('span');
        s.textContent =
          e.from === id ? `${e.label} → ${other.title}` : `${other.title} → ${e.label}`;
        s.style.cursor = 'pointer';
        /** 跳转显示关系另一端元素的详情。 */
        s.onclick = () => panel(other.id);
        const b = document.createElement('button');
        const edit = document.createElement('button');
        edit.textContent = '样式';
        /** 打开当前关联的文字和线条样式编辑入口。 */
        edit.onclick = () => editConnection(e.from, e.to, e);
        d.append(edit);
        b.textContent = '移除';
        /** 移除当前关联并记录撤销。 */
        b.onclick = () => {
          removeConnection(e);
        };
        d.append(s, b);
        $('connections').append(d);
      },
    );
  $('resource').replaceChildren();
  if (n.path) {
    const p = document.createElement('p');
    p.textContent = n.path;
    $('resource').append(p);
    const b = document.createElement('button');
    b.textContent = n.directory ? '打开文件夹' : '用默认软件打开';
    /** 将异步操作的错误原因显示为页面提示。 */
    b.onclick = () =>
      api('open', { path: n.path }).catch(
        /* 将异步操作的错误原因显示为页面提示。 */ (e) => toast(e.message),
      );
    $('resource').append(b);
    if (n.directory) {
      const l = document.createElement('button');
      l.textContent = '浏览文件';
      /** 浏览当前关联目录的直接内容。 */
      l.onclick = () => browse(n.path);
      $('resource').append(l);
      const sync = document.createElement('button');
      sync.textContent = syncingFolders.has(n.id) ? '同步中…' : '同步所有子文件夹';
      sync.disabled = syncingFolders.has(n.id);
      /** 同步当前目录及其全部子目录。 */
      sync.onclick = () => syncFolder(n.id);
      $('resource').append(sync);
      if (n.syncedAt) {
        const info = document.createElement('p');
        info.textContent =
          '上次同步：' +
          new Date(n.syncedAt).toLocaleString() +
          (n.syncSkipped ? ' · 跳过 ' + n.syncSkipped + ' 个不可读目录或链接' : '');
        $('resource').append(info);
      }
    }
    if (n.missing) {
      const warning = document.createElement('p');
      warning.style.color = '#bc6a5d';
      warning.textContent = '原路径已不存在，笔记和连接已保留。';
      $('resource').append(warning);
    }
  }
  draw();
}
const syncingFolders = new Set();
/** 递归同步指定目录元素，复用旧记录并保存；异步完成时确认地图和目标仍有效，防止旧结果写入新地图。
 * @param id 地图中已关联的目录元素标识。
 * @returns 完成同步的 Promise；会更新地图和同步状态，重复请求自动合并。
 */
async function syncFolder(id) {
  if (syncingFolders.has(id)) return;
  const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id);
  if (!n?.directory) return;
  const dataset = data;
  syncingFolders.add(id);
  if (selected === id) panel(id);
  toast('正在递归同步所有子文件夹与文件…');
  try {
    const result = await api('scan-folder', { path: n.path });
    if (
      data !== dataset ||
      !data.nodes.some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id)
    )
      return;
    const summary = FolderSync.merge(data, id, result, uid);
    for (const node of data.nodes)
      if (
        node.type &&
        !data.nodeTypes.some(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === node.type)
      )
        node.type = '';
    save();
    navigation();
    if (selected) panel(selected);
    else draw();
    toast(
      '同步完成：新增 ' +
        summary.added +
        ' 项，共 ' +
        summary.total +
        ' 项' +
        (summary.missing ? '，缺失 ' + summary.missing + ' 项' : '') +
        (summary.skipped ? '，跳过 ' + summary.skipped + ' 项' : ''),
    );
  } catch (e) {
    toast('同步失败：' + e.message);
  } finally {
    syncingFolders.delete(id);
    if (selected === id) panel(id);
  }
}
/** 读取已授权目录并在详情中显示子项，提供继续浏览、打开文件和复用或加入地图的入口。 */
async function browse(p) {
  try {
    const list = await api('list', { path: p });
    document.getElementById('fileList')?.remove();
    const box = document.createElement('div');
    box.id = 'fileList';
    const label = document.createElement('p');
    label.textContent = '文件目录 · ' + p;
    box.append(label);
    if (!list.length) box.append(document.createTextNode('空文件夹'));
    list.forEach(
      /* 为一个目录子项创建浏览或打开入口，以及加入地图按钮。 */ (item) => {
        const row = document.createElement('div');
        row.className = 'file';
        const name = document.createElement('span');
        name.textContent = (item.directory ? '▱ ' : '↗ ') + item.name;
        name.style.cursor = 'pointer';
        /** 目录子项继续浏览，文件子项交由系统默认程序打开；失败时提示原因。 */
        name.onclick = () =>
          item.directory
            ? browse(item.path)
            : api('open', { path: item.path }).catch(
                /* 将异步操作的错误原因显示为页面提示。 */ (e) => toast(e.message),
              );
        const add = document.createElement('button');
        add.textContent = '加入地图';
        /** 优先定位已关联的同一路径，否则创建资料元素并保留与来源元素的包含关系。 */
        add.onclick = () => {
          const parent = selected;
          const existing = data.nodes.find(
            /* 按规范化路径查找已关联的同一文件或目录。 */ (n) =>
              n.path && FolderSync.key(n.path) === FolderSync.key(item.path),
          );
          if (existing) {
            panel(existing.id);
            toast('已定位到关联的文件元素');
            return;
          }
          const n = addNode(item.name, {
            path: item.path,
            directory: item.directory,
            type: 'resource',
          });
          if (parent) data.edges.push({ id: uid(), from: parent, to: n.id, label: '包含' });
          save();
          panel(n.id);
          toast('已加入地图');
        };
        row.append(name, add);
        box.append(row);
      },
    );
    $('resource').append(box);
  } catch (e) {
    toast(e.message);
  }
}
/** 按指定父级的子元素数量计算新元素位置；保留首个未使用参数以兼容原有调用。 */
function place(ignored, mapId = currentMap) {
  const count = data.nodes.filter(
      /* 统计指定父级的直接子元素以计算新位置。 */ (n) => MapTree.parent(n) === mapId,
    ).length,
    angle = count * 2.4;
  return {
    x: 260 + Math.cos(angle) * Math.sqrt(count) * 115,
    y: 230 + Math.sin(angle) * Math.sqrt(count) * 95,
  };
}
/** 以标题和附加属性创建元素，分配标识和位置；追加到地图、选中、保存并打开详情，返回新元素。 */
function addNode(title, extra = {}) {
  const n = {
    id: uid(),
    title,
    description: '',
    type: 'idea',
    mapId: currentMap,
    status: '0',
    intent: '',
    ...place(),
    ...extra,
  };
  if (!data.nodeTypes.some(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === n.type))
    n.type = '';
  data.nodes.push(n);
  picked = new Set([n.id]);
  save();
  navigation();
  panel(n.id);
  return n;
}

/** 打开本地目录关联弹窗，支持系统选择器与粘贴路径；关联成功后复用或创建目录元素并同步。 */
function openFolderDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'folder-dialog';
  const heading = document.createElement('h2');
  heading.textContent = '关联本地文件夹';
  const hint = document.createElement('p');
  hint.textContent = '粘贴资源管理器地址栏中的完整路径，或使用系统选择器。';
  const input = document.createElement('input');
  input.placeholder = '例如 C:\\Users\\15963\\Documents';
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const choose = document.createElement('button');
  choose.textContent = '浏览文件夹…';
  const attach = document.createElement('button');
  attach.textContent = '关联此路径';
  attach.className = 'primary';
  const cancel = document.createElement('button');
  cancel.textContent = '关闭';
  /** 关闭当前操作弹窗，不提交本次修改。 */
  cancel.onclick = () => dialog.close();
  const message = document.createElement('p');
  message.className = 'dialog-message';
  /** 接收已授权路径，在当前地图复用或创建对应目录元素，关闭弹窗并等待同步完成。 */
  const finish = async (p) => {
    if (!p) return;
    let n = data.nodes.find(
      /* 在当前层查找已关联的同一路径目录，避免重复创建。 */ (n) =>
        inMap(n) && n.directory && n.path && FolderSync.key(n.path) === FolderSync.key(p),
    );
    if (!n)
      n = addNode(p.split(/[\\/]/).filter(Boolean).pop() || p, {
        path: p,
        directory: true,
        type: 'resource',
      });
    dialog.close();
    await syncFolder(n.id);
  };
  /** 打开系统目录选择器，选择成功后完成关联；窗口关闭或取消时保留可重试提示。 */
  choose.onclick = async () => {
    choose.disabled = true;
    message.textContent = '正在打开 Windows 文件夹选择器…';
    try {
      const r = await api('folder', {});
      if (dialog.open) {
        if (r.path) await finish(r.path);
        else message.textContent = '已取消选择，可点击「浏览文件夹」重新选择。';
      }
    } catch (e) {
      message.textContent = e.message;
    } finally {
      choose.disabled = false;
    }
  };
  /** 提交输入路径进行本机授权校验，成功后完成关联，失败时保留输入并显示错误。 */
  attach.onclick = async () => {
    attach.disabled = true;
    try {
      const r = await api('attach-folder', { path: input.value.trim().replace(/^"|"$/g, '') });
      await finish(r.path);
    } catch (e) {
      message.textContent = '无法关联：' + e.message;
    } finally {
      attach.disabled = false;
    }
  };
  /** 在路径输入框按回车时执行关联操作。 */
  input.onkeydown = (e) => {
    if (e.key === 'Enter') attach.click();
  };
  actions.append(choose, cancel, attach);
  dialog.append(heading, hint, input, message, actions);
  /** 移除已关闭的临时弹窗，避免保留无用控件。 */
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
}

/** 按地图的深色设置同步页面主题和切换按钮文字。 */
function appearance() {
  document.body.classList.toggle('dark', !!data.dark);
  $('mode').textContent = data.dark ? '☀ 浅色' : '☾ 深色';
}

/** 围绕给定屏幕点按倍率缩放并重绘；未给定点时使用画布中心，拖动或选择期间不缩放。 */
function zoom(f, cx = $('map').clientWidth / 2, cy = $('map').clientHeight / 2) {
  if (drag || selectionGesture) return false;
  const next = MapTree.scaleView(view, f, cx, cy);
  if (!next) return false;
  view = next;
  draw();
  return false;
}
/** 围绕当前详情元素缩放；该元素不可见或未选中时使用画布中心。 */
function controlZoom(f) {
  const n = visible().find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === selected);
  return n ? zoom(f, n.x * view.k + view.x, n.y * view.k + view.y) : zoom(f);
}

/** 按所有可见元素的实际边界计算适配视图，使元素完整落入画布后重绘。 */
function fitMapToViewport() {
  const nodes = visible();
  if (!nodes.length) return;
  const minX =
      Math.min(
        ...nodes.map(
          /* 计算每个可见元素含展开按钮的左边界。 */ (n) =>
            n.x - (n._metrics.width / 2 + 40) * n._scale,
        ),
      ) - 40,
    maxX =
      Math.max(
        ...nodes.map(
          /* 计算每个可见元素含展开按钮的右边界。 */ (n) =>
            n.x + (n._metrics.width / 2 + 40) * n._scale,
        ),
      ) + 40,
    minY =
      Math.min(
        ...nodes.map(
          /* 计算每个可见元素的上边界。 */ (n) => n.y - (n._metrics.height / 2) * n._scale,
        ),
      ) - 70,
    maxY =
      Math.max(
        ...nodes.map(
          /* 计算每个可见元素含附加文字的下边界。 */ (n) =>
            n.y + (n._metrics.height / 2 + 35) * n._scale,
        ),
      ) + 70;
  const w = $('map').clientWidth,
    h = $('map').clientHeight;
  view.k = Math.min(1, w / (maxX - minX), h / (maxY - minY));
  view.x = w / 2 - ((minX + maxX) / 2) * view.k;
  view.y = h / 2 - ((minY + maxY) / 2) * view.k;
  draw();
}

/** 停止连续缩放动画、清空速度并将滑条归中。 */
function stopSliderZoom() {
  sliderActive = false;
  sliderVelocity = 0;
  zoomFrameTime = 0;
  if (zoomFrame !== null) cancelAnimationFrame(zoomFrame);
  zoomFrame = null;
  $('zoomSlider').value = '0';
}
/** 根据动画时间差和滑条速度连续缩放，限制单帧间隔并安排下一帧。 */
function runSliderZoom(time) {
  if (!sliderActive) {
    zoomFrame = null;
    return;
  }
  const dt = zoomFrameTime ? Math.min(time - zoomFrameTime, 50) : 16;
  zoomFrameTime = time;
  if (sliderVelocity) controlZoom(Math.exp(sliderVelocity * dt * 0.0018));
  zoomFrame = requestAnimationFrame(runSliderZoom);
}

/** 处理移动中的悬停、连线预览、框选套索及元素或画布拖动；元素移动按当前显示比例换算。 */
function moveCanvasPointer(e) {
  handleCardHover(e);
  if (tool === 'link' && linkFrom) {
    linkPointer = worldPoint(e);
    $('linkPreview')?.remove();
    drawLinkPreview();
    return;
  }
  if (selectionGesture) {
    const p = worldPoint(e),
      points = selectionGesture.points,
      last = points[points.length - 1];
    if (selectionGesture.kind === 'box') points[1] = p;
    else if (Math.hypot(p.x - last.x, p.y - last.y) * view.k > 3) points.push(p);
    picked = new Set([
      ...selectionGesture.base,
      ...MapTree.enclosed(visible(), points, selectionGesture.kind),
    ]);
    draw();
    return;
  }
  if (!drag) return;
  const dx = e.clientX - drag.startX,
    dy = e.clientY - drag.startY;
  if (drag.node) {
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    if (!drag.moved) return;
    for (const pos of drag.origins) {
      const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === pos.id);
      if (n) {
        if (pos.inline)
          n.inlineOffset = {
            x: pos.x + dx / view.k / pos.parentScale,
            y: pos.y + dy / view.k / pos.parentScale,
          };
        else {
          n.x = pos.x + dx / view.k;
          n.y = pos.y + dy / view.k;
        }
      }
    }
  } else {
    view.x = drag.x + dx;
    view.y = drag.y + dy;
  }
  draw();
}

/** 结束选择或拖动；元素实际移动时记录撤销并保存，无移动时只刷新选择。 */
function endCanvasPointer() {
  if (selectionGesture) {
    selectionGesture = null;
    draw();
    return;
  }
  const action = drag;
  drag = null;
  $('map').classList.remove('dragging');
  if (action?.node) {
    if (action.moved) {
      rememberDrag(action);
      save();
      return;
    }
    draw();
  }
}

/** 取消选择手势并恢复其起始选择；已发生的元素拖动保留位置、记录撤销和保存。 */
function cancelDrag() {
  if (selectionGesture) {
    picked = new Set(selectionGesture.base);
    selectionGesture = null;
    draw();
  }
  if (drag?.node && drag.moved) {
    rememberDrag(drag);
    save();
  }
  drag = null;
  $('map').classList.remove('dragging');
}

/** 创建持续缩放滑条，集中绑定缩放按钮、滑条输入与停止事件。 */
function setupZoomControls() {
  const zoomSlider = document.createElement('input');
  zoomSlider.id = 'zoomSlider';
  zoomSlider.type = 'range';
  zoomSlider.min = '-100';
  zoomSlider.max = '100';
  zoomSlider.step = '1';
  zoomSlider.value = '0';
  zoomSlider.title = '上推持续放大，下推持续缩小，松手停止';
  zoomSlider.setAttribute('aria-label', '连续缩放：上推放大，下推缩小');
  const zoomLevel = document.createElement('span');
  zoomLevel.id = 'zoomLevel';
  const zoomHint = document.createElement('span');
  zoomHint.id = 'zoomHint';
  document.querySelector('.zoom').prepend(zoomLevel);
  $('minus').after(zoomSlider);
  document.querySelector('.zoom').append(zoomHint);
  /** 按固定倍率围绕选中元素或画布中心放大。 */
  $('plus').onclick = () => controlZoom(1.25);
  /** 按固定倍率围绕选中元素或画布中心缩小。 */
  $('minus').onclick = () => controlZoom(0.8);
  $('fit').onclick = fitMapToViewport;
  /** 开始滑条持续缩放，并重置动画时间基准。 */
  zoomSlider.onpointerdown = () => {
    sliderActive = true;
    zoomFrameTime = 0;
  };
  /** 将滑条位置换算为缩放速度；指针操作使用逐帧缩放，键盘调整执行单步后归中。 */
  zoomSlider.oninput = () => {
    sliderVelocity = Number(zoomSlider.value) / 100;
    if (sliderActive && zoomFrame === null) zoomFrame = requestAnimationFrame(runSliderZoom);
    else if (!sliderActive) {
      controlZoom(Math.exp(sliderVelocity * 0.25));
      zoomSlider.value = '0';
    }
  };
  zoomSlider.onchange = stopSliderZoom;
  zoomSlider.onpointercancel = stopSliderZoom;
  zoomSlider.onblur = stopSliderZoom;
  document.addEventListener('pointerup', stopSliderZoom);
  window.addEventListener('blur', stopSliderZoom);
}

/** 集中绑定详情字段编辑、画布滚轮与指针事件，并初始化缩放控件。 */
function setupWorkspaceEvents() {
  for (const k of ['title', 'description', 'type', 'status', 'intent'])
    $(k).addEventListener(
      'input',
      /* 将当前详情字段的输入写回所选元素，再保存、更新导航并重绘。 */ () => {
        const n = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === selected);
        if (!n) return;
        n[k] = $(k).value;
        save();
        if (k === 'description') return;
        navigation();
        draw();
      },
    );
  const map = $('map');
  /** 将滚轮方向转换为以指针位置为中心的画布缩放，并阻止页面滚动。 */
  map.onwheel = (event) => {
    event.preventDefault();
    const bounds = map.getBoundingClientRect();
    zoom(event.deltaY < 0 ? 1.1 : 1 / 1.1, event.clientX - bounds.left, event.clientY - bounds.top);
  };
  /** 将画布空白处的按下事件交给选择与拖动流程。 */
  map.onpointerdown = (event) => startPointer(event);
  map.onpointermove = moveCanvasPointer;
  map.onpointerup = endCanvasPointer;
  map.onpointercancel = cancelDrag;
  map.onlostpointercapture = cancelDrag;
  for (const eventName of ['selectstart', 'dragstart']) {
    map.addEventListener(
      eventName,
      /* 阻止浏览器默认拖拽或文字选择，保留画布手势。 */ (event) => event.preventDefault(),
    );
  }
  window.addEventListener('blur', cancelDrag);
  setupZoomControls();
}
