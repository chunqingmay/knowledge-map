(() => {
  const STATUS_OPTIONS = [
    ['0', '○ 待探索'],
    ['1', '◐ 理解中'],
    ['2', '● 能讲清'],
  ];

  let activePopover = null;
  let cleanupListener = null;
  let hiddenTitleEl = null;
  let lastTitleTap = { id: null, time: 0, x: 0, y: 0 };

  /** 在画布重建 SVG 节点的情况下可靠识别标题双击（380ms 内同节点、位移 < 8px）。 */
  function handleTitlePointerDown(event, nodeId, titleEl, cardGroup, metrics) {
    if (tool !== 'pan' || event.button !== 0) return false;
    const now = Date.now();
    const isDouble =
      lastTitleTap.id === nodeId &&
      now - lastTitleTap.time <= 380 &&
      Math.hypot(event.clientX - lastTitleTap.x, event.clientY - lastTitleTap.y) < 8;
    if (isDouble) {
      lastTitleTap = { id: null, time: 0, x: 0, y: 0 };
      event.preventDefault();
      event.stopPropagation();
      openInlineTitleEditor(nodeId, titleEl, cardGroup, metrics);
      return true;
    }
    lastTitleTap = { id: nodeId, time: now, x: event.clientX, y: event.clientY };
    return false;
  }

  function closeInlineEditor() {
    if (cleanupListener) {
      cleanupListener();
      cleanupListener = null;
    }
    if (activePopover) {
      activePopover.remove();
      activePopover = null;
    }
    if (hiddenTitleEl) {
      hiddenTitleEl.style.visibility = '';
      hiddenTitleEl = null;
    }
  }

  function positionPopover(el, anchorRect, minWidth = 110) {
    document.body.append(el);
    const width = Math.max(minWidth, el.offsetWidth || minWidth);
    const height = el.offsetHeight || 120;
    const left = Math.min(Math.max(8, anchorRect.left), window.innerWidth - width - 8);
    const below = anchorRect.bottom + 6;
    const top = below + height <= window.innerHeight - 8
      ? below
      : Math.max(8, anchorRect.top - height - 6);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function attachDismiss(el) {
    const onPointerDown = (event) => {
      if (!el.contains(event.target)) closeInlineEditor();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeInlineEditor();
      }
    };
    const onWheel = () => closeInlineEditor();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    $('map')?.addEventListener('wheel', onWheel, { passive: true });
    cleanupListener = () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      $('map')?.removeEventListener('wheel', onWheel);
    };
  }

  function findRealNode(nodeId) {
    return data?.nodes?.find((x) => x.id === nodeId) || null;
  }

  /** 双击卡片标题时，直接在原标题位置原地开启无边框可编辑状态；点击旁边退出并取消选择。 */
  function openInlineTitleEditor(nodeId, titleEl, cardGroup, metrics) {
    const target = findRealNode(nodeId);
    if (!target || !cardGroup || !metrics) return;
    closeInlineEditor();

    const fo = document.createElementNS(NS, 'foreignObject');
    const editorWidth = Math.max(80, metrics.width - 32);
    const editorHeight = Math.max(36, metrics.height - (metrics.titleY - (-metrics.height / 2)) + 8);
    fo.setAttribute('x', String(metrics.left));
    fo.setAttribute('y', String(metrics.titleY - 14));
    fo.setAttribute('width', String(editorWidth));
    fo.setAttribute('height', String(editorHeight));
    fo.setAttribute('class', 'inline-title-fo');

    const editor = document.createElement('div');
    editor.className = 'inline-title-inplace';
    editor.contentEditable = 'true';
    editor.textContent = target.title || '';
    editor.setAttribute('role', 'textbox');
    editor.setAttribute('aria-label', '编辑标题');
    fo.append(editor);

    titleEl.style.visibility = 'hidden';
    hiddenTitleEl = titleEl;
    cardGroup.append(fo);
    activePopover = fo;

    let finished = false;
    let composing = false;
    const commit = (clearSelection = false) => {
      if (finished) return;
      finished = true;
      const next = (editor.innerText || editor.textContent || '').replace(/\r\n/g, '\n').trim();
      const prev = target.title || '';
      closeInlineEditor();
      let changed = false;
      if (next && next !== prev) {
        target.title = next;
        remember({
          changes: [{ id: target.id, before: { title: prev }, after: { title: next } }],
          label: '修改标题',
          mapId: currentMap,
        });
        if (selected === target.id && !$('panel').hidden) $('title').value = next;
        save();
        changed = true;
      }
      if (clearSelection) {
        picked.clear();
        draw();
      } else if (changed) {
        draw();
      }
    };
    const cancel = () => {
      if (finished) return;
      finished = true;
      closeInlineEditor();
    };

    const onOutsidePointerDown = (event) => {
      if (editor.contains(event.target)) return;
      commit(true);
    };
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    cleanupListener = () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
    };

    editor.addEventListener('compositionstart', () => { composing = true; });
    editor.addEventListener('compositionend', () => { composing = false; });
    editor.addEventListener('pointerdown', (event) => event.stopPropagation());
    editor.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel();
      } else if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        commit(false);
      }
    });
    editor.addEventListener('paste', (event) => {
      event.preventDefault();
      const plain = event.clipboardData?.getData('text/plain') || '';
      document.execCommand('insertText', false, plain);
    });

    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  /** 单击卡片类型时弹出选项菜单，选择后立即更新并支持撤销。 */
  function openInlineTypeMenu(nodeId, anchorRect) {
    const target = findRealNode(nodeId);
    if (!target) return;
    closeInlineEditor();

    const menu = document.createElement('div');
    menu.className = 'inline-picker-menu';
    menu.setAttribute('role', 'menu');
    const items = [
      ['', '无类型', null],
      ...MapTree.ensureTypes(data).map((t) => [t.id, t.name, t.color || null]),
    ];
    for (const [id, name, color] of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      if ((target.type || '') === id) btn.classList.add('active');
      if (color) {
        const dot = document.createElement('span');
        dot.className = 'inline-picker-dot';
        dot.style.background = color;
        btn.append(dot);
      }
      btn.append(document.createTextNode(name));
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        closeInlineEditor();
        if ((target.type || '') === id) return;
        const changes = MapTree.typeChanges(data, [target.id], id);
        if (changes.length) {
          applyBatch(changes, '类型');
          if (selected === target.id && !$('panel').hidden) $('type').value = id;
        }
      });
      menu.append(btn);
    }

    activePopover = menu;
    positionPopover(menu, anchorRect, 120);
    attachDismiss(menu);
  }

  /** 单击卡片探索情况（掌握程度）时弹出选项菜单，选择后立即更新并支持撤销。 */
  function openInlineStatusMenu(nodeId, anchorRect) {
    const target = findRealNode(nodeId);
    if (!target) return;
    closeInlineEditor();

    const menu = document.createElement('div');
    menu.className = 'inline-picker-menu';
    menu.setAttribute('role', 'menu');
    const currentStatus = String(target.status ?? '0');
    for (const [value, label] of STATUS_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      if (currentStatus === value) btn.classList.add('active');
      btn.textContent = label;
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        closeInlineEditor();
        if (currentStatus === value) return;
        const prev = target.status ?? '0';
        target.status = value;
        remember({
          changes: [{ id: target.id, before: { status: prev }, after: { status: value } }],
          label: '探索情况',
          mapId: currentMap,
        });
        if (selected === target.id && !$('panel').hidden) $('status').value = value;
        save();
        draw();
      });
      menu.append(btn);
    }

    activePopover = menu;
    positionPopover(menu, anchorRect, 120);
    attachDismiss(menu);
  }

  window.CardInline = {
    closeInlineEditor,
    handleTitlePointerDown,
    openInlineTitleEditor,
    openInlineTypeMenu,
    openInlineStatusMenu,
  };
})();
