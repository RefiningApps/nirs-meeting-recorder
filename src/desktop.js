/* Desktop app only: folder access through the app instead of Chrome, screen picker, hotkey, sound alerts. */
const DeskFS = window.desk ? (() => {
  const CH = 8 << 20;
  class FH {
    constructor(p, name) { this.kind = 'file'; this.path = p; this.name = name; }
    async getFile() { const r = await desk.read(this.path); return new File([r.buf], this.name, { lastModified: r.mtime, type: r.type }); }
    async createWritable() {
      const id = await desk.openWrite(this.path);
      const put = async d => {
        if (d && d.type === 'write') d = d.data;
        if (typeof d === 'string') d = new Blob([d]);
        if (d instanceof Blob) { for (let o = 0; o < d.size; o += CH) await desk.writeChunk(id, new Uint8Array(await d.slice(o, o + CH).arrayBuffer())); }
        else if (d instanceof ArrayBuffer) await desk.writeChunk(id, new Uint8Array(d));
        else if (ArrayBuffer.isView(d)) await desk.writeChunk(id, new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
      };
      return { write: put, close: () => desk.closeWrite(id), abort: () => desk.abortWrite(id) };
    }
    async isSameEntry(o) { return !!o && o.path === this.path; }
  }
  class DH {
    constructor(p, name) { this.kind = 'directory'; this.path = p; this.name = name; }
    async getDirectoryHandle(n, o = {}) { return new DH(await desk.dir(this.path, n, !!o.create), n); }
    async getFileHandle(n, o = {}) { return new FH(await desk.file(this.path, n, !!o.create), n); }
    async removeEntry(n, o = {}) { await desk.remove(this.path, n, !!o.recursive); }
    async move(target, newName) { if (target.multi) target = target.def; this.path = await desk.move(this.path, target.path, newName || this.name); this.name = newName || this.name; }
    async *entries() { for (const e of await desk.list(this.path)) yield [e.name, e.dir ? new DH(e.path, e.name) : new FH(e.path, e.name)]; }
    async *values() { for await (const [, h] of this.entries()) yield h; }
    async *keys() { for await (const [n] of this.entries()) yield n; }
    async queryPermission() { return 'granted'; }
    async requestPermission() { return 'granted'; }
    async isSameEntry(o) { return !!o && o.path === this.path; }
  }
  /* several save locations show as top-level folders; anything else goes to the usual place */
  class Multi {
    constructor(st) { this.kind = 'directory'; this.st = st; this.dirs = st.places.map(p => new DH(p.path, p.label)); this.def = this.dirs.find(d => d.path === st.def) || this.dirs[0]; this.name = this.def.name; this.multi = true; }
    async getDirectoryHandle(n, o) { return this.dirs.find(d => d.name === n) || this.def.getDirectoryHandle(n, o); }
    async getFileHandle(n, o) { return this.def.getFileHandle(n, o); }
    async removeEntry(n, o) { if (this.dirs.some(d => d.name === n)) throw Object.assign(new Error('Remove a save location in Settings'), { name: 'InvalidModificationError' }); return this.def.removeEntry(n, o); }
    async *entries() { for (const d of this.dirs) yield [d.name, d]; }
    async queryPermission() { return 'granted'; }
    async requestPermission() { return 'granted'; }
    async isSameEntry(o) { return o === this; }
  }
  const handleFor = st => { if (!st) return null; DeskFS.st = st; if (st.places.length > 1) return new Multi(st); const p = st.places[0]; return new DH(p.path, p.label); };
  return {
    st: null,
    async root() { return handleFor(await desk.root()); },
    async pick() { return handleFor(await desk.addPlace('other', true)); },
    async add(key, makeDefault) { return handleFor(await desk.addPlace(key, makeDefault)); },
    async remove(p) { return handleFor(await desk.removePlace(p)); },
    async setDefault(p) { return handleFor(await desk.setDefault(p)); },
    async setAsk(on) { return handleFor(await desk.setAsk(on)); },
    url(fh) { return 'file:///' + fh.path.split(/[\\/]/).map((s, i) => i === 0 && /:$/.test(s) ? s : encodeURIComponent(s)).join('/'); },
    /* in-app picker for the screen or window to record */
    async chooseSource(needPicture) {
      if (!(await macScreenOk())) throw Object.assign(new Error('Cancelled'), { name: 'NotAllowedError' });
      const list = await desk.sources();
      if (DeskFS.reuse) { DeskFS.reuse = false; const prev = list.find(x => x.id === DeskFS.lastSource); if (prev) { DeskFS.curSource = prev.id; return desk.chooseSource(prev.id); } }
      if (!needPicture) { const s = list.find(x => x.screen) || list[0]; if (!s) throw Object.assign(new Error('No screen found'), { name: 'NotFoundError' }); DeskFS.curSource = s.id; return desk.chooseSource(s.id); }
      // meeting windows first, then screens, then everything else
      const MEET = /\b(meet|zoom|teams|webex|whatsapp|skype|huddle|call)\b/i;
      const rank = s => (!s.screen && MEET.test(s.name) ? 0 : s.screen ? 1 : 2);
      list.sort((a, b) => rank(a) - rank(b));
      return new Promise((resolve, reject) => {
        const ov = document.createElement('div');
        ov.className = 'deskPick';
        ov.innerHTML = `<div class="card"><h2>What should the video show?</h2>
          <p class="muted small">All sound from this laptop is recorded either way, even with headphones on. If you pick a window, the recording stops by itself when that window closes.</p>
          <p class="small tip" style="margin:6px 0 0">Meeting in a Chrome tab? Drag that tab out of Chrome so it becomes its own window, then pick that window here. Only that meeting is recorded, and closing it stops the recording.</p>
          <div class="deskGrid">${list.map(s => `<button class="deskSrc" data-id="${esc(s.id)}"><img src="${s.thumb}" alt=""><span>${s.screen ? '🖥 ' : ''}${esc(s.name)}</span></button>`).join('')}</div>
          <div class="row" style="margin-top:12px"><button class="btn" id="deskCancel">Cancel</button></div></div>`;
        document.body.appendChild(ov);
        const done = (ok, id) => { ov.remove(); if (ok) DeskFS.lastSource = id; if (!ok) return reject(Object.assign(new Error('Cancelled'), { name: 'NotAllowedError' })); DeskFS.curSource = id; desk.chooseSource(id).then(resolve, reject); };
        ov.querySelectorAll('.deskSrc').forEach(b => b.onclick = () => done(true, b.dataset.id));
        ov.querySelector('#deskCancel').onclick = () => done(false);
        ov.onclick = e => { if (e.target === ov) done(false); }; // click outside the box to cancel
        const onKey = e => { if (e.key === 'Escape') { document.removeEventListener('keydown', onKey); if (ov.isConnected) done(false); } };
        document.addEventListener('keydown', onKey);
      });
    }
  };
})() : null;

/* warn during a recording when one side has gone quiet or stopped */
function watchSound(rec) {
  const quiet = { sys: 0, mic: 0 }, warned = {}; let silentFor = 0;
  const limit = { sys: 60, mic: 120 };
  const show = (k, dead) => {
    const who = k === 'sys' ? 'the others (computer sound)' : 'your microphone';
    const msg = dead ? `Recording of ${who} has stopped. Check your ${k === 'sys' ? 'speakers or headphones' : 'microphone'} and consider restarting the recording.`
      : `No sound from ${who} for ${limit[k] / 60} minute${limit[k] > 60 ? 's' : ''}. If people are talking, check ${k === 'sys' ? 'the meeting sound is playing on this laptop' : 'your microphone is not muted'}.`;
    const box = document.getElementById('soundWarn');
    if (box) { box.textContent = '⚠ ' + msg; box.hidden = false; }
    if (!document.hasFocus() && 'Notification' in window) try { new Notification('NiRS Meeting Recorder', { body: msg }); } catch (e) {}
  };
  const hide = () => { if (!Object.values(warned).some(Boolean)) { const b = document.getElementById('soundWarn'); if (b) b.hidden = true; } };
  const t = setInterval(() => {
    if (state.rec !== rec) return clearInterval(t);
    if (rec.paused) return;
    for (const k of ['sys', 'mic']) {
      const node = k === 'sys' ? rec.sys : rec.mc; if (!node) continue;
      const tr = k === 'sys' ? rec.display && rec.display.getAudioTracks()[0] : rec.mic && rec.mic.getAudioTracks()[0];
      const dead = !!tr && tr.readyState === 'ended';
      quiet[k] = level(node.a) > 0.003 ? 0 : quiet[k] + 1;
      if (dead || quiet[k] >= limit[k]) { if (!warned[k]) { warned[k] = true; show(k, dead); } }
      else if (warned[k] && quiet[k] === 0) { warned[k] = false; hide(); }
    }
    // nobody speaking (neither the meeting sound nor the microphone): ask whether the meeting is over
    const n = silenceMinutes(), heard = (rec.sys ? quiet.sys === 0 : false) || (rec.mc ? quiet.mc === 0 : false);
    if (heard) { silentFor = 0; closeSilencePrompt(); } else silentFor++;
    if (n && silentFor >= n * 60) { silentFor = 0; silencePrompt(rec); }
  }, 1000);
}

if (window.desk) {
  desk.onGemProgress(d => { const tx = state.gemTx; if (tx) { tx.msg = d.msg; tx.frac = d.frac; updateTxUI(); } });
  if (desk.onMedia) desk.onMedia(d => { const tx = state.gemTx; if (tx && d.msg) { tx.msg = d.msg; tx.frac = d.frac; updateTxUI(); } if (state.mediaUI) state.mediaUI(d); });
  desk.onHotkey(() => {
    if (state.rec) return stopRecording();
    if (state.view === 'check') { const g = $('#btnGo'); if (g && !g.disabled) g.click(); return; }
    if (state.view === 'new') { const s = $('#btnStart'); if (s && !s.disabled) s.click(); }
  });
}

/* ---------- first run: where to save ---------- */
async function renderSetup() {
  const locs = await desk.locations();
  const pre = (locs.find(l => l.key === 'gdrive') || locs[0]).key;
  $('#main').innerHTML = `<div class="wrap"><h1>Where should recordings be saved?</h1>
    <p class="sub">Video, audio, transcripts and notes are saved as ordinary files you own. You can add more places later in Settings.</p>
    <div class="card">${locs.map(l => `<label class="choice"><input type="radio" name="loc" value="${l.key}" ${l.key === pre ? 'checked' : ''}><div><b>${esc(l.label)}</b><div class="d">${esc(l.path)}</div></div></label>`).join('')}
      <label class="choice"><input type="radio" name="loc" value="other"><div><b>Another folder…</b><div class="d">Any folder on this laptop, a USB drive or another cloud app's folder.</div></div></label></div>
    <div class="card"><h2>Each time you record</h2>
      <label class="choice"><input type="radio" name="ask" value="0" checked><div><b>Always save here</b></div></label>
      <label class="choice"><input type="radio" name="ask" value="1"><div><b>Ask me where to save</b><div class="d">You pick a place or folder before each recording.</div></div></label></div>
    <div class="row"><button class="btn primary big" id="setupGo">Continue</button><span class="small muted" id="connMsg"></span></div>
    ${state.pending.length ? pendingCard() : ''}</div>`;
  if (state.pending.length) bindPending();
  $('#setupGo').onclick = async () => {
    try {
      Drive.root = await DeskFS.add(document.querySelector('input[name=loc]:checked').value, true);
      Drive.root = await DeskFS.setAsk(document.querySelector('input[name=ask]:checked').value === '1');
      await afterConnect();
    } catch (e) { if (e.name !== 'AbortError') $('#connMsg').textContent = e.message; }
  };
}

/* ---------- settings: save places + transcript engine ---------- */
let placesChanged = false;
async function drawPlaces() {
  const box = $('#placesBox'); const st = DeskFS.st; if (!box || !st) return;
  const locs = (await desk.locations()).filter(l => !st.places.some(p => p.path === l.path));
  box.innerHTML = st.places.map(p => `<div class="row" style="margin:4px 0"><label style="flex:1"><input type="radio" name="defPlace" value="${esc(p.path)}" ${p.path === st.def ? 'checked' : ''}> <b>${esc(p.label)}</b> <span class="small muted">${esc(p.path)}</span></label>
      ${st.places.length > 1 ? `<button class="btn small ghost" data-rmplace="${esc(p.path)}" title="Stop using this place (files stay where they are)">Remove</button>` : ''}</div>`).join('')
    + `<p class="small muted">${st.places.length > 1 ? 'The ticked place is the usual place. ' : ''}Removing a place doesn't delete its files.</p>
    <div class="row"><select id="addPlace"><option value="">+ Add a place…</option>${locs.map(l => `<option value="${l.key}">${esc(l.label)}</option>`).join('')}<option value="other">Another folder…</option></select></div>
    <div class="row" style="margin-top:6px"><label><input type="radio" name="askMode" value="0" ${st.ask ? '' : 'checked'}> Always save to the usual place</label>
      <label><input type="radio" name="askMode" value="1" ${st.ask ? 'checked' : ''}> Ask me each time</label></div>`;
  const apply = async fn => { if (state.rec) return toast('Stop the recording first', true); try { Drive.root = await fn(); placesChanged = true; } catch (e) { if (e.name !== 'AbortError') toast(e.message, true); } drawPlaces(); };
  box.querySelectorAll('input[name=defPlace]').forEach(r => r.onchange = () => apply(() => DeskFS.setDefault(r.value)));
  box.querySelectorAll('[data-rmplace]').forEach(b => b.onclick = () => apply(() => DeskFS.remove(b.dataset.rmplace)));
  $('#addPlace').onchange = e => { const v = e.target.value; if (v) apply(() => DeskFS.add(v, false)); };
  box.querySelectorAll('input[name=askMode]').forEach(r => r.onchange = () => apply(() => DeskFS.setAsk(r.value === '1')));
}
if (window.desk) {
  document.addEventListener('DOMContentLoaded', () => {
    const eb = $('#engineBox'); if (!eb) return; eb.hidden = false;
    const ce = $('#cpErrs'); if (ce) { ce.hidden = false; ce.onclick = async () => { const t = await desk.readErrors(); if (!t) return toast('No errors recorded.'); copyText(t); }; }
    $('#gemTest').onclick = async () => {
      const k = $('#gemKey').value.trim(), msg = $('#gemMsg'); if (!k) { msg.textContent = 'Paste a key first.'; return; }
      msg.textContent = 'Checking…';
      try { await desk.geminiCheck(k, $('#gemModel').value.trim() || undefined); msg.textContent = '✓ Key works'; }
      catch (e) { msg.textContent = e.message; }
    };
    $('#settings').addEventListener('close', () => { if (placesChanged) { placesChanged = false; state.folder = ''; afterConnect(); } });
  });
}

/* ---------- layout: divider, narrow-window menu, pinned header ---------- */
function watchTabs() {
  const bar = $('#tabsBar'), main = $('#main'); if (!bar || !main) return;
  const upd = () => { const st = bar.getBoundingClientRect().top <= main.getBoundingClientRect().top + 1 && main.scrollTop > 40; bar.classList.toggle('stuck', st);
    const p = $('#player'), b = $('#miniPlay'); if (p && b) b.textContent = p.paused ? '▶' : '❚❚'; };
  main.onscroll = upd; upd();
  const mp = $('#miniPlay'); if (mp) mp.onclick = () => { const p = $('#player'); if (!p) return; p.paused ? p.play().catch(() => {}) : p.pause(); setTimeout(upd, 50); };
}
(() => {
  const root = document.documentElement;
  const setW = w => { w = Math.max(220, Math.min(520, w)); root.style.setProperty('--side-w', w + 'px'); return w; };
  try { const w = +localStorage.getItem('mr_side_w'); if (w) setW(w); } catch (e) {}
  const sp = document.getElementById('split');
  if (sp) {
    sp.onmousedown = e => { e.preventDefault(); sp.classList.add('drag'); document.body.classList.add('resizing');
      const mv = ev => { const w = setW(ev.clientX); try { localStorage.setItem('mr_side_w', w); } catch (x) {} };
      const up = () => { sp.classList.remove('drag'); document.body.classList.remove('resizing'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up); };
    sp.ondblclick = () => { root.style.removeProperty('--side-w'); try { localStorage.removeItem('mr_side_w'); } catch (e) {} };
  }
  const tg = document.getElementById('sideTog'); if (tg) tg.onclick = () => document.body.classList.toggle('side-open');
  document.addEventListener('click', e => { if (document.body.classList.contains('side-open') && !e.target.closest('aside') && !e.target.closest('#sideTog') && !e.target.closest('.pop')) document.body.classList.remove('side-open'); });

  /* theme and text size */
  const applyTheme = t => { if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme; if (window.desk && desk.setTheme) desk.setTheme(t || 'system').catch(() => {});
    document.querySelectorAll('#themeSeg [data-th]').forEach(b => b.classList.toggle('on', b.dataset.th === (t || 'system'))); };
  const getT = () => { try { return localStorage.getItem('mr_theme') || 'system'; } catch (e) { return 'system'; } };
  applyTheme(getT());
  document.querySelectorAll('#themeSeg [data-th]').forEach(b => b.onclick = () => { try { localStorage.setItem('mr_theme', b.dataset.th); } catch (e) {} applyTheme(b.dataset.th); });
  const STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6];
  let z = 1; try { z = +localStorage.getItem('mr_zoom') || 1; } catch (e) {}
  const setZ = v => { z = Math.max(STEPS[0], Math.min(STEPS[STEPS.length - 1], v)); if (window.desk && desk.setZoom) desk.setZoom(z); else document.body.style.zoom = z;
    try { localStorage.setItem('mr_zoom', z); } catch (e) {} const zv = document.getElementById('zVal'); if (zv) zv.textContent = Math.round(z * 100) + '%'; };
  const step = d => { const i = STEPS.findIndex(s => s >= z - 0.001); setZ(STEPS[Math.max(0, Math.min(STEPS.length - 1, (i < 0 ? 2 : i) + d))]); };
  setZ(z);
  const zi = document.getElementById('zIn'), zo = document.getElementById('zOut'); if (zi) zi.onclick = () => step(1); if (zo) zo.onclick = () => step(-1);
  addEventListener('keydown', e => { if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); step(1); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); step(-1); } else if (e.key === '0') { e.preventDefault(); setZ(1); } });
  addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); step(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
})();

