/* In-app notes: summary, action items, reminders, follow-up email and questions (Gemini), or copy/paste with any AI. */
const NOTE_TYPES = { auto: 'Detect type', meeting: 'Meeting', interview: 'Interview', sales: 'Sales / client call', training: 'Training / learning' };
const ITEM = { type: 'OBJECT', properties: { text: { type: 'STRING' }, at: { type: 'STRING' } }, required: ['text'] };
const atSecs = a => { const p = String(a || '').trim().split(':').map(Number); return p.length > 1 && !p.some(isNaN) ? p.reduce((x, v) => x * 60 + v, 0) : NaN; };
const atLink = a => { const s = atSecs(a); return isFinite(s) ? ` <a class="ts" data-seek="${s}" title="Play from here">${fmt(s * 1000)}</a>` : ''; };
function notesMaterial(m) { return exportMarkdown(m, true); }
// Hub meetings always use the company Gemini (through Hub), whatever this laptop's own setting is.
function hubM(m) { m = m || (typeof current === 'function' ? current() : null); return !!(m && m.meta && m.meta.hub && HubC.on()); }
function hasGemKey(m) { return !!(DeskFS && (hubM(m) || (PRO.active && LS.get('mr_gem_key', '')))); }
function gemKeyFor(m) { return hubM(m) ? HubC.token() : LS.get('mr_gem_key', ''); }

