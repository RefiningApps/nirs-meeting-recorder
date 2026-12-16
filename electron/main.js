const { app, net, nativeTheme, systemPreferences, BrowserWindow, ipcMain, dialog, desktopCapturer, session, Tray, Menu, globalShortcut, nativeImage, shell, Notification, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;

const IS_MAC = process.platform === 'darwin';
const DEF_KEYS = { rec: 'CommandOrControl+Alt+R', pause: 'CommandOrControl+Alt+P' };
let HOTKEY = DEF_KEYS.rec, PAUSEKEY = DEF_KEYS.pause;
const keyLabel = k => IS_MAC ? k.replace('CommandOrControl+', '⌘').replace('Alt+', '⌥') : k.replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + ');
if (IS_MAC) app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride');
const FEEDBACK_URL = ''; // Free edition: feedback opens an email
const FEEDBACK_EMAIL = 'bharath@refiningskills.org';
let win = null, tray = null, quitting = false, recording = false, hidNoticeShown = false;
let sources = [], chosenSource = null;
// Keep settings, recordings-in-progress and the licence in the same place after the rename to NiRS Meeting Recorder
app.setPath('userData', path.join(app.getPath('appData'), 'Meeting Recorder'));
const cfgFile = () => path.join(app.getPath('userData'), 'config.json');
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch (e) { cfg = {}; }
if (cfg.keys) { HOTKEY = cfg.keys.rec || HOTKEY; PAUSEKEY = cfg.keys.pause || PAUSEKEY; }
const saveCfg = () => fsp.writeFile(cfgFile(), JSON.stringify(cfg, null, 2)).catch(() => {});

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => showWin());

function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

