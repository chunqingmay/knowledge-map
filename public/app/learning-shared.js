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

  /** 为旧地图补充独立身份，供学习记录绑定与备份回读。 */
  function ensureLearningMapIdentity(graph) {
    if (typeof graph.zhiyeLearningMapId === 'string' && uuidPattern.test(graph.zhiyeLearningMapId))
      return false;
    const generatedId = graph.domainOutline?.id;
    graph.zhiyeLearningMapId =
      typeof generatedId === 'string' && uuidPattern.test(generatedId) ? generatedId : uid();
    return true;
  }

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

  window.ZhiyeLearningUI = {
    element,
    button,
    labelField,
    setOptions,
    request,
    createDialog,
    downloadJson,
    readDirectoryFile,
    sourceLink,
    disciplines,
    candidateStatuses,
    ensureLearningMapIdentity,
  };
  window.ensureLearningMapIdentity = ensureLearningMapIdentity;
})();