function parseNotes(text) {
  let t = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch (e) {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  throw new Error('Gemini replied, but the notes were incomplete or garbled (' + t.length + ' characters). Try Rewrite once more.');
}
function logErr(where, msg) { try { if (window.desk && desk.logError) desk.logError(where, msg); } catch (e) {} }
function errCard(msg) { return msg ? `<div class="card errcard"><b>Last attempt failed.</b> <span class="small">${esc(msg)}</span> <button class="btn small ghost" data-cperr="${esc(msg)}">⧉ Copy error</button></div>` : ''; }
function bindErr(body) { body.querySelectorAll('[data-cperr]').forEach(b => b.onclick = () => copyText(b.dataset.cperr)); }
function notesMarkdown(M, n) {
  if (n.v === 2) return notesMarkdown2(M, n);
  const at = a => isFinite(atSecs(a)) ? ` (${a})` : '';
  const L = [`# ${M.title}`, '', '## Summary', n.summary || ''];
  for (const s of n.sections || []) if (s.items && s.items.length) L.push('', `## ${s.heading}`, ...s.items.map(i => `- ${i.text}${at(i.at)}`));
  if ((n.decisions || []).length) L.push('', '## Decisions', ...n.decisions.map(i => `- ${i.text}${at(i.at)}`));
  if ((n.actions || []).length) L.push('', '## Action items', ...n.actions.map(a => `- [ ] ${a.task}${a.owner ? ' — ' + a.owner : ''}${a.due ? ' — due ' + a.due : ''}${at(a.at)}`));
  if ((n.questions || []).length) L.push('', '## Open questions', ...n.questions.map(i => `- ${i.text}${at(i.at)}`));
  if (n.next_step) L.push('', '## Suggested next step', n.next_step);
  return L.join('\n') + '\n';
}
function calLink(M, a) {
  let dates = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(a.due || '')) { const d = new Date(a.due + 'T00:00:00Z'), e = new Date(d.getTime() + 864e5); const f = x => x.toISOString().slice(0, 10).replace(/-/g, ''); dates = `&dates=${f(d)}/${f(e)}`; }
  const details = `From the meeting "${M.title}" (${niceDate(M.createdAt)})${a.owner ? '\nOwner: ' + a.owner : ''}`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(a.task)}&details=${encodeURIComponent(details)}${dates}`;
}
function gmailLink(M, n) {
  if (n.v === 2) n = { summary: n.recap, decisions: (n.points || []).filter(p => p.status === 'agreed' && p.source === 'meeting'), actions: (n.promises || []).map(p => ({ task: p.what, owner: p.who, due: p.due_words || p.due })) };
  let body = `Hi,\n\nThank you for your time today. Here is a short summary of our discussion.\n\n${n.summary || ''}\n`;
  if ((n.decisions || []).length) body += `\nWhat we agreed:\n${n.decisions.map(i => '• ' + i.text).join('\n')}\n`;
  if ((n.actions || []).length) body += `\nNext steps:\n${n.actions.map(a => '• ' + a.task + (a.owner ? ' (' + a.owner + ')' : '') + (a.due ? ', by ' + a.due : '')).join('\n')}\n`;
  body += '\nPlease let me know if I have missed or misunderstood anything.\n\nRegards,';
  if (body.length > 1800) body = body.slice(0, 1780) + '…';
  return `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent('Summary: ' + M.title)}&body=${encodeURIComponent(body)}`;
}

function drawGemNotes(m, body) {
  if (m.meta.notesJson.v === 2) return drawNotes2(m, body);
  const M = m.meta, n = M.notesJson, li = i => `<li>${esc(i.text)}${atLink(i.at)}</li>`;
  const sec = (h, arr, f) => arr && arr.length ? `<h3>${esc(h)}</h3><ul>${arr.map(f || li).join('')}</ul>` : '';
  body.innerHTML = staleCard(m) + errCard((state.notesErr || {})[M.id]) + `<div class="card notes">
      <div class="row notes-bar"><select id="nType" title="Type of notes">${Object.entries(NOTE_TYPES).filter(([k]) => k !== 'auto').map(([k, v]) => `<option value="${k}" ${n.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn small" id="nRedo" title="Write the notes again from the current transcript">↻ Rewrite</button><span style="flex:1"></span>
        <button class="btn small" id="cpSum">⧉ Copy</button><button class="btn small" id="sendAI" title="Copy this meeting with an instruction and open ChatGPT, Claude, Gemini or Copilot">↗ Send to AI</button><a class="btn small" href="${esc(gmailLink(M, n))}" target="_blank" rel="noopener" title="Opens a Gmail draft you can edit before sending">✉ Follow-up email</a></div>
      <h3>Summary</h3><p>${esc(n.summary || '')}</p>
      ${(n.sections || []).map(s => sec(s.heading, s.items)).join('')}
      ${sec('Decisions', n.decisions)}
      ${sec('Action items', n.actions, a => `<li class="act"><div><b>${esc(a.task)}</b>${a.owner || a.due ? `<span class="muted small"> · ${esc([a.owner, a.due && 'due ' + a.due].filter(Boolean).join(' · '))}</span>` : ''}${atLink(a.at)}</div><a class="btn small ghost" href="${esc(calLink(M, a))}" target="_blank" rel="noopener" title="Opens Google Calendar with this filled in; you click Save">📅 Add to Calendar</a></li>`)}
      ${sec('Open questions', n.questions)}
      ${n.next_step ? `<h3>Suggested next step</h3><p>${esc(n.next_step)}</p>` : ''}
      <div class="md-src">Written by ${esc(n.by || 'Gemini')} · ${esc(niceDate(n.at || M.createdAt))} · saved as summary.md in this meeting's folder. Check names, numbers and dates against the recording.</div>
    </div>${askCard()}`;
  $('#cpSum').onclick = () => copyText(M.summary || notesMarkdown(M, n));
  $('#sendAI').onclick = () => sendToAI(m);
  $('#nRedo').onclick = () => { if (!hasGemKey()) { state.pasteMode = m.meta.id; m.meta.notesKind = kindOf($('#nType').value); return drawTab(); } geminiNotes(m, $('#nType').value); };
  bindAsk(m, body); bindErr(body); bindStale(m);
}
function askCard() {
  return hasGemKey() ? `<div class="card"><h3 style="margin-top:0">Ask about this meeting</h3>
    <div class="row"><input type="text" id="askQ" placeholder="For example: What did they say about pricing?" style="flex:1"><button class="btn" id="askGo">Ask</button></div><div id="askA" class="ask-a"></div></div>` : '';
}
function bindAsk(m, body) {
  body.querySelectorAll('[data-seek]').forEach(el => el.onclick = () => seek(+el.dataset.seek));
  const go = $('#askGo'); if (!go) return;
  const run = async () => {
    const q = $('#askQ').value.trim(); if (!q) return; const out = $('#askA');
    out.innerHTML = '<span class="muted small">Thinking…</span>'; go.disabled = true;
    try {
      const a = await desk.geminiText({ key: gemKeyFor(m), model: LS.get('mr_gem_model', '') || undefined, maxTokens: 4096,
        prompt: `Answer the question using only this meeting transcript and notes. Be brief and specific. After each fact, give the time it was said as [H:MM:SS]. If it was not discussed, say so plainly. Answer in simple English.\n\nQuestion: ${q}\n\n--- MATERIAL ---\n${notesMaterial(m)}` });
      out.innerHTML = esc(a.trim()).replace(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g, (x, t) => atLink(t) || x).replace(/\n/g, '<br>');
      out.querySelectorAll('[data-seek]').forEach(el => el.onclick = () => seek(+el.dataset.seek));
    } catch (e) { out.textContent = e.message; logErr('ask', e.message); }
    go.disabled = false;
  };
  go.onclick = run; $('#askQ').onkeydown = e => { if (e.key === 'Enter') run(); };
}
function noNotesCard(m) {
  const M = m.meta;
  return errCard((state.notesErr || {})[M.id]) + `<div class="card"><h2>Summary, action items and reminders</h2>
    <p>Key facts, what was agreed, proposed or left open, promises on both sides, and WhatsApp drafts.</p>
    <div class="row"><label class="small muted">Meeting format</label><select id="nType">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${kindOf(M.notesKind || M.kind || 'auto') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>${hasGemKey() ? '<button class="btn primary" id="doGem">✦ Write notes</button>' : ''}</div>
    ${hasGemKey() ? '' : `<p class="small">Add a Gemini API key in <a href="#" id="goSet">Settings</a> to write notes here automatically, or use the Gemini website or any AI you already have:</p>`}
    <div class="sub-opt"><b>Use any AI${hasGemKey() ? ' instead' : ''}</b>
      <p class="small muted">1. Click Copy for AI. 2. Open <a href="https://gemini.google.com/app" target="_blank" rel="noopener">Gemini</a> (or ChatGPT or Claude) and paste. 3. Copy its whole answer and click Paste the answer.</p>
      <div class="row"><button class="btn" id="cpAI">⧉ Copy for AI</button><button class="btn" id="pasteAI">Paste the answer</button>${M.notesJson ? '<button class="btn ghost" id="pmBack">Back to the notes</button>' : ''}</div></div>
    </div>`;
}
function bindNoNotes(m) {
  bindErr($('#tabBody'));
  const g = $('#doGem'); if (g) g.onclick = () => geminiNotes(m, $('#nType').value);
  const s = $('#goSet'); if (s) s.onclick = e => { e.preventDefault(); openSettings(); };
  const k = () => { m.meta.notesKind = $('#nType').value; return m.meta.notesKind; };
  $('#cpAI').onclick = () => { copyText(pastePrompt(m, k())); toast('Copied. Paste it into Gemini, then copy its answer and use "Paste the answer".'); };
  $('#pasteAI').onclick = () => { k(); editSummary(m); };
  const pb = $('#pmBack'); if (pb) pb.onclick = () => { state.pasteMode = null; drawTab(); };
}

/* ---------- save space: delete old videos, keep audio, transcript and notes ---------- */
function videoCandidates() {
  const days = +LS.get('mr_vid_days', '0'); if (!days) return [];
  const cut = Date.now() - days * 864e5;
  return state.meetings.filter(m => { const M = m.meta; return !M.kept && M.files && M.files.video && M.files.audio && M.createdAt < cut && !(state.rec) && !(state.tx && state.tx.id === M.id); });
}
async function cleanVideos(ask) {
  if (!DeskFS) return; const list = videoCandidates(); if (!list.length) { if (ask) toast('No old videos to remove right now.'); return; }
  const bytes = list.reduce((a, m) => a + ((m.meta.sizes || {}).video || 0), 0);
  if (ask && !confirm(`Delete the video from ${list.length} older meeting${list.length > 1 ? 's' : ''} (about ${mb(bytes)})?\n\nAudio, transcripts and notes stay. Meetings marked Kept are not touched. Videos go to the Recycle Bin or Google Drive's Trash.`)) { LS.set('mr_vid_days', '0'); return; }
  let freed = 0, done = 0;
  for (const m of list) { const M = m.meta; try { await m.dir.removeEntry(M.files.video); freed += (M.sizes || {}).video || 0; delete M.files.video; if (M.sizes) delete M.sizes.video; M.hasVideo = false; await saveMeta(m); done++; } catch (e) { logErr('save space', e.message); } }
  renderSide(); if (done) toast(`Removed ${done} old video${done > 1 ? 's' : ''}, freed ${mb(freed)}.`);
}

/* ---------- send feedback ---------- */
if (window.desk) document.addEventListener('DOMContentLoaded', () => {
  const im = $('#btnImportMany'); if (im && DeskFS) { im.hidden = false; im.onclick = () => { document.body.classList.remove('side-open'); importMany(); }; }
  const aa = $('#btnAskAll'); if (aa) { aa.hidden = false; aa.onclick = () => { document.body.classList.remove('side-open'); renderAskAll(state.folder || '*'); }; }
  const ta = $('#tourAgain'); if (ta) { ta.hidden = false; ta.onclick = () => { $('#settings').close(); startTour(true); }; }
  const dlg = $('#feedback'), b = $('#btnFeedback'); if (!dlg || !b) return;
  let type = 'Bug';
  $('#fbType').querySelectorAll('[data-fb]').forEach(x => x.onclick = () => { type = x.dataset.fb; $('#fbType').querySelectorAll('[data-fb]').forEach(y => y.classList.toggle('on', y === x)); });
  b.onclick = () => { $('#fbMsg').value = ''; $('#fbMsgOut').textContent = ''; try { $('#fbWho').value = localStorage.getItem('mr_fb_who') || ''; } catch (e) {} dlg.showModal(); $('#fbMsg').focus(); };
  $('#fbCancel').onclick = () => dlg.close();
  $('#fbSend').onclick = async () => {
    const message = $('#fbMsg').value.trim(); if (!message) { $('#fbMsgOut').textContent = 'Write a short message first.'; return; }
    const contact = $('#fbWho').value.trim(); try { localStorage.setItem('mr_fb_who', contact); } catch (e) {}
    $('#fbSend').disabled = true; $('#fbMsgOut').textContent = 'Sending…';
    try { const how = await desk.sendFeedback({ type, message, contact, hide: state.meetings.map(m => m.meta.title).concat(state.meetings.map(m => m.dirName)).filter(Boolean) }); dlg.close(); toast(how === 'sent' ? 'Thanks. Your feedback was sent.' : 'An email draft opened in your browser. Click Send there.'); }
    catch (e) { $('#fbMsgOut').textContent = e.message; }
    $('#fbSend').disabled = false;
  };
});
const RECORD_NOTICE = "Hi all, I'm recording this call for my notes. Please let me know if you'd prefer I didn't.";

/* ---------- editing the transcript: fix words, delete lines, remove a stretch of time ---------- */
function editUnits(M) {
  return hasSpeakers(M) ? turns(M).map(t => ({ start: t.start, end: t.endAt, spk: t.spk, text: t.text, idx: t.idx }))
    : (M.transcript || []).map((t, i) => ({ start: t.start, end: t.end, spk: '', text: t.text, idx: [i] }));
}
function editUnitsHtml(M) {
  return editUnits(M).map((u, ui) => `<div class="turn edit" data-s="${u.start}" data-u="${ui}">
    <label class="selbox"><input type="checkbox" data-sel="${ui}"></label>
    <div style="flex:1;min-width:0"><div class="who">${u.spk ? `<b style="color:${spkColor(M, u.spk)}">${esc(spkName(M, u.spk))}</b>` : ''}<span class="ts">${fmt(u.start * 1000)}</span>
      <span style="flex:1"></span><button class="btn small ghost" data-ed="${ui}" title="Edit text">✎</button><button class="btn small ghost" data-del="${ui}" title="Delete">🗑</button></div>
      <div class="x" id="ux${ui}">${esc(u.text)}</div></div></div>`).join('');
}
function editBarHtml(M) {
  return `<div class="editbar">
    <span class="small"><b id="selCount">0</b> selected</span><button class="btn small" id="delSel">Remove selected</button>
    <span class="sep"></span>
    <span class="small">Remove a part from</span><input type="text" id="cutFrom" placeholder="12:30" class="tinput"><span class="small">to</span><input type="text" id="cutTo" placeholder="15:10" class="tinput"><button class="btn small" id="cutGo">Remove</button>
    ${M.transcriptOrig ? '<span class="sep"></span><button class="btn small ghost" id="undoEdits" title="Go back to the transcript as it was first made">↺ Undo all edits</button>' : ''}
    <div class="small muted" style="width:100%;margin-top:6px">Edits change the transcript only; the recording itself isn't changed. Tip: tick the first and last line of a part, then "Remove selected" removes everything between them too.</div></div>`;
}
async function applyTxEdit(m, fn, msg, restore) {
  const M = m.meta;
  if (!M.transcriptOrig) M.transcriptOrig = JSON.parse(JSON.stringify(M.transcript));
  fn(M); if (restore) { delete M.notesStale; delete M.editedAt; } else { M.editedAt = Date.now(); if (M.notesJson || M.summary) M.notesStale = true; }
  await saveMeta(m); if (msg) toast(msg); drawTab(); renderSide();
}
function parseClock(v) { const p = String(v || '').trim().split(':').map(Number); if (!p.length || p.some(isNaN)) return NaN; return p.reduce((a, x) => a * 60 + x, 0); }
function bindTxEdit(m, body) {
  const M = m.meta, b = $('#txEditBtn');
  if (b) b.onclick = () => { state.txEdit = state.txEdit === M.id ? null : M.id; drawTab(); };
  if (state.txEdit !== M.id) return;
  const units = editUnits(M), sel = () => [...body.querySelectorAll('[data-sel]:checked')].map(x => +x.dataset.sel);
  const upd = () => { $('#selCount').textContent = sel().length; };
  body.querySelectorAll('[data-sel]').forEach(c => c.onchange = upd);
  const removeIdx = idxs => M2 => { const kill = new Set(idxs); M2.transcript = M2.transcript.filter((_, i) => !kill.has(i)); };
  body.querySelectorAll('[data-del]').forEach(x => x.onclick = () => applyTxEdit(m, removeIdx(units[+x.dataset.del].idx), 'Removed'));
  body.querySelectorAll('[data-ed]').forEach(x => x.onclick = () => {
    const ui = +x.dataset.ed, u = units[ui], box = $('#ux' + ui);
    box.innerHTML = `<textarea rows="${Math.min(10, Math.max(2, Math.ceil(u.text.length / 90)))}" style="width:100%">${esc(u.text)}</textarea><div class="row" style="margin-top:6px"><button class="btn small primary" data-save>Save</button><button class="btn small" data-cancel>Cancel</button></div>`;
    const ta = box.querySelector('textarea'); ta.focus();
    box.querySelector('[data-cancel]').onclick = () => drawTab();
    box.querySelector('[data-save]').onclick = () => applyTxEdit(m, M2 => { const t = ta.value.replace(/\s+/g, ' ').trim(); const [first, ...rest] = u.idx;
      if (!t) { removeIdx(u.idx)(M2); return; } M2.transcript[first] = Object.assign({}, M2.transcript[first], { text: t, end: M2.transcript[u.idx[u.idx.length - 1]].end }); removeIdx(rest)(M2); }, 'Saved');
  });
  $('#delSel').onclick = () => { const s = sel(); if (!s.length) return toast('Tick the lines to remove first.');
    let idxs = s.flatMap(ui => units[ui].idx);
    if (s.length === 2 && s[1] - s[0] > 1 && confirm('Remove everything from the first ticked line to the second?')) idxs = units.slice(s[0], s[1] + 1).flatMap(u => u.idx);
    applyTxEdit(m, removeIdx(idxs), 'Removed ' + idxs.length + ' line' + (idxs.length > 1 ? 's' : '')); };
  $('#cutGo').onclick = () => { const a = parseClock($('#cutFrom').value), z = parseClock($('#cutTo').value);
    if (!isFinite(a) || !isFinite(z) || z <= a) return toast('Enter a start and end time, like 12:30 and 15:10.', true);
    const idxs = M.transcript.map((t, i) => (t.start >= a && t.start < z) ? i : -1).filter(i => i >= 0);
    if (!idxs.length) return toast('No lines in that time range.');
    applyTxEdit(m, removeIdx(idxs), `Removed ${fmt(a * 1000)}–${fmt(z * 1000)} (${idxs.length} lines)`); };
  const u = $('#undoEdits'); if (u) u.onclick = () => { if (!confirm('Undo all edits and go back to the original transcript?')) return;
    applyTxEdit(m, M2 => { M2.transcript = M2.transcriptOrig; delete M2.transcriptOrig; }, 'Original transcript restored', true); };
}
function staleCard(m) {
  const M = m.meta; if (!M.notesStale) return '';
  return `<div class="card tipcard"><b>The transcript was edited after these notes were written.</b> <span class="small">Rewrite them so removed parts don't stay in the summary.</span>
    ${hasGemKey() ? '<button class="btn small primary" id="staleRedo">↻ Rewrite notes</button>' : '<button class="btn small" id="staleAI">⧉ Copy for AI again</button>'} <button class="btn small ghost" id="staleOk">Keep as is</button></div>`;
}
function bindStale(m) {
  const M = m.meta, r = $('#staleRedo'), a = $('#staleAI'), k = $('#staleOk');
  if (r) r.onclick = async () => { delete M.notesStale; await geminiNotes(m, (M.notesJson || {}).kind || (M.notesJson || {}).type); };
  if (a) a.onclick = () => { state.pasteMode = M.id; drawTab(); };
  if (k) k.onclick = async () => { delete M.notesStale; await saveMeta(m); drawTab(); };
}

/* ---------- Files panel for one meeting ---------- */
const FILE_LABEL = { video: 'Video', audio: 'Audio', mic: 'Your voice only', sys: 'Others only' };
async function filesPanel(anchor, m) {
  closeMenu(); const M = m.meta; const rows = [];
  for (const [k, name] of Object.entries(M.files || {})) { try { const fh = await m.dir.getFileHandle(name); const st = await desk.stat(fh.path); rows.push({ k, name, path: fh.path, size: st.size }); } catch (e) {} }
  for (const name of ['transcript.txt', 'summary.md', 'notes.md']) { try { const fh = await m.dir.getFileHandle(name); const st = await desk.stat(fh.path); rows.push({ k: name, name, path: fh.path, size: st.size }); } catch (e) {} }
  const r = anchor.getBoundingClientRect(); const box = document.createElement('div'); box.className = 'pop files'; box.id = 'popMenu';
  box.innerHTML = rows.map((x, i) => `<div class="frow"><span class="fn">${esc(FILE_LABEL[x.k] || x.name)}<span class="small muted"> · ${esc(x.name)} · ${mb(x.size)}</span></span>
      <button class="btn small ghost" data-show="${i}">Show in folder</button><button class="btn small ghost" data-copy="${i}">Save a copy…</button></div>`).join('')
    + `<p class="small muted ftip">To share by Google Drive: click <b>Show in folder</b>, then right-click the file → <b>Share</b> or <b>Copy link</b>.</p>`;
  document.body.appendChild(box);
  box.style.top = Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 8) + 'px'; box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { desk.showInFolder(rows[+b.dataset.show].path); closeMenu(); });
  box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { const x = rows[+b.dataset.copy]; closeMenu();
    try { await desk.saveCopy(x.path, safeName(M.title) + ' - ' + x.name); toast('Copy saved'); } catch (e) { if (e.name !== 'AbortError') toast('Could not save a copy: ' + e.message, true); } });
  setTimeout(() => document.addEventListener('mousedown', closeOnOut), 0);
}