/* ---------- recording bar: shown while recording when you look at something else ---------- */
function updateRecBar() {
  let bar = document.getElementById('recBarTop');
  const rec = state.rec, show = !!rec && state.view !== 'recording';
  document.body.classList.toggle('recbar-on', show);
  if (!show) { if (bar) { bar.hidden = true; bar.style.display = 'none'; } return; }
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'recBarTop'; bar.className = 'recbar-top';
    bar.innerHTML = `<span class="pulse"></span><b id="rbTime">0:00</b><span class="rb-m"><i id="rbSys"></i></span><span class="rb-m"><i id="rbMic"></i></span>
      <span class="rb-t small" id="rbTitle"></span><span style="flex:1"></span>
      <button class="btn small" id="rbOpen">Back to recording</button><button class="btn small" id="rbPause">❚❚ Pause</button><button class="btn small" id="rbNext">Stop &amp; start next</button><button class="btn small rec" id="rbStop">■ Stop &amp; save</button>`;
    document.body.appendChild(bar);
    bar.querySelector('#rbOpen').onclick = () => { if (state.rec) renderRecording(); };
    bar.querySelector('#rbPause').onclick = () => { togglePause(); updateRecBar(); };
    bar.querySelector('#rbNext').onclick = () => stopRecording(true);
    bar.querySelector('#rbStop').onclick = () => stopRecording();
    setInterval(() => { const r = state.rec; if (!r || bar.hidden) return; $('#rbTime').textContent = fmt(elapsed(r));
      const sv = r.sys ? Math.min(100, level(r.sys.a) * 400) : 0, mv = r.mc ? Math.min(100, level(r.mc.a) * 400) : 0;
      $('#rbSys').style.width = sv + '%'; $('#rbMic').style.width = mv + '%'; }, 250);
  }
  bar.hidden = false; bar.style.display = ''; bar.classList.toggle('paused', !!rec.paused);
  $('#rbTitle').textContent = rec.opts.title; $('#rbPause').textContent = rec.paused ? '▶ Resume' : '❚❚ Pause';
}
if (window.desk) {
  desk.onPause && desk.onPause(() => { if (state.rec) { togglePause(); updateRecBar(); toast(state.rec.paused ? 'Recording paused' : 'Recording resumed'); } });
}
function toastAct(msg, label, fn) {
  toast(msg); const t = document.querySelector('.toast'); if (!t) return; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 9000);
  const b = document.createElement('button'); b.className = 'btn small'; b.style.marginLeft = '10px'; b.textContent = label; b.onclick = () => { t.remove(); fn(); }; t.appendChild(b);
}

