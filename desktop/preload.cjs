const { contextBridge, ipcRenderer } = require('electron');
let closeHandler = null;

contextBridge.exposeInMainWorld('ZhiyeDesktop', {
  /** Open a public HTTPS textbook source through the trusted main frame. */
  openTextbookSource(url) {
    return ipcRenderer.invoke('zhiye:open-textbook-source', url);
  },
  /** 登记页面的异步保存方法；不暴露文件系统或通用 IPC。 */
  setCloseHandler(handler) {
    if (typeof handler !== 'function') throw new TypeError('关闭保存处理必须是函数');
    closeHandler = handler;
  },
});

/** 接到主进程的关闭请求后等待页面保存，回传同一请求标识及结果，不让保存错误静默丢失。 */
ipcRenderer.on('zhiye:before-close', async (event, requestId) => {
  if (typeof requestId !== 'string') return;
  try {
    if (closeHandler) await closeHandler();
    ipcRenderer.send('zhiye:close-result', { requestId, success: true });
  } catch (error) {
    ipcRenderer.send('zhiye:close-result', {
      requestId,
      success: false,
      error: String(error?.message || error).slice(0, 400),
    });
  }
});
