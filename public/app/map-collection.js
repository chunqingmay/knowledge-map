(() => {
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const thumbnailWidth = 240;
  const thumbnailHeight = 116;
  let current;
  let allMaps = [];
  let switching = false;

  /** 创建只插入纯文本的地图集控件。 */
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  /** 创建地图集按钮，防止表单里的导航按钮触发提交。 */
  function button(text, action, className) {
    const element = node('button', text, className);
    element.type = 'button';
    if (action) element.addEventListener('click', action);
    return element;
  }

  /** 创建通过原生模态机制管理焦点的对话框。 */
  function createDialog(id, title, trigger) {
    const dialog = node('dialog', '', 'map-collection-dialog');
    dialog.id = id;
    const header = node('div', '', 'map-collection-heading');
    const heading = node('h2', title);
    heading.id = `${id}Title`;
    dialog.setAttribute('aria-labelledby', heading.id);
    const close = button('关闭', () => dialog.close());
    header.append(heading, close);
    const status = node('p', '', 'map-collection-status');
    status.setAttribute('role', 'status');
    dialog.append(header, status);
    dialog.addEventListener('cancel', (event) => {
      if (switching) event.preventDefault();
    });
    dialog.addEventListener('close', () => trigger?.focus());
    document.body.append(dialog);
    return { dialog, header, close, status };
  }

  /** 将打开的地图写入地址，让重新载入的页面始终读取正确的地图。 */
  function navigateToMap(target, keepGallery = false, cleanupPending = false, topLevel = false) {
    const url = new URL(window.location.href);
    if (target) url.searchParams.set('map', target.id);
    else url.searchParams.delete('map');
    if (topLevel) url.searchParams.set('top', '1');
    else url.searchParams.delete('top');
    url.searchParams.delete('focusNode');
    if (keepGallery) url.searchParams.set('gallery', '1');
    else url.searchParams.delete('gallery');
    if (cleanupPending) url.searchParams.set('cleanupPending', '1');
    else url.searchParams.delete('cleanupPending');
    if (keepGallery) window.location.replace(url.href);
    else window.location.assign(url.href);
  }

  /** 先保存当前画布，再切换到指定地图，旧页面的异步保存仍指向原地图。 */
  async function enterMap(status, updateControls, route, input) {
    if (switching) return;
    if (current === undefined) {
      status.textContent = '当前地图还在载入，请稍后重试。';
      return;
    }
    switching = true;
    updateControls();
    status.textContent = '正在保存当前地图…';
    try {
      if (current) {
        try {
          await flushPendingChanges();
        } catch (error) {
          // 另一窗口已删除本页地图时，继续切换，后续保存仍受原地图标识约束。
          if (error.code !== 'MAP_NOT_FOUND') throw error;
          viewReady = false;
        }
      }
      const target = await api(route, input);
      if (!target?.id) throw Error('没有收到可以打开的地图。');
      status.textContent = '正在打开地图…';
      navigateToMap(target);
    } catch (error) {
      switching = false;
      updateControls();
      status.textContent = error.message || '切换地图失败，请重试。';
    }
  }

  /** 创建地图名称表单，并在服务端保存空白地图后进入。 */
  function buildCreateDialog(trigger) {
    const { dialog, close, status } = createDialog('mapCollectionCreate', '新建地图', trigger);
    const form = node('form', '', 'map-collection-form');
    const field = node('label', '地图名称');
    const name = node('input');
    name.type = 'text';
    name.name = 'mapName';
    name.placeholder = '未命名地图';
    field.append(name);
    const submit = button('新建', null, 'primary');
    submit.type = 'submit';
    const footer = node('div', '', 'map-collection-form-actions');
    footer.append(submit);
    form.append(field, footer);
    dialog.append(form);

    function updateControls() {
      close.disabled = name.disabled = submit.disabled = switching;
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void enterMap(status, updateControls, 'maps/create', { name: name.value.trim() || '未命名地图' });
    });

    return () => {
      name.value = '';
      status.textContent = '';
      dialog.showModal();
      name.focus();
    };
  }

  /** 生成 SVG 图元，坐标按已验证的缩略图数据设置。 */
  function svgNode(tag, attributes, content) {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (content) element.textContent = content;
    return element;
  }

  /** 等比映射实际画布坐标，使每页的缩略图具有相同的留白和尺寸。 */
  function projectPreview(nodes, labelled) {
    const maxCoordinate = Math.max(1, ...nodes.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]));
    const normalized = nodes.map((entry) => ({ ...entry, x: entry.x / maxCoordinate, y: entry.y / maxCoordinate }));
    const xs = normalized.map(({ x }) => x);
    const ys = normalized.map(({ y }) => y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const xRange = maxX - minX;
    const yRange = maxY - minY;
    const scale = Math.min(
      xRange === 0 ? Infinity : (thumbnailWidth - (labelled ? 76 : 34)) / xRange,
      yRange === 0 ? Infinity : (thumbnailHeight - 34) / yRange,
    );
    const middleX = (minX + maxX) / 2;
    const middleY = (minY + maxY) / 2;
    return normalized.map((entry) => ({
      ...entry,
      x: thumbnailWidth / 2 + (Number.isFinite(scale) ? (entry.x - middleX) * scale : 0),
      y: thumbnailHeight / 2 + (Number.isFinite(scale) ? (entry.y - middleY) * scale : 0),
    }));
  }

  /** 以纯文本和 SVG 节点、连线绘制地图的实际示意。 */
  function renderThumbnail(entry) {
    const thumbnail = node('span', '', 'map-collection-thumbnail');
    thumbnail.setAttribute('aria-hidden', 'true');
    const candidates = entry.preview?.nodes || [];
    const nodes = candidates.filter(({ id, x, y }) => id && Number.isFinite(x) && Number.isFinite(y));
    if (!nodes.length) {
      thumbnail.append(node('span', entry.unavailable ? '预览不可用' : entry.nodeCount ? '暂无预览' : '空白地图'));
      return thumbnail;
    }
    const labelled = nodes.length <= 6;
    const projected = projectPreview(nodes, labelled);
    const points = new Map(projected.map((point) => [point.id, point]));
    const drawing = svgNode('svg', { viewBox: `0 0 ${thumbnailWidth} ${thumbnailHeight}` });
    for (const edge of entry.preview?.edges || []) {
      const from = points.get(edge.from);
      const to = points.get(edge.to);
      if (!from || !to) continue;
      drawing.append(svgNode('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y }));
    }
    for (const { x, y, label } of projected) {
      if (labelled && label) {
        const characters = [...label];
        const visible = characters.length > 7 ? `${characters.slice(0, 6).join('')}…` : label;
        const width = Math.max(30, [...visible].length * 9 + 12);
        drawing.append(svgNode('rect', { x: x - width / 2, y: y - 9, width, height: 18, rx: 5 }));
        drawing.append(svgNode('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, visible));
      } else {
        drawing.append(svgNode('circle', { cx: x, cy: y, r: projected.length > 18 ? 2.5 : 4 }));
      }
    }
    thumbnail.append(drawing);
    return thumbnail;
  }

  /** 生成地图缩略图按钮，使键盘、屏幕阅读器和鼠标共享同一打开入口。 */
  function mapCard(entry, active, pick, askToDelete) {
    const tile = node('div', '', 'map-collection-tile');
    const card = button('', () => pick(entry), 'map-collection-card');
    card.dataset.mapId = entry.id;
    card.dataset.unavailable = String(Boolean(entry.unavailable));
    card.setAttribute('aria-label', `${entry.name}${entry.unavailable ? '，无法读取' : active ? '，当前地图' : ''}`);
    if (active) card.setAttribute('aria-current', 'page');
    if (entry.unavailable) card.disabled = true;
    const footer = node('span', '', 'map-collection-card-caption');
    const label = node('strong', entry.name, 'map-collection-card-name');
    label.title = entry.name;
    footer.append(label);
    if (active) footer.append(node('span', '当前', 'map-collection-card-active'));
    const count = entry.unavailable ? '无法读取' : `${entry.nodeCount} 个元素`;
    card.append(renderThumbnail(entry), footer, node('span', count, 'map-collection-card-count'));
    const remove = button('❌', () => askToDelete(entry), 'map-collection-delete');
    remove.setAttribute('aria-label', `删除${entry.name}`);
    remove.title = `删除${entry.name}`;
    tile.append(card, remove);
    return tile;
  }

  /** 删除确认单独取焦，初始焦点留在「取消」。 */
  function buildDeleteDialog(deleteMap) {
    const { dialog, close, status } = createDialog('mapCollectionDelete', '删除地图');
    const message = node('p', '', 'map-collection-delete-message');
    message.id = 'mapCollectionDeleteMessage';
    dialog.setAttribute('aria-describedby', message.id);
    const confirm = button('确认删除', () => void deleteMap(target), 'map-collection-confirm-delete');
    const actions = node('div', '', 'map-collection-form-actions');
    close.textContent = '取消';
    close.autofocus = true;
    actions.append(close, confirm);
    dialog.insertBefore(message, status);
    dialog.append(actions);
    let target;

    return {
      dialog,
      status,
      ask(entry) {
        target = entry;
        message.textContent = `确定删除「${entry.name}」吗？这张地图的元素和连线将一并删除。`;
        status.textContent = '';
        dialog.showModal();
        close.focus();
      },
      setBusy(busy) {
        close.disabled = confirm.disabled = busy;
      },
    };
  }

  /** 按页展示已有地图，保留切换失败时正在查看的页面。 */
  function buildGallery(trigger, openCreate) {
    const { dialog, header, close, status } = createDialog('mapCollectionGallery', '现有地图', trigger);
    const headerActions = node('div', '', 'map-collection-gallery-actions');
    const create = button('新建地图', openCreate);
    headerActions.append(create, close);
    header.append(headerActions);
    const grid = node('div', '', 'map-collection-grid');
    const deletion = buildDeleteDialog(deleteMap);
    const footer = node('div', '', 'map-collection-pagination');
    const position = node('span', '', 'map-collection-position');
    const previous = button('上一页', () => void loadPage(page - 1));
    const next = button('下一页', () => void loadPage(page + 1));
    footer.append(previous, position, next);
    dialog.append(grid, footer);
    let page = 1;
    let pageCount = 1;
    let loading = false;
    let requestVersion = 0;

    dialog.addEventListener('cancel', (event) => {
      if (current === null || deletion.dialog.open) event.preventDefault();
    });

    function updateControls() {
      close.hidden = current === null;
      close.disabled = create.disabled = switching;
      previous.disabled = switching || loading || page <= 1;
      next.disabled = switching || loading || page >= pageCount;
      for (const card of grid.querySelectorAll('.map-collection-card')) {
        card.disabled = switching || loading || card.dataset.unavailable === 'true';
      }
      for (const remove of grid.querySelectorAll('.map-collection-delete')) {
        remove.disabled = switching || loading;
      }
      deletion.setBusy(switching);
    }

    function pick(entry) {
      if (entry.unavailable || loading || switching) return;
      if (entry.id === current?.id) {
        dialog.close();
        return;
      }
      void enterMap(status, updateControls, 'maps/open', { id: entry.id });
    }

    function askToDelete(entry) {
      if (loading || switching) return;
      deletion.ask(entry);
    }

    async function deleteMap(entry) {
      if (loading || switching || !entry) return;
      switching = true;
      updateControls();
      deletion.status.textContent = '正在删除地图…';
      try {
        const result = await api('maps/delete', { id: entry.id });
        if (entry.id === current?.id) {
          // 目标已从地图集移除，旧页面退出时不再尝试保存它的视图。
          viewReady = false;
          navigateToMap(result.active, true, result.cleanupPending);
          return;
        }
        switching = false;
        deletion.dialog.close();
        await loadPage(page, result.cleanupPending);
      } catch (error) {
        switching = false;
        updateControls();
        deletion.status.textContent = error.message || '删除地图失败，请重试。';
      }
    }

    async function loadPage(requestedPage, cleanupPending = false) {
      const request = ++requestVersion;
      loading = true;
      grid.setAttribute('aria-busy', 'true');
      status.textContent = '正在读取地图…';
      updateControls();
      try {
        const result = await api('maps/list', { page: requestedPage });
        if (request !== requestVersion || !dialog.open) return;
        page = result.page;
        pageCount = result.pageCount;
        const activeId = current?.id || result.activeId;
        const cards = result.maps.map((entry) => mapCard(entry, entry.id === activeId, pick, askToDelete));
        grid.replaceChildren(...cards);
        position.textContent = `${page} / ${pageCount}`;
        position.setAttribute('aria-label', `第 ${page} 页，共 ${pageCount} 页`);
        footer.hidden = pageCount <= 1;
        const empty = cards.length ? '' : '暂无地图。点击「新建地图」开始。';
        const cleanup = cleanupPending ? '地图已移出地图集，文件清理将在下次启动时重试。' : '';
        status.textContent = [empty, cleanup].filter(Boolean).join(' ');
      } catch (error) {
        if (request === requestVersion && dialog.open) status.textContent = error.message || '读取地图失败。';
      } finally {
        if (request === requestVersion) {
          loading = false;
          grid.setAttribute('aria-busy', 'false');
          updateControls();
        }
      }
    }

    return (cleanupPending = false) => {
      if (dialog.open) return;
      footer.hidden = true;
      grid.replaceChildren();
      dialog.showModal();
      void loadPage(1, cleanupPending);
    };
  }

  window.setMapCollectionContext = (entry) => { current = entry; };
  window.getMapCollectionId = () => current?.id || null;
  window.getMapCollectionName = () => current?.name || 'knowledge';
  window.getMapCollectionMaps = () => allMaps.slice();
  window.getLinkedMapName = (id) => {
    if (!id || id === current?.id) return null;
    const found = allMaps.find((entry) => entry.id === id);
    return found ? found.name : null;
  };
  window.refreshMapCollectionDirectory = async () => {
    try {
      const result = await api('maps/all');
      if (Array.isArray(result?.maps)) {
        allMaps = result.maps;
        if (typeof draw === 'function' && typeof data !== 'undefined' && data) draw();
      }
    } catch {
      /* 目录暂不可用时不影响当前画布。 */
    }
    return allMaps;
  };
  window.openLinkedMap = async (mapId, { topLevel = false } = {}) => {
    if (!mapId || switching) return;
    switching = true;
    try {
      if (typeof flushPendingChanges === 'function') await flushPendingChanges();
      const target = await api('maps/open', { id: mapId });
      navigateToMap(target, false, false, topLevel);
    } catch (error) {
      switching = false;
      if (typeof toast === 'function') toast(error.message || '无法跳转到目标地图');
    }
  };
  window.refreshMapBacklinks = async () => {
    const host = document.getElementById('mapBacklinks');
    if (!host || !current?.id) return;
    try {
      const result = await api('maps/backlinks?map=' + encodeURIComponent(current.id));
      const links = Array.isArray(result?.backlinks) ? result.backlinks : [];
      const summary = host.querySelector('summary');
      const items = host.querySelector('.menu-content');
      if (!links.length) {
        host.hidden = true;
        host.open = false;
        items.replaceChildren();
        return;
      }
      summary.textContent = `被引用 (${links.length})`;
      items.replaceChildren(
        ...links.map((item) =>
          button(`${item.mapName} › ${item.nodeTitle}`, () => {
            host.open = false;
            void window.openLinkedMap(item.mapId, { topLevel: true });
          }),
        ),
      );
      host.hidden = false;
    } catch {
      host.hidden = true;
    }
  };

  /** 将地图集菜单放在新建元素旁，并保持原生披露控件的键盘操作。 */
  window.setupMapCollectionEvents = function setupMapCollectionEvents() {
    const menu = node('details', '', 'canvas-menu map-collection-menu');
    menu.id = 'mapCollection';
    const trigger = node('summary', '地图集');
    const openCreate = buildCreateDialog(trigger);
    const openGallery = buildGallery(trigger, openCreate);
    window.showMapCollectionGallery = openGallery;
    const items = node('div', '', 'menu-content');
    const create = button('新建地图', () => {
      menu.open = false;
      openCreate();
    });
    const existing = button('现有地图', () => {
      menu.open = false;
      openGallery();
    });
    items.append(create, existing);
    menu.append(trigger, items);
    const backlinks = node('details', '', 'canvas-menu map-backlinks-menu');
    backlinks.id = 'mapBacklinks';
    backlinks.hidden = true;
    backlinks.append(node('summary', '被引用'), node('div', '', 'menu-content'));
    document.getElementById('new').after(menu, backlinks);
    document.addEventListener('pointerdown', (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
      if (backlinks.open && !backlinks.contains(event.target)) backlinks.open = false;
    });
    menu.addEventListener('keydown', (event) => {
      if (menu.open && event.key === 'Escape') {
        menu.open = false;
        event.stopPropagation();
        trigger.focus();
      }
    });
    backlinks.addEventListener('keydown', (event) => {
      if (backlinks.open && event.key === 'Escape') {
        backlinks.open = false;
        event.stopPropagation();
        backlinks.querySelector('summary')?.focus();
      }
    });
  };
})();
