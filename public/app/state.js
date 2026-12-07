// state.js — see docs/architecture.md for script order and responsibilities.
/** 按 DOM 标识取得页面控件；控件不存在时返回 null。 */
const $ = (id) => document.getElementById(id),
  NS = 'http://www.w3.org/2000/svg';
const colors = ['#8ab5a0', '#b7a2cf', '#dfb57e', '#82accc', '#d698a8', '#a7b878'];
/** 生成用于新元素、连线或类型的独立随机标识。 */
const uid = () => crypto.randomUUID();

// 地图与保存。
let data;
let currentMap = null;
let filter = null;
let saveTimer;
let saveChain = Promise.resolve();

// 视图及恢复记录。
let view = { x: 0, y: 0, k: 1 };
const mapViews = new Map();
const expandedNodes = new Set();
let viewStorageKey = 'zhiye-view-v1';
let viewReady = false;
let viewSaveTimer = null;
let viewSignature = '';

// 选择、拖动和撤销。
let selected = null;
let tool = 'pan';
let picked = new Set();
let selectionGesture = null;
let drag = null;
const undoStack = [];

// 归属、连线和剪贴板。
let belongSources = [];
let linkFrom = null;
let linkPointer = null;
let nextLineStyle = { stroke: 'solid', direction: 'none', route: 'straight' };
let graphClipboard = null;
let pasteCount = 0;

// 悬停详情与中文输入。
let hoverTimer = null;
let hoverNodeId = null;
let hoverCloseTimer = null;
let overDetails = false;
let composingInDetails = false;
let imeGraceUntil = 0;

// 持续缩放。
let sliderActive = false;
let sliderVelocity = 0;
let zoomFrame = null;
let zoomFrameTime = 0;

