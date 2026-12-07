const { isIP } = require('node:net');
const { isMapDocument } = require('./window-policy.cjs');

/** Only the current map's top frame can open a textbook link in the system browser. */
function installTextbookLinks(window, { ipcMain, shell }, baseUrl) {
  const channel = 'zhiye:open-textbook-source';
  const contents = window.webContents;
  ipcMain.handle(channel, async (event, value) => {
    if (event.sender !== contents || !event.senderFrame || event.senderFrame !== contents.mainFrame ||
      !isMapDocument(event.senderFrame.url, baseUrl) || typeof value !== 'string' || value.length > 8192) return false;
    try {
      const url = new URL(value);
      const hostname = url.hostname.replace(/\.$/, '');
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !hostname.includes('.') || isIP(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return false;
      await shell.openExternal(url.href);
      return true;
    } catch {
      return false;
    }
  });
  window.once('closed', () => ipcMain.removeHandler(channel));
}

module.exports = { installTextbookLinks };
