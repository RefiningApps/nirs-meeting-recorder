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
    <label>Keyboard shortcuts <span class="small muted" style="font-weight:400">(work even when the app is in the background)</span></label>
    <div class="row" style="gap:8px;flex-wrap:wrap"><span class="small" style="min-width:140px">Start / stop recording</span><input id="keyRec" readonly style="width:170px" title="Click, then press the keys you want"><span class="small" style="min-width:60px;margin-left:8px">Pause</span><input id="keyPause" readonly style="width:170px" title="Click, then press the keys you want"><button class="btn small ghost" id="keyReset">Reset</button></div>
    <p class="small muted" id="keyMsg" style="margin:4px 0 0">Click a box, then press the keys together (for example Ctrl + Shift + S).</p>`;
  const note = () => { const q = QUALITY[$('#vidQ').value]; $('#vidQNote').textContent = q.heavy ? 'Uses the most space and needs a fast laptop: on older laptops the video can stutter. Transcripts cost the same at any quality (only the sound is used).' : 'Transcripts and notes cost the same at any quality (only the sound is used).'; };
  $('#vidQ').onchange = note; note();
  const pending = { rec: (KEYS.keys || {}).rec, pause: (KEYS.keys || {}).pause };
  const show = () => { $('#keyRec').value = KEYS.hotkey; $('#keyPause').value = KEYS.pausekey; };
  show();
  const capture = (el, which) => {
    el.onfocus = () => { el.value = 'Press the keys…'; };
    el.onblur = show;
    el.onkeydown = async e => {
      e.preventDefault();
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      if (e.key === 'Escape') { el.blur(); return; }
      const mods = []; if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift');
      if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) { $('#keyMsg').textContent = 'Use Ctrl (or ⌘ on a Mac) or Alt with a key, so it does not clash with typing.'; return; }
      let key = e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : /^F\d+$/.test(e.key) ? e.key : null;
      if (!key) { $('#keyMsg').textContent = 'Use a letter, a number or F1–F12 with Ctrl or Alt.'; return; }
      pending[which] = mods.concat(key).join('+');
      try { Object.assign(KEYS, await desk.setKeys(pending)); $('#keyMsg').textContent = 'Saved: ' + KEYS.hotkey + ' starts and stops, ' + KEYS.pausekey + ' pauses.'; }
      catch (er) { pending[which] = (KEYS.keys || {})[which]; $('#keyMsg').textContent = er.message; }
      el.blur();
    };
  };
  capture($('#keyRec'), 'rec'); capture($('#keyPause'), 'pause');
  $('#keyReset').onclick = async () => { try { Object.assign(KEYS, await desk.setKeys({})); show(); $('#keyMsg').textContent = 'Back to ' + KEYS.hotkey + ' and ' + KEYS.pausekey + '.'; } catch (e) { $('#keyMsg').textContent = e.message; } };
}
function recSettingsSave() {
  if (!$('#vidQ')) return;
  LS.set('mr_quality', $('#vidQ').value); LS.set('mr_silence', $('#silMin').value);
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
