// clipboard.js — see docs/architecture.md for script order and responsibilities.
/** 判断事件目标是否位于可编辑控件中，以保留系统文字复制粘贴。 */
function editingText(target) {
  return (
    target instanceof Element && !!target.closest('input,textarea,select,[contenteditable="true"]')
  );
}
/** 复制选中元素及内部层级到应用剪贴板，重置粘贴偏移；无选择时返回 null，否则返回 JSON 文本。 */
function copySelection() {
  if (!picked.size) return null;
  graphClipboard = MapTree.copyGraph(data, [...picked]);
  pasteCount = 0;
  return JSON.stringify(graphClipboard);
}
/** 将所选地图写入系统剪贴板；权限不足时保留应用内副本并提示。 */
async function copyButton() {
  const text = copySelection();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制所选元素及内部地图');
  } catch {
    toast('已复制到应用剪贴板，可点击粘贴');
  }
}
/** 将地图剪贴板或普通文本转换为新元素，补充类型、记录撤销、选中新副本并保存；异常时提示原因。 */
function pasteText(text) {
  try {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {}
    const point = {
      x: ($('map').clientWidth / 2 - view.x) / view.k + 30 * ++pasteCount,
      y: ($('map').clientHeight / 2 - view.y) / view.k + 30 * pasteCount,
    };
    if (payload?.format !== 'zhiye-graph-v1') {
      if (!String(text).trim()) return;
      const n = {
        id: uid(),
        title: String(text).trim(),
        description: '',
        type: 'idea',
        mapId: currentMap,
        status: '0',
        intent: '',
        ...point,
      };
      payload = { format: 'zhiye-graph-v1', nodes: [n], edges: [], themes: [] };
    }
    if (payload.nodes.length > 10000) throw Error('一次最多粘贴 10000 个元素');
    const pasted = MapTree.pasteGraph(payload, currentMap, uid, point),
      addedTypes = [];
    for (const t of payload.nodeTypes || [])
      if (
        typeof t.id === 'string' &&
        typeof t.name === 'string' &&
        !data.nodeTypes.some(/* 判断当前项的标识是否匹配指定值。 */ (x) => x.id === t.id)
      ) {
        data.nodeTypes.push({ ...t });
        addedTypes.push(t.id);
      }
    for (const n of pasted.nodes)
      if (!data.nodeTypes.some(/* 判断当前项的标识是否匹配指定值。 */ (t) => t.id === n.type))
        n.type = '';
    data.nodes.push(...pasted.nodes);
    data.edges.push(...pasted.edges);
    remember({
      added: {
        nodes: pasted.nodes.map(/* 返回当前项的标识。 */ (n) => n.id),
        edges: pasted.edges.map(/* 返回当前项的标识。 */ (e) => e.id),
        types: addedTypes,
      },
      label: '粘贴',
      mapId: currentMap,
    });
    picked = new Set(pasted.roots);
    selected = null;
    filter = null;
    $('search').value = '';
    $('panel').hidden = true;
    setTool('pan');
    navigation();
    save();
    draw();
    toast('已粘贴 ' + pasted.nodes.length + ' 个元素');
  } catch (e) {
    toast('无法粘贴：' + e.message);
  }
}
/** 优先粘贴应用内地图副本，否则读取系统文字剪贴板；无法读取时提示使用 Ctrl+V。 */
async function pasteButton() {
  if (graphClipboard) return pasteText(JSON.stringify(graphClipboard));
  try {
    pasteText(await navigator.clipboard.readText());
  } catch {
    toast('请在画布上按 Ctrl+V 粘贴');
  }
}
/** 注册画布复制粘贴事件；输入框或弹窗中保留原有剪贴板行为。 */
function setupClipboard() {
  document.addEventListener(
    'copy',
    /* 在画布复制事件中写入所选地图 JSON，编辑文字或打开弹窗时不接管系统行为。 */ (e) => {
      if (editingText(e.target) || document.querySelector('dialog[open]')) return;
      const text = copySelection();
      if (text && e.clipboardData) {
        e.preventDefault();
        e.clipboardData.setData('text/plain', text);
        toast('已复制 ' + picked.size + ' 个所选元素');
      }
    },
  );
  document.addEventListener(
    'paste',
    /* 在画布粘贴事件中读取纯文本并生成地图副本，编辑控件内保持系统行为。 */ (e) => {
      if (editingText(e.target) || document.querySelector('dialog[open]')) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text) {
        e.preventDefault();
        pasteText(text);
      }
    },
  );
}
