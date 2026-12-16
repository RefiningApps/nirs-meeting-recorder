/* ---------- Recording settings: video quality, "is the meeting over?" reminder, keyboard shortcuts ---------- */
const QUALITY = {
  small: { label: 'Small: 720p, 10 frames a second', w: 1280, h: 720, fps: 10, vbps: 600000 },
  std: { label: 'Standard: up to 1080p, 15 frames a second', w: 1920, h: 1080, fps: 15, vbps: 1200000 },
  hd: { label: 'HD: 1080p, 30 frames a second, sharper', w: 1920, h: 1080, fps: 30, vbps: 2500000, pro: true },
  best: { label: 'Full HD, best: 1080p, 30 frames a second, highest quality', w: 1920, h: 1080, fps: 30, vbps: 5000000, pro: true, heavy: true },
};
// size of one hour of recording: video file + audio copy + the two voice files
function qualityPerHour(q) { return ((q.vbps + 96000 + 48000 + 32000) / 8) * 3600; }
function sizeText(bytes) { return bytes >= 1e9 ? 'about ' + (bytes / 1e9).toFixed(1) + ' GB' : 'about ' + Math.round(bytes / 5e7) * 50 + ' MB'; }
function videoQuality() {
  let k = LS.get('mr_quality', 'std'); if (!QUALITY[k] || (QUALITY[k].pro && !PRO.active)) k = 'std';
  return Object.assign({ key: k }, QUALITY[k]);
}
function silenceMinutes() { return +LS.get('mr_silence', '3') || 0; }
const KEYS = { hotkey: 'Ctrl + Alt + R', pausekey: 'Ctrl + Alt + P', keys: null };
async function loadKeys() { if (window.desk && desk.info) try { Object.assign(KEYS, await desk.info()); } catch (e) {} }

