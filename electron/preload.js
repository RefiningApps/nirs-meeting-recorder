const { contextBridge, ipcRenderer, webFrame } = require('electron');

const names = ['pickMedia', 'importCopy', 'mediaAudio', 'mediaCut', 'mediaReady', 'setKeys', 'sourceAlive', 'micUse', 'googleStatus', 'googleConnect', 'googleDisconnect', 'googleEvents', 'googleUpload', 'googleDoc', 'googleSend', 'extCode', 'extNewCode', 'showWindow', 'edition', 'licStatus', 'licStartTrial', 'licActivate', 'licPrices', 'licBuy', 'licPoll', 'licRemove', 'licTeam', 'claudeConnect', 'claudeSync', 'checkUpdates', 'updStatus', 'hub', 'hubUpload', 'root', 'locations', 'addPlace', 'removePlace', 'setDefault', 'setAsk', 'geminiTranscribe', 'geminiCheck', 'geminiText', 'geminiCancel', 'setTheme', 'logError', 'readErrors', 'saveCopy', 'sendFeedback', 'showInFolder', 'diskFree', 'archiveTo', 'exportDoc', 'installUpdate', 'screenAccess', 'openScreenSettings', 'dir', 'file', 'list', 'read', 'stat', 'remove', 'move', 'openWrite', 'writeChunk', 'closeWrite', 'abortWrite', 'sources', 'chooseSource', 'recording', 'openExternal', 'info'];
const desk = {};
for (const n of names) {
  desk[n] = async (...a) => {
    const r = await ipcRenderer.invoke('desk:' + n, ...a);
    if (r && r.err) { const e = new Error(r.err.message); e.name = r.err.name; throw e; }
    return r ? r.ok : undefined;
  };
}
desk.onGemProgress = fn => ipcRenderer.on('desk:gemProgress', (e, d) => fn(d));
desk.setZoom = f => webFrame.setZoomFactor(f);
desk.onPause = fn => ipcRenderer.on('desk:pause', () => fn());
desk.onExt = fn => ipcRenderer.on('desk:ext', (e, d) => fn(d));
desk.onMedia = fn => ipcRenderer.on('desk:media', (e, d) => fn(d));
desk.onUpdStatus = fn => ipcRenderer.on('desk:updStatus', (e, d) => fn(d));
desk.onUpdate = fn => ipcRenderer.on('desk:update', (e, d) => fn(d));
desk.platform = process.platform;
desk.onUpdateManual = fn => ipcRenderer.on('desk:updateManual', (e, d) => fn(d));
desk.onHotkey = fn => ipcRenderer.on('desk:hotkey', () => fn());
contextBridge.exposeInMainWorld('desk', desk);