/* ---------- Storage screen ---------- */
function msizeKind(m, k) { return ((m.meta.sizes || {})[k]) || 0; }
function renderStorage() {
  state.view = 'storage'; state.currentId = null; renderSide();
  const st = state.storage = state.storage || { sort: 'size', folder: '*', age: '0', vid: false, sel: new Set() };
  let list = state.meetings.slice();
  if (st.folder !== '*') list = list.filter(m => inFolder(m, st.folder));
  if (+st.age) list = list.filter(m => m.meta.createdAt < Date.now() - +st.age * 864e5);
  if (st.vid) list = list.filter(m => m.meta.files && m.meta.files.video);
  list.sort((a, b) => st.sort === 'size' ? msize(b) - msize(a) : st.sort === 'old' ? a.meta.createdAt - b.meta.createdAt : b.meta.createdAt - a.meta.createdAt);
  const all = state.meetings, vid = all.reduce((a, m) => a + msizeKind(m, 'video'), 0), tot = all.reduce((a, m) => a + msize(m), 0);
  const aud = all.reduce((a, m) => a + msizeKind(m, 'audio') + msizeKind(m, 'mic') + msizeKind(m, 'sys'), 0);
  const days = LS.get('mr_vid_days', '0');
  $('#main').innerHTML = `<div class="wrap"><h1>Storage</h1>
    <div class="card"><div class="stbar"><i style="width:${tot ? vid / tot * 100 : 0}%" class="v"></i><i style="width:${tot ? aud / tot * 100 : 0}%" class="a"></i></div>
      <div class="row small" style="margin-top:8px;gap:18px"><span><b>${mb(tot)}</b> in ${all.length} meetings</span><span><span class="dot v"></span>Video ${mb(vid)}</span><span><span class="dot a"></span>Audio ${mb(aud)}</span>${tot - vid - aud > 1048576 ? `<span class="muted">Other ${mb(tot - vid - aud)}</span>` : ''}</div>
      <div class="row" style="margin-top:12px"><span class="small">Automatically</span><select id="stAuto"><option value="0">keep videos forever</option><option value="7">delete videos after 7 days</option><option value="30">delete videos after 30 days</option><option value="90">delete videos after 90 days</option></select><span class="small muted">Audio, transcripts and notes are always kept. Kept meetings keep their video.</span></div></div>
    <div class="card">
      <div class="row stfilters"><select id="stFolder"><option value="*">All folders</option><option value="">${Drive.root && Drive.root.multi ? esc(Drive.root.name) + ' (usual place)' : 'Top level'}</option>${state.folders.map(p => `<option value="${esc(pkey(p))}">${esc(p.join(' › '))}</option>`).join('')}</select>
        <select id="stAge"><option value="0">Any date</option><option value="30">Older than 30 days</option><option value="90">Older than 90 days</option></select>
        <label class="small row" style="gap:6px"><input type="checkbox" id="stVid" ${st.vid ? 'checked' : ''}> Has video</label><span style="flex:1"></span>
        <select id="stSort"><option value="size">Biggest first</option><option value="new">Newest first</option><option value="old">Oldest first</option></select></div>
      <div class="row stactions"><label class="small row" style="gap:6px"><input type="checkbox" id="stAll"> Select all shown</label><span class="small muted" id="stSel"></span><span style="flex:1"></span>
        <button class="btn small" id="stDelVoice" title="Remove the separate 'your voice' and 'others' files. The main audio stays.">Delete extra voice files</button><button class="btn small" id="stDelVid">Delete video only</button><button class="btn small" id="stMove">Move to folder ▾</button><button class="btn small" id="stArch">Archive to…</button><button class="btn small danger" id="stDel">Delete meeting</button></div>
      <table class="sttable"><thead><tr><th></th><th>Meeting</th><th>Folder</th><th class="num">Video</th><th class="num">Audio</th><th class="num">Total</th></tr></thead><tbody>
      ${list.map(m => `<tr data-id="${esc(m.meta.id)}"><td><input type="checkbox" data-pick="${esc(m.meta.id)}" ${st.sel.has(m.meta.id) ? 'checked' : ''}></td>
        <td><a href="#" data-open="${esc(m.meta.id)}">${esc(m.meta.title)}</a><div class="small muted">${esc(niceDate(m.meta.createdAt))}${m.meta.kept ? ' · <span class="badge ok">Kept</span>' : ''}</div></td>
        <td class="small muted">${esc(m.path.join(' › ') || '–')}</td><td class="num">${msizeKind(m, 'video') ? mb(msizeKind(m, 'video')) : '–'}</td><td class="num">${(msizeKind(m, 'audio') + msizeKind(m, 'mic') + msizeKind(m, 'sys')) ? mb(msizeKind(m, 'audio') + msizeKind(m, 'mic') + msizeKind(m, 'sys')) : (m.meta.files && m.meta.files.video ? '<span class="muted small">in video</span>' : '–')}</td><td class="num"><b>${mb(msize(m))}</b></td></tr>`).join('') || '<tr><td colspan="6" class="muted small">No meetings match.</td></tr>'}
      </tbody></table></div></div>`;
  $('#stAuto').value = days; $('#stFolder').value = st.folder; $('#stAge').value = st.age; $('#stSort').value = st.sort;
  const re = () => renderStorage();
  $('#stAuto').onchange = e => { const was = LS.get('mr_vid_days', '0'); LS.set('mr_vid_days', e.target.value); if (e.target.value !== '0' && e.target.value !== was) cleanVideos(true).then(re); };
  $('#stFolder').onchange = e => { st.folder = e.target.value; re(); }; $('#stAge').onchange = e => { st.age = e.target.value; re(); };
  $('#stSort').onchange = e => { st.sort = e.target.value; re(); }; $('#stVid').onchange = e => { st.vid = e.target.checked; re(); };
  const shownIds = list.map(m => m.meta.id);
  const updSel = () => { st.sel = new Set([...st.sel].filter(id => state.meetings.some(m => m.meta.id === id)));
    const picked = state.meetings.filter(m => st.sel.has(m.meta.id)); $('#stSel').textContent = picked.length ? `${picked.length} selected · ${mb(picked.reduce((a, m) => a + msize(m), 0))}` : '';
    $('#stAll').checked = shownIds.length > 0 && shownIds.every(id => st.sel.has(id)); };
  document.querySelectorAll('[data-pick]').forEach(c => c.onchange = () => { c.checked ? st.sel.add(c.dataset.pick) : st.sel.delete(c.dataset.pick); updSel(); });
  $('#stAll').onchange = e => { shownIds.forEach(id => e.target.checked ? st.sel.add(id) : st.sel.delete(id)); re(); };
  document.querySelectorAll('[data-open]').forEach(a => a.onclick = ev => { ev.preventDefault(); openMeeting(a.dataset.open); });
  updSel();
  const picked = () => state.meetings.filter(m => st.sel.has(m.meta.id));
  const need = () => { const p = picked(); if (!p.length) toast('Tick one or more meetings first.'); return p; };
  const busy = () => { if (state.tx || state.saving && state.saving.length) { toast('Wait until saving and transcription have finished.', true); return true; } return false; };
  $('#stDelVoice').onclick = async () => { const sel0 = need(); if (!sel0.length) return; const p = sel0.filter(m => m.meta.files && (m.meta.files.mic || m.meta.files.sys)); if (!p.length) return toast('None of the selected meetings has extra voice files.'); if (busy()) return;
    const bytes = p.reduce((a, m) => a + msizeKind(m, 'mic') + msizeKind(m, 'sys'), 0);
    if (!confirm(`Delete the extra voice files from ${p.length} meeting${p.length > 1 ? 's' : ''} (${mb(bytes)})?\n\nThe main audio, video, transcript and notes stay. You won't be able to re-run "who is speaking" on these meetings afterwards; Gemini transcripts still work.`)) return;
    let freed = 0; for (const m of p) { try { freed += await dropVoiceTracks(m); } catch (e) { logErr('storage', e.message); } } st.sel.clear(); toast('Freed ' + mb(freed)); re(); };
  $('#stDelVid').onclick = async () => { const sel0 = need(); if (!sel0.length) return; const p = sel0.filter(m => m.meta.files && m.meta.files.video); if (!p.length) return toast('None of the selected meetings has a video.'); if (busy()) return;
    const kept = p.filter(m => m.meta.kept).length, bytes = p.reduce((a, m) => a + msizeKind(m, 'video'), 0);
    if (!confirm(`Delete the video from ${p.length} meeting${p.length > 1 ? 's' : ''} (${mb(bytes)})?${kept ? `\n\n${kept} of them ${kept > 1 ? 'are' : 'is'} marked Kept.` : ''}\n\nAudio, transcripts and notes stay. Videos go to the Recycle Bin or Google Drive's Trash.`)) return;
    let n = 0; for (const m of p) { const M = m.meta; if (state.rec && state.rec.id === M.id) continue; try { await m.dir.removeEntry(M.files.video); delete M.files.video; if (M.sizes) delete M.sizes.video; M.hasVideo = false; await saveMeta(m); n++; } catch (e) { logErr('storage', e.message); } }
    st.sel.clear(); toast(`Removed ${n} video${n !== 1 ? 's' : ''}, freed ${mb(bytes)}`); renderSide(); re(); };
  $('#stDel').onclick = async () => { const p = need(); if (!p.length || busy()) return; const kept = p.filter(m => m.meta.kept).length;
    if (!confirm(`Delete ${p.length} meeting${p.length > 1 ? 's' : ''} completely (${mb(p.reduce((a, m) => a + msize(m), 0))})?${kept ? `\n\n${kept} of them ${kept > 1 ? 'are' : 'is'} marked Kept.` : ''}\n\nThey go to the Recycle Bin or Google Drive's Trash.`)) return;
    if (kept && !confirm(`Are you sure? This includes ${kept} Kept meeting${kept > 1 ? 's' : ''}.`)) return;
    let n = 0; for (const m of p) { try { stopWork(m); const parent = m.parent || await dirAt(m.path); await parent.removeEntry(m.dirName, { recursive: true }); state.meetings = state.meetings.filter(x => x !== m); n++; } catch (e) { logErr('storage', e.message); } }
    st.sel.clear(); toast(`Deleted ${n} meeting${n !== 1 ? 's' : ''}`); renderSide(); re(); };
  $('#stMove').onclick = e => { const p = need(); if (!p.length || busy()) return;
    popMenu(e.currentTarget, [''].concat(state.folders.map(pkey)).map(k => ({ label: k ? '📁 ' + k.split('/').join(' › ') : (Drive.root && Drive.root.multi ? Drive.root.name + ' (usual place)' : 'Top level'),
      fn: async () => { let n = 0; for (const m of p) { if (pkey(m.path) === k) continue; try { await moveMeeting(m, k); n++; } catch (err) {} } st.sel.clear(); toast(`Moved ${n} meeting${n !== 1 ? 's' : ''}`); renderSide(); re(); } }))); };
  $('#stArch').onclick = async () => { const p = need(); if (!p.length || busy()) return;
    try { const r = await desk.archiveTo(p.map(m => m.dir.path)); state.meetings = state.meetings.filter(m => !r.done.includes(m.dir.path)); st.sel.clear();
      toast(`Moved ${r.done.length} meeting${r.done.length !== 1 ? 's' : ''} to ${r.dest}. They're no longer in this app.`); renderSide(); re(); }
    catch (e) { if (e.name !== 'AbortError') toast('Could not archive: ' + e.message, true); } };
}

