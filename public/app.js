// 应用入口：组装界面、统一注册页面操作，然后读取地图。
/** 集中绑定页面按钮、搜索、导入文件和全局快捷键；仅在应用启动时调用一次。 */
function setupApplicationEvents() {
  const actions = {
    /** 创建默认元素后关闭详情，保留画布上的新元素选择。 */
    new: () => {
      addNode('元素');
      cancelCardHover();
      panel(null);
    },
    folder: openFolderDialog,
    export: exportBackup,
    /** 打开备份文件选择框。 */
    import: () => $('importFile').click(),
    help: showHelp,
    /** 读取当前目标和关系文字，校验端点后打开连线编辑弹窗。 */
    connect: () => {
      const target = $('target').value;
      if (!selected || !target) return toast('请选择要连接的元素');
      editConnection(selected, target, null, $('relation').value.trim());
    },
    /** 取消待打开详情并关闭当前面板。 */
    close: () => {
      cancelCardHover();
      panel(null);
    },
    /** 请求删除当前详情元素，由确认流程决定是否执行。 */
    delete: () => requestDelete([selected]),
    /** 切换地图深浅主题，更新界面并保存设置。 */
    mode: () => {
      data.dark = !data.dark;
      appearance();
      save();
    },
  };
  for (const [id, action] of Object.entries(actions)) $(id).onclick = action;
  $('search').oninput = draw;
  $('importFile').onchange = importBackup;
  document.addEventListener('keydown', handleApplicationKeydown);
  setupLearningEvents();
  setupMapCollectionEvents();
  setupMapOrganizeEvents();
  setupMapColorEvents();
  setupHeaderHoverMenus();
}

/** 为顶部所有多层级下拉菜单统一开启悬停展开、互斥切换与移出收起，同时保留键盘与点击兼容。 */
function setupHeaderHoverMenus() {
  const menus = [...document.querySelectorAll('.header-actions details.canvas-menu')];
  const closeTimers = new WeakMap();

  const cancelClose = (menu) => {
    const timer = closeTimers.get(menu);
    if (timer) {
      clearTimeout(timer);
      closeTimers.delete(menu);
    }
  };

  for (const menu of menus) {
    let openedByHover = false;
    const summary = menu.querySelector('summary');

    menu.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      cancelClose(menu);
      for (const other of menus) {
        if (other !== menu) {
          cancelClose(other);
          other.open = false;
        }
      }
      if (!menu.open) {
        menu.open = true;
        openedByHover = true;
      }
    });

    menu.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'touch') return;
      cancelClose(menu);
      closeTimers.set(
        menu,
        setTimeout(() => {
          menu.open = false;
          openedByHover = false;
          closeTimers.delete(menu);
        }, 120),
      );
    });

    if (summary) {
      summary.addEventListener('click', (event) => {
        // 悬停已经展开菜单时，直接点击标题不再把它反向关闭。
        if (openedByHover && menu.open && event.detail > 0) {
          event.preventDefault();
          openedByHover = false;
        }
      });
    }

    menu.addEventListener('click', (event) => {
      if (event.target.closest('.menu-content button')) {
        cancelClose(menu);
        menu.open = false;
        openedByHover = false;
      }
    });
  }
}

/** 处理画布的取消、删除、撤销和全选快捷键；输入框、弹窗及中文组词期间保持原有文字操作。 */
function handleApplicationKeydown(e) {
  if (e.isComposing || e.keyCode === 229 || composingInDetails) return;
  if (
    e.target.closest('input,textarea,select,[contenteditable="true"]') ||
    document.querySelector('dialog[open]')
  )
    return;
  if (e.key === 'Escape') {
    cancelDrag();
    picked.clear();
    selected = null;
    $('panel').hidden = true;
    setTool('pan');
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (picked.size) {
      e.preventDefault();
      requestDelete([...picked]);
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undoDeletion();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    picked = new Set(visible().map(/* 返回当前项的标识。 */ (n) => n.id));
    selected = null;
    $('panel').hidden = true;
    draw();
  }
}

/** 将当前地图序列化为 JSON 并触发备份下载，随后释放临时下载地址。 */
function exportBackup() {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = '知野备份-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(
    /* 下载触发后释放临时对象地址，避免占用浏览器资源。 */ () => URL.revokeObjectURL(url),
    1000,
  );
}

/** 读取文件选择事件中的备份，校验并经用户确认后替换地图；清空旧撤销记录、恢复视图并保存，失败时显示原因。 */
async function importBackup(event) {
  try {
    const file = event.target.files[0];
    if (!file) return;
    const importedGraph = JSON.parse(await file.text());
    if (
      !Array.isArray(importedGraph.nodes) ||
      !Array.isArray(importedGraph.edges) ||
      !Array.isArray(importedGraph.themes) ||
      importedGraph.nodes.some(
        /* 检测备份元素是否缺少合法标识、内容或有限坐标。 */ (n) =>
          typeof n.id !== 'string' ||
          typeof n.title !== 'string' ||
          !Number.isFinite(n.x) ||
          !Number.isFinite(n.y),
      ) ||
      importedGraph.themes.some(
        /* 检测旧主题记录的名称和颜色格式是否无效。 */ (t) =>
          typeof t.name !== 'string' || !/^#[0-9a-f]{6}$/i.test(t.color),
      )
    )
      throw Error('备份格式不正确');
    if (!confirm('用备份替换当前地图？建议先导出当前内容。')) return;
    MapTree.validate(importedGraph.nodes);
    undoStack.length = 0;
    picked.clear();
    data = importedGraph;
    ensureLearningMapIdentity(data);
    MapTree.mergeContent(data.nodes);
    MapTree.retireThemes(data);
    expandedNodes.clear();
    MapTree.ensureTypes(data);
    for (const n of data.nodes) {
      if (n.type === 'map') n.type = 'idea';
    }
    currentMap = null;
    mapViews.clear();
    filter = null;
    viewSignature = '';
    try {
      localStorage.removeItem(viewStorageKey);
    } catch {}
    const restoredImport = restoreSavedView(false);
    panel(null);
    appearance();
    navigation();
    save();
    draw();
    if (!restoredImport) $('fit').click();
    toast('已导入；外部文件夹请通过选择器重新授权');
  } catch (error) {
    toast(error.message);
  } finally {
    event.target.value = '';
  }
}