function recSettingsDraw() {
  const box = $('#recSetBox'); if (!box) return;
  const cur = LS.get('mr_quality', 'std');
  box.innerHTML = `<label for="vidQ">Video quality</label>
    <select id="vidQ" style="width:100%">${Object.entries(QUALITY).map(([k, q]) => `<option value="${k}" ${k === cur ? 'selected' : ''} ${q.pro && !PRO.active ? 'disabled' : ''}>${esc(q.label)} · ${sizeText(qualityPerHour(q))} an hour${q.pro && !PRO.active ? ' · Pro' : ''}</option>`).join('')}</select>
    <p class="small muted" id="vidQNote" style="margin:4px 0 0"></p>
    <label for="silMin">If nobody speaks for a while during a recording</label>
    <select id="silMin" style="width:100%">${[['0', 'Do nothing'], ['2', 'After 2 minutes, ask whether the meeting is over'], ['3', 'After 3 minutes, ask whether the meeting is over'], ['5', 'After 5 minutes, ask whether the meeting is over'], ['10', 'After 10 minutes, ask whether the meeting is over']].map(([v, l]) => `<option value="${v}" ${String(silenceMinutes()) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label class="optline"><input type="checkbox" id="detOn" ${LS.get('mr_detect', '1') === '1' ? 'checked' : ''}> When a meeting starts (Zoom, Teams, Meet, or a calendar meeting), ask whether to record it</label>
`;
  const note = () => { const q = QUALITY[$('#vidQ').value]; $('#vidQNote').textContent = q.heavy ? 'Uses the most space and needs a fast laptop: on older laptops the video can stutter. Transcripts cost the same at any quality (only the sound is used).' : 'Transcripts and notes cost the same at any quality (only the sound is used).'; };
  $('#vidQ').onchange = note; note();
  keysDraw();
}
function keysDraw() {
  const kb = $('#keysBox'); if (!kb) return;
  kb.innerHTML = `<table class="keytbl"><tbody>
      <tr><td>Start or stop a recording</td><td><kbd id="keyRec"></kbd></td><td><button class="btn small" data-chg="rec">Change</button></td></tr>
      <tr><td>Pause or resume</td><td><kbd id="keyPause"></kbd></td><td><button class="btn small" data-chg="pause">Change</button></td></tr>
    </tbody></table>
    <div class="row" style="gap:10px;margin-top:6px"><button class="btn small ghost" id="keyReset">Back to the default keys</button><span class="small muted" id="keyMsg"></span></div>`;
  const show = () => { $('#keyRec').textContent = KEYS.hotkey; $('#keyPause').textContent = KEYS.pausekey; };
  show();
  let listen = null;
  const stop = () => { if (listen) document.removeEventListener('keydown', listen, true); listen = null; kb.querySelectorAll('kbd').forEach(k => k.classList.remove('wait')); show(); };
  kb.querySelectorAll('[data-chg]').forEach(btn => btn.onclick = () => {
    stop(); const which = btn.dataset.chg, el = which === 'rec' ? $('#keyRec') : $('#keyPause');
    el.textContent = 'Press the new keys… (Esc to cancel)'; el.classList.add('wait');
    listen = async e => {
      e.preventDefault(); e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      if (e.key === 'Escape') { stop(); $('#keyMsg').textContent = ''; return; }
      const mods = []; if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift');
      if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) { $('#keyMsg').textContent = 'Hold Ctrl (⌘ on a Mac) or Alt, then press a key, so it doesn\'t clash with typing.'; return; }
      const key = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : /^F\d+$/.test(e.key) ? e.key : null;
      if (!key) { $('#keyMsg').textContent = 'Use a letter, a number or F1–F12 together with Ctrl or Alt.'; return; }
      const want = Object.assign({}, KEYS.keys || {}); want[which] = mods.concat(key).join('+');
      try { Object.assign(KEYS, await desk.setKeys(want)); $('#keyMsg').textContent = 'Saved.'; }
      catch (er) { $('#keyMsg').textContent = er.message; }
      stop();
    };
    document.addEventListener('keydown', listen, true);
  });
  $('#keyReset').onclick = async () => { stop(); try { Object.assign(KEYS, await desk.setKeys({})); show(); $('#keyMsg').textContent = 'Back to the default keys.'; } catch (e) { $('#keyMsg').textContent = e.message; } };
}
function recSettingsSave() {
  if (!$('#vidQ')) return;
  LS.set('mr_quality', $('#vidQ').value); LS.set('mr_silence', $('#silMin').value); LS.set('mr_detect', $('#detOn').checked ? '1' : '0');
}

/* "Is the meeting over?" when nobody has spoken for a while. Keep recording = ask again after the same time. */
function silencePrompt(rec) {
  if ($('#silenceBox')) return;
  const n = silenceMinutes();
  const d = document.createElement('div'); d.id = 'silenceBox'; d.className = 'deskPick';
  d.innerHTML = `<div class="card" style="max-width:460px"><h2 style="margin-top:0">Is the meeting over?</h2>
    <p class="small">Nobody has spoken for ${n} minute${n > 1 ? 's' : ''}, and “${esc(rec.opts.title)}” is still recording.</p>
    <div class="row" style="gap:8px"><button class="btn rec" data-s>Stop and save</button><button class="btn" data-k>Keep recording</button></div></div>`;
  document.body.appendChild(d);
  d.querySelector('[data-s]').onclick = () => { d.remove(); if (state.rec === rec) stopRecording(false, 'You stopped it after the silence reminder.'); };
  d.querySelector('[data-k]').onclick = () => d.remove();
  try { new Notification('NiRS Meeting Recorder', { body: `Is the meeting over? Nobody has spoken for ${n} minute${n > 1 ? 's' : ''}. Open the app to stop or keep recording.` }); } catch (e) {}
  if (window.desk && desk.showWindow) desk.showWindow().catch(() => {});
}
function closeSilencePrompt() { const b = $('#silenceBox'); if (b) b.remove(); }

/* 1.4: "Meeting detected — start recording?" Never records on its own. */
const DETECT = { asked: new Set(), timer: null };
function detectStart() {
  if (DETECT.timer || !window.desk || !desk.micUse) return;
  DETECT.timer = setInterval(detectTick, 15000);
}
async function detectTick() {
  if (LS.get('mr_detect', '1') !== '1' || state.rec || state.prep) return;
  let apps = []; try { apps = await desk.micUse(); } catch (e) { return; }
  [...DETECT.asked].forEach(a => { if (a.startsWith('mic:') && !apps.includes(a.slice(4))) DETECT.asked.delete(a); }); // call ended: may ask again next time
  const app = apps.find(a => !DETECT.asked.has('mic:' + a)); if (!app) return;
  DETECT.asked.add('mic:' + app);
  meetingDetected('A call started in ' + app, '');
}
async function meetingDetected(why, title) {
  if (state.rec || state.prep || $('#detBox')) return;
  try { const n = new Notification('Record this meeting?', { body: why + '. Click to open NiRS Meeting Recorder.' }); n.onclick = () => { if (desk.showWindow) desk.showWindow().catch(() => {}); }; } catch (e) {}
  const i = await askBox('Record this meeting?', `<p class="small">${esc(why)}${title ? ': <b>' + esc(title) + '</b>' : ''}.</p><p class="small muted">You can turn these questions off in Settings → Recording.</p>`, ['Start recording', 'Not this time']);
  if (i !== 0 || state.rec) return;
  const nb = $('#btnNew'); if (nb) nb.click();
  setTimeout(() => { if (title && $('#newTitle')) $('#newTitle').value = title; }, 50);
}