if (window.desk && desk.onUpdate) desk.onUpdate(d => {
  const go = () => { if (state.rec) return toast('The update installs after your recording. Stop the recording, then restart.', true); desk.installUpdate().catch(e => toast(e.message, true)); };
  toastAct(`Version ${d.version} is ready. It installs when you restart the app.`, 'Restart now', go);
});

/* ---------- Settings: version, check for updates, close by ✕ or clicking outside ---------- */
function updText(d) {
  const v = d.version ? ' ' + d.version : '';
  return ({ checking: 'Checking…', uptodate: 'You have the latest version.', downloading: `Downloading version${v}… ${d.percent || 0}%`, ready: `Version${v} is ready.`, available: `Version${v} is available.`,
    error: 'Could not check for updates. Check your internet connection and try again.', unsupported: d.portable ? 'This portable copy does not update itself. Download the installer to get updates.' : 'Updates are only checked in the installed app.' })[d.state] || '';
}
function drawUpd(d) {
  const m = $('#updMsg'), b = $('#updChk'); if (!m || !b) return;
  m.innerHTML = esc(updText(d)) + (d.state === 'ready' ? ' <button class="btn small primary" id="updGo">Restart now</button>' : '') +
    (d.state === 'available' && IS_MAC ? ' <a class="btn small primary" href="https://github.com/RefiningApps/nirs-meeting-recorder/releases/latest/download/Meeting-Recorder-Mac.dmg" target="_blank" rel="noopener">Download</a>' : '');
  b.disabled = d.state === 'checking' || d.state === 'downloading';
  const g = $('#updGo'); if (g) g.onclick = () => { if (state.rec) return toast('The update installs after your recording. Stop the recording, then restart.', true); desk.installUpdate().catch(e => toast(e.message, true)); };
}
if (window.desk && desk.checkUpdates) {
  const dlg = document.getElementById('settings'), byId = x => document.getElementById(x);
  dlg.addEventListener('click', e => { if (e.target !== dlg) return; const r = dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close(); });
  byId('setX').onclick = () => dlg.close();
  byId('updChk').onclick = async () => drawUpd(await desk.checkUpdates());
  desk.onUpdStatus(d => drawUpd(d));
  const ob = new MutationObserver(async () => { if (!dlg.open) return; const i = await desk.info(); byId('appVer').textContent = 'Version ' + i.version + ' ·'; drawUpd(await desk.updStatus()); });
  ob.observe(dlg, { attributes: true, attributeFilter: ['open'] });
}