/** 显示画布、展开、文件关联及备份操作的使用提示。 */
function showHelp() {
  alert(
    '拖动空白：移动地图\n滚轮：仅缩放当前画布；点击元素旁的加减按钮展开或收缩\n右侧滑条：调整画布比例\n展开时其他元素保持原大小，内部元素缩小显示\n点击卡片右下角「详细」打开详情；双击卡片标题或单击类型/探索情况可直接修改\n单击卡片：选择；拖动卡片：调整位置\n全景按钮：适配当前地图\n本地资料：选择文件夹后浏览，点击文件用系统默认软件打开\n请定期导出备份。',
  );
}

/** 返回首次使用时的示例地图，每次调用创建独立对象，不读取或覆盖磁盘地图。 */
function createInitialData() {
  return {
    themes: [],
    nodes: [
      {
        id: 'q1',
        title: '怎样才算真正理解？',
        type: 'question',
        colorOverride: colors[0],
        x: 300,
        y: 220,
        status: '1',
        note: '试着用自己的话解释，再找到一个具体例子。',
      },
      {
        id: 'k1',
        title: '能解释，也能举例',
        type: 'knowledge',
        colorOverride: colors[0],
        x: 200,
        y: 400,
        status: '2',
      },
      {
        id: 'i1',
        title: '留意解释时卡住的地方',
        type: 'idea',
        colorOverride: colors[0],
        x: 480,
        y: 390,
        status: '0',
        intent: '准备研究',
      },
      {
        id: 'q2',
        title: '什么值得写下来？',
        type: 'question',
        colorOverride: colors[1],
        x: 850,
        y: 230,
        status: '0',
      },
      {
        id: 'i2',
        title: '从知识空白中找到选题',
        type: 'idea',
        colorOverride: colors[1],
        x: 820,
        y: 440,
        status: '1',
        intent: '准备写',
      },
      {
        id: 'i3',
        title: '记录今天的一个意外发现',
        type: 'idea',
        colorOverride: colors[2],
        x: 1230,
        y: 330,
        status: '0',
      },
    ],
    edges: [
      { id: 'e1', from: 'k1', to: 'q1', label: '帮助判断' },
      { id: 'e2', from: 'q1', to: 'i1', label: '引出方法' },
      { id: 'e3', from: 'i1', to: 'i2', label: '提供线索' },
      { id: 'e4', from: 'i2', to: 'q2', label: '回答' },
      { id: 'e5', from: 'i3', to: 'q2', label: '提供素材' },
    ],
  };
}

/** 依次组装控件、注册交互、读取地图并兼容旧数据；恢复视图后首次绘制，加载失败时显示提示。 */
async function init() {
  setupToolbars();
  setupWorkspaceEvents();
  setupCardHover();
  setupClipboard();
  setupViewPersistence();
  setupApplicationEvents();

  try {
    const locationUrl = new URL(location.href);
    const requestedMap = locationUrl.searchParams.get('map');
    let entry;
    try {
      entry = await api(requestedMap ? 'maps/current?map=' + encodeURIComponent(requestedMap) : 'maps/current');
    } catch (error) {
      if (!requestedMap || error.code !== 'MAP_NOT_FOUND') throw error;
      entry = await api('maps/current');
      if (entry) locationUrl.searchParams.set('map', entry.id);
      else locationUrl.searchParams.delete('map');
    }
    const showGallery = locationUrl.searchParams.has('gallery');
    const cleanupPending = locationUrl.searchParams.has('cleanupPending');
    const returnTop = locationUrl.searchParams.has('top');
    locationUrl.searchParams.delete('gallery');
    locationUrl.searchParams.delete('cleanupPending');
    locationUrl.searchParams.delete('top');
    locationUrl.searchParams.delete('focusNode');
    if (locationUrl.href !== location.href) history.replaceState(null, '', locationUrl);
    setMapCollectionContext(entry);
    if (!entry) {
      showMapCollectionGallery(cleanupPending);
      return;
    }
    viewStorageKey += ':' + entry.id;
    data = await api('data');
    if (!data) data = createInitialData();
    const assignedLearningMapIdentity = ensureLearningMapIdentity(data);
    const mergedContent = MapTree.mergeContent(data.nodes),
      removedThemes = MapTree.retireThemes(data);
    MapTree.ensureTypes(data);
    MapTree.validate(data.nodes);
    for (const n of data.nodes) {
      if (n.type === 'map') n.type = 'idea';
    }
    const restored = restoreSavedView();
    appearance();
    document.querySelector('.map-top span:last-child').textContent =
      '点击元素旁的 ＋ / − 展开与收缩';
    navigation();
    draw();
    if (returnTop && currentMap !== null) {
      enterMap(null);
      $('fit').click();
    } else if (!restored) {
      $('fit').click();
    }
    viewReady = true;
    rememberView();
    if (mergedContent || removedThemes || assignedLearningMapIdentity) save();
    void refreshMapCollectionDirectory();
    void refreshMapBacklinks();
    if (showGallery) showMapCollectionGallery(cleanupPending);
  } catch (e) {
    toast('加载失败：' + e.message);
  }
}
init();