/* ---------- low disk space ---------- */
async function diskCheck(warnEl) {
  if (!DeskFS || !Drive.root) return null; const p = Drive.root.multi ? Drive.root.def.path : Drive.root.path;
  const free = await desk.diskFree(p).catch(() => -1); if (free < 0) return null;
  if (warnEl) { if (free < 3 * 2 ** 30) { warnEl.hidden = false; warnEl.innerHTML = `⚠ Only <b>${mb(free)}</b> free where recordings are saved. An hour of video needs about 0.5–1 GB. <a href="#" id="dkStore">Free up space</a>`; const a = warnEl.querySelector('#dkStore'); if (a) a.onclick = ev => { ev.preventDefault(); renderStorage(); }; } else warnEl.hidden = true; }
  return free;
}
function watchDisk(rec) {
  let warned = false;
  const t = setInterval(async () => { if (state.rec !== rec) return clearInterval(t); const free = await diskCheck(null); if (free == null) return;
    if (free < 2 ** 30 && !warned) { warned = true; const msg = `Only ${mb(free)} free disk space left. Stop the recording soon or free up space, or it may fail.`; toast(msg, true);
      const box = document.getElementById('soundWarn'); if (box) { box.textContent = '⚠ ' + msg; box.hidden = false; }
      if (!document.hasFocus() && 'Notification' in window) try { new Notification('NiRS Meeting Recorder', { body: msg }); } catch (e) {} } }, 60000);
}