/* ---------- Mac: wording, screen permission, update notice ---------- */
const IS_MAC = !!(window.desk && desk.platform === 'darwin');
if (IS_MAC) {
  const SWAP = [[/Ctrl \+ Alt \+ /g, '⌘ ⌥ '], [/Ctrl \+ Plus/g, '⌘ +'], [/Ctrl \+ Minus/g, '⌘ −'], [/Ctrl \+ 0/g, '⌘ 0'], [/Recycle Bin/g, 'Trash'], [/Match Windows/g, 'Match system'], [/File Explorer/g, 'Finder'], [/\bthis laptop\b/g, 'this Mac'], [/\bThis laptop\b/g, 'This Mac']];
  const fix = s => SWAP.reduce((a, [r, t]) => a.replace(r, t), s);
  const walk = root => { const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = tw.nextNode())) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
    (root.querySelectorAll ? root.querySelectorAll('[title],[placeholder]') : []).forEach(el => { ['title', 'placeholder'].forEach(a => { const v = el.getAttribute(a); if (v) { const f = fix(v); if (f !== v) el.setAttribute(a, f); } }); }); };
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) walk(n); else if (n.nodeType === 3) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; } }))).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => walk(document.body));
  document.documentElement.classList.add('mac');
}
async function macScreenOk() {
  if (!IS_MAC) return true;
  const st = await desk.screenAccess().catch(() => 'granted'); if (st === 'granted') return true;
  return new Promise(resolve => {
    const ov = document.createElement('div'); ov.className = 'deskPick';
    ov.innerHTML = `<div class="card" style="max-width:520px"><h2>Allow screen and sound recording</h2>
      <p>macOS needs your permission before this app can record the meeting's screen and sound.</p>
      <ol class="steps"><li>Click <b>Open System Settings</b>.</li><li>Under <b>Screen & System Audio Recording</b>, switch on <b>NiRS Meeting Recorder</b>.</li><li>Quit NiRS Meeting Recorder (⌘ Q) and open it again.</li></ol>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="msOpen">Open System Settings</button><button class="btn" id="msTry">I've allowed it</button><button class="btn ghost" id="msCancel">Cancel</button></div></div>`;
    document.body.appendChild(ov);
    ov.querySelector('#msOpen').onclick = () => desk.openScreenSettings();
    ov.querySelector('#msTry').onclick = () => { ov.remove(); resolve(true); };
    ov.querySelector('#msCancel').onclick = () => { ov.remove(); resolve(false); };
  });
}
if (window.desk && desk.onUpdateManual) desk.onUpdateManual(d => toastAct(`Version ${d.version} is available.`, 'Download', () => desk.openExternal(d.url)));
