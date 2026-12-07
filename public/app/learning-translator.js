(() => {
  const {
    element,
    button,
    labelField,
    request,
    createDialog,
    downloadJson,
    readDirectoryFile,
    sourceLink,
  } = window.ZhiyeLearningUI;

  /** 为当前画布找到一个可以与现有板块区分的位置。 */
  function branchPosition(graph, target, branch) {
    const canvas = $('map');
    let x = (canvas.clientWidth / 2 - view.x) / view.k;
    const y = (canvas.clientHeight / 2 - view.y) / view.k;
    const halfWidth = MapTree.nodeMetrics(branch).width / 2;
    for (const node of graph.nodes) {
      if (MapTree.parent(node) !== target) continue;
      x = Math.max(x, node.x + MapTree.nodeMetrics(node).width / 2 + halfWidth + 70);
    }
    return { x, y };
  }

  /** 将预览新增内容作为一个可撤销操作写入地图。 */
  function appendOutline(result, context) {
    if (!data) throw Error('地图正在加载');
    if (data !== context.graph || currentMap !== context.layer) throw Error('地图已切换，请重新打开翻译机。');
    const { backup, outline } = result;
    if (!backup?.nodes?.length || !Array.isArray(backup.edges))
      throw Error('预览中没有可加入的元素');
    const { parentId: anchorId, existing } = context;
    const knownTypes = new Set(data.nodeTypes.map(({ id }) => id));
    const mapNodes = new Set(data.nodes.map(({ id }) => id));
    if (anchorId && [...existing].some((id) => !mapNodes.has(id))) {
      throw Error('所选元素的目录已经变动，请重新打开翻译机。');
    }
    const occupied = new Set(mapNodes);
    for (const { id } of data.edges) occupied.add(id);
    const sourceIds = new Set(backup.nodes.map(({ id }) => id));
    if (sourceIds.size !== backup.nodes.length) throw Error('预览中存在重复的元素标识');

    function freshId() {
      let id = uid();
      while (occupied.has(id) || sourceIds.has(id)) id = uid();
      occupied.add(id);
      return id;
    }

    const branchId = anchorId || freshId();
    const branchTitle = outline.domain || backup.domainOutline?.domain || '领域目录';
    const scope = outline.scope || '';
    const mapped = new Map();
    for (const { id } of backup.nodes) {
      const targetId = existing.has(id) || !occupied.has(id) ? id : freshId();
      mapped.set(id, targetId);
      occupied.add(targetId);
    }
    const nodes = [];
    if (!anchorId) {
      const branch = {
        id: branchId,
        mapId: context.layer,
        title: branchTitle,
        description: scope,
        outlineTitle: branchTitle,
        outlinePosition: scope,
        outlineOrigin: structuredClone(backup.domainOutline || { domain: branchTitle, scope }),
        type: knownTypes.has('knowledge') ? 'knowledge' : '',
        status: '0',
        intent: '',
      };
      nodes.push(Object.assign(branch, branchPosition(data, context.layer, branch)));
    }
    for (const node of backup.nodes) {
      if (existing.has(node.id)) continue;
      const parentId = MapTree.parent(node);
      const newParent = parentId === null ? branchId : mapped.get(parentId);
      if (!newParent) throw Error('目录元素的上级不存在');
      nodes.push({
        ...structuredClone(node),
        id: mapped.get(node.id),
        mapId: newParent,
        type: knownTypes.has(node.type) ? node.type : '',
      });
    }
    const edges = [];
    for (const edge of backup.edges) {
      if (existing.has(edge.from) && existing.has(edge.to)) continue;
      const from = mapped.get(edge.from);
      const to = mapped.get(edge.to);
      if (!from || !to) throw Error('目录连线的端点不存在');
      const id = !edge.id || occupied.has(edge.id) ? freshId() : edge.id;
      occupied.add(id);
      edges.push({ ...structuredClone(edge), id, from, to });
    }
    if (!nodes.length) throw Error('预览中没有可加入的新目录。');

    // 校验与构造完成后一次提交，沿用知野的撤销、选择与保存流程。
    data.nodes = data.nodes.concat(nodes);
    data.edges = data.edges.concat(edges);
    remember({
      added: { nodes: nodes.map(({ id }) => id), edges: edges.map(({ id }) => id) },
      label: '加入目录分支',
      mapId: context.layer,
    });
    cancelCardHover();
    selected = null;
    picked = new Set([branchId]);
    filter = null;
    $('search').value = '';
    $('panel').hidden = true;
    navigation();
    save();
    draw();
    if (!anchorId) $('fit').click();
    const count = nodes.length - (anchorId ? 0 : 1);
    toast(anchorId ? `已向「${branchTitle}」加入 ${count} 个元素` : `已加入「${branchTitle}」，包含 ${count} 个元素`);
  }

  /** 用地图现有元素构造只读范围。保留已存在的节点 ID、排序、层级及可表达的连线。 */
  function selectedMapOutline(graph, root) {
    const children = new Map();
    const byId = new Map();
    for (const node of graph.nodes) {
      byId.set(node.id, node);
      const parent = MapTree.parent(node);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(node);
    }
    const existing = new Set();
    const subtree = [root];
    const nodes = [];
    for (let index = 0; index < subtree.length; index++) {
      const node = subtree[index];
      if (existing.has(node.id)) continue;
      existing.add(node.id);
      const item = {
        id: node.id,
        parentId: node === root ? null : MapTree.parent(node),
        title: typeof node.title === 'string' && node.title.trim() ? node.title.trim() : '未命名元素',
        position: typeof node.description === 'string' ? node.description : (node.outlinePosition || ''),
      };
      if (Number.isFinite(node.x) && Number.isFinite(node.y)) Object.assign(item, { x: node.x, y: node.y });
      nodes.push(item);
      for (const child of children.get(node.id) || []) subtree.push(child);
    }
    const relations = [];
    const seenRelations = new Set();
    for (const edge of graph.edges) {
      const label = typeof edge.label === 'string' ? edge.label.trim() : '';
      if (!label || edge.from === edge.to || !existing.has(edge.from) || !existing.has(edge.to)) continue;
      const key = JSON.stringify([edge.from, edge.to, label]);
      if (seenRelations.has(key)) continue;
      seenRelations.add(key);
      relations.push({ from: edge.from, to: edge.to, label, reason: typeof edge.outlineReason === 'string' ? edge.outlineReason : '' });
    }
    const path = [];
    for (let node = root; node; node = byId.get(MapTree.parent(node))) path.push(node.title);
    const scope = [nodes[0].position, path.length > 1 ? `地图位置：${path.reverse().join(' › ')}` : ''].filter(Boolean).join('\n');
    const origin = root.outlineOrigin;
    const references = Array.isArray(origin?.references) ? origin.references.filter((entry) =>
      typeof entry?.title === 'string' && entry.title.trim()).map(({ title, url, location }) => ({
      title, url: typeof url === 'string' ? url : '', location: typeof location === 'string' ? location : '',
    })) : [];
    const gaps = Array.isArray(origin?.gaps) ? origin.gaps.filter((entry) => typeof entry === 'string' && entry.trim()) : [];
    const outline = { identity: graph.zhiyeLearningMapId || root.id, domain: nodes[0].title, scope, nodes, relations, references, gaps };
    return { existing, result: { outline, report: { nodeCount: nodes.length, relationCount: relations.length } } };
  }

  /** 把新载入的目录挂在选中元素下，保留当前预览的节点与标识。 */
  function mergeParentOutline(base, incoming, parentId) {
    const occupied = new Set([...base.nodes, ...incoming.nodes].map(({ id }) => id));
    const existing = new Set(base.nodes.map(({ id }) => id));
    const mapped = new Map();
    for (const { id } of incoming.nodes) {
      let targetId = id;
      if (existing.has(id)) {
        do { targetId = uid(); } while (occupied.has(targetId));
        occupied.add(targetId);
      }
      mapped.set(id, targetId);
    }
    const children = incoming.nodes.map((node) => ({ ...node, id: mapped.get(node.id), parentId: mapped.get(node.parentId) || parentId }));
    const relations = incoming.relations.map((edge) => ({ ...edge, from: mapped.get(edge.from), to: mapped.get(edge.to) }));
    return { ...base, nodes: [...base.nodes, ...children], relations: [...base.relations, ...relations],
      references: [...base.references, ...incoming.references], gaps: [...new Set([...base.gaps, ...incoming.gaps])] };
  }

  /** 显示领域或选中元素的直接子级。通过父子索引浏览任意层级。 */
  function previewOutline(target, result, outlineIndex, selected, rootId, select) {
    const { outline, report } = result;
    const node = outlineIndex.byId.get(selected);
    const children = outlineIndex.byParent.get(selected) || [];
    const roots = outlineIndex.byParent.get(rootId) || [];
    const meta = [
      `${(report.nodeCount ?? outline.nodes.length) - (rootId ? 1 : 0)} 个元素`,
      `${roots.length}${rootId ? ' 个直接子目录' : ' 个一级板块'}`,
    ];
    meta.push(`${report.relationCount ?? outline.relations.length} 条关系`);
    target.replaceChildren(
      element('h3', outline.domain),
      element('p', meta.join(' · '), 'zhiye-learning-meta'),
    );
    if (node && selected !== rootId) {
      const nav = element('nav', null, 'zhiye-learning-actions zhiye-translator-path');
      nav.setAttribute('aria-label', '预览目录路径');
      nav.append(button('返回上一级', () => select(node.parentId)));
      if (node.parentId !== rootId) nav.append(button(rootId ? '返回所选元素' : '返回领域目录', () => select(rootId)));
      target.append(nav, element('h4', node.title));
      if (node.position) target.append(element('p', node.position));
    } else if (outline.scope) target.append(element('p', outline.scope));

    const list = element('ul', null, 'zhiye-translator-nodes');
    for (const { id, title, position } of children) {
      const row = element('li');
      const open = button(null, () => select(id), 'zhiye-translator-node');
      open.append(element('strong', title));
      if (position) open.append(element('span', position, 'zhiye-learning-meta'));
      row.append(open);
      list.append(row);
    }
    if (children.length) target.append(list);
    else target.append(element('p', '此元素还没有子目录。', 'zhiye-learning-meta'));
    const notes = new Set([...(outline.gaps || []), ...(report.notes || [])]);
    if (outline.references?.length || notes.size) {
      const details = element('details');
      details.append(element('summary', '查阅依据与待确认事项'));
      for (const reference of outline.references || []) {
        details.append(
          element('p', [reference.title, reference.location].filter(Boolean).join(' · ')),
        );
        if (reference.url) details.append(sourceLink(reference.url));
      }
      for (const note of notes) details.append(element('p', note));
      target.append(details);
    }
  }

  /** 左侧提供目录来源，右侧负责预览并按需创建分支。 */
  function buildTranslator(openSettings) {
    const { dialog, status } = createDialog('zhiye-translator', '翻译机');
    const generate = element('section', null, 'zhiye-learning-card');
    const domain = element('input');
    const objective = element('input');
    domain.placeholder = '例如数据库系统';
    const generateTip = element('p', null, 'zhiye-learning-meta');
    const convert = element('section', null, 'zhiye-learning-card');
    const markdown = element('textarea');
    markdown.rows = 8;
    markdown.placeholder = '# 数据库系统\n## 关系模型\n用表和约束表示数据。\n## 查询与优化';
    const preview = element('section', null, 'zhiye-learning-card zhiye-translator-preview');
    const previewTitle = element('h3', '地图预览');
    previewTitle.id = 'zhiye-translator-preview-heading';
    preview.setAttribute('aria-labelledby', previewTitle.id);
    const previewContent = element('div');
    previewContent.tabIndex = -1;
    let current = null;
    let mapContext = null;
    let outlineIndex = null;
    let previewSelection = null;
    let branchObjective = '';
    let configurationReady = false;
    let busy = false;

    function showPreview() {
      if (!current) {
        previewContent.replaceChildren(element('p', '绘制或载入目录后，地图会显示在这里。', 'zhiye-learning-meta'));
        return;
      }
      previewOutline(previewContent, current, outlineIndex, previewSelection, mapContext.parentId, (id) => {
        previewSelection = id;
        showPreview();
        syncActions();
        previewContent.focus();
      });
    }

    function updatePreview(result, resetSelection) {
      current = result;
      if (resetSelection) previewSelection = mapContext.parentId;
      outlineIndex = { byId: new Map(), byParent: new Map() };
      for (const node of result.outline.nodes) {
        outlineIndex.byId.set(node.id, node);
        if (!outlineIndex.byParent.has(node.parentId)) outlineIndex.byParent.set(node.parentId, []);
        outlineIndex.byParent.get(node.parentId).push(node);
      }
      showPreview();
    }

    function bindMapContext() {
      const selectedId = picked.size === 1 ? picked.values().next().value : null;
      const root = selectedId ? data?.nodes.find(({ id }) => id === selectedId) : null;
      const parentId = root?.id ?? null;
      const livePreview = root ? selectedMapOutline(data, root) : null;
      const liveContent = livePreview ? JSON.stringify(livePreview.result.outline) : '';
      const sameAnchor = mapContext?.graph === data && mapContext?.layer === currentMap && mapContext?.parentId === parentId;
      if (sameAnchor && mapContext.liveContent === liveContent) return;
      const resetDraft = sameAnchor && current?.backup;
      mapContext = { graph: data, layer: currentMap, parentId, liveContent,
        existing: new Set(), submitted: false, checkedLegacy: false };
      current = outlineIndex = null;
      previewSelection = parentId;
      branchObjective = '';
      busy = false;
      status.textContent = resetDraft ? '地图目录已变动，右侧已刷新为当前目录。' : '';
      if (livePreview) {
        const { existing, result } = livePreview;
        mapContext.existing = existing;
        updatePreview(result, true);
      } else showPreview();
      syncActions();
    }

    function syncActions() {
      start.disabled = busy || !configurationReady;
      load.disabled = transform.disabled = directoryFile.disabled = busy;
      expand.hidden = previewSelection === null;
      expand.disabled = busy || !configurationReady;
      commitActions.hidden = !current?.backup;
      exportMap.disabled = insert.disabled = busy;
    }

    function applyConfiguration(config) {
      configurationReady = Boolean(config.aiConfigured);
      generateTip.textContent = configurationReady ? '' : '填写 DeepSeek API Key 后即可使用 AI 绘制。';
      configure.hidden = configurationReady;
      syncActions();
    }

    async function recoverLegacyPreview() {
      const owner = mapContext;
      if (owner.checkedLegacy || current || owner.submitted) return;
      owner.checkedLegacy = true;
      let local;
      try {
        local = JSON.parse(localStorage.getItem('zhiye-learning-outline-checkpoint-v1'));
      } catch {
        // 浏览器存储不可用时仍尝试本机保存的目录。
      }
      const stored = await request('outline/checkpoint').catch(() => null);
      const remote = stored?.checkpoint;
      const sameOutline = local?.outline?.identity === remote?.outline?.identity;
      const candidates = sameOutline && remote?.nextIndex >= local?.nextIndex ? [remote, local] : [local, remote];
      for (const saved of candidates) {
        if (mapContext !== owner || current || owner.submitted) return;
        if (!saved?.outline?.nodes?.length || data?.nodes.some(({ outlineOrigin }) => outlineOrigin?.id === saved.outline.identity)) continue;
        try {
          const result = await request('outline/load', { text: JSON.stringify(saved), filename: '目录.json' });
          if (mapContext !== owner || current || owner.submitted) return;
          updatePreview(result, true);
          branchObjective = saved.objective || '';
          status.textContent = `已恢复「${result.outline.domain}」的目录预览。`;
          syncActions();
          return;
        } catch {
          // 无法校验的旧目录不影响绘制、转换或手动载入。
        }
      }
    }

    async function submit(route, payload, workingMessage, successMessage, resetSelection = true) {
      if (busy) return;
      const owner = mapContext;
      owner.submitted = true;
      busy = true;
      status.textContent = workingMessage;
      syncActions();
      try {
        const input = typeof payload === 'function' ? await payload() : payload;
        const received = await request(route, input);
        if (mapContext !== owner) return;
        let result = received;
        if (resetSelection && owner.parentId) {
          const outline = mergeParentOutline(current.outline, result.outline, owner.parentId);
          result = await request('outline/convert', { text: JSON.stringify(outline) });
          if (mapContext !== owner) return;
        }
        updatePreview(result, resetSelection);
        if (resetSelection) branchObjective = input.objective || '';
        status.textContent = successMessage(received);
      } catch (error) {
        if (mapContext === owner) status.textContent = error.message;
      } finally {
        if (mapContext === owner) {
          busy = false;
          syncActions();
        }
      }
    }

    const start = button('AI 绘制目录', () => {
      const name = domain.value.trim();
      if (!name) {
        status.textContent = '请输入领域名称。';
        domain.focus();
        return;
      }
      submit(
        'outline/draw', { domain: name, objective: objective.value.trim() },
        '正在绘制一级目录…', () => '一级目录已绘制。可在右侧选择元素，再生成一层子目录。',
      );
    }, 'primary');
    const directoryFile = element('input');
    directoryFile.type = 'file';
    directoryFile.accept = '.md,.markdown,.txt,.json';
    directoryFile.hidden = true;
    const load = button('载入目录文件', () => directoryFile.click());
    directoryFile.addEventListener('change', () => {
      const file = directoryFile.files?.[0];
      directoryFile.value = '';
      if (!file) return;
      submit('outline/load', async () => ({ text: await readDirectoryFile(file), filename: file.name }),
        `正在载入「${file.name}」…`, (result) => `已载入「${result.outline.domain}」。`);
    });
    const transform = button(
      '转换目录',
      () => {
        const text = markdown.value;
        if (!text.trim()) {
          status.textContent = '请粘贴结构化 Markdown 目录。';
          markdown.focus();
          return;
        }
        submit('outline/convert', { text }, '正在校验目录…', () => '目录已转换，可在右侧预览。');
      },
      'primary',
    );
    const exportMap = button('导出知野 JSON', () =>
      downloadJson(current.backup, '知野领域地图.json'),
    );
    const expand = button('生成子目录', () => {
      const parent = outlineIndex.byId.get(previewSelection);
      submit('outline/expand', { outline: current.outline, parentId: parent.id, objective: objective.value.trim() || branchObjective },
        `正在为「${parent.title}」生成一层子目录…`, () => `已为「${parent.title}」生成一层子目录。`, false);
    });
    const insert = button(
      '创建分支',
      () => {
        try {
          appendOutline(current, mapContext);
          mapContext = null;
          dialog.close();
        } catch (error) {
          status.textContent = error.message;
        }
      },
      'primary',
    );
    const aiActions = element('div', null, 'zhiye-learning-actions');
    const configure = button('API 设置', () => void openSettings(applyConfiguration));
    configure.hidden = true;
    aiActions.append(start, configure);
    generate.append(
      element('h3', '从领域绘制'),
      labelField('领域', domain),
      labelField('学习目标（可选）', objective),
      element(
        'p',
        'AI 绘制会向模型服务发送领域、学习目标和本轮的目录上下文。',
        'zhiye-learning-meta',
      ),
      generateTip,
      aiActions,
    );
    const convertActions = element('div', null, 'zhiye-learning-actions');
    convertActions.append(transform, load, directoryFile);
    convert.append(element('h3', '转换已有目录'), labelField('Markdown 目录', markdown), convertActions);
    const inputs = element('div', null, 'zhiye-translator-inputs');
    inputs.append(generate, convert);
    const expandActions = element('div', null, 'zhiye-learning-actions');
    expandActions.append(expand);
    const commitActions = element('div', null, 'zhiye-learning-actions zhiye-translator-commit');
    commitActions.append(exportMap, insert);
    preview.append(previewTitle, previewContent, expandActions, commitActions);
    const workspace = element('div', null, 'zhiye-translator-workspace');
    workspace.append(inputs, preview);
    dialog.append(workspace);
    showPreview();
    syncActions();
    return async () => {
      if (dialog.open) return;
      bindMapContext();
      dialog.showModal();
      void recoverLegacyPreview();
      try {
        applyConfiguration(await request('config'));
      } catch (error) {
        generateTip.textContent = error.message;
        configure.hidden = false;
      }
      syncActions();
    };
  }

  window.ZhiyeLearningUI.buildTranslator = buildTranslator;
})();
