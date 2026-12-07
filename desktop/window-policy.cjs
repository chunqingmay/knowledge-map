const path = require('node:path');

/** 判断地址是否属于本次本机地图的主页面，只允许根路径及其查询和锚点。 */
function isMapDocument(value, baseUrl) {
  try {
    const target = new URL(value);
    return (
      target.origin === new URL(baseUrl).origin &&
      target.pathname === '/' &&
      !target.username &&
      !target.password
    );
  } catch {
    return false;
  }
}

/** 返回独立地图窗口的配置，页面运行于沙箱中，无法直接调用 Node.js 或系统 API。 */
function windowOptions(preload, desktopSession) {
  return {
    title: '知野',
    icon: path.join(__dirname, '..', 'public', 'icons', 'zhiye.ico'),
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#f8f9f6',
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      session: desktopSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
      devTools: false,
    },
  };
}

/** 为地图窗口安装导航、权限、网络和备份下载边界；只接受本次随机回环来源。 */
function installWindowPolicy(window, desktopSession, baseUrl, documentsDirectory) {
  const contents = window.webContents;
  const origin = new URL(baseUrl).origin;

  /** 阻止地图窗口离开自身页面，包括文件 URL 和外部站点。 */
  function preventNavigation(event, destination) {
    const target = typeof destination === 'string' ? destination : event.url;
    if (event.isMainFrame === false && target === 'about:srcdoc') return;
    if (!isMapDocument(target, baseUrl)) event.preventDefault();
  }
  contents.on('will-navigate', preventNavigation);
  contents.on('will-frame-navigate', preventNavigation);
  contents.on('will-redirect', preventNavigation);
  /** 页面不能创建额外浏览器窗口，也不能借新窗口调用外部协议。 */
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  /** 固定应用名称，避免网页标题替换桌面窗口身份。 */
  contents.on('page-title-updated', (event) => event.preventDefault());

  /** 仅为当前可信地图页面允许剪贴板权限，其他系统与网络权限全部拒绝。 */
  function permissionAllowed(webContents, permission, requestingOrigin) {
    return (
      webContents === contents &&
      isMapDocument(contents.getURL(), baseUrl) &&
      (!requestingOrigin ||
        requestingOrigin === origin ||
        isMapDocument(requestingOrigin, baseUrl)) &&
      ['clipboard-read', 'clipboard-sanitized-write'].includes(permission)
    );
  }
  /** 权限请求由窗口身份与来源共同决定，不弹出无关权限确认。 */
  desktopSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(!!details && permissionAllowed(webContents, permission, details.requestingUrl));
  });
  desktopSession.setPermissionCheckHandler(permissionAllowed);

  /** 只允许页面读取自身本机资源和本地 Blob，阻止外部页面或脚本请求。 */
  desktopSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try {
      allowed =
        new URL(details.url).origin === origin || details.url.startsWith('blob:' + origin + '/');
    } catch {
      /* 无效地址保持拒绝。 */
    }
    callback({ cancel: !allowed });
  });

  /** 仅允许当前地图生成 JSON 备份，并保留系统另存为对话框让用户选择目标路径。 */
  desktopSession.on('will-download', (event, item, source) => {
    const requestedFilename = item.getFilename?.();
    const isTextbook = requestedFilename === '知野教材.html' && /^text\/html(?:;|$)/i.test(item.getMimeType());
    const trusted =
      source === contents &&
      isMapDocument(contents.getURL(), baseUrl) &&
      item.getURL().startsWith('blob:' + origin + '/') &&
      (isTextbook || ['application/json', ''].includes(item.getMimeType()));
    if (!trusted) {
      event.preventDefault();
      return;
    }
    if (isTextbook) {
      item.setSaveDialogOptions({
        title: '导出知野教材',
        defaultPath: path.join(documentsDirectory, requestedFilename),
        filters: [{ name: 'HTML 教材', extensions: ['html'] }],
      });
      return;
    }
    const filename = requestedFilename === '知野领域地图.json'
      ? requestedFilename
      : '知野备份-' + new Date().toISOString().slice(0, 10) + '.json';
    item.setSaveDialogOptions({
      title: '导出知野地图备份',
      defaultPath: path.join(documentsDirectory, filename),
      filters: [{ name: '知野地图备份', extensions: ['json'] }],
    });
  });
}

module.exports = { isMapDocument, windowOptions, installWindowPolicy };