/** 判断元素的父级是否为当前地图。 */
function inMap(n) {
  return MapTree.parent(n) === currentMap;
}
/** 按标识返回地图名称，根地图或已不存在的元素使用默认名称。 */
function mapName(id) {
  return id
    ? data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id)?.title || '地图'
    : getMapCollectionName();
}
/** 返回从总地图到指定元素的完整名称路径，供导航和目标选择显示。 */
function mapPath(id) {
  return [
    getMapCollectionName(),
    ...MapTree.trail(data.nodes, id).map(/* 返回当前项的内容。 */ (n) => n.title),
  ].join(' / ');
}
/** 保存当前层视图并切换到目标层；重置选择和连线状态，恢复目标视图或自动适配画布。 */
function enterMap(id) {
  cancelCardHover();
  belongSources = [];
  linkFrom = null;
  linkPointer = null;
  mapViews.set(currentMap, { ...view });
  currentMap = id;
  filter = null;
  picked.clear();
  selectionGesture = null;
  $('search').value = '';
  selected = null;
  $('panel').hidden = true;
  view = { ...(mapViews.get(id) || { x: 0, y: 0, k: 1 }) };
  navigation();
  draw();
  if (!mapViews.has(id)) $('fit').click();
}
/** 根据当前层级重绘路径按钮、页面标题和层级提示。 */
function navigation() {
  let nav = $('mapNavigation');
  if (!nav) {
    nav = document.createElement('div');
    nav.id = 'mapNavigation';
    document.querySelector('main header').after(nav);
  }
  nav.replaceChildren();
  /** 向路径导航追加一个按钮，点击后切换到该按钮对应的地图。 */
  const addCrumb = (name, id) => {
    const b = document.createElement('button');
    b.textContent = name;
    /** 点击路径按钮后切换到其对应层级。 */
    b.onclick = () => enterMap(id);
    nav.append(b);
  };
  addCrumb(getMapCollectionName(), null);
  MapTree.trail(data.nodes, currentMap).forEach(
    /* 依次追加祖先元素的分隔符和导航按钮。 */ (n) => {
      nav.append(document.createTextNode(' / '));
      addCrumb(n.title, n.id);
    },
  );
  document.querySelector('h1').firstChild.textContent = mapName(currentMap) + ' ';
  document.querySelector('.map-top span').textContent =
    '● 第 ' + (MapTree.trail(data.nodes, currentMap).length + 1) + ' 级地图';
}
/** 请求带上本页面的地图身份，切换后旧页面的写入仍指向原地图。 */
function mapRequestHeaders() {
  const mapId = getMapCollectionId();
  return {
    'Content-Type': 'application/json',
    'X-Local-Token': window.LOCAL_TOKEN,
    ...(mapId ? { 'X-Zhiye-Map': mapId } : {}),
  };
}
/** 按相对接口名发起带会话令牌的 JSON 请求；未传 body 时读取，否则提交，失败时抛出服务端错误。 */
async function api(route, body) {
  const r = await fetch('/api/' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: mapRequestHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok) {
    const error = Error(v.error);
    if (v.code) error.code = v.code;
    throw error;
  }
  return v;
}
/** 显示短暂操作提示并重置隐藏计时，后来的提示替换前一条。 */
function toast(t) {
  $('toast').textContent = t;
  $('toast').style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(
    /* 提示显示到期后隐藏消息区域。 */ () => ($('toast').style.display = 'none'),
    3500,
  );
}
/** 记录当前层视图，返回包含层级、展开、搜索和选择的独立视图快照。 */
function captureView() {
  mapViews.set(currentMap, { ...view });
  return {
    currentMap,
    view: { ...view },
    expanded: [...expandedNodes],
    mapViews: [...mapViews].map(
      /* 复制各层视图对象，避免后续平移改变已捕获快照。 */ ([id, v]) => [id, { ...v }],
    ),
    filter,
    search: $('search').value,
    picked: [...picked],
  };
}
/** 视图变化时更新本地恢复记录，并延迟提交视图接口；以递增时间戳避免旧保存覆盖新状态。 */
function rememberView() {
  if (!viewReady || !data) return;
  const state = captureView(),
    signature = JSON.stringify(state);
  if (signature === viewSignature) return;
  viewSignature = signature;
  state.savedAt = Math.max(Date.now(), (data.uiState?.savedAt || 0) + 1);
  data.uiState = state;
  try {
    localStorage.setItem(viewStorageKey, JSON.stringify(state));
  } catch {}
  clearTimeout(viewSaveTimer);
  viewSaveTimer = setTimeout(
    /* 防抖等待结束后提交这次视图快照，不让网络错误打断画布操作。 */ () => {
      api('view-state', state).catch(
        /* 吞掉本次后台保存失败，允许后续保存或页面退出流程继续执行。 */ () => {},
      );
    },
    250,
  );
}
/** 从地图与可选浏览器缓存中选择最新有效视图，恢复全局状态；返回是否恢复成功。 */
function restoreSavedView(useLocal = true) {
  let local = null;
  if (useLocal)
    try {
      local = JSON.parse(localStorage.getItem(viewStorageKey) || 'null');
    } catch {}
  const candidates = [data.uiState, local]
    .filter(Boolean)
    .sort(/* 按保存时间从新到旧排列恢复候选记录。 */ (a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  let state = null;
  for (const candidate of candidates) {
    state = MapTree.restoreViewState(data, candidate);
    if (state) break;
  }
  if (!state) return false;
  currentMap = state.currentMap;
  view = { ...state.view };
  expandedNodes.clear();
  state.expanded.forEach(/* 恢复仍有效的展开元素标识。 */ (id) => expandedNodes.add(id));
  mapViews.clear();
  state.mapViews.forEach(
    /* 恢复每个层级的独立平移和缩放记录。 */ ([id, v]) => mapViews.set(id, { ...v }),
  );
  mapViews.set(currentMap, { ...view });
  filter = state.filter;
  $('search').value = state.search;
  picked = new Set(state.picked);
  data.uiState = { ...state };
  return true;
}
/** 页面隐藏或关闭前立即提交最新视图，使用 keepalive 尽量完成写入，不阻塞页面离开。 */
function flushView() {
  if (!viewReady) return;
  rememberView();
  clearTimeout(viewSaveTimer);
  if (data.uiState)
    try {
      fetch('/api/view-state', {
        method: 'POST',
        headers: mapRequestHeaders(),
        body: JSON.stringify(data.uiState),
        keepalive: true,
      }).catch(/* 吞掉本次后台保存失败，允许后续保存或页面退出流程继续执行。 */ () => {});
    } catch {}
}
/** 在桌面窗口关闭前提交最新内容和视图，等待已有写入结束；失败向调用方抛出，由桌面保留窗口供重试。
 * @returns 完成持久化的 Promise；尚未加载地图时直接完成，不创建或替换地图。
 */
async function flushPendingChanges() {
  if (!viewReady || !data) return;
  clearTimeout(saveTimer);
  clearTimeout(viewSaveTimer);
  $('saved').textContent = '正在保存…';

  const pending = saveChain
    .catch(
      /* 前次写入失败后仍允许关闭重试重新提交最新快照，本次写入错误不会在这里吞掉。 */ () => {},
    )
    .then(
      /* 等待前序写入后重新捕获最新视图和内容，同时取消等待期间产生的防抖任务。 */ () => {
        rememberView();
        clearTimeout(saveTimer);
        clearTimeout(viewSaveTimer);
        const snapshot = JSON.parse(JSON.stringify(data));
        return api('data', snapshot);
      },
    );
  saveChain = pending;
  try {
    await pending;
    $('saved').textContent = '已保存到本机';
  } catch (error) {
    $('saved').textContent = '保存失败，请导出备份';
    throw error;
  }
}
/** 注册页面离开和隐藏时的视图保存事件，只在初始化时调用。 */
function setupViewPersistence() {
  if (typeof window.ZhiyeDesktop?.setCloseHandler === 'function') {
    window.ZhiyeDesktop.setCloseHandler(flushPendingChanges);
  }
  window.addEventListener('pagehide', flushView);
  document.addEventListener(
    'visibilitychange',
    /* 页面转为隐藏时尽快提交视图，减少关闭前丢失观察位置的机会。 */ () => {
      if (document.visibilityState === 'hidden') flushView();
    },
  );
}
/** 对地图保存防抖并串行提交独立快照；更新保存状态，失败时提示导出备份。 */
function save() {
  $('saved').textContent = '正在保存…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(
    /* 防抖等待后捕获地图快照，接入保存队列并显示提交结果。 */ () => {
      const snapshot = JSON.parse(JSON.stringify(data));
      saveChain = saveChain
        .catch(/* 吞掉本次后台保存失败，允许后续保存或页面退出流程继续执行。 */ () => {})
        .then(/* 等待前次保存结束后提交本次快照，保持写入顺序。 */ () => api('data', snapshot))
        .then(/* 保存成功后更新本机保存状态。 */ () => ($('saved').textContent = '已保存到本机'))
        .catch(
          /* 显示保存失败原因，并提示用户导出备份。 */ (e) => {
            toast(e.message);
            $('saved').textContent = '保存失败，请导出备份';
          },
        );
    },
    300,
  );
}
