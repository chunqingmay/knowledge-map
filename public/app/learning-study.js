(() => {
  const {
    element,
    button,
    labelField,
    setOptions,
    request,
    createDialog,
    sourceLink,
    disciplines,
    candidateStatuses,
  } = window.ZhiyeLearningUI;

  const automaticGuides = new WeakMap();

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

  window.ZhiyeLearningUI.openStudy = openStudy;
})();
