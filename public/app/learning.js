(() => {
  const disciplines = {
    humanities: {
      qualifiers: [
        ['author', '作者'],
        ['work', '作品'],
        ['period', '时期'],
        ['region', '地域'],
        ['translation', '译本'],
        ['originalTerm', '原文术语'],
      ],
    },
    programming: {
      qualifiers: [
        ['language', '语言'],
        ['library', '库'],
        ['project', '项目'],
        ['version', '目标版本'],
        ['authoritativeDomain', '官方文档域名'],
      ],
    },
  };
  const candidateStatuses = {
    selected: '已选用',
    eligible: '已核对',
    unavailable: '正文不可访问',
    unverified: '待核对',
    'wrong-version': '版本不符',
  };
  const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
  const automaticGuides = new WeakMap();

  /** 为旧地图补充独立身份，供学习记录绑定与备份回读。 */
  window.ensureLearningMapIdentity = function ensureLearningMapIdentity(graph) {
    if (typeof graph.zhiyeLearningMapId === 'string' && uuidPattern.test(graph.zhiyeLearningMapId))
      return false;
    const generatedId = graph.domainOutline?.id;
    graph.zhiyeLearningMapId =
      typeof generatedId === 'string' && uuidPattern.test(generatedId) ? generatedId : uid();
    return true;
  };

  /** 创建只写入文本的控件，教材内容和模型输出均按普通文本呈现。 */
  function element(tag, content, className) {
    const item = document.createElement(tag);
    if (content !== undefined && content !== null) item.textContent = String(content);
    if (className) item.className = className;
    return item;
  }

  /** 创建操作按钮，表单提交由调用方显式指定。 */
  function button(label, action, className) {
    const item = element('button', label, className);
    item.type = 'button';
    if (action) item.addEventListener('click', action);
    return item;
  }

  /** 将文字标签和输入控件关联，兼容键盘及读屏操作。 */
  function labelField(label, input) {
    const field = element('label');
    field.append(element('span', label), input);
    return field;
  }

  /** 创建选项列表，值用于服务端问题类型和检索规则。 */
  function setOptions(select, items) {
    select.replaceChildren();
    for (const [value, label] of items) {
      const option = element('option', label);
      option.value = value;
      select.append(option);
    }
  }

  /** 使用知野已有的本地会话接口，网络服务凭据留在服务端。 */
  function request(route, input = {}) {
    return api(`learning/${route}`, input);
  }

  /** 创建共用的无障碍弹窗外壳和可被读屏感知的状态栏。 */
  function createDialog(id, title) {
    const dialog = element('dialog', null, 'zhiye-learning-dialog');
    dialog.id = id;
    const heading = element('h2', title);
    heading.id = `${id}-heading`;
    dialog.setAttribute('aria-labelledby', heading.id);
    const close = button('关闭', () => dialog.close());
    const top = element('div', null, 'zhiye-learning-heading');
    top.append(heading, close);
    const status = element('p', null, 'zhiye-learning-status');
    status.setAttribute('role', 'status');
    dialog.append(top, status);
    document.body.append(dialog);
    return { dialog, status, close };
  }

  /** 将当前转换结果下载为本地 JSON，走知野既有的备份下载权限。 */
  function downloadJson(value, name) {
    const source = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2)], {
        type: 'application/json',
      }),
    );
    const link = element('a');
    link.href = source;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(source), 1000);
  }

  async function readDirectoryFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('无法识别文件编码，请另存为 UTF-8 后重新载入。');
      }
    }
  }

  /** 在桌面窗口内保留出处，使用者可以复制到浏览器。 */
  function sourceLink(url) {
    const line = element('div', null, 'zhiye-learning-source');
    const text = element('span', url);
    const copy = button('复制链接', async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = '已复制';
      } catch {
        copy.textContent = '请选中文字复制';
      }
    });
    line.append(text, copy);
    return line;
  }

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

  /** 打开 DeepSeek 设置。现有密钥始终只以配置状态显示。 */
  function buildApiSettings() {
    const { dialog, status, close } = createDialog('zhiye-api-settings', 'API 设置');
    const form = element('form', null, 'zhiye-learning-card');
    const service = element('p', null, 'zhiye-learning-service');
    const keyState = element('p', null, 'zhiye-learning-meta');
    const model = element('input');
    model.autocomplete = 'off';
    model.spellcheck = false;
    model.required = true;
    const key = element('input');
    key.type = 'password';
    key.autocomplete = 'new-password';
    key.spellcheck = false;
    const save = button('保存设置', null, 'primary');
    save.type = 'submit';
    const clear = button('清除密钥', () => { confirmation.hidden = false; });
    const revoke = button('确认清除', () => void saveSettings({ clearKey: true }, 'API 密钥已清除。'));
    const cancel = button('取消', () => { confirmation.hidden = true; });
    const clearActions = element('div', null, 'zhiye-learning-actions');
    clearActions.append(cancel, revoke);
    const confirmation = element('div', null, 'zhiye-learning-card');
    confirmation.append(element('p', '清除当前保存的 API 密钥？'), clearActions);
    confirmation.hidden = true;
    const actions = element('div', null, 'zhiye-learning-actions');
    actions.append(save, clear);
    form.append(service, labelField('模型', model), labelField('API Key', key), keyState, actions, confirmation);
    dialog.append(form);

    let configuration = null;
    let busy = false;
    let recipient;
    let openSequence = 0;

    function updateControls() {
      const ready = Boolean(configuration);
      model.disabled = key.disabled = save.disabled = !ready || busy;
      close.disabled = revoke.disabled = cancel.disabled = busy;
      clear.disabled = busy;
      clear.hidden = !['desktop', 'session'].includes(configuration?.keyPersistence);
    }

    function showConfiguration(config) {
      configuration = config;
      service.textContent = [config.provider || 'DeepSeek', config.baseUrl || 'https://api.deepseek.com'].join(' · ');
      model.value = config.model || 'deepseek-flash';
      key.placeholder = config.aiConfigured ? '留空会保留现有密钥' : '粘贴 DeepSeek API Key';
      const persistence = {
        desktop: '密钥已保存在本机。',
        session: '密钥仅保存在本次运行中。',
        environment: '正在使用环境变量提供的密钥。',
      };
      keyState.textContent = persistence[config.keyPersistence] || (config.aiConfigured ? '密钥已配置。' : '请输入 DeepSeek API Key。');
    }

    async function saveSettings(payload, message) {
      if (busy || !configuration) return;
      busy = true;
      key.value = '';
      status.textContent = '正在保存设置…';
      updateControls();
      try {
        const config = await request('settings/save', payload);
        showConfiguration(config);
        confirmation.hidden = true;
        status.textContent = message;
        recipient?.(config);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = false;
        updateControls();
      }
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const apiKey = key.value.trim();
      const payload = { model: model.value.trim() };
      if (apiKey) payload.apiKey = apiKey;
      if (!configuration?.aiConfigured && !apiKey) {
        status.textContent = '请输入 DeepSeek API Key。';
        key.focus();
        return;
      }
      void saveSettings(payload, 'API 设置已保存。');
    });
    dialog.addEventListener('cancel', (event) => {
      if (busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      key.value = '';
      recipient = undefined;
    });

    return async (onSaved) => {
      if (dialog.open) return;
      const opening = ++openSequence;
      recipient = onSaved;
      configuration = null;
      key.value = '';
      confirmation.hidden = true;
      status.textContent = '正在读取设置…';
      updateControls();
      dialog.showModal();
      try {
        const config = await request('config');
        if (dialog.open && opening === openSequence) {
          showConfiguration(config);
          status.textContent = '';
        }
      } catch (error) {
        if (dialog.open && opening === openSequence) status.textContent = error.message;
      } finally {
        if (dialog.open && opening === openSequence) updateControls();
      }
    };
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

  /** 将有地位、出处和引用证据的教材写入对应阅读区。 */
  function renderMaterial(label, material) {
    const block = element('section', null, 'zhiye-learning-material');
    block.append(element('h4', label));
    if (!material) {
      block.append(element('p', label === '主读' ? '暂无符合要求的正文。' : '本轮暂无补读。'));
      return block;
    }
    block.append(element('strong', material.title));
    const metadata = [material.location, material.version, material.translation].filter(Boolean);
    if (metadata.length) block.append(element('p', metadata.join(' · '), 'zhiye-learning-meta'));
    if (material.url) block.append(sourceLink(material.url));
    if (material.reason) block.append(element('p', material.reason));
    if (material.quote) block.append(element('blockquote', material.quote));
    if (material.interpretation) block.append(element('p', material.interpretation));
    for (const position of material.positions || []) {
      block.append(element('p', [position.stance, position.location].filter(Boolean).join(' · ')));
      if (position.quote) block.append(element('blockquote', position.quote));
      if (position.url && position.url !== material.url) block.append(sourceLink(position.url));
    }
    return block;
  }

  /** 将正文和来源排成教材。生成受阻时保留材料核对的细节。 */
  function renderStudy(target, result) {
    if (result.textbook) {
      const book = element('article', null, 'zhiye-learning-book');
      const actions = element('div', null, 'zhiye-learning-actions');
      const message = element('p', null, 'zhiye-learning-meta');
      message.setAttribute('role', 'status');
      const download = button('导出 HTML 教材', async () => {
        message.textContent = '';
        try {
          await window.downloadTextbook(result.textbook);
        } catch (error) {
          message.textContent = error.message;
        }
      });
      actions.append(download, message);
      if (Array.isArray(result.pending) && result.pending.length) {
        const notes = element('details');
        notes.append(element('summary', '材料核对说明'));
        for (const note of result.pending) notes.append(element('p', note));
        actions.append(notes);
      }
      window.renderTextbook(book, result.textbook);
      target.replaceChildren(book, actions);
      return;
    }

    target.replaceChildren(element('h3', '暂未生成自学指南'));
    const reason = element('section', null, 'zhiye-learning-material');
    reason.append(element('h4', '选中理由'), element('p', result.reason || '暂无。'));
    const pending = element('section', null, 'zhiye-learning-material');
    pending.append(element('h4', '待确认事项'));
    for (const item of result.pending?.length ? result.pending : ['请核对本轮问题和可访问的来源后重试。']) {
      pending.append(element('p', item));
    }
    target.append(
      renderMaterial('主读', result.main),
      reason,
      renderMaterial('补读', result.supplement),
      pending,
    );
    if (result.candidates?.length) {
      const candidates = element('details');
      candidates.append(element('summary', '检索候选与核对状态'));
      for (const item of result.candidates) {
        candidates.append(
          element(
            'p',
            `${item.title || item.url} · ${candidateStatuses[item.status] || item.status || '待核对'}`,
          ),
        );
        if (item.url) candidates.append(sourceLink(item.url));
      }
      target.append(candidates);
    }
  }

  /** 显示节点历史，使用实际保存状态标记尚待关联的记录。 */
  function renderRecords(target, records) {
    target.replaceChildren();
    if (!records.length) {
      target.append(element('p', '这个元素暂无学习记录。'));
      return;
    }
    for (const record of records) {
      const row = element('article', null, 'zhiye-learning-material');
      const stamp = record.recordedAt ? new Date(record.recordedAt).toLocaleString() : '';
      row.append(element('h4', record.question || '学习记录'));
      if (stamp || record.association === 'pending') {
        row.append(
          element(
            'p',
            [stamp, record.association === 'pending' ? '待关联' : ''].filter(Boolean).join(' · '),
            'zhiye-learning-meta',
          ),
        );
      }
      if (record.exercise) row.append(element('p', record.exercise));
      if (record.answer) row.append(element('p', record.answer));
      if (record.reflection) row.append(element('p', record.reflection));
      if (record.review) row.append(element('p', record.review));
      target.append(row);
    }
  }

  function savedTextbooks(node) {
    if (!Array.isArray(node?.learningTextbooks)) return [];
    return node.learningTextbooks.filter((entry) => {
      const book = entry?.result?.textbook;
      return typeof entry?.id === 'string' && Array.isArray(book?.sections) &&
        book.sections.every((section) => Array.isArray(section?.blocks) && section.blocks.every((block) => block && typeof block.kind === 'string')) &&
        Array.isArray(book.sources) && book.sources.every((source) => source && typeof source.url === 'string');
    });
  }

  /** 只传入当前节点、父级路径、直接子节点及相连节点，排除无关卡片和本地文件路径。 */
  function snapshotForNode(graph, nodeId) {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const included = new Set();
    for (let id = nodeId; id && !included.has(id); id = byId.get(id)?.mapId) {
      if (!byId.has(id)) break;
      included.add(id);
    }
    for (const node of graph.nodes) {
      if (node.mapId === nodeId) included.add(node.id);
    }
    const edges = [];
    for (const { from, to, label } of graph.edges) {
      if (from !== nodeId && to !== nodeId) continue;
      const peer = from === nodeId ? to : from;
      if (!byId.has(peer)) continue;
      included.add(peer);
      edges.push({ from, to, label });
    }
    const nodes = [];
    for (const id of included) {
      const { mapId, title, description, outlinePosition } = byId.get(id);
      nodes.push(
        id === nodeId
          ? { id, mapId, title, description: typeof description === 'string' ? description : outlinePosition }
          : { id, mapId, title: title.split(/\r?\n/, 1)[0] },
      );
    }
    return { zhiyeLearningMapId: graph.zhiyeLearningMapId, nodes, edges };
  }

  /** 打开当前元素的学习流程，期间固定所选地图对象与节点 ID。 */
  function openStudy(nodeId, openSettings) {
    if (!data?.nodes.some(({ id }) => id === nodeId)) {
      toast('请先选中一个元素。');
      return;
    }
    const activeGraph = data;
    const currentNode = () => data === activeGraph ? data.nodes.find(({ id }) => id === nodeId) : null;
    const stillActive = () => Boolean(currentNode());
    const { dialog, status } = createDialog('zhiye-study', '学习此元素');
    const context = element('p', '正在读取元素位置…', 'zhiye-learning-context');
    const advanced = element('details', null, 'zhiye-learning-card zhiye-learning-journal');
    const controls = element('form');
    advanced.append(element('summary', '调整生成范围'), controls);
    const discipline = element('select');
    setOptions(discipline, [
      ['auto', '自动判断'], ['humanities', '人文'], ['programming', '编程'],
    ]);
    const scope = element('input');
    scope.placeholder = '例如聚焦预处理中的数据泄漏';
    const qualifiersBody = element('div', null, 'zhiye-learning-fields');
    const submit = button('重新生成指南', null, 'primary');
    submit.type = 'submit';
    submit.disabled = true;
    const quickActions = element('div', null, 'zhiye-learning-actions');
    const configure = button('API 设置', () => void openSettings(applyConfiguration));
    let retryAutomatic = true;
    const retry = button('重试生成', () => void generateGuide(retryAutomatic));
    const configureForNewGuide = button('设置 DeepSeek API Key', () => void openSettings(applyConfiguration));
    configure.hidden = true;
    configureForNewGuide.hidden = true;
    retry.hidden = true;
    quickActions.append(configure, retry);
    controls.append(
      labelField('学习范围（可选）', scope),
      labelField('学科', discipline),
      qualifiersBody,
      submit,
      configureForNewGuide,
    );
    const output = element('section', null, 'zhiye-learning-card zhiye-learning-preview');
    output.hidden = true;
    const library = element('details', null, 'zhiye-learning-card zhiye-learning-journal');
    const versions = element('select');
    const retrySave = button('重试保存教材', () => void persistTextbooks());
    retrySave.hidden = true;
    status.after(retrySave);
    library.append(element('summary', '已保存的教材'), labelField('教材版本', versions));
    library.hidden = true;
    const exercise = element('form', null, 'zhiye-learning-card');
    const answer = element('textarea');
    answer.required = true;
    answer.rows = 4;
    const reflection = element('textarea');
    reflection.rows = 3;
    const record = button('保存学习记录', null, 'primary');
    record.type = 'submit';
    const exercisePrompt = element('p');
    exercise.append(
      element('h4', '独立练习'),
      exercisePrompt,
      labelField('我的答案', answer),
      labelField('反思或地图修订建议（可选）', reflection),
      element('p', '保存时会将答案提交给模型获取反馈。反思保存在本机。', 'zhiye-learning-meta'),
      record,
    );
    exercise.hidden = true;
    const journal = element('details', null, 'zhiye-learning-card zhiye-learning-journal');
    const records = element('div');
    journal.append(element('summary', '学习记录'), records);
    dialog.append(context, quickActions, output, exercise, advanced, library, journal);

    let current = null;
    let submissionId = null;
    let busy = false;
    let modelReady = false;
    let automaticStarted = false;
    let nodeContext;
    const unsavedTextbooks = new Map();
    const requestInput = { backup: snapshotForNode(activeGraph, nodeId), nodeId };
    let pendingByNode = automaticGuides.get(activeGraph);
    if (!pendingByNode) automaticGuides.set(activeGraph, pendingByNode = new Map());

    function applyConfiguration(config) {
      if (!dialog.open) return;
      modelReady = Boolean(config.aiConfigured);
      submit.disabled = !modelReady || busy;
      const hasGuide = Boolean(current?.textbook?.studyGuide);
      configure.hidden = modelReady || hasGuide;
      configureForNewGuide.hidden = modelReady || !hasGuide;
      if (!modelReady) {
        if (!hasGuide) status.textContent = '填写 DeepSeek API Key 后即可生成自学指南。';
      } else if (!automaticStarted && !hasGuide) {
        automaticStarted = true;
        void generateGuide(true);
      }
    }

    function updateQualifiers() {
      const rule = disciplines[discipline.value];
      qualifiersBody.replaceChildren();
      for (const [key, label] of rule?.qualifiers || []) {
        const field = element('input');
        field.name = key;
        qualifiersBody.append(labelField(label, field));
      }
    }

    function showStudy(result) {
      renderStudy(output, result);
      output.hidden = false;
      current = result;
      exercise.hidden = !result.textbook || Boolean(result.textbook.studyGuide || result.textbook.shortLesson) || !result.exercise;
      if (!exercise.hidden) {
        submissionId = uid();
        exercisePrompt.textContent = result.exercise;
        exercise.reset();
        record.disabled = false;
      }
    }

    function loadTextbookVersions(activeId) {
      const entries = savedTextbooks(currentNode()).slice().reverse();
      library.hidden = !entries.length;
      setOptions(versions, [['', '选择保存的版本'], ...entries.map(({ id, createdAt, result }) => {
        const date = new Date(createdAt);
        const stamp = Number.isFinite(date.getTime()) ? date.toLocaleString() : '';
        return [id, [result.textbook.title || result.question || '教材', stamp].filter(Boolean).join(' · ')];
      })]);
      versions.options[0].disabled = true;
      const selectedEntry = entries.find(({ id }) => id === activeId) ||
        entries.find(({ result }) => result.textbook.studyGuide);
      if (!selectedEntry) return;
      versions.value = selectedEntry.id;
      if (!activeId) showStudy(selectedEntry.result);
    }

    async function persistTextbooks() {
      if (busy || !unsavedTextbooks.size) return;
      busy = true;
      submit.disabled = true;
      versions.disabled = true;
      retrySave.disabled = true;
      status.textContent = '正在重试保存教材…';
      try {
        let latest;
        for (const [id, version] of unsavedTextbooks) {
          await request('node/textbook/save', { ...requestInput, saveToElement: true, version });
          unsavedTextbooks.delete(id);
          const node = currentNode();
          if (node) rememberTextbook(node, version);
          latest = version;
        }
        if (dialog.open) {
          retrySave.hidden = true;
          loadTextbookVersions(latest.id);
          showStudy(latest.result);
          status.textContent = '教材已保存到当前元素。';
        }
      } catch (error) {
        if (dialog.open) {
          retrySave.hidden = false;
          status.textContent = `教材已生成，保存失败。${error.message}`;
        }
      } finally {
        busy = false;
        submit.disabled = !modelReady;
        versions.disabled = false;
        retrySave.disabled = false;
      }
    }

    function rememberTextbook(node, version) {
      const previous = Array.isArray(node.learningTextbooks) ? node.learningTextbooks : [];
      if (!previous.some((entry) => entry?.id === version.id)) node.learningTextbooks = [...previous, version];
    }

    versions.addEventListener('change', () => {
      if (busy) return;
      const entry = savedTextbooks(currentNode()).find(({ id }) => id === versions.value);
      if (entry) showStudy(entry.result);
    });

    async function refreshRecords() {
      records.textContent = '正在读取记录…';
      try {
        const existing = await request('node/records', requestInput);
        if (dialog.open && stillActive()) renderRecords(records, existing);
      } catch (error) {
        if (dialog.open) records.textContent = error.message;
      }
    }

    discipline.addEventListener('change', updateQualifiers);
    async function generateGuide(automatic) {
      if (busy || !modelReady || !stillActive()) return;
      busy = true;
      submit.disabled = true;
      versions.disabled = true;
      retry.hidden = true;
      retryAutomatic = automatic;
      status.textContent = '正在生成自学指南并核对依据…';
      const criteria = {};
      const settings = {};
      if (!automatic) {
        for (const field of qualifiersBody.querySelectorAll('input')) {
          if (field.value.trim()) criteria[field.name] = field.value.trim();
        }
        settings.discipline = discipline.value;
        settings.qualifiers = criteria;
        if (scope.value.trim()) settings.scope = scope.value.trim();
      }
      const generate = async () => {
        await flushPendingChanges();
        if (!stillActive()) return null;
        return request('node/study-guide', {
          backup: snapshotForNode(activeGraph, nodeId), nodeId, saveToElement: true, ...settings,
        });
      };
      let pending = automatic ? pendingByNode.get(nodeId) : null;
      if (!pending) {
        pending = generate();
        if (automatic) pendingByNode.set(nodeId, pending);
      }
      try {
        const result = await pending;
        const node = currentNode();
        if (!result || !node) {
          if (dialog.open) status.textContent = '地图已切换，请从当前地图重新打开元素。';
          return;
        }
        if (result.textbook) {
          const { candidates: _candidates, textbookSave, ...savedResult } = result;
          const { id, createdAt, error, retryable } = textbookSave;
          const version = { id, createdAt, result: savedResult };
          if (!error) rememberTextbook(node, version);
          else if (retryable) unsavedTextbooks.set(id, version);
          if (dialog.open) {
            if (!error) loadTextbookVersions(id);
            else versions.selectedIndex = -1;
            retrySave.hidden = !unsavedTextbooks.size;
            status.textContent = error ? `自学指南已生成，保存失败。${error}` : '';
            advanced.open = false;
            showStudy(result);
          }
        } else if (dialog.open) {
          showStudy(result);
          // 生成失败仍可从历史选择以前保存的教材。
          versions.selectedIndex = -1;
          status.textContent = '未生成可用的自学指南。';
          retry.hidden = false;
        }
      } catch (error) {
        if (dialog.open) {
          status.textContent = error.message;
          retry.hidden = false;
        }
      } finally {
        if (automatic && pendingByNode.get(nodeId) === pending) pendingByNode.delete(nodeId);
        busy = false;
        submit.disabled = !modelReady;
        versions.disabled = false;
      }
    }
    controls.addEventListener('submit', (event) => {
      event.preventDefault();
      void generateGuide(false);
    });

    exercise.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy || record.disabled || !current) return;
      if (!stillActive()) {
        status.textContent = '地图已切换，请重新打开要学习的元素。';
        return;
      }
      const ownAnswer = answer.value.trim();
      if (!ownAnswer) {
        status.textContent = '请输入本轮练习的答案。';
        answer.focus();
        return;
      }
      busy = true;
      submit.disabled = true;
      versions.disabled = true;
      record.disabled = true;
      status.textContent = '正在保存学习记录…';
      let saved = false;
      try {
        const entry = await request('node/record', {
          ...requestInput,
          result: { ...current, node: nodeContext || current.node },
          submissionId,
          answer: ownAnswer,
          reflection: reflection.value.trim(),
        });
        saved = true;
        if (!dialog.open || !stillActive()) return;
        status.textContent =
          entry.association === 'pending'
            ? '学习记录已保存，等待关联。'
            : '学习记录已关联到原元素。';
        journal.open = true;
        await refreshRecords();
      } catch (error) {
        if (dialog.open) status.textContent = error.message;
      } finally {
        busy = false;
        record.disabled = saved;
        submit.disabled = !modelReady;
        versions.disabled = false;
      }
    });

    updateQualifiers();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
    loadTextbookVersions();
    if (!current?.textbook?.studyGuide) status.textContent = '正在准备自学指南…';
    request('config')
      .then(applyConfiguration)
      .catch((error) => {
        if (!dialog.open) return;
        status.textContent = error.message;
        configure.hidden = false;
      });
    request('node/context', requestInput)
      .then((node) => {
        if (!dialog.open || !stillActive()) return;
        nodeContext = node;
        const path = node.path.map(({ name }) => name).join(' › ');
        context.textContent = path;
      })
      .catch((error) => {
        if (dialog.open) context.textContent = error.message;
      });
    journal.addEventListener('toggle', () => { if (journal.open) void refreshRecords(); });
  }

  /** 绑定翻译、API 设置和元素学习入口。 */
  window.setupLearningEvents = function setupLearningEvents() {
    const openSettings = buildApiSettings();
    const openTranslator = buildTranslator(openSettings);
    const translator = button('翻译机', openTranslator, 'zhiye-learning-entry');
    translator.id = 'openTranslator';
    const settings = button('API 设置', () => void openSettings(), 'zhiye-learning-entry');
    settings.id = 'openLearningSettings';
    document.querySelector('.header-actions .canvas-menu').after(translator, settings);
    const learnFromPanel = button('学习此元素', () => openStudy(selected, openSettings));
    learnFromPanel.id = 'learnFromPanel';
    $('resource').after(learnFromPanel);
    const learnFromSelection = button('学习所选', () => {
      if (picked.size !== 1) {
        toast('请先选中一个元素。');
        return;
      }
      openStudy(picked.values().next().value, openSettings);
    });
    learnFromSelection.id = 'learnFromSelection';
    $('selectionCount').after(learnFromSelection);
  };
})();