/* ---------- export as PDF or Word ---------- */
function docBlocks(m, withTx) {
  const M = m.meta, B = [{ t: 'h1', x: M.title }, { t: 'meta', x: `${niceDate(M.createdAt)} · ${fmt(M.durationMs)}` }];
  const n = M.notesJson;
  if (n && n.v === 2) docBlocks2(M, n, B);
  else if (n) {
    B.push({ t: 'h2', x: 'Summary' }, { t: 'p', x: n.summary || '' });
    for (const s of n.sections || []) if (s.items && s.items.length) { B.push({ t: 'h2', x: s.heading }); s.items.forEach(i => B.push({ t: 'li', x: i.text })); }
    if ((n.decisions || []).length) { B.push({ t: 'h2', x: 'Decisions' }); n.decisions.forEach(i => B.push({ t: 'li', x: i.text })); }
    if ((n.actions || []).length) { B.push({ t: 'h2', x: 'Action items' }); n.actions.forEach(a => B.push({ t: 'li', x: a.task + (a.owner ? ' — ' + a.owner : '') + (a.due ? ' (due ' + a.due + ')' : '') })); }
    if ((n.questions || []).length) { B.push({ t: 'h2', x: 'Open questions' }); n.questions.forEach(i => B.push({ t: 'li', x: i.text })); }
    if (n.next_step) B.push({ t: 'h2', x: 'Suggested next step' }, { t: 'p', x: n.next_step });
  } else if (M.summary) {
    for (const line of M.summary.split('\n')) { const l = line.trim(); if (!l || /^# /.test(l)) continue;
      if (/^#{2,}\s/.test(l)) B.push({ t: 'h2', x: l.replace(/^#+\s*/, '') }); else if (/^[-*]\s/.test(l)) B.push({ t: 'li', x: l.replace(/^[-*]\s*(\[ \]\s*)?/, '').replace(/\*\*/g, '') }); else B.push({ t: 'p', x: l.replace(/\*\*/g, '') }); }
  }
  if ((M.notes || []).length) { B.push({ t: 'h2', x: 'My notes' }); M.notes.forEach(x => B.push({ t: 'li', x: `${fmt(x.t)} ${x.kind && x.kind !== 'Note' ? x.kind + ': ' : ''}${x.text}` })); }
  if (withTx && M.transcript && M.transcript.length) {
    B.push({ t: 'h2', x: 'Transcript' });
    const units = hasSpeakers(M) ? turns(M).map(t => ({ s: t.start, who: spkName(M, t.spk), x: t.text })) : M.transcript.map(t => ({ s: t.start, who: '', x: t.text }));
    units.forEach(u => B.push({ t: 'line', time: fmt(u.s * 1000), who: u.who, x: u.x }));
  }
  return B;
}
async function exportMeeting(m, format, withTx) {
  if (!m.meta.notesJson && !m.meta.summary && !withTx) return toast('This meeting has no notes yet. Write notes first, or export with the transcript.');
  try { await desk.exportDoc({ format, name: safeName(m.meta.title), blocks: docBlocks(m, withTx) }); toast('Exported'); }
  catch (e) { if (e.name !== 'AbortError') toast('Could not export: ' + e.message, true); }
}

/* ---------- Ask across meetings ---------- */
function renderAskAll(folderKey) {
  state.view = 'ask'; state.currentId = null; renderSide();
  const fk = folderKey == null ? '*' : folderKey;
  $('#main').innerHTML = `<div class="wrap"><h1>Ask across meetings</h1>
    <p class="sub">Ask about several meetings at once, for example "What did Shree Cements say about pricing across all sessions?"</p>
    <div class="card"><div class="row" style="gap:8px;flex-wrap:wrap"><select id="aaScope"><option value="*">All meetings</option><option value="">${Drive.root && Drive.root.multi ? esc(Drive.root.name) + ' (usual place)' : 'Top level only'}</option>${state.folders.map(p => `<option value="${esc(pkey(p))}">📁 ${esc(p.join(' › '))}</option>`).join('')}</select>
      <select id="aaRange"><option value="0">Any date</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></div>
      <div class="row" style="margin-top:10px"><input type="text" id="aaQ" placeholder="What did they say about pricing?" style="flex:1"><button class="btn primary" id="aaGo">Ask</button></div>
      <div class="small muted" id="aaInfo" style="margin-top:8px"></div></div>
    <div id="aaOut"></div></div>`;
  $('#aaScope').value = fk;
  const pick = () => { const sc = $('#aaScope').value, days = +$('#aaRange').value;
    return state.meetings.filter(m => (sc === '*' || inFolder(m, sc)) && (!days || m.meta.createdAt > Date.now() - days * 864e5) && m.meta.transcript && m.meta.transcript.length).sort((a, b) => b.meta.createdAt - a.meta.createdAt); };
  const info = () => { const p = pick(); $('#aaInfo').textContent = `${p.length} meeting${p.length !== 1 ? 's' : ''} with a transcript in this selection.`; };
  $('#aaScope').onchange = info; $('#aaRange').onchange = info; info();
  if (!hasGemKey()) { $('#aaOut').innerHTML = `<div class="card"><p>Asking across meetings uses Gemini. Add your Gemini API key in <a href="#" id="aaSet">Settings</a>.</p></div>`; $('#aaSet').onclick = e => { e.preventDefault(); openSettings(); }; $('#aaGo').disabled = true; return; }
  const run = async () => {
    const q = $('#aaQ').value.trim(); if (!q) return; const list = pick(); if (!list.length) return toast('No meetings with a transcript in this selection.');
    let budget = 700000, used = []; let material = '';
    for (const m of list) { const t = `\n=== MEETING ${used.length + 1}: ${m.meta.title} (${niceDate(m.meta.createdAt)}) ===\n` + exportMarkdown(m, true); if (t.length > budget) break; budget -= t.length; material += t; used.push(m); }
    $('#aaGo').disabled = true; $('#aaOut').innerHTML = `<div class="card"><p class="muted small">Reading ${used.length} meeting${used.length !== 1 ? 's' : ''}…</p><div class="progress"><div class="indet"></div></div></div>`;
    try {
      const a = await desk.geminiText({ key: LS.get('mr_gem_key', ''), model: LS.get('mr_gem_model', '') || undefined, maxTokens: 8192,
        prompt: `Answer the question using only these meeting transcripts and notes. Be specific and brief; group by meeting when useful. After each fact, cite where it was said as [M<meeting number> H:MM:SS], for example [M2 0:14:05]. If it wasn't discussed, say so plainly. Answer in simple English.\n\nQuestion: ${q}\n${material}` });
      const html = esc(a.trim()).replace(/\[M(\d+)\s+(\d{1,2}:\d{2}(?::\d{2})?)\]/g, (x, n, t) => { const m = used[+n - 1]; const s = atSecs(t); return m && isFinite(s) ? `<a class="ts" data-mt="${esc(m.meta.id)}" data-at="${s}" title="${esc(m.meta.title)}">${esc(m.meta.title.slice(0, 28))} · ${fmt(s * 1000)}</a>` : x; }).replace(/\n/g, '<br>');
      $('#aaOut').innerHTML = `<div class="card ask-a">${html}<div class="md-src">Based on ${used.length} of ${list.length} meeting${list.length !== 1 ? 's' : ''}${used.length < list.length ? ' (the most recent ones; narrow the folder or dates to include others)' : ''}. Check important details in the recording.</div></div>`;
      $('#aaOut').querySelectorAll('[data-mt]').forEach(el => el.onclick = () => { state.pendingSeek = +el.dataset.at; state.tab = 'transcript'; openMeeting(el.dataset.mt); });
    } catch (e) { $('#aaOut').innerHTML = errCard(e.message); bindErr($('#aaOut')); logErr('ask all', e.message); }
    $('#aaGo').disabled = false;
  };
  $('#aaGo').onclick = run; $('#aaQ').onkeydown = e => { if (e.key === 'Enter') run(); }; $('#aaQ').focus();
}

/* ---------- first-run tour ---------- */
const TOUR = [
  ['#btnNew', 'Start a recording', 'Records your screen or a window, the meeting sound and your microphone. You can also press Ctrl + Alt + R (or the shortcut you set in Settings) from anywhere.'],
  ['label.btn:has(#importFile)', 'Bring in a recording', 'Already have a recording from Zoom or your phone? Import it to get a transcript and notes.', '.side-actions'],
  ['#btnAskAll', 'Ask across meetings', 'Ask one question about many meetings at once, for example everything a client said about pricing.'],
  ['.search', 'Search everything', 'Finds words in every meeting\'s title, transcript and notes.'],
  ['#folders', 'Folders', 'Keep meetings by client or topic. Drag a meeting onto a folder to move it; hover a folder and click ⋯ to rename it.'],
  ['#list', 'Your meetings', 'Open one to play it, read the transcript and get the summary, action items and a follow-up email.'],
  ['#goStorage', 'Storage', 'See what is using space, delete old videos and keep just the audio and notes.'],
  ['#btnSettings', 'Settings', 'Add your Gemini key for accurate transcripts and notes, choose where to save, switch to dark mode or bigger text.'],
  ['#btnFeedback', 'Tell us what you think', 'Found a problem or have an idea? Send it from here.']
];
function startTour(force) {
  try { if (!force && localStorage.getItem('mr_tour_done')) return; } catch (e) {}
  let i = 0; const ov = document.createElement('div'); ov.className = 'tour'; ov.innerHTML = '<div class="tour-ring"></div><div class="tour-box"></div>'; document.body.appendChild(ov);
  const end = () => { ov.remove(); try { localStorage.setItem('mr_tour_done', '1'); } catch (e) {} };
  const show = () => {
    while (i < TOUR.length) { const [sel, , , alt] = TOUR[i]; const el = document.querySelector(sel) || (alt && document.querySelector(alt)); if (el && el.getBoundingClientRect().width) break; i++; }
    if (i >= TOUR.length) return end();
    const [sel, title, text, alt] = TOUR[i]; let el = document.querySelector(sel); if (!el || !el.getBoundingClientRect().width) el = document.querySelector(alt);
    const r = el.getBoundingClientRect(), ring = ov.querySelector('.tour-ring'), box = ov.querySelector('.tour-box');
    Object.assign(ring.style, { top: r.top - 6 + 'px', left: r.left - 6 + 'px', width: r.width + 12 + 'px', height: Math.min(r.height, innerHeight - r.top) + 12 + 'px' });
    box.innerHTML = `<div class="small muted">${i + 1} of ${TOUR.length}</div><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row"><button class="btn small ghost" data-skip>Skip tour</button><span style="flex:1"></span><button class="btn small primary" data-next>${i === TOUR.length - 1 ? 'Done' : 'Next'}</button></div>`;
    const bw = 300, left = r.right + 16 + bw < innerWidth ? r.right + 16 : Math.max(12, Math.min(r.left, innerWidth - bw - 12));
    const top = r.right + 16 + bw < innerWidth ? Math.max(12, Math.min(r.top, innerHeight - 200)) : (r.bottom + 180 < innerHeight ? r.bottom + 12 : Math.max(12, r.top - 190));
    Object.assign(box.style, { left: left + 'px', top: top + 'px', width: bw + 'px' });
    box.querySelector('[data-skip]').onclick = end; box.querySelector('[data-next]').onclick = () => { i++; show(); };
  };
  show();
}

/* ---------- the two separate voice files are only needed to tell "You" from the others ---------- */
async function dropVoiceTracks(m) {
  const M = m.meta; let freed = 0;
  for (const k of ['mic', 'sys']) { const name = M.files && M.files[k]; if (!name) continue;
    try { await m.dir.removeEntry(name); } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    freed += (M.sizes || {})[k] || 0; delete M.files[k]; if (M.sizes) delete M.sizes[k]; }
  if (freed || M.files) { await saveMeta(m); renderSide(); }
  return freed;
}

/* ---------- 1.1 notes: formats, key facts, agreed/proposed/open, promises, WhatsApp, long meetings in parts ---------- */
const KINDS = { auto: 'Auto (app decides)', client: 'Client / sales call', vendor: 'Vendor / purchase', internal: 'Internal team meeting', interview: 'Interview', training: 'Training' };
const KIND_OLD = { sales: 'client', meeting: 'internal' };
const FACTS = {
  client: ['Price quoted', 'Discount', 'Quantity', 'Delivery date', 'Payment terms', 'Decision maker'],
  vendor: ['Rates', 'Credit period', 'Delivery commitments', 'Minimum order', 'Penalties'],
  internal: ['Deadlines', 'Budgets', 'Targets', 'Owners'],
  interview: ['Current salary', 'Expected salary', 'Notice period', 'Location', 'Joining date', 'Reason for change'],
  training: ['Topics covered', 'Exercises', 'Participant questions']
};
const KIND_RULES = {
  client: 'Client / sales call: sections are "Client needs", "Objections and concerns" and "Other discussion".',
  vendor: 'Vendor / purchase: sections are "Requirements", "Terms discussed" and "Other discussion".',
  internal: 'Internal team meeting: sections are the main topics, each with its key points; include blockers.',
  interview: 'Interview: sections are one per area assessed (for example experience, skills, motivation, communication), listing only what the CANDIDATE said, as evidence. Never present an example or scenario given by the interviewer as the candidate\'s experience. Put the interviewer\'s spoken views of the candidate in "assessment" with source "interviewer"; views written in the user\'s own notes go there with source "note"; any view of your own goes there with source "ai". Never give a hiring verdict.',
  training: 'Training: sections are the lessons or concepts taught, each with key takeaways, examples and exercises.'
};
// 1.4: two more built-in formats, and the user's own formats (saved on this laptop)
Object.assign(KINDS, { review: 'Review (project or performance)', standup: 'Daily stand-up' });
FACTS.review = ['Goals', 'Results', 'Ratings or scores', 'Strengths', 'Areas to improve', 'Next review date'];
FACTS.standup = ['Done since last time', 'Plan for today', 'Blockers'];
KIND_RULES.review = 'Review: sections are "What went well", "What to improve" and "Support needed". Put agreed targets in points.';
KIND_RULES.standup = 'Daily stand-up: one section per person, with what they did, what they will do next and any blockers.';
function myFormats() { try { const a = JSON.parse(LS.get('mr_formats', '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function kindList() { return Object.keys(FACTS); }
function applyFormats() {
  Object.keys(KINDS).filter(k => k.startsWith('my_')).forEach(k => { delete KINDS[k]; delete FACTS[k]; delete KIND_RULES[k]; });
  myFormats().forEach(f => { const k = 'my_' + f.id; KINDS[k] = f.name;
    FACTS[k] = (f.facts || []).length ? f.facts : ['Key figures'];
    KIND_RULES[k] = `${f.name}: ${f.rules || 'sections are the main topics discussed, each with its key points.'}`; });
  NOTES2_SCHEMA.properties.type.enum = kindList();
  NOTES2_SHAPE = NOTES2_SHAPE.replace(/^\{"type":"[^"]*"/, '{"type":"' + kindList().join('|') + '"');
}
function fmtDraw() {
  const box = $('#fmtBox'); if (!box) return;
  const list = myFormats();
  box.innerHTML = `<p class="small muted" style="margin:0 0 8px">Built in: ${Object.keys(KINDS).filter(k => k !== 'auto' && !k.startsWith('my_')).map(k => esc(KINDS[k])).join(' · ')}.</p>
    ${list.length ? `<table class="keytbl"><tbody>${list.map(f => `<tr><td><b>${esc(f.name)}</b><div class="small muted">${esc((f.facts || []).join(', '))}</div></td><td></td><td><button class="btn small ghost" data-fdel="${esc(f.id)}">Delete</button></td></tr>`).join('')}</tbody></table>` : ''}
    <details class="guide" style="margin-top:8px"><summary>+ Add your own format</summary>
      <label for="fmtName">Name</label><input type="text" id="fmtName" placeholder="For example: Franchise enquiry">
      <label for="fmtFacts">Things to always capture (separate with commas)</label><input type="text" id="fmtFacts" placeholder="City, Budget, Timeline, Decision maker">
      <label for="fmtRules">How should the notes be organised? (optional)</label><textarea id="fmtRules" rows="2" placeholder="Sections: Their background, Questions they asked, What we promised"></textarea>
      <div class="row" style="margin-top:8px;gap:10px"><button class="btn small primary" id="fmtAdd">Add format</button><span class="small muted" id="fmtMsg"></span></div>
    </details>`;
  box.querySelectorAll('[data-fdel]').forEach(b => b.onclick = () => { LS.set('mr_formats', JSON.stringify(myFormats().filter(f => f.id !== b.dataset.fdel))); applyFormats(); fmtDraw(); });
  $('#fmtAdd').onclick = () => {
    const name = $('#fmtName').value.trim(); if (!name) { $('#fmtMsg').textContent = 'Give it a name.'; return; }
    const facts = $('#fmtFacts').value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 12);
    LS.set('mr_formats', JSON.stringify(myFormats().concat({ id: Date.now().toString(36), name: name.slice(0, 60), facts, rules: $('#fmtRules').value.trim().slice(0, 600) })));
    applyFormats(); fmtDraw(); toast('“' + name + '” added. Choose it under Meeting format.');
  };
}
const STR = { type: 'STRING' }, AT_ITEM = { type: 'OBJECT', properties: { text: STR, at: STR }, required: ['text'] };
const NOTES2_SCHEMA = { type: 'OBJECT', properties: {
  type: { type: 'STRING', enum: ['client', 'vendor', 'internal', 'interview', 'training'] },
  recap: STR,
  facts: { type: 'ARRAY', items: { type: 'OBJECT', properties: { label: STR, value: STR, context: STR, who: STR, at: STR,
    status: { type: 'STRING', enum: ['agreed', 'proposed', 'stated', 'unclear', 'not_found'] },
    earlier: { type: 'ARRAY', items: { type: 'OBJECT', properties: { value: STR, who: STR, at: STR }, required: ['value'] } }, flag: STR }, required: ['label', 'value', 'status'] } },
  points: { type: 'ARRAY', items: { type: 'OBJECT', properties: { text: STR, status: { type: 'STRING', enum: ['agreed', 'proposed', 'open'] }, source: { type: 'STRING', enum: ['meeting', 'note', 'ai'] }, who: STR, at: STR, changed: STR }, required: ['text', 'status', 'source'] } },
  promises: { type: 'ARRAY', items: { type: 'OBJECT', properties: { who: STR, what: STR, due: STR, due_words: STR, at: STR, flag: STR }, required: ['who', 'what'] } },
  assessment: { type: 'ARRAY', items: { type: 'OBJECT', properties: { text: STR, at: STR, source: { type: 'STRING', enum: ['interviewer', 'note', 'ai'] } }, required: ['text', 'source'] } },
  sections: { type: 'ARRAY', items: { type: 'OBJECT', properties: { heading: STR, items: { type: 'ARRAY', items: AT_ITEM } }, required: ['heading', 'items'] } },
  next_step: STR, wa_internal: STR, wa_external: STR
}, required: ['type', 'recap', 'facts', 'points', 'promises', 'sections'] };
let NOTES2_SHAPE = `{"type":"client|vendor|internal|interview|training","recap":"","facts":[{"label":"","value":"","context":"","who":"","at":"H:MM:SS","status":"agreed|proposed|stated|unclear|not_found","earlier":[{"value":"","who":"","at":""}],"flag":""}],"points":[{"text":"","status":"agreed|proposed|open","source":"meeting|note|ai","who":"","at":"","changed":""}],"promises":[{"who":"","what":"","due":"YYYY-MM-DD or empty","due_words":"","at":"","flag":""}],"assessment":[{"text":"","at":"","source":"interviewer|note|ai"}],"sections":[{"heading":"","items":[{"text":"","at":""}]}],"next_step":"","wa_internal":"","wa_external":""}`;
applyFormats();

const kindOf = k => KIND_OLD[k] || k;
function ourSideKeys(M) { const s = new Set(M.ourSide || []); if ((M.transcript || []).some(t => t.spk === 'You')) s.add('You'); return [...s]; }
function ourSideNames(M) { return ourSideKeys(M).map(k => spkName(M, k)); }
function lineItems(M, from, to) {
  const units = hasSpeakers(M) ? turns(M).map(t => ({ s: t.start, w: spkName(M, t.spk), x: t.text })) : (M.transcript || []).map(t => ({ s: t.start, w: '', x: t.text }));
  return units.filter(u => u.s >= from && u.s < to);
}
function partMaterial(m, from, to) {
  const M = m.meta, L = [`# ${M.title}`, `Date: ${niceDate(M.createdAt)}`];
  const mine = (M.notes || []).filter(n => n.t / 1000 >= from && n.t / 1000 < to).sort((a, b) => a.t - b.t);
  if (mine.length) L.push('', '## The user\'s own notes taken during the meeting', ...mine.map(n => `- [${fmt(n.t)}] ${n.kind && n.kind !== 'Note' ? n.kind + ': ' : ''}${n.text}`));
  L.push('', '## Transcript', ...lineItems(M, from, to).map(u => `[${fmt(u.s * 1000)}] ${u.w ? u.w + ': ' : ''}${u.x}`));
  return L.join('\n');
}
function notes2Rules(m, kind) {
  const M = m.meta, ours = ourSideNames(M);
  const types = kind === 'auto' ? Object.keys(FACTS) : [kind];
  return `You are writing business meeting notes for the person who recorded this meeting${hasSpeakers(M) && ourSideKeys(M).includes('You') ? ' (shown as "' + spkName(M, 'You') + '" in the transcript)' : ''}.
Meeting date: ${new Date(M.createdAt).toDateString()}.${ours.length ? `\nPeople on the recorder's own side: ${ours.join(', ')}.` : ''}
Write in simple Indian/British English, even where people spoke Hindi, Kannada or another language.
${kind === 'auto' ? `First decide which type fits best: ${kindList().join(', ')}. Set "type" to it and follow its rules.` : `This is a ${KINDS[kind]}. Set "type" to "${kind}".`}
${types.map(t => KIND_RULES[t]).join('\n')}

RULES
- Use only what is in the transcript and the user's notes. Never invent names, numbers, dates, fees or commitments. If a word is clearly mis-transcribed, use the likely meaning without adding facts.
- facts: include every label for the chosen type, in this order: ${types.map(t => t + ': ' + FACTS[t].join(', ')).join(' | ')}. value is the final figure or answer as stated. context keeps what was said with it: currency and unit (per month, annual CTC, per piece), whether GST, delivery or other charges are included, and any condition ("after advance payment"). who = the speaker who stated it, as named in the transcript. If a figure changed during the meeting, value is the final clearly agreed one and earlier lists the earlier figures with who and time. If figures conflict and none was clearly agreed, status "unclear" and flag says what to check. If not found, value "" and status "not_found". status "agreed" only when the other side clearly accepted it, "proposed" when offered but not accepted, "stated" for a plain fact (like a candidate's notice period).
- points: the important outcomes. status "agreed" ONLY when there was clear acceptance ("Friday works, please go ahead"); "We could deliver Friday" is "proposed"; anything undecided, or an open question, is "open". If unsure, use "open". A later suggestion never replaces an earlier agreement; only a clear revision does, and then set changed to the H:MM:SS of the change. If unsure, keep both and say so. source: "meeting" for things said, "note" if it comes only from the user's notes, "ai" for your own suggestion (avoid these).
- promises: each commitment once: who (as named in the transcript), what, due as YYYY-MM-DD only when a day or date was stated (work it out from the meeting date), due_words = the exact words used ("next Friday"). If the date is ambiguous, flag "check this". Do not invent an owner or deadline.
- at: for every item, the H:MM:SS time in the transcript where it was said, or "" for items not said aloud.
- Keep it compact: at most 12 points, 12 promises, 6 sections with at most 6 items each. Short sentences.
- recap: 2 to 4 sentences on what it was about and where it landed.
- next_step: one or two lines (this is your suggestion).
- wa_internal: a 5 to 8 line plain-text WhatsApp message for the user's own team (no markdown, no emojis), with the key outcomes and who does what by when.
- wa_external: a short, polite plain-text WhatsApp recap the user could send to the other side (client, vendor or candidate). It must NOT include any money figures, salary, rates, negotiation limits, internal assessments, or anything that came only from the user's notes.`;
}
function partsFor(M) {
  const dur = Math.max((M.durationMs || 0) / 1000, ...(M.transcript || []).map(t => t.end || t.start || 0));
  const chars = (M.transcript || []).reduce((a, t) => a + (t.text || '').length, 0);
  if (dur <= 70 * 60 && chars < 120000) return [{ from: 0, to: Infinity }];
  const n = Math.max(2, Math.ceil(dur / (40 * 60)), Math.ceil(chars / 90000)), len = dur / n, out = [];
  for (let i = 0; i < n; i++) out.push({ from: i === 0 ? 0 : Math.round(i * len), to: i === n - 1 ? Infinity : Math.round((i + 1) * len) });
  return out;
}
function normNotes(n, kind) {
  n = n && typeof n === 'object' ? n : {};
  const t = kindOf(n.type); n.type = FACTS[t] ? t : (FACTS[kind] ? kind : 'internal');
  ['facts', 'points', 'promises', 'assessment', 'sections'].forEach(k => { if (!Array.isArray(n[k])) n[k] = []; });
  n.recap = n.recap || n.summary || '';
  const have = new Map(n.facts.map(f => [String(f.label || '').toLowerCase(), f]));
  n.facts = FACTS[n.type].map(l => have.get(l.toLowerCase()) || { label: l, value: '', status: 'not_found' })
    .concat(n.facts.filter(f => !FACTS[n.type].some(l => l.toLowerCase() === String(f.label || '').toLowerCase())));
  n.facts.forEach(f => { if (!String(f.value || '').trim() && f.status !== 'not_found') f.status = 'not_found'; if (!Array.isArray(f.earlier)) f.earlier = []; });
  n.points.forEach(p => { if (!['agreed', 'proposed', 'open'].includes(p.status)) p.status = 'open'; if (!['meeting', 'note', 'ai'].includes(p.source)) p.source = 'meeting'; });
  n.v = 2; return n;
}
function carryFixes(n, old) {
  if (!old || old.v !== 2) return n;
  const ff = (old.facts || []).filter(f => f.fixed), fp = (old.promises || []).filter(p => p.fixed);
  ff.forEach(f => { const i = n.facts.findIndex(x => x.label.toLowerCase() === f.label.toLowerCase()); if (i >= 0) n.facts[i] = f; else n.facts.push(f); });
  const key = p => (String(p.who || '') + '|' + String(p.what || '').slice(0, 25)).toLowerCase();
  const gone = new Set(fp.map(p => key(p.orig || p)));
  n.promises = n.promises.filter(p => !gone.has(key(p))).concat(fp);
  return n;
}
const fixCount = n => n && n.v === 2 ? (n.facts || []).filter(f => f.fixed).length + (n.promises || []).filter(p => p.fixed).length : 0;
async function gemCall(m, prompt) {
  return parseNotes(await desk.geminiText({ job: 'notes:' + m.meta.id, key: gemKeyFor(m), model: LS.get('mr_gem_model', '') || undefined, prompt, schema: NOTES2_SCHEMA, maxTokens: 65536 }));
}
async function geminiNotes(m, type, retryOnly) {
  const M = m.meta; const kind = kindOf(type || M.notesKind || M.kind || 'auto');
  delete (state.notesStop || {})[M.id];
  state.notesBusy = M.id; if (state.currentId === M.id && state.tab === 'summary') drawTab();
  const old = M.notesJson;
  try {
    const rules = notes2Rules(m, kind);
    let parts = retryOnly && M.notesParts ? M.notesParts : partsFor(M).map(p => ({ from: p.from, to: p.to }));
    const many = parts.length > 1;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]; if (p.json) continue;
      if (many) { state.notesMsg = `Writing part ${i + 1} of ${parts.length}…`; if (state.currentId === M.id && state.tab === 'summary') drawTab(); }
      const head = many ? `\nThis is part ${i + 1} of ${parts.length} of a long meeting (from ${fmt(p.from * 1000)} to ${isFinite(p.to) ? fmt(p.to * 1000) : 'the end'}). Write notes for this part only; leave wa_internal and wa_external empty.\n` : '';
      for (let tries = 0; tries < 2 && !p.json; tries++) {
        try { p.json = normNotes(await gemCall(m, rules + head + '\n--- MATERIAL ---\n' + partMaterial(m, p.from, p.to)), kind); delete p.err; }
        catch (e) { if ((state.notesStop || {})[M.id]) throw e; p.err = e.message; logErr('notes part', e.message); }
      }
    }
    const ok = parts.filter(p => p.json);
    if (!ok.length) throw new Error(parts[0].err || 'Gemini could not write the notes');
    let n;
    if (!many) n = ok[0].json;
    else {
      state.notesMsg = 'Combining the parts…'; if (state.currentId === M.id && state.tab === 'summary') drawTab();
      n = normNotes(await gemCall(m, rules + `\n\nCOMBINING: below are notes written separately for consecutive parts of one meeting, in order. Combine them into ONE set of notes in the same JSON shape. Remove duplicates. Keep disagreements. For each fact, value is the final clearly agreed value, with earlier values in earlier. A later part replaces an earlier agreement only when there was a clear revision or new agreement; then set changed to its time. A later suggestion alone does not replace an agreement; if unsure, keep both and flag "check this". Keep every "at" time exactly as given. Write the recap and both WhatsApp messages for the whole meeting.${parts.some(p => !p.json) ? ' Some parts are missing, so do not assume what happened in them.' : ''}\n\n--- PARTS ---\n` + ok.map((p, i) => `Part ${i + 1} (${fmt(p.from * 1000)} to ${isFinite(p.to) ? fmt(p.to * 1000) : 'end'}):\n${JSON.stringify(p.json)}`).join('\n\n')), kind);
    }
    const missing = parts.filter(p => !p.json).map(p => ({ from: p.from, to: isFinite(p.to) ? p.to : (M.durationMs || 0) / 1000, err: p.err }));
    if (missing.length) n.incomplete = missing; else delete n.incomplete;
    M.notesParts = many && missing.length ? parts : undefined;
    n = carryFixes(n, old); n.at = Date.now(); n.by = 'Gemini'; n.kind = kind;
    M.notesJson = n; M.notesKind = kind; M.summary = notesMarkdown(M, n);
    await saveMeta(m); hubSendNotes(m);
    try { await writeFile(m.dir, 'summary.md', M.summary); } catch (e) {}
    renderSide();
    delete (state.notesErr || {})[M.id]; delete M.notesStale;
    if (missing.length) toast('Notes are incomplete: part of the meeting could not be processed. Use Retry on the Summary tab.', true);
    else shareOffer(m);
  } catch (e) { if ((state.notesStop || {})[M.id]) { delete state.notesStop[M.id]; if (!m.gone) toast('Stopped'); return; } (state.notesErr = state.notesErr || {})[M.id] = e.message; logErr('notes', e.message); toast('Notes failed. The reason is shown on the Summary tab.', true); }
  finally { state.notesBusy = null; state.notesMsg = ''; if (state.currentId === M.id && state.tab === 'summary') drawTab(); }
}
function pastePrompt(m, kind) {
  return notes2Rules(m, kind) + `\n\nReply with ONLY one JSON object (no other text) in exactly this shape:\n${NOTES2_SHAPE}\n\n--- MATERIAL ---\n` + partMaterial(m, 0, Infinity);
}
/* pasted answer from any AI: structured notes if it is our JSON, otherwise plain text as before */
function pastedNotes(m, text) {
  try { const j = parseNotes(text); if (j && (Array.isArray(j.facts) || Array.isArray(j.points))) { const n = carryFixes(normNotes(j, kindOf(m.meta.notesKind || 'auto')), m.meta.notesJson); n.at = Date.now(); n.by = 'pasted from your AI'; return n; } } catch (e) {}
  return null;
}

const ST = { agreed: 'Agreed', proposed: 'Proposed', stated: 'Said', unclear: 'Check this', not_found: '' };
const SRC = { note: 'from your notes', ai: 'AI suggestion', interviewer: "interviewer's view" };
function sideOf(M, who) {
  const ours = ourSideNames(M).map(x => x.toLowerCase()), w = String(who || '').toLowerCase().trim();
  if (!ours.length) return '';
  return ours.some(o => o && (w === o || w.startsWith(o + ' ') || (o === 'you' && /^(you|me|i|we|us|our side)$/.test(w)))) ? 'ours' : 'theirs';
}
function promiseLi(M, p, i) {
  const due = p.due ? `by ${esc(p.due_words && p.due_words !== p.due ? p.due_words + ' (' + p.due + ')' : p.due)}` : p.due_words ? `by ${esc(p.due_words)}` : '';
  return `<li class="act"><div><b>${esc(p.who || '—')}</b>: ${esc(p.what)}${due ? `<span class="muted small"> · ${due}</span>` : ''}${p.flag ? ` <span class="badge warn">${esc(p.flag)}</span>` : ''}${p.fixed ? ' <span class="badge fixed">corrected by you</span>' : ''}${atLink(p.at)}</div>
    <span class="row" style="gap:4px"><a class="btn small ghost" href="${esc(calLink(M, { task: (p.who ? p.who + ': ' : '') + p.what, owner: p.who, due: p.due }))}" target="_blank" rel="noopener" title="Opens Google Calendar with this filled in; you click Save">📅</a><button class="btn small ghost" data-edp="${i}" title="Correct this">✎</button></span></li>`;
}
function drawNotes2(m, body) {
  const M = m.meta, n = M.notesJson, inc = (n.incomplete || []).length;
  const pt = s => (n.points || []).filter(p => p.status === s);
  const ptLi = p => `<li>${esc(p.text)}${p.who ? `<span class="muted small"> · ${esc(p.who)}</span>` : ''}${p.source !== 'meeting' ? ` <span class="badge">${SRC[p.source]}</span>` : ''}${p.changed ? ` <span class="badge warn">changed later at ${esc(p.changed)}</span>` : ''}${atLink(p.at)}</li>`;
  const col = (h, arr, empty) => `<div class="col3"><h3>${h} <span class="muted small">${arr.length}</span></h3>${arr.length ? `<ul>${arr.map(ptLi).join('')}</ul>` : `<p class="muted small">${empty}</p>`}</div>`;
  const factRow = (f, i) => {
    const nf = f.status === 'not_found' || !String(f.value || '').trim();
    return `<tr class="${nf ? 'nf' : ''}"><td class="fl">${esc(f.label)}</td><td>${nf ? `<span class="muted small">${inc ? 'Not checked completely' : 'Not found in the transcript'}</span>` : `<b>${esc(f.value)}</b>${f.context ? `<div class="small muted">${esc(f.context)}</div>` : ''}`}
      ${(f.earlier || []).length ? `<div class="small muted">Earlier: ${f.earlier.map(e => esc(e.value) + (e.who ? ' (' + esc(e.who) + ')' : '') + atLink(e.at)).join('; ')}</div>` : ''}${f.flag ? `<div class="small warnt">Check this: ${esc(f.flag)}</div>` : ''}</td>
      <td class="small">${nf ? '' : esc(f.who || '')}${atLink(f.at)}</td><td>${ST[f.status] ? `<span class="badge ${f.status}">${ST[f.status]}</span>` : ''}${f.fixed ? ' <span class="badge fixed">corrected by you</span>' : ''}</td><td><button class="btn small ghost" data-edf="${i}" title="Correct this">✎</button></td></tr>`;
  };
  const prom = n.promises || [], sides = ourSideNames(M).length;
  let promHtml = '';
  if (!prom.length) promHtml = '<p class="muted small">No promises were made.</p>';
  else if (sides) { const g = s => prom.map((p, i) => [p, i]).filter(([p]) => sideOf(M, p.who) === s); const a = g('ours'), b = g('theirs');
    promHtml = `<h4>Our side</h4>${a.length ? `<ul>${a.map(([p, i]) => promiseLi(M, p, i)).join('')}</ul>` : '<p class="muted small">None.</p>'}<h4>Other side</h4>${b.length ? `<ul>${b.map(([p, i]) => promiseLi(M, p, i)).join('')}</ul>` : '<p class="muted small">None.</p>'}`; }
  else { const by = {}; prom.forEach((p, i) => (by[p.who || '—'] = by[p.who || '—'] || []).push([p, i])); promHtml = `<p class="small muted">Tick “On my side” for your colleagues on the Transcript tab to split these into Our side / Other side.</p>` + Object.entries(by).map(([w, arr]) => `<h4>${esc(w)}</h4><ul>${arr.map(([p, i]) => promiseLi(M, p, i)).join('')}</ul>`).join(''); }
  const asg = n.assessment || [], asH = asg.filter(a => a.source !== 'ai'), asA = asg.filter(a => a.source === 'ai');
  const extFacts = (n.facts || []).filter(f => String(f.value || '').trim() && f.status !== 'not_found');
  body.innerHTML = staleCard(m) + errCard((state.notesErr || {})[M.id]) +
    (inc ? `<div class="card errcard"><b>Incomplete notes.</b> <span class="small">These parts of the meeting could not be processed: ${n.incomplete.map(x => fmt(x.from * 1000) + '–' + fmt(x.to * 1000)).join(', ')}. Something agreed there may be missing.</span>
      <div class="small muted">${esc((n.incomplete[0] || {}).err || '')}</div><div class="row" style="margin-top:8px">${hasGemKey() && M.notesParts ? '<button class="btn small" id="nRetry">↻ Retry the missing part</button>' : ''}<button class="btn small ghost" data-cperr="${esc(n.incomplete.map(x => x.err).join(' | '))}">⧉ Copy error</button></div></div>` : '') +
    `<div class="card notes">
      <div class="row notes-bar"><select id="nType" title="Meeting format">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${(n.kind || n.type) === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <button class="btn small" id="nRedo" title="Write the notes again, for example in another format">↻ Rewrite</button><span style="flex:1"></span>
        <button class="btn small" id="cpSum">⧉ Copy</button><button class="btn small" id="sendAI" title="Copy this meeting with an instruction and open ChatGPT, Claude, Gemini or Copilot">↗ Send to AI</button><a class="btn small" href="${esc(gmailLink(M, n))}" target="_blank" rel="noopener" title="Opens a Gmail draft you can edit before sending">✉ Follow-up email</a></div>
      <div id="redoAsk"></div>
      <p class="recap">${esc(n.recap || '')}</p>
      <h3>Key facts <span class="muted small">· ${esc(KINDS[n.type] || '')}</span></h3>
      <table class="facts">${(n.facts || []).map(factRow).join('')}</table>
      <div class="cols3">${col('Agreed', pt('agreed'), 'Nothing was clearly agreed.')}${col('Proposed', pt('proposed'), 'None.')}${col('Still open', pt('open'), 'None.')}</div>
      <h3>Promises</h3>${promHtml}
      ${n.type === 'interview' && asg.length ? `<h3>Interviewer's assessment</h3>${asH.length ? `<ul>${asH.map(a => `<li>${esc(a.text)}${a.source === 'note' ? ' <span class="badge">from your notes</span>' : ''}${atLink(a.at)}</li>`).join('')}</ul>` : '<p class="muted small">The interviewer did not state a view.</p>'}${asA.length ? `<h4>AI suggestion</h4><ul>${asA.map(a => `<li>${esc(a.text)}</li>`).join('')}</ul>` : ''}` : ''}
      <details class="more"><summary>More: discussion details${n.next_step ? ' and suggested next step' : ''}</summary>
        ${(n.sections || []).filter(s => s.items && s.items.length).map(s => `<h4>${esc(s.heading)}</h4><ul>${s.items.map(i => `<li>${esc(i.text)}${atLink(i.at)}</li>`).join('')}</ul>`).join('')}
        ${n.next_step ? `<h4>Suggested next step <span class="badge">AI suggestion</span></h4><p>${esc(n.next_step)}</p>` : ''}</details>
      <div class="md-src">Written by ${esc(n.by || 'Gemini')} · ${esc(niceDate(n.at || M.createdAt))} · saved as summary.md in this meeting's folder. Check names, numbers and dates against the recording.</div>
    </div>
    <div class="card wa"><h3 style="margin-top:0">WhatsApp drafts</h3>
      <div class="grid2"><div><b class="small">For your team</b><textarea id="waInt" rows="8">${esc(n.wa_internal || '')}</textarea><button class="btn small" id="cpInt">⧉ Copy</button></div>
      <div><b class="small">For the client / vendor / candidate</b><textarea id="waExt" rows="8">${esc(n.wa_external || '')}</textarea>
        ${extFacts.length ? `<div class="small muted" style="margin:4px 0">Add figures only if you want them in this message:</div>${extFacts.map((f, i) => `<label class="optline small"><input type="checkbox" data-wx="${i}"> ${esc(f.label)}: ${esc(f.value)}</label>`).join('')}` : ''}
        <button class="btn small" id="cpExt">⧉ Copy</button></div></div>
      <p class="small muted">Edit before sending. Assessments, negotiation limits and your private notes are always left out of the outside message.</p></div>` + askCard();
  body.insertAdjacentHTML('beforeend', coachCard(m));
  $('#cpSum').onclick = () => copyText(M.summary || notesMarkdown(M, n));
  $('#sendAI').onclick = () => sendToAI(m);
  $('#cpInt').onclick = () => copyText($('#waInt').value);
  $('#cpExt').onclick = () => copyText($('#waExt').value);
  body.querySelectorAll('[data-wx]').forEach(cb => cb.onchange = () => { const f = extFacts[+cb.dataset.wx], line = `${f.label}: ${f.value}${f.context ? ' (' + f.context + ')' : ''}`, ta = $('#waExt');
    if (cb.checked) ta.value = ta.value.replace(/\s*$/, '') + '\n' + line; else ta.value = ta.value.split('\n').filter(l => l !== line).join('\n'); });
  const redo = () => { const k = $('#nType').value; if (!hasGemKey()) { state.pasteMode = M.id; M.notesKind = k; return drawTab(); } geminiNotes(m, k); };
  $('#nRedo').onclick = () => { const c = fixCount(n); if (!c) return redo();
    $('#redoAsk').innerHTML = `<div class="sub-opt small">You corrected ${c} item${c > 1 ? 's' : ''}. ${c > 1 ? 'They' : 'It'} will be kept; everything else is rewritten. <button class="btn small primary" id="rdYes">Rewrite</button> <button class="btn small ghost" id="rdNo">Cancel</button></div>`;
    $('#rdYes').onclick = redo; $('#rdNo').onclick = () => { $('#redoAsk').innerHTML = ''; }; };
  const rt = $('#nRetry'); if (rt) rt.onclick = () => geminiNotes(m, n.kind, true);
  body.querySelectorAll('[data-edf]').forEach(b => b.onclick = () => editItem(m, 'fact', +b.dataset.edf, b));
  body.querySelectorAll('[data-edp]').forEach(b => b.onclick = () => editItem(m, 'promise', +b.dataset.edp, b));
  bindAsk(m, body); bindErr(body); bindStale(m);
}
function editItem(m, what, i, btn) {
  const M = m.meta, n = M.notesJson, it = what === 'fact' ? n.facts[i] : n.promises[i];
  const host = btn.closest(what === 'fact' ? 'tr' : 'li'); if (!host || host.nextElementSibling && host.nextElementSibling.classList.contains('editrow')) return;
  const f = what === 'fact' ? [['value', 'Value'], ['context', 'Unit, GST, conditions']] : [['who', 'Who'], ['what', 'What'], ['due', 'Due date (YYYY-MM-DD)']];
  const box = document.createElement(what === 'fact' ? 'tr' : 'li'); box.className = 'editrow';
  const inner = `<div class="row" style="flex-wrap:wrap;gap:6px">${f.map(([k, l]) => `<input type="text" data-k="${k}" placeholder="${l}" value="${esc(it[k] || '')}" style="flex:1;min-width:140px">`).join('')}<button class="btn small primary" data-sv>Save</button><button class="btn small ghost" data-cn>Cancel</button></div>`;
  box.innerHTML = what === 'fact' ? `<td colspan="5">${inner}</td>` : inner;
  host.after(box);
  box.querySelector('[data-cn]').onclick = () => box.remove();
  box.querySelector('[data-sv]').onclick = async () => {
    if (!it.fixed) it.orig = Object.fromEntries(f.map(([k]) => [k, it[k] || '']));
    box.querySelectorAll('[data-k]').forEach(x => { it[x.dataset.k] = x.value.trim(); });
    it.fixed = true; if (what === 'fact') { it.status = it.value ? (it.status === 'not_found' || it.status === 'unclear' ? 'stated' : it.status) : 'not_found'; delete it.flag; } else delete it.flag;
    M.summary = notesMarkdown(M, n); await saveMeta(m); try { await writeFile(m.dir, 'summary.md', M.summary); } catch (e) {}
    toast('Corrected. This stays when the notes are rewritten.'); drawTab();
  };
}
function notesMarkdown2(M, n) {
  const at = a => isFinite(atSecs(a)) ? ` (${a})` : '', L = [`# ${M.title}`, '', n.recap || '', '', `## Key facts (${KINDS[n.type] || ''})`];
  (n.facts || []).forEach(f => L.push(`- **${f.label}:** ${String(f.value || '').trim() ? f.value + (f.context ? ' — ' + f.context : '') + (f.who ? ' — ' + f.who : '') + at(f.at) + (ST[f.status] ? ` [${ST[f.status]}]` : '') + (f.flag ? ' — check this: ' + f.flag : '') : (n.incomplete ? 'Not checked completely' : 'Not found in the transcript')}${f.fixed ? ' (corrected by you)' : ''}`));
  [['agreed', 'Agreed'], ['proposed', 'Proposed'], ['open', 'Still open']].forEach(([s, h]) => { const a = (n.points || []).filter(p => p.status === s); if (a.length) L.push('', `## ${h}`, ...a.map(p => `- ${p.text}${p.who ? ' — ' + p.who : ''}${p.source !== 'meeting' ? ` (${SRC[p.source]})` : ''}${p.changed ? ` (changed later at ${p.changed})` : ''}${at(p.at)}`)); });
  if ((n.promises || []).length) L.push('', '## Promises', ...n.promises.map(p => `- [ ] ${p.who ? p.who + ': ' : ''}${p.what}${p.due || p.due_words ? ' — by ' + (p.due_words || p.due) + (p.due && p.due_words ? ' (' + p.due + ')' : '') : ''}${at(p.at)}${p.fixed ? ' (corrected by you)' : ''}`));
  if ((n.assessment || []).length) L.push('', "## Interviewer's assessment", ...n.assessment.map(a => `- ${a.text}${a.source !== 'interviewer' ? ` (${SRC[a.source]})` : ''}${at(a.at)}`));
  for (const s of n.sections || []) if (s.items && s.items.length) L.push('', `## ${s.heading}`, ...s.items.map(i => `- ${i.text}${at(i.at)}`));
  if (n.next_step) L.push('', '## Suggested next step (AI suggestion)', n.next_step);
  if (n.incomplete) L.push('', `_Incomplete: not processed ${n.incomplete.map(x => fmt(x.from * 1000) + '–' + fmt(x.to * 1000)).join(', ')}._`);
  return L.join('\n') + '\n';
}
function docBlocks2(M, n, B) {
  if (n.recap) B.push({ t: 'p', x: n.recap });
  B.push({ t: 'h2', x: 'Key facts' }); (n.facts || []).forEach(f => B.push({ t: 'li', x: `${f.label}: ${String(f.value || '').trim() ? f.value + (f.context ? ' (' + f.context + ')' : '') + (ST[f.status] ? ' — ' + ST[f.status] : '') : 'Not found in the transcript'}` }));
  [['agreed', 'Agreed'], ['proposed', 'Proposed'], ['open', 'Still open']].forEach(([s, h]) => { const a = (n.points || []).filter(p => p.status === s); if (a.length) { B.push({ t: 'h2', x: h }); a.forEach(p => B.push({ t: 'li', x: p.text + (p.source !== 'meeting' ? ` (${SRC[p.source]})` : '') })); } });
  if ((n.promises || []).length) { B.push({ t: 'h2', x: 'Promises' }); n.promises.forEach(p => B.push({ t: 'li', x: `${p.who ? p.who + ': ' : ''}${p.what}${p.due || p.due_words ? ' — by ' + (p.due_words || p.due) : ''}` })); }
  if ((n.assessment || []).length) { B.push({ t: 'h2', x: "Interviewer's assessment" }); n.assessment.forEach(a => B.push({ t: 'li', x: a.text + (a.source !== 'interviewer' ? ` (${SRC[a.source]})` : '') })); }
  for (const s of n.sections || []) if (s.items && s.items.length) { B.push({ t: 'h2', x: s.heading }); s.items.forEach(i => B.push({ t: 'li', x: i.text })); }
  if (n.next_step) B.push({ t: 'h2', x: 'Suggested next step (AI suggestion)' }, { t: 'p', x: n.next_step });
}
