/* ---------- Import many: a whole folder or many files at once, copied into the library and transcribed one after another.
   The originals are only read: they are never changed, moved or deleted. ---------- */
const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg'];
function probeMedia(p) { // duration and whether there is a picture, read from the original file
  return new Promise(res => {
    const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
    const done = r => { v.removeAttribute('src'); v.load(); res(r); };
    const t = setTimeout(() => done({ ms: 0, video: null }), 15000);
    v.onloadedmetadata = () => { clearTimeout(t); done({ ms: isFinite(v.duration) ? v.duration * 1000 : 0, video: !!v.videoWidth }); };
    v.onerror = () => { clearTimeout(t); done({ ms: 0, video: null }); };
    v.src = DeskFS.url({ path: p });
  });
}
async function importMany() {
  if (state.rec) { toast('Stop the current recording first'); return; }
  if (!Drive.root) { toast('Connect your recordings folder first'); return; }
  let d = $('#impDlg'); if (d) d.remove();
  d = document.createElement('div'); d.id = 'impDlg'; d.className = 'deskPick';
  d.innerHTML = `<div class="card" style="max-width:560px"><h2 style="margin-top:0">Import many recordings</h2>
    <p class="small">Choose a folder (its sub-folders are included) or select many files. They are <b>copied</b> into your library; your originals stay exactly where they are.</p>
    <div class="row" style="gap:8px"><button class="btn primary" data-k="folder">Choose a folder…</button><button class="btn" data-k="files">Choose files…</button><span style="flex:1"></span><button class="btn ghost" data-x>Cancel</button></div></div>`;
  document.body.appendChild(d);
  d.onclick = e => { if (e.target === d) d.remove(); };
  d.querySelector('[data-x]').onclick = () => d.remove();
  d.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
    let list = [];
    try { list = await desk.pickMedia(b.dataset.k); } catch (e) { toast(e.message, true); return; }
    if (!list.length) return;
    const have = new Set(state.meetings.filter(m => m.meta.importedFrom).map(m => m.meta.importedFrom.path + '|' + m.meta.importedFrom.size));
    const fresh = list.filter(f => !have.has(f.path + '|' + f.size)), skipped = list.length - fresh.length;
    const total = fresh.reduce((a, f) => a + f.size, 0);
    const card = d.querySelector('.card');
    if (!fresh.length) { card.innerHTML = `<h2 style="margin-top:0">Nothing new to import</h2><p class="small">All ${list.length} file${list.length > 1 ? 's are' : ' is'} already in your library.</p><button class="btn" data-x>Close</button>`; card.querySelector('[data-x]').onclick = () => d.remove(); return; }
    card.innerHTML = `<h2 style="margin-top:0">Import ${fresh.length} recording${fresh.length > 1 ? 's' : ''} (${mb(total)})</h2>
      ${skipped ? `<p class="small muted">${skipped} already in your library, so skipped.</p>` : ''}
      <div class="small" style="max-height:160px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-bottom:10px">${fresh.map(f => `<div>${esc(f.name)} <span class="muted">· ${mb(f.size)}</span></div>`).join('')}</div>
      <label class="small muted" for="impFolder">Save them in folder</label><select id="impFolder" style="width:100%;margin-bottom:8px">${folderOptions(state.folder || '')}</select>
      <label class="small muted">Meeting format</label><select id="impKind" style="width:100%">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === 'training' ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <label class="optline"><input type="checkbox" id="impTx" checked> Transcribe each one after importing (one after another)</label>
      <p class="small muted">Copying needs about ${mb(total)} of free space in the library folder.</p>
      <div class="row" style="gap:8px;margin-top:10px"><button class="btn primary" id="impGo">Import</button><button class="btn ghost" data-x>Cancel</button></div>`;
    card.querySelector('[data-x]').onclick = () => d.remove();
    $('#impGo').onclick = () => { const kind = $('#impKind').value, tx = $('#impTx').checked, folder = $('#impFolder').value; d.remove(); runImportMany(fresh, kind, tx, folder); };
  });
}
async function runImportMany(files, kind, tx, folder) {
  const folderPath = folder ? folder.split('/') : [];
  const job = { stop: false }; state.importJob = job;
  const bar = document.createElement('div'); bar.className = 'txbanner'; bar.id = 'impBar';
  const tb = $('#txBanner'); if (tb) tb.after(bar); else document.body.prepend(bar);
  let ok = 0, failed = [];
  for (let i = 0; i < files.length && !job.stop; i++) {
    const f = files[i];
    bar.innerHTML = `<span class="spin"></span><span style="flex:1;min-width:0"><b>Importing ${i + 1} of ${files.length}</b> · ${esc(f.name)}</span><button class="btn small ghost" id="impStop">Stop</button>`;
    $('#impStop').onclick = () => { job.stop = true; bar.querySelector('b').textContent = 'Stopping after this file…'; };
    try {
      const ext = f.name.split('.').pop().toLowerCase();
      const pr = await probeMedia(f.path);
      const isVideo = pr.video === null ? VIDEO_EXT.includes(ext) : pr.video;
      const m = await createMeeting({ title: f.name.replace(/\.[^.]+$/, ''), createdAt: Math.round(f.mtime) || Date.now(), durationMs: pr.ms, folderPath, kind, source: 'imported',
        copyFrom: { path: f.path, size: f.size, mtime: f.mtime, isVideo, ext } });
      ok++; renderSide();
      if (tx) startTranscribe(m);
    } catch (e) { failed.push(f.name + ': ' + folderError(e)); logErr('import-many', f.name + ': ' + e.message); }
  }
  bar.remove(); state.importJob = null; renderSide();
  const where = [...new Set(files.map(f => f.path.replace(/[\\/][^\\/]*$/, '')))];
  const box = document.createElement('div'); box.className = 'deskPick'; box.id = 'impDone';
  box.innerHTML = `<div class="card" style="max-width:520px"><h2 style="margin-top:0">${ok} recording${ok === 1 ? '' : 's'} imported</h2>
    ${tx && ok ? '<p class="small">They are being transcribed one after another. You can keep working; the queue shows at the top of the sidebar.</p>' : ''}
    ${failed.length ? `<p class="small" style="color:var(--rec)">${failed.length} could not be imported:<br>${failed.map(esc).join('<br>')}</p>` : ''}
    <p class="small">Your originals were not changed. They are still in ${where.length === 1 ? '<b>' + esc(where[0]) + '</b>' : 'their folders'}. If you no longer need them there, you can delete them yourself.</p>
    <button class="btn primary" data-x>OK</button></div>`;
  document.body.appendChild(box);
  box.querySelector('[data-x]').onclick = () => box.remove();
}