/* ---------- file access, limited to the chosen recordings folder ---------- */
function err(name, message) { const e = new Error(message); e.name = name; return e; }
if (cfg.root && !cfg.places) { cfg.places = [{ path: cfg.root, kind: 'other' }]; cfg.def = cfg.root; delete cfg.root; saveCfg(); }
cfg.places = cfg.places || [];
function inRoot(p) {
  if (!cfg.places.length) throw err('NotAllowedError', 'No recordings folder chosen');
  const x = path.resolve(p);
  for (const pl of cfg.places) { const r = path.resolve(pl.path); if (x === r || x.toLowerCase().startsWith((r + path.sep).toLowerCase())) return x; }
  throw err('SecurityError', 'Outside your recordings folders');
}
const KIND = { laptop: 'This laptop', gdrive: 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox' };
function detectLocations() {
  const out = [{ key: 'laptop', label: KIND.laptop, path: path.join(app.getPath('documents'), 'Meeting Recorder') }];
  if (process.platform === 'win32') {
    for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
      const md = L + ':\\My Drive';
      if (fs.existsSync(md)) { const mr = path.join(md, 'Meet Recordings'); out.push({ key: 'gdrive', label: KIND.gdrive, path: fs.existsSync(mr) ? mr : path.join(md, 'Meeting Recorder') }); break; }
    }
  }
  if (IS_MAC) {
    const cs = path.join(app.getPath('home'), 'Library', 'CloudStorage'); let names = []; try { names = fs.readdirSync(cs); } catch (e) {}
    const g = names.find(n => n.startsWith('GoogleDrive-')); if (g && fs.existsSync(path.join(cs, g, 'My Drive'))) { const md = path.join(cs, g, 'My Drive'), mr = path.join(md, 'Meet Recordings'); out.push({ key: 'gdrive', label: KIND.gdrive, path: fs.existsSync(mr) ? mr : path.join(md, 'Meeting Recorder') }); }
    const o = names.find(n => n.startsWith('OneDrive')); if (o) out.push({ key: 'onedrive', label: KIND.onedrive, path: path.join(cs, o, 'Meeting Recorder') });
    const d = names.find(n => n.startsWith('Dropbox')); if (d) out.push({ key: 'dropbox', label: KIND.dropbox, path: path.join(cs, d, 'Meeting Recorder') });
    return out;
  }
  const od = process.env.OneDriveConsumer || process.env.OneDrive || process.env.OneDriveCommercial;
  if (od && fs.existsSync(od)) out.push({ key: 'onedrive', label: KIND.onedrive, path: path.join(od, 'Meeting Recorder') });
  let db = path.join(app.getPath('home'), 'Dropbox');
  try { const inf = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA || '', 'Dropbox', 'info.json'), 'utf8')); const a = inf.personal || inf.business; if (a && a.path) db = a.path; } catch (e) {}
  if (fs.existsSync(db)) out.push({ key: 'dropbox', label: KIND.dropbox, path: path.join(db, 'Meeting Recorder') });
  return out;
}
function placesState() {
  const used = {};
  const places = cfg.places.filter(p => fs.existsSync(p.path)).map(p => {
    let label = KIND[p.kind] || path.basename(p.path) || p.path;
    used[label] = (used[label] || 0) + 1; if (used[label] > 1) label += ' (' + used[label] + ')';
    return { path: p.path, label, kind: p.kind };
  });
  if (!places.length) return null;
  const def = places.find(p => p.path === cfg.def) ? cfg.def : places[0].path;
  return { places, def, ask: !!cfg.ask };
}
function child(dir, name) {
  if (!name || /[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') throw err('TypeError', 'Invalid name: ' + name);
  return inRoot(path.join(inRoot(dir), name));
}
async function statOrNull(p) { try { return await fsp.stat(p); } catch (e) { return null; } }
const mimeOf = n => ({ '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.json': 'application/json', '.txt': 'text/plain', '.md': 'text/markdown' })[path.extname(n).toLowerCase()] || '';

let awakeId = null;
const MEDIA_EXT = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg', 'm4a', 'mp3', 'wav', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wma'];
const picked = new Set(); // originals chosen in Import many (only these may be copied)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const writes = new Map(); let writeSeq = 0;
const api = {
  async root() { return placesState(); },
  async locations() { return detectLocations(); },
  async addPlace(key, makeDefault) {
    let p, kind = key;
    if (key === 'other') {
      const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for your recordings', properties: ['openDirectory', 'createDirectory'], defaultPath: cfg.def || undefined });
      if (r.canceled || !r.filePaths[0]) throw err('AbortError', 'No folder chosen');
      p = r.filePaths[0];
    } else {
      const l = detectLocations().find(x => x.key === key); if (!l) throw err('NotFoundError', 'That location was not found on this laptop');
      p = l.path;
    }
    await fsp.mkdir(p, { recursive: true });
    if (!cfg.places.some(x => path.resolve(x.path) === path.resolve(p))) cfg.places.push({ path: p, kind });
    if (makeDefault || !cfg.def) cfg.def = p;
    await saveCfg(); return placesState();
  },
  async removePlace(p) { cfg.places = cfg.places.filter(x => x.path !== p); if (cfg.def === p) cfg.def = cfg.places[0] ? cfg.places[0].path : undefined; await saveCfg(); return placesState(); },
  async setDefault(p) { if (cfg.places.some(x => x.path === p)) { cfg.def = p; await saveCfg(); } return placesState(); },
  async setAsk(on) { cfg.ask = !!on; await saveCfg(); return placesState(); },
  async dir(parent, name, create) {
    const p = child(parent, name); const s = await statOrNull(p);
    if (s) { if (!s.isDirectory()) throw err('TypeMismatchError', name + ' is a file'); return p; }
    if (!create) throw err('NotFoundError', name + ' not found');
    await fsp.mkdir(p); return p;
  },
  async file(parent, name, create) {
    const p = child(parent, name); const s = await statOrNull(p);
    if (s) { if (s.isDirectory()) throw err('TypeMismatchError', name + ' is a folder'); return p; }
    if (!create) throw err('NotFoundError', name + ' not found');
    await fsp.writeFile(p, ''); return p;
  },
  async list(dir) {
    const d = inRoot(dir); const out = [];
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name.includes('.part-') || e.name === 'desktop.ini') continue;
      if (e.isDirectory() || e.isFile()) out.push({ name: e.name, path: path.join(d, e.name), dir: e.isDirectory() });
    }
    return out;
  },
  async read(p) { const f = inRoot(p); const [buf, s] = await Promise.all([fsp.readFile(f), fsp.stat(f)]); return { buf, mtime: s.mtimeMs, type: mimeOf(f) }; },
  async stat(p) { const s = await fsp.stat(inRoot(p)); return { size: s.size, mtime: s.mtimeMs }; },
  async remove(dir, name, recursive) {
    const p = child(dir, name); const s = await statOrNull(p);
    if (!s) throw err('NotFoundError', name + ' not found');
    if (s.isDirectory() && !recursive && (await fsp.readdir(p)).length) throw err('InvalidModificationError', 'Folder is not empty');
    try { await shell.trashItem(p); } catch (e) { if (s.isDirectory()) await fsp.rm(p, { recursive: true, force: true }); else await fsp.unlink(p); }
  },
  async move(src, targetDir, name) {
    const from = inRoot(src), to = child(targetDir, name);
    if (await statOrNull(to)) throw err('InvalidModificationError', name + ' already exists');
    try { await fsp.rename(from, to); }
    catch (e) { if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e; await fsp.cp(from, to, { recursive: true, errorOnExist: true }); await fsp.rm(from, { recursive: true, force: true }); }
    return to;
  },
  async openWrite(p) {
    const f = inRoot(p); const tmp = f + '.part-' + process.pid + '-' + (++writeSeq);
    const fh = await fsp.open(tmp, 'w'); const id = writeSeq; writes.set(id, { fh, tmp, f, n: 0 }); return id;
  },
  async writeChunk(id, data) { const w = writes.get(id); if (!w) throw err('InvalidStateError', 'Write closed'); const b = Buffer.from(data); await w.fh.write(b, 0, b.length); w.n += b.length; },
  async closeWrite(id) {
    const w = writes.get(id); if (!w) throw err('InvalidStateError', 'Write closed'); writes.delete(id);
    await w.fh.sync(); await w.fh.close();
    const s = await fsp.stat(w.tmp);
    if (s.size !== w.n) { await fsp.unlink(w.tmp).catch(() => {}); throw err('InvalidStateError', `Saved file is incomplete (${s.size} of ${w.n} bytes)`); }
    await fsp.rename(w.tmp, w.f);
    return w.n;
  },
  async abortWrite(id) { const w = writes.get(id); if (!w) return; writes.delete(id); await w.fh.close().catch(() => {}); await fsp.unlink(w.tmp).catch(() => {}); },
  async sources() {
    sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    return sources.filter(s => !win || s.id !== win.getMediaSourceId()).map(s => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.toDataURL() }));
  },
  async chooseSource(id) { chosenSource = sources.find(s => s.id === id) || null; if (!chosenSource) throw err('NotFoundError', 'That window has closed'); return true; },
  async setTheme(t) { nativeTheme.themeSource = ['light', 'dark'].includes(t) ? t : 'system'; cfg.theme = nativeTheme.themeSource; await saveCfg(); return true; },
  async logError(where, message) {
    const line = new Date().toISOString() + ' [' + String(where).slice(0, 40) + '] ' + String(message).replace(/\s+/g, ' ').slice(0, 1000) + '\n';
    const f = path.join(app.getPath('userData'), 'errors.log');
    try { const st = await statOrNull(f); if (st && st.size > 200000) await fsp.writeFile(f, ''); await fsp.appendFile(f, line); } catch (e) {}
    return true;
  },
  async readErrors() { try { return (await fsp.readFile(path.join(app.getPath('userData'), 'errors.log'), 'utf8')).trim().split('\n').slice(-30).join('\n'); } catch (e) { return ''; } },
  async recording(on) {
    recording = !!on; updateTray();
    // keep the laptop awake while recording (a sleeping laptop stops the recording and its Hub status)
    if (recording && awakeId === null) awakeId = powerSaveBlocker.start('prevent-app-suspension');
    if (!recording && awakeId !== null) { try { powerSaveBlocker.stop(awakeId); } catch (e) {} awakeId = null; }
    return true;
  },
  async openExternal(url) { if (/^https:\/\//.test(url)) await shell.openExternal(url); return true; },
  async installUpdate() { if (recording) throw err('InvalidStateError', 'Stop the recording first'); quitting = true; setImmediate(() => require('electron-updater').autoUpdater.quitAndInstall(true, true)); return true; },
  async screenAccess() {
    if (!IS_MAC) return 'granted';
    return systemPreferences.getMediaAccessStatus('screen');
  },
  async openScreenSettings() { if (IS_MAC) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'); return true; },
  async checkUpdates() { if (!au) return { state: 'unsupported', portable: !!process.env.PORTABLE_EXECUTABLE_DIR }; if (updState.state === 'downloading' || updState.state === 'ready') return updState; au.checkForUpdates().catch(e => sendUpd({ state: 'error', msg: String(e.message || e).slice(0, 200) })); return { state: 'checking' }; },
  async updStatus() { return au ? updState : { state: 'unsupported', portable: !!process.env.PORTABLE_EXECUTABLE_DIR }; },
  async info() { return { hotkey: keyLabel(HOTKEY), pausekey: keyLabel(PAUSEKEY), keys: { rec: HOTKEY, pause: PAUSEKEY }, version: app.getVersion() }; },
  // Change the start/stop and pause shortcuts (Settings). Empty = back to the default.
  async setKeys(k) {
    const want = { rec: (k && k.rec) || DEF_KEYS.rec, pause: (k && k.pause) || DEF_KEYS.pause };
    if (want.rec === want.pause) throw err('Error', 'The two shortcuts must be different.');
    globalShortcut.unregister(HOTKEY); globalShortcut.unregister(PAUSEKEY);
    const okRec = globalShortcut.register(want.rec, hotkey), okPause = globalShortcut.register(want.pause, pauseKey);
    if (!okRec || !okPause) {
      if (okRec) globalShortcut.unregister(want.rec); if (okPause) globalShortcut.unregister(want.pause);
      globalShortcut.register(HOTKEY, hotkey); globalShortcut.register(PAUSEKEY, pauseKey);
      throw err('Error', (okRec ? keyLabel(want.pause) : keyLabel(want.rec)) + ' is already used by another app. Try another combination.');
    }
    HOTKEY = want.rec; PAUSEKEY = want.pause; cfg.keys = want; await saveCfg(); updateTray();
    return { hotkey: keyLabel(HOTKEY), pausekey: keyLabel(PAUSEKEY), keys: want };
  },
  // Is the window being recorded still open? (the recording stops when it closes)
  // 1.4: which apps are using the microphone right now (Windows keeps this in the registry). [] elsewhere.
  async micUse() {
    if (process.platform !== 'win32') return [];
    const out = await new Promise(res => require('child_process').execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone', '/s'], { windowsHide: true, timeout: 8000, maxBuffer: 4e6 }, (e, so) => res(e ? '' : so)));
    const apps = []; let key = '', start = 0;
    for (const line of out.split(/\r?\n/)) {
      if (/^HKEY_/.test(line)) { key = line.split('\\').pop(); start = 0; continue; }
      const m = line.match(/^\s+LastUsedTime(Start|Stop)\s+REG_QWORD\s+0x([0-9a-f]+)/i); if (!m) continue;
      if (m[1] === 'Start') start = parseInt(m[2], 16);
      else if (start && parseInt(m[2], 16) === 0) apps.push(key.replace(/#/g, '\\'));
    }
    const me = process.execPath.toLowerCase();
    return apps.filter(a => a.toLowerCase() !== me).map(a => { const l = a.toLowerCase();
      return /zoom/.test(l) ? 'Zoom' : /teams/.test(l) ? 'Microsoft Teams' : /webex/.test(l) ? 'Webex' : /slack/.test(l) ? 'Slack' : /skype/.test(l) ? 'Skype' : /whatsapp/.test(l) ? 'WhatsApp'
        : /chrome|msedge|firefox|brave|opera|arc/.test(l) ? 'your browser (Google Meet or another call)' : null; }).filter((v, i, x) => v && x.indexOf(v) === i);
  },
  async sourceAlive(id) {
    if (!String(id || '').startsWith('window:')) return true;
    try { const list = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }); return list.some(s => s.id === id); }
    catch (e) { return true; }
  },
  async showWindow() { showWin(); return true; },
  // Import many: pick files or a folder of recordings; the originals are only read, never changed or deleted.
  async pickMedia(kind) {
    const r = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Choose a folder of recordings', properties: ['openDirectory'] }
      : { title: 'Choose recordings to import', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video and audio', extensions: MEDIA_EXT }] });
    if (r.canceled || !r.filePaths.length) return [];
    const out = [];
    const walk = async (p, depth) => {
      let st; try { st = await fsp.stat(p); } catch (e) { return; }
      if (st.isDirectory()) {
        if (depth > 4 || out.length >= 2000) return;
        let names = []; try { names = await fsp.readdir(p); } catch (e) { return; }
        for (const n of names.sort()) if (!n.startsWith('.')) await walk(path.join(p, n), depth + 1);
      } else if (MEDIA_EXT.includes(path.extname(p).slice(1).toLowerCase())) { picked.add(path.resolve(p)); out.push({ path: p, name: path.basename(p), size: st.size, mtime: st.mtimeMs }); }
    };
    for (const p of r.filePaths) await walk(p, 0);
    return out;
  },
  // Copy one picked original into a meeting folder (streamed, so big videos don't fill the memory)
  async importCopy(src, destDir, name) {
    const from = path.resolve(src); if (!picked.has(from)) throw err('SecurityError', 'Choose the file again with Import many');
    const to = inRoot(path.join(destDir, name));
    await fsp.copyFile(from, to);
    return (await fsp.stat(to)).size;
  },
  async saveCopy(src, name) {
    const f = inRoot(src);
    const r = await dialog.showSaveDialog(win, { title: 'Save a copy', defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'File', extensions: [path.extname(f).slice(1) || 'm4a'] }] });
    if (r.canceled || !r.filePath) throw err('AbortError', 'Cancelled');
    await fsp.copyFile(f, r.filePath); shell.showItemInFolder(r.filePath); return r.filePath;
  },
  async showInFolder(p) { shell.showItemInFolder(inRoot(p)); return true; },
  async diskFree(p) { try { const st = await fsp.statfs(inRoot(p)); return st.bavail * st.bsize; } catch (e) { return -1; } },
  async archiveTo(dirs) {
    const r = await dialog.showOpenDialog(win, { title: 'Choose where to move these meetings (for example an external drive)', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) throw err('AbortError', 'Cancelled');
    const dest = r.filePaths[0]; const done = [];
    for (const d of dirs) { const from = inRoot(d); let to = path.join(dest, path.basename(from)); let i = 2; while (await statOrNull(to)) to = path.join(dest, path.basename(from) + ' (' + i++ + ')');
      try { await fsp.rename(from, to); } catch (e) { if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e; await fsp.cp(from, to, { recursive: true, errorOnExist: true }); await fsp.rm(from, { recursive: true, force: true }); }
      done.push(d); }
    return { dest, done };
  },
  async exportDoc({ format, name, blocks }) {
    const ext = format === 'pdf' ? 'pdf' : 'docx';
    const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: path.join(app.getPath('documents'), name + '.' + ext), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) throw err('AbortError', 'Cancelled');
    if (format === 'pdf') {
      const h = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      let body = '', inList = false;
      for (const b of blocks) {
        if (b.t !== 'li' && inList) { body += '</ul>'; inList = false; }
        if (b.t === 'h1') body += `<h1>${h(b.x)}</h1>`; else if (b.t === 'h2') body += `<h2>${h(b.x)}</h2>`; else if (b.t === 'meta') body += `<p class="meta">${h(b.x)}</p>`;
        else if (b.t === 'li') { if (!inList) { body += '<ul>'; inList = true; } body += `<li>${h(b.x)}</li>`; }
        else if (b.t === 'line') body += `<p class="ln"><span class="t">${h(b.time)}</span> ${b.who ? `<b>${h(b.who)}:</b> ` : ''}${h(b.x)}</p>`;
        else body += `<p>${h(b.x)}</p>`;
      }
      if (inList) body += '</ul>';
      const html = `<!doctype html><meta charset="utf-8"><style>body{font-family:"Segoe UI",Arial,"Nirmala UI",sans-serif;font-size:11pt;color:#1f2a24;margin:0}h1{font-size:18pt;margin:0 0 4pt}h2{font-size:13pt;margin:16pt 0 6pt;color:#3f7d63}.meta{color:#666;margin:0 0 12pt}ul{margin:0;padding-left:18pt}li{margin:3pt 0}.ln{margin:4pt 0}.t{color:#888;font-size:9pt}</style>${body}`;
      const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
      try { await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)); const pdf = await pw.webContents.printToPDF({ pageSize: 'A4', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } }); await fsp.writeFile(r.filePath, pdf); }
      finally { pw.destroy(); }
    } else {
      const D = require('docx'); const kids = [];
      for (const b of blocks) {
        if (b.t === 'h1') kids.push(new D.Paragraph({ text: b.x, heading: D.HeadingLevel.TITLE }));
        else if (b.t === 'h2') kids.push(new D.Paragraph({ text: b.x, heading: D.HeadingLevel.HEADING_2 }));
        else if (b.t === 'meta') kids.push(new D.Paragraph({ children: [new D.TextRun({ text: b.x, color: '666666' })] }));
        else if (b.t === 'li') kids.push(new D.Paragraph({ text: b.x, bullet: { level: 0 } }));
        else if (b.t === 'line') kids.push(new D.Paragraph({ children: [new D.TextRun({ text: b.time + '  ', color: '888888', size: 18 }), ...(b.who ? [new D.TextRun({ text: b.who + ': ', bold: true })] : []), new D.TextRun(b.x)] }));
        else kids.push(new D.Paragraph({ text: b.x }));
      }
      const doc = new D.Document({ styles: { default: { document: { run: { font: 'Segoe UI', size: 22 } } } }, sections: [{ children: kids }] });
      await fsp.writeFile(r.filePath, await D.Packer.toBuffer(doc));
    }
    shell.showItemInFolder(r.filePath); return r.filePath;
  },
  async sendFeedback(fb) {
    let errors = (await api.readErrors()).split('\n').slice(-15).join('\n');
    for (const t of (fb.hide || []).map(String).filter(t => t.length > 2).sort((a, b) => b.length - a.length)) errors = errors.split(t).join('(meeting)');
    const payload = { type: String(fb.type || '').slice(0, 20), message: String(fb.message || '').slice(0, 5000), contact: String(fb.contact || '').slice(0, 200),
      version: app.getVersion(), os: process.platform + ' ' + require('os').release(), errors, sentAt: new Date().toISOString() };
    if (FEEDBACK_URL) {
      const r = await net.fetch(FEEDBACK_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) });
      if (!r.ok) throw err('Error', 'Could not send (' + r.status + '). Check your internet and try again.');
      let j = {}; try { j = await r.json(); } catch (e) {}
      if (j.ok === false) throw err('Error', 'Could not send right now. Try again in a few minutes.');
      return 'sent';
    }
    const body = `${payload.message}\n\nFrom: ${payload.contact || '(not given)'}\nApp ${payload.version} · ${payload.os}\n\nRecent errors:\n${errors || '(none)'}`;
    await shell.openExternal(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(FEEDBACK_EMAIL)}&su=${encodeURIComponent('Meeting Recorder feedback: ' + payload.type)}&body=${encodeURIComponent(body.slice(0, 1800))}`);
    return 'email';
  }
};
// Pro parts (Gemini, Hub, licence, Claude connection) live in pro/ and are left out of the open-source Free edition.
let pro = null;
try { pro = require('../pro/electron/pro.js')({ app, net, err, inRoot, mimeOf, sleep, fsp, path, shell, win: () => win, places: () => (placesState() || {}).places, allowImport: p => picked.add(path.resolve(p)) }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND') console.error(e); }
api.edition = async () => (pro ? 'pro' : 'free');
if (pro) Object.assign(api, pro.api);
for (const [k, fn] of Object.entries(api)) {
  ipcMain.handle('desk:' + k, async (e, ...a) => {
    if (!win || e.sender !== win.webContents) return { err: { name: 'SecurityError', message: 'Unknown sender' } };
    try { return { ok: await fn(...a) }; } catch (x) { return { err: { name: x.name || 'Error', message: x.message || String(x) } }; }
  });
}

/* ---------- tray ---------- */
function icon(name) {
  if (IS_MAC && name === 'tray.png') { const im = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'trayTemplate.png')); im.setTemplateImage(true); return im; }
  const im = nativeImage.createFromPath(path.join(__dirname, '..', 'build', name)); return IS_MAC ? im.resize({ width: 18, height: 18 }) : im;
}
function updateTray() {
  if (!tray) return;
  tray.setImage(icon(recording ? 'tray-rec.png' : 'tray.png'));
  tray.setToolTip(recording ? 'NiRS Meeting Recorder — recording' : 'NiRS Meeting Recorder');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open NiRS Meeting Recorder', click: showWin },
    { label: (recording ? 'Stop and save recording' : 'New recording') + '   (' + keyLabel(HOTKEY) + ')', click: hotkey },
    { type: 'separator' },
    { label: 'Quit', click: () => { if (recording) { showWin(); dialog.showMessageBox(win, { type: 'warning', message: 'A recording is in progress.', detail: 'Stop and save it first, then quit.' }); return; } quitting = true; app.quit(); } }
  ]));
}
function hotkey() { showWin(); if (win) win.webContents.send('desk:hotkey'); }
function pauseKey() { if (win) win.webContents.send('desk:pause'); }

/* ---------- window ---------- */
function createWindow() {
  if (cfg.theme) nativeTheme.themeSource = cfg.theme;
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 640, minHeight: 440, title: 'NiRS Meeting Recorder', icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true, backgroundColor: (cfg.theme === 'dark' || (cfg.theme !== 'light' && nativeTheme.shouldUseDarkColors)) ? '#111312' : '#f6f6f3',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault(); win.hide();
    if (!hidNoticeShown && Notification.isSupported()) { hidNoticeShown = true; new Notification({ title: 'NiRS Meeting Recorder is still running', body: 'Find it in the system tray. Press ' + keyLabel(HOTKEY) + ' to start or stop a recording.' }).show(); }
  });
}

app.whenReady().then(() => {
  if (IS_MAC) Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(null);
  if (IS_MAC) systemPreferences.askForMediaAccess('microphone').catch(() => {});
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'clipboard-read'].includes(perm)));
  ses.setDisplayMediaRequestHandler((req, cb) => {
    const s = chosenSource || sources.find(x => x.id.startsWith('screen:'));
    chosenSource = null;
    if (!s) return cb({});
    cb({ video: s, audio: 'loopback' });
  });
  createWindow();
  tray = new Tray(icon('tray.png')); tray.on('click', showWin); updateTray();
  if (!globalShortcut.register(HOTKEY, hotkey)) console.warn('Hotkey unavailable: ' + HOTKEY);
  setupUpdates();
  if (pro) pro.licence.init().then(() => pro.claudeSync()).catch(e => console.error(e));
  if (!globalShortcut.register(PAUSEKEY, pauseKey)) console.warn('Hotkey unavailable: ' + PAUSEKEY);
});
app.on('before-quit', e => {
  if (recording) { e.preventDefault(); showWin(); dialog.showMessageBox(win, { type: 'warning', message: 'A recording is in progress.', detail: 'Stop and save it first, then quit.' }); return; }
  quitting = true;
});
app.on('activate', () => showWin());
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {});

/* ---------- automatic updates (installed copies only; checks the public releases page) ---------- */
let au = null, updState = { state: 'idle' };
function sendUpd(s) { updState = s; if (win) win.webContents.send('desk:updStatus', s); }
function setupUpdates() {
  if (!app.isPackaged || process.windowsStore || process.env.PORTABLE_EXECUTABLE_DIR || !['win32', 'darwin'].includes(process.platform)) return;
  try { au = require('electron-updater').autoUpdater; } catch (e) { return; }
  au.on('checking-for-update', () => sendUpd({ state: 'checking' }));
  au.on('update-not-available', () => sendUpd({ state: 'uptodate' }));
  au.on('update-available', info => sendUpd(IS_MAC ? { state: 'available', version: info.version } : { state: 'downloading', version: info.version, percent: 0 }));
  au.on('download-progress', p => sendUpd({ state: 'downloading', version: updState.version, percent: Math.round(p.percent || 0) }));
  au.on('update-downloaded', info => sendUpd({ state: 'ready', version: info.version }));
  if (IS_MAC) { au.autoDownload = false; au.on('update-available', info => { if (win) win.webContents.send('desk:updateManual', { version: info.version, url: 'https://github.com/RefiningApps/nirs-meeting-recorder/releases/latest/download/Meeting-Recorder-Mac.dmg' }); }); }
  else { au.autoDownload = true; au.autoInstallOnAppQuit = true; }
  au.on('update-downloaded', info => { if (win) win.webContents.send('desk:update', { version: info.version }); });
  au.on('error', e => { if (updState.state === 'checking' || updState.state === 'downloading') sendUpd({ state: 'error', msg: String(e && e.message || e).slice(0, 200) }); });
  const check = () => au.checkForUpdates().catch(() => {});
  setTimeout(check, 15000); setInterval(check, 6 * 3600 * 1000);
}
