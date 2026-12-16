/* ================= Meeting Recorder v3 — recordings live in a Google Drive folder ================= */
const $ = (s, r=document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2,'0');
function fmt(ms){ const s=Math.max(0,Math.floor(ms/1000)), h=Math.floor(s/3600), m=Math.floor(s%3600/60), x=s%60; return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`; }
function mb(b){ b=b||0; if(b>=1073741824) return (b/1073741824).toFixed(2)+' GB'; return (b/1048576).toFixed(b>10485760?0:1)+' MB'; }
function niceDate(ts){ return new Date(ts).toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}); }
function defaultTitle(){ return 'Meeting – ' + new Date().toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); }
function slug(s){ return (s||'meeting').replace(/[^\w\- ]+/g,'').trim().replace(/\s+/g,'-').slice(0,60) || 'meeting'; }
function safeName(s){ return String(s||'').replace(/[<>:"/\\|?*\x00-\x1F]/g,'').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'').slice(0,70) || 'Meeting'; }
function stamp(ts){ const d=new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`; }
const LS = { get(k,d){ try{ const v=localStorage.getItem(k); return v===null?d:v; }catch(e){ return d; } }, set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} } };
let toastTimer;
// Messages: a light card with dark text (red edge for problems), a close button and optional quick-action buttons
function toast(msg, err, actions){
  document.querySelectorAll('.toast').forEach(t=>t.remove());
  const t=document.createElement('div'); t.className='toast'+(err?' err':''); t.setAttribute('role', err?'alert':'status');
  t.innerHTML='<span class="t-ic">'+(err?'!':'✓')+'</span><span class="t-msg"></span><span class="t-act"></span><button class="t-x" title="Close">✕</button>';
  t.querySelector('.t-msg').textContent=msg;
  (actions||[]).forEach((a,i)=>{ const b=document.createElement('button'); b.className='btn small'+(i===0?' primary':''); b.textContent=a.label; b.onclick=()=>{ t.remove(); a.fn(); }; t.querySelector('.t-act').appendChild(b); });
  t.querySelector('.t-x').onclick=()=>t.remove();
  document.body.appendChild(t); clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.remove(), actions&&actions.length?15000:(err?10000:4500));
}
async function copyText(t){ try{ await navigator.clipboard.writeText(t); toast('Copied'); } catch(e){ const ta=document.createElement('textarea'); ta.value=t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Copied'); } }
function extFor(b){ const t=(b&&b.type)||''; if(t.includes('webm')) return 'webm'; if(t.includes('mp4')) return t.startsWith('audio')?'m4a':'mp4'; if(t.includes('mpeg')) return 'mp3'; if(t.includes('wav')) return 'wav'; if(t.includes('ogg')) return 'ogg'; const n=(b&&b.name)||''; const m=n.match(/\.(\w{2,4})$/); return m?m[1].toLowerCase():'bin'; }
const NOTES_URL_DEFAULT = 'https://claude.ai/artifact/Txp6VdDXpBTph9bs9E4LZE';

/* ---------- browser storage: folder handle, crash-recovery chunks, old recordings ---------- */
const IDB = {
  db:null,
  async open(){
    if(this.db) return this.db;
    this.db = await new Promise((res,rej)=>{ const r=indexedDB.open('meeting-recorder',2);
      r.onupgradeneeded=()=>{ const d=r.result;
        if(!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions',{keyPath:'id'});
        if(!d.objectStoreNames.contains('chunks')){ const c=d.createObjectStore('chunks',{autoIncrement:true}); c.createIndex('rec','rec'); }
        if(!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); };
      r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); });
    return this.db;
  },
  async req(store, mode, fn){ const db=await this.open(); return new Promise((res,rej)=>{ const t=db.transaction(store,mode); const r=fn(t.objectStore(store)); t.oncomplete=()=>res(r&&('result' in r)?r.result:undefined); t.onerror=()=>rej(t.error); t.onabort=()=>rej(t.error); }); },
  get(k){ return this.req('kv','readonly',s=>s.get(k)); },
  set(k,v){ return this.req('kv','readwrite',s=>s.put(v,k)); },
  del(k){ return this.req('kv','readwrite',s=>s.delete(k)); },
  keys(){ return this.req('kv','readonly',s=>s.getAllKeys()); },
  legacyAll(){ return this.req('sessions','readonly',s=>s.getAll()); },
  legacyDel(id){ return this.req('sessions','readwrite',s=>s.delete(id)); },
  addChunk(rec,kind,data){ return this.req('chunks','readwrite',s=>s.add({rec,kind,data})); },
  chunksFor(rec){ return this.req('chunks','readonly',s=>s.index('rec').getAll(rec)); },
  clearChunks(rec){ return this.req('chunks','readwrite',s=>{ const c=s.index('rec').openCursor(IDBKeyRange.only(rec)); c.onsuccess=e=>{ const cur=e.target.result; if(cur){ cur.delete(); cur.continue(); } }; return null; }); }
};

/* ---------- the Drive folder ---------- */
const Drive = {
  root:null,
  async load(){ if(DeskFS){ this.root = await DeskFS.root(); return; } try{ this.root = await IDB.get('root') || null; }catch(e){ this.root=null; } },
  async permission(ask){
    if(!this.root) return 'none';
    if(DeskFS) return 'granted';
    const o={mode:'readwrite'};
    try{ let p = await this.root.queryPermission(o); if(p!=='granted' && ask) p = await this.root.requestPermission(o); return p; }catch(e){ return 'error'; }
  },
  async pick(){
    if(DeskFS){ this.root = await DeskFS.pick(); return this.root; }
    const h = await window.showDirectoryPicker({id:'meet-recordings', mode:'readwrite'});
    this.root = h; await IDB.set('root', h); return h;
  }
};
async function dirAt(path, create){ let d=Drive.root; for(const p of path) d = await d.getDirectoryHandle(p, {create:!!create}); return d; }
async function exists(dir, name){ try{ await dir.getDirectoryHandle(name); return true; }catch(e){ try{ await dir.getFileHandle(name); return true; }catch(e2){ return false; } } }
async function writeFile(dir, name, data){ const fh=await dir.getFileHandle(name,{create:true}); const w=await fh.createWritable(); try{ await w.write(data); await w.close(); }catch(e){ try{ await w.abort(); }catch(_){} throw e; } return fh; }
async function peekFile(m, kind){ const name=m.meta.files && m.meta.files[kind]; if(!name) return null; const fh=await m.dir.getFileHandle(name); const st=await desk.stat(fh.path); return { type:(kind==='video'&&!/\.m4a$/i.test(name)?'video/':'audio/')+name.split('.').pop(), size:st.size, deskUrl:DeskFS.url(fh) }; }
async function readFile(m, kind){ const name=m.meta.files && m.meta.files[kind]; if(!name) return null; const fh=await m.dir.getFileHandle(name); return fh.getFile(); }

/* ---------- app state ---------- */
{{models}}
const state = { meetings:[], folders:[], scanned:false, folder:'', filter:'all', query:'', currentId:null, view:'new', rec:null, prep:null,
  worker:null, workerModel:null, workerDevice:null, tx:null, tab:'summary', legacy:[], pending:[], pendingErr:{}, busy:'' };
const current = () => state.meetings.find(m=>m.meta.id===state.currentId);
const pkey = path => path.join('/');
const msize = m => Object.values((m.meta && m.meta.sizes)||{}).reduce((a,b)=>a+(b||0),0);

/* ---------- scanning the Drive folder ---------- */
async function scan(){
  if(!Drive.root) return;
  const meetings=[], folders=[];
  async function walk(dir, path, depth){
    for await (const [name, h] of dir.entries()){
      if(h.kind!=='directory' || name.startsWith('_') || name.startsWith('.')) continue;
      let meta=null;
      try{ const fh=await h.getFileHandle('meeting.json'); meta=JSON.parse(await (await fh.getFile()).text()); }catch(e){}
      if(meta && meta.id){ if(meta.transcript && meta.transcript.length && !/^gemini/.test(meta.transcriptModel||'')) meta.transcript=cleanLoops(meta.transcript); meetings.push({meta, dir:h, parent:dir, path, dirName:name}); }
      else if(depth<5){ folders.push(path.concat(name)); await walk(h, path.concat(name), depth+1); }
    }
  }
  await walk(Drive.root, [], 0);
  folders.sort((a,b)=>pkey(a).localeCompare(pkey(b)));
  state.meetings = meetings; state.folders = folders; state.scanned = true;
}
async function saveMeta(m){
  m.meta.updatedAt = Date.now();
  if(m.meta.transcript && m.meta.transcript.length) m.meta.txtV = 2;
  await writeFile(m.dir, 'meeting.json', JSON.stringify(m.meta, null, 1));
  // readable copies for the Drive app on your phone
  try{ await writeFile(m.dir, 'notes.md', exportMarkdown(m, false, true)); }catch(e){}
  if(m.meta.transcript && m.meta.transcript.length){ try{ await writeFile(m.dir, 'transcript.txt', transcriptFile(m)); }catch(e){} }
}
async function createMeeting({title, createdAt, durationMs, folderPath, video, audio, micTrack, sysTrack, notes, live, transcript, summary, transcriptModel, transcriptTask, source, onStep, kind, copyFrom, kf, stopReason}){
  const parent = await dirAt(folderPath||[], true);
  const base = safeName(stamp(createdAt)+' '+title); let name=base, i=2;
  while(await exists(parent, name)) name = base+' ('+(i++)+')';
  const dir = await parent.getDirectoryHandle(name, {create:true});
  const files={}, sizes={};
  const isVid = video && /^video\//.test(video.type||'');
  if(video){ files.video='video.'+extFor(video); onStep && onStep('Saving the video ('+mb(video.size)+')…'); await writeFile(dir, files.video, video); sizes.video=video.size; }
  if(audio){ files.audio='audio.'+extFor(audio); onStep && onStep('Saving the audio…'); await writeFile(dir, files.audio, audio); sizes.audio=audio.size; }
  // Import many: the original is copied by the app (streamed); the original itself is never changed
  if(copyFrom){ const k=copyFrom.isVideo?'video':'audio'; files[k]=k+'.'+copyFrom.ext; sizes[k]=await desk.importCopy(copyFrom.path, dir.path, files[k]); }
  // separate tracks: your microphone and the computer sound, used to tell "You" from the others
  if(micTrack && micTrack.size && sysTrack && sysTrack.size){
    files.mic='voice-mine.'+extFor(micTrack); await writeFile(dir, files.mic, micTrack); sizes.mic=micTrack.size;
    files.sys='voice-others.'+extFor(sysTrack); await writeFile(dir, files.sys, sysTrack); sizes.sys=sysTrack.size;
  }
  const meta = { v:3, id:'m'+createdAt.toString(36)+Math.random().toString(36).slice(2,6), title, createdAt, durationMs:durationMs||0,
    hasVideo: !!isVid || !!(copyFrom && copyFrom.isVideo), files, sizes, notes:notes||[], live:live||[], transcript:transcript||[], transcriptModel:transcriptModel||'', transcriptTask:transcriptTask||'',
    summary:summary||'', kept:false, source:source||'recorded', kind:kind||'auto' };
  if(copyFrom) meta.importedFrom = { path:copyFrom.path, size:copyFrom.size, mtime:copyFrom.mtime };
  if(stopReason) meta.stopReason = stopReason; // why the recording ended (for checking problems later)
  if(kf) meta.kf = kf; // key frame every kf ms: quick cuts land within that of the chosen time
  const m = { meta, dir, parent, path: folderPath||[], dirName:name };
  await saveMeta(m);
  state.meetings.push(m);
  return m;
}

/* ---------- sidebar ---------- */
function folderLabel(path){ return path.length ? path.join(' › ') : 'Top level'; }
function inFolder(m, f){ if(!f) return true; const k=pkey(m.path); return k===f || k.startsWith(f+'/'); }
function renderSide(){
  if(typeof updateRecBar==='function') updateRecBar();
  const conn = !!Drive.root && state.scanned;
  // folders
  const fEl = $('#folders');
  if(!conn){ fEl.innerHTML=''; }
  else {
    const count = f => state.meetings.filter(m=>inFolder(m,f)).length;
    fEl.innerHTML = `<div class="fold ${state.folder===''?'on':''}" data-f="">All meetings <span>${state.meetings.length}</span></div>` +
      state.folders.map(p=>{ const k=pkey(p); const n=count(k); const empty = !n && !state.folders.some(q=>pkey(q).startsWith(k+'/'));
        const place = Drive.root && Drive.root.multi && p.length===1;
        return `<div class="fold ${state.folder===k?'on':''}" data-f="${esc(k)}" data-drop="${esc(k)}" style="padding-left:${12+16*(p.length-1)}px"><span class="fname">${place?'🗂':'📁'} ${esc(p[p.length-1])}</span><span class="fcount">${n||''}</span>${place?'':`<button class="fmenu" data-menu="${esc(k)}" data-empty="${empty?1:''}" title="Rename, move or delete">⋯</button>`}</div>`; }).join('') +
      `<div class="fold add" id="addFolder">＋ New folder${state.folder?' inside “'+esc(state.folder.split('/').pop())+'”':''}</div>`;
    fEl.querySelectorAll('[data-f]').forEach(d=>{ d.onclick=e=>{ if(e.target.closest('.fmenu')) return; state.folder=d.dataset.f; renderSide(); }; });
    fEl.querySelectorAll('[data-menu]').forEach(b=>b.onclick=e=>{ e.stopPropagation(); folderMenu(b, b.dataset.menu, !!b.dataset.empty); });
    fEl.querySelectorAll('[data-drop]').forEach(d=>{ d.ondragover=e=>{ if(state.dragId){ e.preventDefault(); d.classList.add('drop'); } }; d.ondragleave=()=>d.classList.remove('drop');
      d.ondrop=async e=>{ e.preventDefault(); d.classList.remove('drop'); const m=state.meetings.find(x=>x.meta.id===state.dragId); state.dragId=null; if(m) { await moveMeeting(m, d.dataset.drop); renderSide(); } }; });
    $('#addFolder').onclick = addFolderPrompt;
  }
  // filter chips
  $('#chips').innerHTML = conn ? ['all','review','kept'].map(f=>`<button class="chip ${state.filter===f?'on':''}" data-c="${f}">${{all:'All',review:'To review',kept:'Kept'}[f]}</button>`).join('') : '';
  document.querySelectorAll('#chips [data-c]').forEach(b=>b.onclick=()=>{ state.filter=b.dataset.c; renderSide(); });
  // list
  const q = state.query.trim().toLowerCase();
  const items = state.meetings.filter(m=>inFolder(m,state.folder))
    .filter(m=> state.filter==='all' || (state.filter==='kept' ? m.meta.kept : !m.meta.kept))
    .filter(m=>{ if(!q) return true; const M=m.meta; return (M.title||'').toLowerCase().includes(q) || (M.summary||'').toLowerCase().includes(q) || (M.transcript||[]).some(t=>t.text.toLowerCase().includes(q)) || (M.notes||[]).some(n=>n.text.toLowerCase().includes(q)); })
    .sort((a,b)=>b.meta.createdAt-a.meta.createdAt);
  const el=$('#list');
  if(!conn) el.innerHTML = '';
  else if(!items.length) el.innerHTML = `<div class="empty small">${q?'No matches':state.meetings.length?'Nothing here':'No recordings yet.'}</div>`;
  else el.innerHTML = items.map(m=>{ const M=m.meta; return `<div class="item ${M.id===state.currentId&&state.view==='meeting'?'active':''}" data-id="${M.id}">
    <div class="t">${esc(M.title)}</div>
    <div class="m">${esc(niceDate(M.createdAt))} · ${fmt(M.durationMs)} · ${mb(msize(m))}
      ${state.tx&&state.tx.id===M.id?`<span class="badge tx" id="txBadge">⏳ ${txLabel()} ${txPct()}%</span>`:txQueue.some(q=>q.m.meta.id===M.id)?`<span class="badge q">Queued #${txQueue.findIndex(q=>q.m.meta.id===M.id)+1}</span>`:(M.transcript&&M.transcript.length?'<span class="badge ok">Transcript</span>':'')}${M.summary?'<span class="badge ok">Summary</span>':''}${M.kept?'<span class="badge ok">Kept</span>':''}${!M.hasVideo?'<span class="badge">Audio</span>':''}
      ${!state.folder && m.path.length?`<span class="badge">📁 ${esc(m.path[m.path.length-1])}</span>`:''}</div></div>`; }).join('');
  el.querySelectorAll('.item').forEach(d=>{ d.draggable=true; d.ondragstart=e=>{ state.dragId=d.dataset.id; e.dataTransfer.effectAllowed='move'; }; d.ondragend=()=>{ state.dragId=null; }; });
  el.querySelectorAll('.item').forEach(d=>d.onclick=()=>{ document.body.classList.remove('side-open'); openMeeting(d.dataset.id); });
  // footer
  const total = state.meetings.reduce((a,m)=>a+msize(m),0);
  $('#foot').innerHTML = conn ? `<button class="footlink" id="goStorage" title="See what's using space and free some up">📁 ${esc(Drive.root.name)} · ${state.meetings.length} · ${mb(total)}</button>` : '<span>Not connected to Drive</span>';
  const gs=$('#goStorage'); if(gs) gs.onclick=()=>{ document.body.classList.remove('side-open'); renderStorage(); };
  const tb=$('#txBanner');
  if(state.tx){ tb.innerHTML = `<div class="txbanner" id="txBannerGo" title="Open this meeting"><span class="spin"></span><span style="flex:1;min-width:0"><b>${txLabel()}</b> <span id="txBannerPct">${txPct()}%</span><br><span class="small ell">${esc(titleOf(state.tx.id))}</span></span>${txQueue.length?`<span class="small">+${txQueue.length} queued</span>`:''}</div>`;
    $('#txBannerGo').onclick=()=>{ openMeeting(state.tx.id); }; }
  else tb.innerHTML='';
  if(state.saving && state.saving.length) tb.insertAdjacentHTML('afterbegin', `<div class="txbanner"><span class="spin"></span><span style="flex:1;min-width:0"><b>Saving ${state.saving.length} recording${state.saving.length>1?'s':''}…</b><br><span class="small ell">${esc(state.saving.map(x=>x.title).join(', '))}</span></span></div>`);
  if(state.txWait && !state.tx) tb.insertAdjacentHTML('beforeend', `<div class="txbanner"><span style="flex:1" class="small">Transcript waits for the recording to end</span></div>`);
  $('#migrateBar').innerHTML = (conn && state.legacy.length) ? `<button class="btn small warnbtn" id="goMigrate">⚠ ${state.legacy.length} recording${state.legacy.length>1?'s are':' is'} still on this laptop. Move to Drive</button>` : '';
  const gm=$('#goMigrate'); if(gm) gm.onclick=renderMigrate;
}
/* folder ⋯ menu: rename, move, delete */
function popMenu(anchor, items){
  closeMenu(); const r=anchor.getBoundingClientRect(); const mnu=document.createElement('div'); mnu.className='pop'; mnu.id='popMenu';
  mnu.innerHTML=items.map((it,i)=>`<button data-i="${i}" ${it.disabled?'disabled title="'+esc(it.why||'')+'"':''} class="${it.danger?'danger':''}">${esc(it.label)}</button>`).join('');
  document.body.appendChild(mnu); mnu.style.top=Math.min(r.bottom+4, innerHeight-mnu.offsetHeight-8)+'px'; mnu.style.left=Math.min(r.left, innerWidth-mnu.offsetWidth-8)+'px';
  mnu.querySelectorAll('button').forEach(b=>b.onclick=()=>{ closeMenu(); items[+b.dataset.i].fn(); });
  setTimeout(()=>document.addEventListener('mousedown', closeOnOut), 0);
}
function closeOnOut(e){ if(!e.target.closest('#popMenu')) closeMenu(); }
function closeMenu(){ const x=$('#popMenu'); if(x) x.remove(); document.removeEventListener('mousedown', closeOnOut); }
function folderMenu(anchor, k, empty){
  popMenu(anchor, [
    { label:'Rename…', fn:()=>renameFolder(k) },
    { label:'Move into…', fn:()=>moveFolderPrompt(k) },
    ...(DeskFS?[{ label:'Ask across these meetings…', fn:()=>renderAskAll(k) }]:[]),
    { label:'Delete folder', danger:true, disabled:!empty, why:'Move or delete the meetings inside first', fn:()=>deleteFolder(k) }
  ]);
}
async function relocateFolder(k, destParts, newName){
  if(state.rec || state.tx){ toast('Wait until recording and transcription have finished.', true); return; }
  const parts=k.split('/'), name=parts[parts.length-1];
  try{
    const parent=await dirAt(parts.slice(0,-1)), target=await dirAt(destParts, true);
    if(await exists(target,newName)) throw new Error('a folder called “'+newName+'” is already there');
    const h=await parent.getDirectoryHandle(name);
    if(typeof h.move!=='function') throw new Error('this browser cannot move folders; use the desktop app or File Explorer');
    await h.move(target, newName);
    const nk=pkey(destParts.concat(newName)); if(state.folder===k || state.folder.startsWith(k+'/')) state.folder=nk+state.folder.slice(k.length);
    await afterConnect(); toast('Done');
  }catch(e){ toast('Could not change the folder: '+e.message, true); }
}
function renameFolder(k){
  const parts=k.split('/'); const row=document.querySelector(`#folders [data-f="${CSS.escape(k)}"] .fname`); if(!row) return;
  row.innerHTML=`<input type="text" id="renF" value="${esc(parts[parts.length-1])}" style="width:100%;padding:2px 6px">`;
  const inp=$('#renF'); inp.focus(); inp.select(); let done=false;
  const fin=ok=>{ if(done) return; done=true; const v=safeName(inp.value).replace(/^_+/,''); if(!ok||!v||v===parts[parts.length-1]) return renderSide(); relocateFolder(k, parts.slice(0,-1), v); };
  inp.onkeydown=e=>{ if(e.key==='Enter') fin(true); if(e.key==='Escape') fin(false); }; inp.onblur=()=>fin(true); inp.onclick=e=>e.stopPropagation();
}
function moveFolderPrompt(k){
  const parts=k.split('/'), name=parts[parts.length-1];
  const opts=[''].concat(state.folders.map(pkey)).filter(x=>x!==k && !x.startsWith(k+'/') && x!==pkey(parts.slice(0,-1)));
  if(!opts.length) return toast('There is no other folder to move it into.');
  const anchor=document.querySelector(`#folders [data-f="${CSS.escape(k)}"]`);
  popMenu(anchor, opts.map(o=>({ label: o ? '📁 '+o.split('/').join(' › ') : (Drive.root&&Drive.root.multi? Drive.root.name+' (usual place)' : 'Top level'), fn:()=>relocateFolder(k, o?o.split('/'):[], name) })));
}
async function deleteFolder(k){
  const parts=k.split('/');
  try{ const parent=await dirAt(parts.slice(0,-1)); await parent.removeEntry(parts[parts.length-1]); state.folders=state.folders.filter(p=>pkey(p)!==k); if(state.folder===k) state.folder=''; renderSide(); toast('Folder deleted'); }
  catch(err){ toast('Could not delete the folder: '+err.message, true); }
}
function addFolderPrompt(){
  const parent = state.folder ? state.folder.split('/') : [];
  const box = $('#addFolder');
  box.outerHTML = `<div class="fold add"><input type="text" id="newFolder" placeholder="Folder name" style="width:100%;padding:4px 8px"></div>`;
  const inp=$('#newFolder'); inp.focus();
  let finished=false;
  const done = async ok => { if(finished) return; finished=true; const name=safeName(inp.value).replace(/^_+/,''); if(!ok || !inp.value.trim()){ renderSide(); return; }
    try{ await dirAt(parent.concat(name), true); const np=parent.concat(name); if(!state.folders.some(f=>pkey(f)===pkey(np))) state.folders.push(np); state.folders.sort((a,b)=>pkey(a).localeCompare(pkey(b))); state.folder=pkey(parent.concat(name)); }catch(e){ toast('Could not create the folder: '+e.message, true); } renderSide(); if(state.view==='meeting') drawActions(); };
  inp.onkeydown=e=>{ if(e.key==='Enter') done(true); if(e.key==='Escape') done(false); };
  inp.onblur=()=>done(!!inp.value.trim());
}
function folderOptions(sel){ return `<option value="" ${sel===''?'selected':''}>${Drive.root&&Drive.root.multi?esc(Drive.root.name)+' (usual place)':'Top level'}</option>` + state.folders.map(p=>{ const k=pkey(p); return `<option value="${esc(k)}" ${sel===k?'selected':''}>${'— '.repeat(p.length-1)}${esc(p[p.length-1])}</option>`; }).join(''); }

/* ---------- CONNECT VIEW ---------- */
function renderConnect(perm){
  state.view='connect'; renderSide();
  if(DeskFS) return renderSetup();
  const supported = typeof window.showDirectoryPicker==='function' || !!DeskFS;
  const reconnect = Drive.root && perm!=='granted';
  $('#main').innerHTML = `<div class="wrap">
    <h1>${reconnect?'Reconnect your Google Drive folder':'Connect your Google Drive folder'}</h1>
    <p class="sub">${reconnect?`Chrome asks again each time you open the recorder. One click and you're back.`:`Recordings, transcripts and notes are saved into a folder in your Google Drive, not on this laptop.`}</p>
    ${!supported?`<div class="tip"><b>This browser can't save to folders.</b> Please open this file in Google Chrome or Microsoft Edge.</div>`:''}
    <div class="card">
      ${reconnect ? `<p>Folder: <b>☁ ${esc(Drive.root.name)}</b></p>
        <div class="row"><button class="btn primary big" id="btnReconnect">Allow access to “${esc(Drive.root.name)}”</button><button class="btn" id="btnPick">Choose a different folder</button></div>
        <p class="small muted" style="margin-top:10px">If Chrome offers <b>“Allow on every visit”</b>, choose it so you aren't asked again.</p>` :
      `<ol class="steps">
        <li>Click <b>Choose folder</b> below.</li>
        <li>In the window that opens, click <b>Google Drive (G:)</b> on the left, then open <b>My Drive</b>.</li>
        <li>Open <b>Meet Recordings</b>, then your folder (e.g. <b>you@gmail.com</b>), and click <b>Select Folder</b>. First time? Click <b>New folder</b> and name it <b>Meet Recordings</b>.</li>
        ${DeskFS?'':'<li>Chrome asks to let this page edit files there. Click <b>Edit files</b> (or <b>Allow</b>).</li>'}
      </ol>
      <div class="row" style="margin-top:14px"><button class="btn primary big" id="btnPick" ${supported?'':'disabled'}>Choose folder</button></div>`}
      <p class="small muted" id="connMsg" style="margin-top:10px"></p>
    </div>
    ${state.pending.length?pendingCard():''}
  </div>`;
  const pk=$('#btnPick'); if(pk) pk.onclick = async () => {
    try{ await Drive.pick(); await afterConnect(); }
    catch(e){ if(e.name!=='AbortError') $('#connMsg').textContent = folderError(e); }
  };
  const rc=$('#btnReconnect'); if(rc) rc.onclick = async () => {
    const p = await Drive.permission(true);
    if(p==='granted') await afterConnect(); else $('#connMsg').textContent = 'Access was not allowed. Click the button again and choose Allow.';
  };
  bindPending();
}
function folderError(e){
  if(e && e.name==='SecurityError') return 'Chrome blocked saving from a file opened on this laptop. Tell Claude and we\'ll switch to the small launcher.';
  if(e && e.name==='NotAllowedError') return 'Access was not allowed. Click again and choose Allow / Edit files.';
  if(e && e.name==='NotFoundError') return 'The folder could not be found. Is Google Drive for desktop running?';
  return (e && e.message) || String(e);
}
function withTimeout(p, ms, what){ return Promise.race([p, new Promise((_,rej)=>setTimeout(()=>rej(Object.assign(new Error(what+' timed out'),{name:'TimeoutError'})), ms))]); }
function renderDriveStuck(detail){
  state.view='stuck'; renderSide();
  $('#main').innerHTML = `<div class="wrap"><h1>Google Drive isn't responding</h1>
    <p class="sub">Chrome asked the G: drive for your recordings folder and got no answer${detail?` (${esc(detail)})`:''}. Your recordings are not affected.</p>
    ${state.pending.length?pendingCard():''}
    <div class="card"><h2>To fix it</h2><ol class="steps">
      <li>Close <b>every</b> Meeting Recorder tab, in all Chrome windows, except this one.</li>
      <li>Restart Google Drive: click the Drive icon near the clock → ⚙ → <b>Quit</b>, then open <b>Google Drive</b> from the Start menu and wait until it says it's up to date.</li>
      <li>If this still appears, close Chrome completely and open it again.</li>
      <li>Then press <b>Try again</b>.</li></ol>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="stuckRepick">Choose the folder again</button><button class="btn" id="stuckRetry">Try again</button></div>
      <p class="small muted" style="margin-top:8px">“Choose the folder again” usually fixes it: pick <b>Google Drive (G:) → My Drive → Meet Recordings → your email folder</b> (or whichever folder you use) and click <b>Select Folder</b>.</p></div></div>`;
  $('#stuckRetry').onclick=()=>location.reload();
  $('#stuckRepick').onclick=async()=>{ try{ await Drive.pick(); state.folder=''; await afterConnect(); }catch(e){ if(e.name!=='AbortError') toast(folderError(e), true); } };
  bindPending();
}
async function afterConnect(){
  $('#main').innerHTML = '<div class="wrap"><p class="muted">Reading your recordings…</p></div>';
  try{ await withTimeout(scan(), 90000, 'Reading the folder'); }catch(e){ if(e.name==='TimeoutError') return renderDriveStuck(e.message); renderConnect('prompt'); toast(folderError(e), true); return; }
  renderSide(); renderNew();
  setTimeout(()=>cleanVideos(false), 4000);
  setTimeout(()=>hubCatchUp(), 6000);
  if(DeskFS) setTimeout(()=>startTour(false), 800);
  // older meetings: rewrite transcript.txt with the header Meeting Notes reads (title, date, speakers)
  (async()=>{ for(const m of state.meetings){ if(m.meta.transcript && m.meta.transcript.length && m.meta.txtV!==2){ try{ await saveMeta(m); }catch(e){} } } })();
}

/* A recording that stopped by itself: a banner that stays until dismissed, with Start again */
// A small question box. Resolves with the index of the button clicked (-1 if closed).
function askBox(title, html, buttons){
  return new Promise(res=>{
    const d=document.createElement('div'); d.className='deskPick askBox';
    d.innerHTML=`<div class="card" style="max-width:480px"><h2 style="margin-top:0">${esc(title)}</h2>${html}<div class="row" style="gap:8px;margin-top:12px">${buttons.map((b,i)=>`<button class="btn ${i?'':'primary'}" data-i="${i}">${esc(b)}</button>`).join('')}</div></div>`;
    document.body.appendChild(d);
    d.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>{ d.remove(); res(+b.dataset.i); });
    d.onclick=e=>{ if(e.target===d){ d.remove(); res(-1); } };
    if(window.desk && desk.showWindow) desk.showWindow().catch(()=>{});
  });
}
function stoppedBanner(rec, reason){
  const old=$('#stopBanner'); if(old) old.remove();
  const at=new Date().toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'});
  const b=document.createElement('div'); b.id='stopBanner'; b.className='alertbar';
  b.innerHTML=`<span class="ab-icon">■</span><span style="flex:1;min-width:0"><b>Recording stopped by itself at ${esc(at)}.</b> ${esc(reason)} “${esc(rec.opts.title)}” was saved.</span><button class="btn small primary" data-a>● Start again</button><button class="btn small ghost" data-x title="Hide">✕</button>`;
  document.body.prepend(b);
  b.querySelector('[data-x]').onclick=()=>b.remove();
  b.querySelector('[data-a]').onclick=()=>{ b.remove(); startAgain(rec.opts.title, rec.opts.kind); };
}
function startAgain(title, kind){
  $('#btnNew').click();
  setTimeout(()=>{ const t=$('#newTitle'); if(t){ t.value=title.replace(/ \(continued\)$/,'')+' (continued)'; } const k=$('#newKind'); if(k && kind) k.value=kind; }, 400);
}

/* ---------- NEW RECORDING ---------- */
function renderNew(){
  state.view='new'; state.currentId=null; renderSide();
  const liveSupported = !DeskFS && !!(window.SpeechRecognition||window.webkitSpeechRecognition);
  let mode = LS.get('mr_mode', DeskFS?'screen':'tab'); if(DeskFS && mode==='tab') mode='screen';
  const lastFolder = LS.get('mr_folder','');
  $('#main').innerHTML = `<div class="wrap">
    <h1>New recording</h1>
    <p class="sub">Saved to <b>📁 ${esc(Drive.root.name)}</b> when you stop.</p>
    ${state.pending.length?pendingCard():''}
    <div class="card">
      <div class="grid2">
        <div><label class="small muted" for="newTitle">Meeting title</label><input type="text" id="newTitle" value="${esc(defaultTitle())}" style="width:100%;margin-top:4px"></div>
        <div><label class="small muted" for="newKind">Meeting format</label><select id="newKind" style="width:100%;margin-top:4px">${Object.entries(KINDS).map(([k,v])=>`<option value="${k}" ${LS.get('mr_kind','auto')===k?'selected':''}>${v}</option>`).join('')}</select></div>
        <div><label class="small muted" for="newFolder2">Save in folder</label><select id="newFolder2" style="width:100%;margin-top:4px">${DeskFS&&DeskFS.st&&DeskFS.st.ask ? '<option value="__ask" selected disabled>Choose where to save…</option>'+folderOptions('__ask') : folderOptions(state.folders.some(p=>pkey(p)===lastFolder)?lastFolder:'')}</select></div>
      </div>
    </div>
    <div class="card">
      <h2>Where is the meeting?</h2>
      ${DeskFS?'':`<label class="choice"><input type="radio" name="mode" value="tab" ${mode==='tab'?'checked':''}><div><b>In a Chrome tab</b> <span class="muted small">— Google Meet, or Zoom/Teams in the browser</span><div class="d">Records that tab's sound directly, even with headphones or the volume at zero. Cleanest option.</div></div></label>`}
      <label class="choice"><input type="radio" name="mode" value="screen" ${mode==='screen'?'checked':''}><div><b>In a desktop app, or anything else</b> <span class="muted small">— Zoom or Teams app, a video player</span><div class="d">Records your whole screen and everything the laptop plays (including notification sounds).</div></div></label>
      <label class="choice"><input type="radio" name="mode" value="mic" ${mode==='mic'?'checked':''}><div><b>In person</b> <span class="muted small">— microphone only, no screen</span></div></label>
      <div id="modeTip" class="tip"></div>
    </div>
    <div class="card">
      <div class="opt"><input type="checkbox" id="optVideo" ${LS.get('mr_video','1')==='1'?'checked':''}><div><b>Record video</b><div class="d">Untick for audio only (about 35 MB an hour instead of ${sizeText(qualityPerHour(videoQuality()))} at ${esc(videoQuality().label.split(':')[0])} quality${DeskFS?', which you can change in Settings':''}).</div></div></div>
      <div class="opt"><input type="checkbox" id="optMic" checked><div style="flex:1"><b>Include my microphone</b><div class="d">So your own voice is in the recording.</div>
        <select id="micSel" style="margin-top:6px;max-width:100%"><option value="">Default microphone</option></select></div></div>
      ${DeskFS?'<input type="checkbox" id="optLive" hidden>':`<div class="opt"><input type="checkbox" id="optLive" ${liveSupported&&LS.get('mr_live','1')==='1'?'checked':''} ${liveSupported?'':'disabled'}><div style="flex:1"><b>Live captions while recording</b><div class="d">Rough captions of <i>your</i> microphone. The full transcript of everyone is made after you stop.</div>
        <select id="liveLang" style="margin-top:6px"><option value="en-IN">English (India)</option><option value="en-GB">English (UK)</option><option value="en-US">English (US)</option><option value="hi-IN">Hindi</option></select></div></div>`}
      <div class="row" style="margin-top:16px"><button class="btn rec big" id="btnStart">Next: sound check →</button><span class="small muted" id="startMsg"></span></div>
      <p class="small muted" style="margin-top:8px">Please let people know you're recording.${DeskFS?` Shortcut: <b>${esc(KEYS.hotkey)}</b> starts and stops a recording from any app.`:''}</p>
    </div>
  </div>`;
  const tip = () => { const m=document.querySelector('input[name=mode]:checked').value; LS.set('mr_mode',m);
    $('#modeTip').innerHTML = m==='tab' ? `In Chrome's window: click the <b>Chrome Tab</b> list, pick the meeting tab, and make sure <b>“Also share tab audio”</b> is switched on.`
      : m==='screen' && DeskFS ? `Next you pick the screen or window for the video. All sound from this laptop is recorded, even with headphones on.`
      : m==='screen' ? `In Chrome's window: click <b>Entire screen</b>, pick the screen, and switch on <b>“Also share system audio”</b>. Choosing a single <i>window</i> usually gives no sound.`
      : `Only your microphone is recorded. Use this for in-person conversations.`;
    $('#optVideo').disabled = m==='mic'; };
  document.querySelectorAll('input[name=mode]').forEach(r=>r.onchange=tip); tip();
  fillMics();
  $('#btnStart').onclick = acquire;
  bindPending();
}
async function fillMics(){
  try{ const devs = await navigator.mediaDevices.enumerateDevices(); const sel=$('#micSel'); if(!sel) return; const saved=LS.get('mr_mic','');
    devs.filter(d=>d.kind==='audioinput' && d.deviceId && d.deviceId!=='default').forEach((d,i)=>{ const o=document.createElement('option'); o.value=d.deviceId; o.textContent=d.label||('Microphone '+(i+1)); if(d.deviceId===saved) o.selected=true; sel.appendChild(o); });
  }catch(e){}
}

/* ---------- capture + sound check ---------- */
{{fixed}}
function bindPvHide(){ const a=$('#pvHide'), v=$('#preview'); if(!a||!v) return; a.onclick=e=>{ e.preventDefault(); const h=!v.classList.contains('hid'); v.classList.toggle('hid',h); a.textContent=h?'Show preview':'Hide preview'; LS.set('mr_pvhide',h?'1':'0'); }; }
function readOpts(){
  const mode=document.querySelector('input[name=mode]:checked').value;
  const o = { mode, share: mode!=='mic', video: mode!=='mic' && $('#optVideo').checked, mic: $('#optMic').checked, live: $('#optLive').checked, lang: ($('#liveLang')||{value:'en-IN'}).value, micId: $('#micSel').value,
    title: $('#newTitle').value.trim()||defaultTitle(), folder: $('#newFolder2').value, kind: ($('#newKind')||{value:'auto'}).value };
  LS.set('mr_kind',o.kind);
  LS.set('mr_mic',o.micId); LS.set('mr_folder',o.folder); LS.set('mr_video',$('#optVideo').checked?'1':'0'); LS.set('mr_live',o.live?'1':'0');
  return o;
}
async function acquire(){
  const opts = state.lastOpts = readOpts();
  const msg = $('#startMsg'); const btn=$('#btnStart'); btn.disabled=true; msg.textContent='';
  let display=null, mic=null;
  const stopAll = () => [display,mic].forEach(s=>s&&s.getTracks().forEach(t=>t.stop()));
  try{
    if(opts.folder==='__ask') throw new Error('Choose where to save this recording (top of the page).');
    if(!opts.share && !opts.mic) throw new Error('With "In person", keep the microphone switched on.');
    if(opts.share){
      if(DeskFS) await DeskFS.chooseSource(opts.video);
      const q = videoQuality();
      const video = { frameRate:{ideal:q.fps,max:q.fps}, width:{max:q.w}, height:{max:q.h}, displaySurface: opts.mode==='tab'?'browser':'monitor' };
      display = await navigator.mediaDevices.getDisplayMedia({ video, audio:{ echoCancellation:false, noiseSuppression:false, autoGainControl:false, suppressLocalAudioPlayback:false },
        systemAudio:'include', windowAudio:'system', selfBrowserSurface:'exclude', surfaceSwitching:'include', monitorTypeSurfaces:'include', preferCurrentTab:false });
    }
    if(opts.mic) mic = await navigator.mediaDevices.getUserMedia({ audio:{ deviceId: opts.micId?{exact:opts.micId}:undefined, echoCancellation:true, noiseSuppression:true } });
  }catch(e){ stopAll(); btn.disabled=false; msg.textContent = (e&&e.name==='NotAllowedError') ? 'Sharing was cancelled, so nothing is being recorded. Click again when ready.' : (e.message||String(e)); return; }
  if(opts.share && !display.getAudioTracks().length) return renderNoSound(display, mic, opts);
  renderCheck(display, mic, opts);
}
function renderNoSound(display, mic, opts){
  state.view='nosound'; renderSide();
  $('#main').innerHTML = `<div class="wrap"><div class="card" style="border-color:var(--rec)">
    <h1 style="font-size:20px">No computer sound was shared</h1>
    ${DeskFS?`<p>The laptop's sound could not be captured, so the other people wouldn't be recorded (except faintly through your microphone).</p><div class="tip">Check that the meeting sound is playing through this laptop (speakers or headphones), then try again.</div>`:`<p>Chrome shared the picture but <b>not the sound</b>, so the other people wouldn't be recorded (except faintly through your microphone).</p>
    <div class="tip">${opts.mode==='tab' ? `Pick a <b>Chrome Tab</b> (not a window) and keep <b>“Also share tab audio”</b> switched on.` : `Pick <b>Entire screen</b> (not a window) and switch on <b>“Also share system audio”</b>.`}</div>`}
    <div class="row" style="margin-top:16px"><button class="btn primary big" id="nsRetry">Try again</button><button class="btn" id="nsGo">Continue without computer sound</button><button class="btn ghost" id="nsCancel">Cancel</button></div>
  </div></div>`;
  $('#nsRetry').onclick = () => { [display,mic].forEach(s=>s&&s.getTracks().forEach(t=>t.stop())); renderNew(); setTimeout(()=>$('#btnStart').click(),50); };
  $('#nsGo').onclick = () => renderCheck(display, mic, opts);
  $('#nsCancel').onclick = () => { [display,mic].forEach(s=>s&&s.getTracks().forEach(t=>t.stop())); renderNew(); };
}
function renderCheck(display, mic, opts){
  state.view='check'; renderSide();
  const ac = new AudioContext();
  const mk = stream => { const s=ac.createMediaStreamSource(stream); const a=ac.createAnalyser(); a.fftSize=1024; s.connect(a); return {s,a}; };
  const sys = display && display.getAudioTracks().length ? mk(new MediaStream(display.getAudioTracks())) : null;
  const mc = mic ? mk(mic) : null;
  const prep = state.prep = { display, mic, opts, ac, sys, mc, cancelled:false };
  $('#main').innerHTML = `<div class="wrap"><div class="card">
    <h1 style="font-size:20px">Sound check</h1>
    <p class="muted">Play something in the meeting (or speak) and watch the bars move. Nothing is being recorded yet.</p>
    <div class="meters">
      <div><b>Computer sound</b> <span class="small muted">${sys?'(the meeting, video, etc.)':'— not shared'}</span><div class="meter big"><div id="mSys"></div></div></div>
      <div><b>Your microphone</b> <span class="small muted">${mc?'':'— off'}</span><div class="meter big"><div id="mMic"></div></div></div>
    </div>
    <p class="small muted" id="chkHint" style="margin-top:8px"></p>
    ${display && display.getVideoTracks().length ? `<video class="preview${LS.get('mr_pvhide','0')==='1'?' hid':''}" id="preview" muted autoplay playsinline></video><div style="text-align:center"><a href="#" class="small" id="pvHide">${LS.get('mr_pvhide','0')==='1'?'Show preview':'Hide preview'}</a></div>` : ''}
    <div class="tip" id="diskWarn" hidden></div>
    <div id="hubPick" style="margin-top:12px"></div>
    <label class="opt" style="margin-top:14px"><input type="checkbox" id="consent"><div><b>Everyone in this meeting knows it is being recorded.</b><div class="d">Tell them at the start, or don't record. <a href="#" id="cpNotice">Copy a notice for the meeting chat</a></div></div></label>
    <div class="row" style="margin-top:16px"><button class="btn rec big" id="btnGo" disabled>● Start recording</button><button class="btn" id="btnBack">Cancel</button></div>
  </div></div>`;
  bindPvHide(); const pv=$('#preview'); if(pv) pv.srcObject=new MediaStream(display.getVideoTracks());
  let heardSys=false;
  const loop = () => { if(state.prep!==prep || state.rec) return;
    if(sys){ const v=level(sys.a); if(v>0.01) heardSys=true; $('#mSys').style.width=Math.min(100,v*400)+'%'; }
    if(mc){ $('#mMic').style.width=Math.min(100,level(mc.a)*400)+'%'; }
    const h=$('#chkHint'); if(h) h.textContent = sys && !heardSys ? 'If the computer-sound bar stays flat while something is playing, cancel and share again with sound switched on.' : '';
    requestAnimationFrame(loop); };
  ac.resume().catch(()=>{}).then(loop);
  const vt = display && display.getVideoTracks()[0];
  if(vt) vt.addEventListener('ended', ()=>{ if(state.prep===prep && !state.rec){ cancelPrep(); toast('Sharing stopped'); } });
  diskCheck($('#diskWarn')); hubPicker(prep);
  const cn=$('#cpNotice'); if(cn) cn.onclick=e=>{ e.preventDefault(); copyText(RECORD_NOTICE); };
  $('#consent').onchange = e => { $('#btnGo').disabled = !e.target.checked; };
  $('#btnGo').onclick = () => { if($('#consent').checked) beginRecording(prep); };
  $('#btnBack').onclick = () => { cancelPrep(); };
}
function level(an){ const buf=new Uint8Array(an.fftSize); an.getByteTimeDomainData(buf); let s=0; for(const v of buf){ const x=(v-128)/128; s+=x*x; } return Math.sqrt(s/buf.length); }
function cancelPrep(){ const p=state.prep; if(!p) return; state.prep=null; [p.display,p.mic].forEach(s=>s&&s.getTracks().forEach(t=>t.stop())); try{ p.ac.close(); }catch(e){} renderNew(); }

/* ---------- RECORDING ---------- */
async function beginRecording(prep){
  const { display, mic, opts, ac, sys, mc } = prep;
  await ac.resume().catch(()=>{});
  const dest = ac.createMediaStreamDestination();
  if(sys) sys.s.connect(dest);
  if(mc) mc.s.connect(dest);
  const mixed = dest.stream.getAudioTracks()[0];
  const vTrack = display && display.getVideoTracks()[0];
  const recId = 'r'+Date.now().toString(36);
  const aMime = pickMime('audio');
  const aRec = new MediaRecorder(new MediaStream([mixed]), aMime?{mimeType:aMime, audioBitsPerSecond:48000}:{});
  const recorders=[aRec], vChunks=[], aChunks=[];
  let vRec=null, vMime='', fixer=null;
  if(opts.video && vTrack){
    const q = videoQuality();
    fixer = fixedSizeTrack(vTrack, q.w, q.h);
    vMime = pickMime('video', !fixer);
    vRec = new MediaRecorder(new MediaStream([fixer?fixer.track:vTrack, mixed]), vMime?{mimeType:vMime, videoBitsPerSecond:q.vbps, audioBitsPerSecond:96000, videoKeyFrameIntervalDuration:2000}:{});
    recorders.push(vRec);
  }
  let micRec=null, sysRec=null, vcMimeOut=null; const micChunks=[], sysChunks=[];
  if(sys && mc){
    const mono = () => { const d=ac.createMediaStreamDestination(); d.channelCount=1; d.channelCountMode='explicit'; return d; };
    const dMic=mono(), dSys=mono(); mc.s.connect(dMic); sys.s.connect(dSys);
    const vcMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : aMime; vcMimeOut = vcMime;
    const o = vcMime?{mimeType:vcMime, audioBitsPerSecond:16000}:{};
    micRec = new MediaRecorder(dMic.stream, o); sysRec = new MediaRecorder(dSys.stream, o);
    micRec.ondataavailable = e => { if(e.data && e.data.size){ micChunks.push(e.data); IDB.addChunk(recId,'m',e.data).catch(()=>{}); } };
    sysRec.ondataavailable = e => { if(e.data && e.data.size){ sysChunks.push(e.data); IDB.addChunk(recId,'s',e.data).catch(()=>{}); } };
    recorders.push(micRec, sysRec);
  }
  const rec = state.rec = { id:recId, opts, display, mic, ac, sys, mc, fixer, recorders, aRec, vRec, vChunks, aChunks, micChunks, sysChunks, micRec, sysRec, aMime:aRec.mimeType||aMime, vMime: vRec?(vRec.mimeType||vMime):'', vcMime: micRec?(micRec.mimeType||vcMimeOut):'',
    startedAt:performance.now(), acc:0, paused:false, notes:[], live:[], interim:'', speech:null, createdAt:Date.now(), stopping:false, lastMetaSave:0 };
  hubStart(rec, prep);
  state.prep = null;
  const saveRecMeta = () => IDB.set('rec:'+recId, { id:recId, hub:rec.hub||null, title:rec.opts.title, kind:opts.kind, folder:opts.folder, createdAt:rec.createdAt, durationMs:elapsed(rec), notes:rec.notes, aMime:rec.aMime, vMime:rec.vMime, vcMime:rec.vcMime }).catch(()=>{});
  rec.saveRecMeta = saveRecMeta; saveRecMeta();
  // keep a crash-safe copy of every chunk in browser storage until it is safely saved
  aRec.ondataavailable = e => { if(e.data && e.data.size){ aChunks.push(e.data); IDB.addChunk(recId,'a',e.data).catch(()=>{}); if(performance.now()-rec.lastMetaSave>15000){ rec.lastMetaSave=performance.now(); saveRecMeta(); } } };
  if(vRec) vRec.ondataavailable = e => { if(e.data && e.data.size){ vChunks.push(e.data); IDB.addChunk(recId,'v',e.data).catch(()=>{}); } };
  recorders.forEach(r=>r.start(1000));
  if(vTrack) vTrack.addEventListener('ended', ()=>{ if(state.rec===rec && !rec.stopping) stopRecording(false, 'The window or screen being recorded closed, so the recording stopped.'); });
  // (1.3.1 also checked every 3 seconds whether the window was still listed; Windows can briefly leave an open window out of that list, which stopped recordings by mistake, so it was removed in 1.3.2)
  window.onbeforeunload = e => { e.preventDefault(); e.returnValue=''; return ''; };
  renderRecording();
  watchSound(rec); watchDisk(rec); if(window.desk) desk.recording(true).catch(()=>{});
  if(opts.live) startLive(rec);
}
function elapsed(rec){ return rec.acc + (rec.paused ? 0 : performance.now()-rec.startedAt); }
function renderRecording(){
  const rec=state.rec; state.view='recording'; renderSide();
  $('#main').innerHTML = `<div class="wrap">
    <div class="card" id="recCard">
      <div class="recbar"><span class="pulse"></span><span class="timer" id="timer">0:00</span><span style="flex:1"></span>
        <button class="btn" id="btnPause" title="${esc(KEYS.pausekey)}">${rec.paused?'▶ Resume':'❚❚ Pause'}</button><button class="btn" id="btnNext" title="Save this recording and start a new one">Stop &amp; start next</button><button class="btn rec" id="btnStop" title="Ctrl + Alt + R">■ Stop &amp; save</button></div>
      <div class="meters" style="margin-top:10px">
        <div><span class="small">Computer sound${rec.sys?'':' — not shared'}</span><div class="meter"><div id="mSys"></div></div></div>
        <div><span class="small">Your mic${rec.mc?'':' — off'}</span><div class="meter"><div id="mMic"></div></div></div>
      </div>
      <div class="tip" id="soundWarn" hidden style="border-color:var(--rec)"></div>
      ${DeskFS?`<div class="small muted" style="margin-top:6px">Shortcuts: <b>${esc(KEYS.hotkey)}</b> stops and saves · <b>${esc(KEYS.pausekey)}</b> pauses (work from any app)</div>`:''}
      <div class="small muted" style="margin-top:6px">${esc(rec.opts.title)} · ${rec.vRec?'Video + audio':'Audio only'} · saving to ☁ ${esc(Drive.root.name)}${rec.opts.folder?' › '+esc(rec.opts.folder.replace(/\//g,' › ')):''}</div>
      ${rec.display && rec.display.getVideoTracks().length ? `<video class="preview${LS.get('mr_pvhide','0')==='1'?' hid':''}" id="preview" muted autoplay playsinline></video><div style="text-align:center"><a href="#" class="small" id="pvHide">${LS.get('mr_pvhide','0')==='1'?'Show preview':'Hide preview'}</a></div>` : ''}
    </div>
    <div class="card">
      <h2>Your notes <span class="small muted" style="font-weight:400">· saved with the time they were taken</span></h2>
      <div class="notes-in"><input type="text" id="noteText" placeholder="Type a note and press Enter"><button class="btn" id="noteAdd">Add</button></div>
      <div class="kinds">
        <button class="btn small" data-k="Highlight">★ Highlight this moment</button>
        <button class="btn small" data-k="Action">✓ Action item</button>
        <button class="btn small" data-k="Decision">⚑ Decision</button>
        <button class="btn small" data-k="Question">? Follow-up question</button>
      </div>
      <div class="nlist" id="recNotes"></div>
    </div>
    ${rec.opts.live?`<div class="card"><h2>Live captions <span class="small muted" style="font-weight:400">· your mic, rough</span></h2><div class="live" id="live"><span class="muted small">Listening…</span></div></div>`:''}
  </div>`;
  bindPvHide(); const pv=$('#preview'); if(pv) pv.srcObject = new MediaStream(rec.display.getVideoTracks());
  $('#btnStop').onclick = ()=>stopRecording();
  $('#btnNext').onclick = ()=>stopRecording(true);
  $('#btnPause').onclick = togglePause;
  const add = kind => { const t=$('#noteText'); const text=t.value.trim(); if(!text && !kind) return; rec.notes.push({t:elapsed(rec), kind:kind||'Note', text: text || (kind==='Highlight'?'Highlighted moment':kind)}); t.value=''; t.focus(); drawRecNotes(); rec.saveRecMeta(); };
  $('#noteAdd').onclick = ()=>add();
  $('#noteText').onkeydown = e=>{ if(e.key==='Enter') add(); };
  document.querySelectorAll('.kinds [data-k]').forEach(b=>b.onclick=()=>add(b.dataset.k));
  tick();
}
function drawRecNotes(){ const rec=state.rec; const el=$('#recNotes'); if(!el||!rec) return; el.innerHTML = rec.notes.slice().reverse().map(n=>`<div class="n"><span class="ts">${fmt(n.t)}</span><span class="kind">${esc(n.kind)}</span><span>${esc(n.text)}</span></div>`).join(''); }
function drawLive(){ const rec=state.rec; const el=$('#live'); if(!el||!rec) return; el.innerHTML = rec.live.slice(-40).map(l=>`<div><span class="ts">${fmt(l.t)}</span> ${esc(l.text)}</div>`).join('') + (rec.interim?`<div class="interim">${esc(rec.interim)}</div>`:''); el.scrollTop=el.scrollHeight; }
function tick(){
  const rec=state.rec; if(!rec) return;
  const t=$('#timer'); if(t) t.textContent = fmt(elapsed(rec));
  const s=$('#mSys'); if(s && rec.sys) s.style.width=Math.min(100,level(rec.sys.a)*400)+'%';
  const m=$('#mMic'); if(m && rec.mc) m.style.width=Math.min(100,level(rec.mc.a)*400)+'%';
  requestAnimationFrame(tick);
}
function togglePause(){
  const rec=state.rec; if(!rec) return;
  if(!rec.paused){ rec.acc += performance.now()-rec.startedAt; rec.paused=true; rec.recorders.forEach(r=>r.state==='recording'&&r.pause()); const rc=$('#recCard'); if(rc) rc.classList.add('paused'); const bp=$('#btnPause'); if(bp) bp.textContent='▶ Resume'; }
  else { rec.startedAt=performance.now(); rec.paused=false; rec.recorders.forEach(r=>r.state==='paused'&&r.resume()); const rc=$('#recCard'); if(rc) rc.classList.remove('paused'); const bp=$('#btnPause'); if(bp) bp.textContent='❚❚ Pause'; }
}
function startLive(rec){
  const SR = window.SpeechRecognition||window.webkitSpeechRecognition; if(!SR) return;
  const r = new SR(); r.lang = rec.opts.lang; r.continuous = true; r.interimResults = true;
  r.onresult = e => { let interim=''; for(let i=e.resultIndex;i<e.results.length;i++){ const res=e.results[i]; if(res.isFinal){ const txt=res[0].transcript.trim(); if(txt) rec.live.push({t:elapsed(rec), text:txt}); } else interim += res[0].transcript; } rec.interim=interim; drawLive(); };
  r.onerror = e => { if(e.error==='not-allowed' || e.error==='service-not-allowed'){ rec.speechDead=true; const el=$('#live'); if(el) el.innerHTML='<span class="small muted">Live captions are off here. Your recording is not affected.</span>'; } };
  r.onend = () => { if(state.rec===rec && !rec.stopping && !rec.speechDead){ try{ r.start(); }catch(e){} } };
  try{ r.start(); rec.speech=r; }catch(e){}
}
async function stopRecording(next, reason){
  const rec=state.rec; if(!rec || rec.stopping) return; rec.stopping=true;
  clearInterval(rec.alive); closeSilencePrompt();
  // tell the person, even when the app is in the background
  rec.stopReason = reason || 'Stopped by you';
  if(reason || !document.hasFocus()){
    try{ const n=new Notification(reason ? 'Recording stopped by itself' : 'Recording stopped', { body: (reason ? reason+' ' : '') + '“'+rec.opts.title+'” is being saved. Click to open.' }); n.onclick=()=>{ if(window.desk && desk.showWindow) desk.showWindow().catch(()=>{}); }; }catch(e){}
    if(window.desk && desk.showWindow) desk.showWindow().catch(()=>{});
  }
  if(reason) stoppedBanner(rec, reason);
  if(window.desk) desk.recording(false).catch(()=>{});
  const btn=$('#btnStop'); if(btn){ btn.disabled=true; btn.textContent='Saving…'; }
  if(!rec.paused) rec.acc += performance.now()-rec.startedAt;
  const durationMs = rec.acc;
  hubStop(rec, durationMs);
  try{ rec.speech && rec.speech.stop(); }catch(e){}
  await Promise.all(rec.recorders.map(r=>new Promise(res=>{ if(r.state==='inactive') return res(); r.addEventListener('stop',()=>setTimeout(res,50),{once:true}); try{ r.stop(); }catch(e){ res(); } })));
  [rec.display, rec.mic].forEach(s=>s&&s.getTracks().forEach(t=>t.stop()));
  if(rec.fixer) rec.fixer.stop();
  try{ await rec.ac.close(); }catch(e){}
  window.onbeforeunload = null;
  const audio = new Blob(rec.aChunks, {type: rec.aMime || 'audio/webm'});
  const video = rec.vRec ? new Blob(rec.vChunks, {type: rec.vMime || 'video/webm'}) : null;
  state.rec = null; updateRecBar();
  const job={ id:rec.id, title:rec.opts.title }; state.saving=(state.saving||[]).concat(job); state.bgSave=(state.bgSave||0)+1; renderSide();
  // Ask straight away; the answer is applied once saving finishes. Closing or ignoring the box keeps the recording.
  let early=null;
  if(!rec.hub && LS.get('mr_after','ask')!=='auto'){ let ok, no; const ready=new Promise((a,b)=>{ ok=a; no=b; }); ready.catch(()=>{}); early={ok,no}; afterPrompt({ meta:{ title:rec.opts.title, durationMs }, ready }); }
  const viewing = state.view==='meeting' && state.currentId;
  if(next){ renderNew(); if(DeskFS) DeskFS.reuse=true; setTimeout(()=>{ const b=$('#btnStart'); if(b) b.click(); }, 50); }
  else if(!viewing){ renderNew(); }
  if(state.currentId && state.view==='meeting') loadPlayer(current());
  try{
    const tt = rec.vcMime || rec.aMime || 'audio/webm';
    const micTrack = rec.micChunks.length ? new Blob(rec.micChunks,{type:tt}) : null, sysTrack = rec.sysChunks.length ? new Blob(rec.sysChunks,{type:tt}) : null;
    const m = await createMeeting({ stopReason: rec.stopReason, kf: rec.vRec?2000:0, kind:rec.opts.kind, title:rec.opts.title, createdAt:rec.createdAt, durationMs, folderPath: rec.opts.folder?rec.opts.folder.split('/'):[], video, audio, micTrack, sysTrack, notes:rec.notes, live:rec.live, source:'recorded', onStep:showSaving });
    await IDB.clearChunks(rec.id).catch(()=>{}); await IDB.del('rec:'+rec.id).catch(()=>{});
    state.saving=state.saving.filter(x=>x!==job); state.bgSave--;
    const hasT=m.meta.transcript&&m.meta.transcript.length;
    const sb=$('#btnStart');
    const auto = LS.get('mr_after','ask')==='auto';
    if(!next && !state.rec && !state.prep && state.view==='new' && !(sb && sb.disabled)){ openMeeting(m.meta.id, auto); toast('Saved.'); }
    else { renderSide(); if(auto){ toastAct('Saved: '+m.meta.title, 'Open', ()=>openMeeting(m.meta.id)); if(!hasT) startTranscribe(m); } }
    if(rec.hub){ hubAfterSave(m, rec.hub); if(!auto && !hasT) startTranscribe(m); }
    else if(early) early.ok(m);
    else if(!auto && !hasT) afterPrompt(m);
  }catch(e){
    if(early) early.no(e);
    state.saving=state.saving.filter(x=>x!==job); state.bgSave--; renderSide();
    await loadPending(); logErr('save', e.message);
    toast('Could not save: '+folderError(e)+'. The recording is kept safely on this laptop. Use "Save now" to try again.', true);
    if(!state.rec && !state.prep) renderNew();
  }
}
let savingTimer=null;
function showSaving(msg, recId){
  if(state.bgSave>0 && !(recId && state.fgRec===recId)) return;
  const existing=$('#savingCard');
  if(existing){ existing.querySelector('h2').textContent=msg; if(recId) existing.dataset.rec=recId; return; }
  $('#main').innerHTML = `<div class="wrap"><div class="card" id="savingCard" data-rec="${esc(recId||'')}"><h2>${esc(msg)}</h2><div class="progress"><div style="width:60%"></div></div><p class="small muted">Please keep this tab open.</p><div id="slowNote"></div></div></div>`;
  clearTimeout(savingTimer); const t0=Date.now();
  savingTimer=setTimeout(()=>{ const c=$('#savingCard'); if(!c) return; const id=c.dataset.rec;
    $('#slowNote').innerHTML = `<div class="tip"><b>This is taking longer than it should.</b> The folder may not be responding (for example, a cloud app like Google Drive or OneDrive may be stuck). The recording is safe on this laptop either way.${id?` <div class="row" style="margin-top:8px"><button class="btn small" id="slowDl">⬇ Download a copy now</button></div>`:''}</div>`;
    const b=$('#slowDl'); if(b) b.onclick=()=>downloadById(id, b); }, 45000);
}

/* ---------- crash recovery ---------- */
async function loadPending(){
  try{ const keys=(await IDB.keys()).filter(k=>String(k).startsWith('rec:')); const out=[]; for(const k of keys){ const r=await IDB.get(k); if(r) out.push(r); } state.pending=out; }catch(e){ state.pending=[]; }
}
function pendingCard(){
  return `<div class="card" style="border-color:var(--warn)"><h2>⚠ Unsaved recording${state.pending.length>1?'s':''} found</h2>
    <p class="small">The recorder closed before ${state.pending.length>1?'these were':'this was'} saved. Nothing is lost.</p>
    ${state.pending.map(p=>`<div class="row" style="margin-top:8px"><span style="flex:1"><b>${esc(p.title)}</b> <span class="muted small">· ${esc(niceDate(p.createdAt))} · about ${fmt(p.durationMs||0)}</span></span>
      <button class="btn small primary" data-rsave="${esc(p.id)}">Save now</button><button class="btn small" data-rdl="${esc(p.id)}" title="Save the recording to this laptop's Downloads folder instead">⬇ Download a copy</button><button class="btn small ghost" data-rdel="${esc(p.id)}">Discard</button></div>
      ${state.pendingErr[p.id]?`<div class="small" style="color:var(--rec);margin-top:4px">Last try: ${esc(state.pendingErr[p.id])}</div>`:''}`).join('')}</div>`;
}
function bindPending(){
  document.querySelectorAll('[data-rsave]').forEach(b=>b.onclick=()=>recoverPending(b.dataset.rsave));
  document.querySelectorAll('[data-rdl]').forEach(b=>b.onclick=()=>downloadPending(b.dataset.rdl, b));
  document.querySelectorAll('[data-rdel]').forEach(b=>b.onclick=async()=>{ if(b.dataset.armed!=='1'){ b.dataset.armed='1'; b.textContent='Click again to discard for good'; return; } await IDB.clearChunks(b.dataset.rdel); await IDB.del('rec:'+b.dataset.rdel); await loadPending(); renderNew(); });
}
async function pendingBlobs(p){
  const chunks = await IDB.chunksFor(p.id);
  const mk = (k, type) => { const d=chunks.filter(c=>c.kind===k).map(c=>c.data); return d.length? new Blob(d,{type}) : null; };
  const at = p.aMime||'audio/webm';
  const vt = p.vcMime||at;
  return { audio: mk('a', at), video: mk('v', p.vMime||'video/webm'), micTrack: mk('m', vt), sysTrack: mk('s', vt) };
}
async function downloadById(id, btn){ const p = await IDB.get('rec:'+id); if(!p){ toast('Already saved, nothing to download'); return; } return downloadPending(id, btn, p); }
async function downloadPending(id, btn, given){
  const p = given || state.pending.find(x=>x.id===id); if(!p) return;
  btn.disabled=true; btn.textContent='Preparing…';
  try{
    const b = await pendingBlobs(p); const f = b.video || b.audio;
    if(!f) throw new Error('nothing was recorded');
    const a=document.createElement('a'); a.href=URL.createObjectURL(f); a.download=safeName(p.title)+'.'+extFor(f); document.body.appendChild(a); a.click();
    setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    btn.textContent='✓ Downloaded'; toast('Saved to your Downloads folder. It stays listed here until you save it or discard it.');
  }catch(e){ btn.disabled=false; btn.textContent='⬇ Download a copy'; toast('Could not prepare the download: '+(e.message||e), true); }
}
async function recoverPending(id){
  if(!Drive.root){ renderConnect(); return; }
  let cur; try{ cur = await withTimeout(Drive.permission(false), 10000, 'Checking folder access'); }catch(e){ return renderDriveStuck(e.message); }
  if(cur!=='granted'){
    // this click counts as permission to ask Chrome again
    const p2 = await Drive.permission(true);
    if(p2!=='granted'){ state.pendingErr[id]='Chrome was not allowed to save into the Drive folder. Click Save to Drive again and choose Allow.'; renderNew(); return; }
    try{ await withTimeout(scan(), 90000, 'Reading the folder'); renderSide(); }catch(e){ if(e.name==='TimeoutError') return renderDriveStuck(e.message); }
  }
  const p = state.pending.find(x=>x.id===id); if(!p) return;
  showSaving('Recovering “'+p.title+'”…', p.id);
  try{
    const b = await pendingBlobs(p);
    const m = await createMeeting({ kind:p.kind, title:p.title, createdAt:p.createdAt, durationMs:p.durationMs, folderPath:p.folder?p.folder.split('/'):[], video:b.video, audio:b.audio, micTrack:b.micTrack, sysTrack:b.sysTrack, notes:p.notes, source:'recovered', onStep:showSaving });
    await IDB.clearChunks(id); await IDB.del('rec:'+id); delete state.pendingErr[id]; await loadPending();
    toast('Recovered and saved'); openMeeting(m.meta.id);
    if(p.hub) hubRecovered(m, p.hub, p.durationMs);
  }catch(e){ state.pendingErr[id]=folderError(e); toast('Could not save: '+folderError(e)+'. Use “Download a copy” to keep it safe.', true); renderNew(); }
}

/* ---------- moving old recordings from this laptop to Drive ---------- */
{{repair}}
function renderMigrate(){
  state.view='migrate'; state.currentId=null; renderSide();
  const total = state.legacy.reduce((a,s)=>a+((s.video&&s.video.size)||0)+((s.audio&&s.audio.size)||0),0);
  $('#main').innerHTML = `<div class="wrap"><h1>Move recordings to Google Drive</h1>
    <p class="sub">These ${state.legacy.length} recordings are stored inside Chrome on this laptop (${mb(total)}). Moving them saves them to Drive with their notes and transcripts, then frees the space here.</p>
    <div class="card"><label class="small muted">Put them in folder</label> <select id="migFolder">${folderOptions(state.folder)}</select>
      <div class="nlist" style="margin-top:12px">${state.legacy.slice().sort((a,b)=>b.createdAt-a.createdAt).map(s=>`<div class="n" id="mig-${esc(s.id)}"><span style="flex:1"><b>${esc(s.title)}</b> <span class="muted small">· ${esc(niceDate(s.createdAt))} · ${fmt(s.durationMs||0)} · ${mb(((s.video&&s.video.size)||0)+((s.audio&&s.audio.size)||0))}</span></span><span class="small muted st"></span></div>`).join('')}</div>
      <div class="row" style="margin-top:16px"><button class="btn primary big" id="migGo">Move all to Drive</button></div>
      <p class="small muted" style="margin-top:10px">If a video froze partway, open that meeting afterwards and use <b>⋯ → Replace video…</b> to swap in the repaired file (the “-fixed.mp4” ones).</p>
    </div></div>`;
  $('#migGo').onclick = async () => {
    $('#migGo').disabled=true; const folder=$('#migFolder').value; let ok=0;
    for(const s of state.legacy.slice()){
      const st = document.querySelector('#mig-'+CSS.escape(s.id)+' .st'); if(st) st.textContent='Saving…';
      try{
        let video=s.video||null, audio=s.audio||null;
        if(s.source==='recorded' && !s.repaired){ video = (await repairWebm(video))||video; audio=(await repairWebm(audio))||audio; }
        if(video && !s.hasVideo && !audio){ audio=video; video=null; }
        await createMeeting({ title:s.title, createdAt:s.createdAt, durationMs:s.durationMs, folderPath: folder?folder.split('/'):[], video: s.hasVideo?video:null, audio: s.hasVideo?audio:(audio||video),
          notes:s.notes, live:s.live, transcript:s.transcript, summary:s.summary, transcriptModel:s.transcriptModel, transcriptTask:s.transcriptTask, source:s.source||'recorded' });
        await IDB.legacyDel(s.id); state.legacy = state.legacy.filter(x=>x.id!==s.id); ok++;
        if(st) st.textContent='✓ In Drive';
      }catch(e){ if(st) st.textContent='Failed: '+folderError(e); }
      renderSide();
    }
    toast(`${ok} moved to Google Drive`);
  };
}

/* ---------- IMPORT ---------- */
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value=''; if(!f) return;
  if(state.rec){ toast('Stop the current recording first'); return; }
  if(!Drive.root){ toast('Connect your Drive folder first'); return; }
  let isVideo = f.type.startsWith('video/');
  const durationMs = await new Promise(res=>{ const m=document.createElement('video'); m.preload='metadata'; m.src=URL.createObjectURL(f); m.onloadedmetadata=()=>{ if(isVideo && !m.videoWidth) isVideo=false; res(isFinite(m.duration)?m.duration*1000:0); URL.revokeObjectURL(m.src); }; m.onerror=()=>res(0); });
  showSaving('Copying “'+f.name+'”…');
  try{
    const blob = isVideo ? f : new File([f], f.name, {type: f.type.startsWith('video/')?f.type.replace('video/','audio/'):f.type});
    const m = await createMeeting({ title:f.name.replace(/\.[^.]+$/,''), createdAt:f.lastModified||Date.now(), durationMs, folderPath: state.folder?state.folder.split('/'):[], video:isVideo?blob:null, audio:isVideo?null:blob, source:'imported' });
    openMeeting(m.meta.id, true);
  }catch(err){ toast('Import failed: '+folderError(err), true); renderNew(); }
};

/* ---------- MEETING VIEW ---------- */
let playerUrl=null;
async function openMeeting(id, autoTranscribe){
  state.view='meeting'; state.currentId=id; renderSide();
  const m=current(); if(!m) return renderNew();
  const M=m.meta;
  if(playerUrl){ URL.revokeObjectURL(playerUrl); playerUrl=null; }
  const hasT = M.transcript && M.transcript.length;
  if(!['summary','transcript','notes'].includes(state.tab)) state.tab='summary';
  if(autoTranscribe && !hasT) state.tab='transcript';
  $('#main').innerHTML = `<div class="wrap">
    <input class="title" id="sTitle" value="${esc(M.title)}">
    <p class="sub">${esc(niceDate(M.createdAt))} · ${fmt(M.durationMs)} · ${mb(msize(m))}${M.transcriptModel?' · '+(M.transcriptTask==='translate'?'translated to English':'transcribed')+(/^gemini/.test(M.transcriptModel)?' with Gemini':' on this laptop (draft)'):''}<br>
      <span class="small">📁 ${esc([Drive.root.name].concat(m.path, [m.dirName]).join(' › '))}</span></p>
    <div id="playerBox"><div class="card muted small">Loading…</div></div>
    <div id="actions"></div>
    <div class="tabs" id="tabsBar"><span class="tt">${esc(M.title)}</span><button class="btn small ghost mp" id="miniPlay" title="Play / pause">▶</button>
      <button class="tab" data-t="summary">Summary</button>
      <button class="tab" data-t="transcript">Transcript${hasT?` (${M.transcript.length})`:''}</button>
      <button class="tab" data-t="notes">My notes${M.notes.length?` (${M.notes.length})`:''}</button>
    </div>
    <div id="tabBody"></div>
  </div>`;
  $('#sTitle').onchange = async e => { M.title = e.target.value.trim()||M.title; await saveMeta(m); renderSide(); };
  document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{ state.tab=t.dataset.t; drawTab(); });
  drawActions(); drawTab();
  loadPlayer(m); watchTabs();
  if(autoTranscribe && !hasT) startTranscribe(m);
}
async function loadPlayer(m){
  const box=$('#playerBox'); if(!box) return;
  if(state.rec){ box.innerHTML=`<div class="tip">▶ Playback is off while you're recording, because anything this laptop plays would be recorded too. It comes back when the recording ends.</div>`; return; }
  try{
    const rf = DeskFS ? peekFile : readFile;
    const f = (m.meta.hasVideo ? await rf(m,'video') : null) || await rf(m,'audio') || await rf(m,'video');
    if(state.currentId!==m.meta.id) return;
    if(!f){ box.innerHTML=''; return; }
    // keep the stored size up to date
    playerUrl = f.deskUrl || URL.createObjectURL(f);
    const isV = m.meta.hasVideo && /^video\//.test(f.type||'video/');
    box.innerHTML = isV ? `<video class="player" id="player" controls preload="metadata" src="${playerUrl}"></video>` : `<audio class="player" id="player" controls preload="metadata" src="${playerUrl}"></audio>`;
    const p=$('#player');
    p.addEventListener('loadedmetadata', ()=>{ if(p.duration===Infinity){ p.currentTime=1e101; p.addEventListener('timeupdate', function f(){ p.removeEventListener('timeupdate',f); p.currentTime=0; }); } });
    p.addEventListener('timeupdate', highlightNow);
    if(state.pendingSeek!=null){ const at=state.pendingSeek; state.pendingSeek=null; p.addEventListener('loadedmetadata', ()=>setTimeout(()=>{ p.currentTime=at; highlightNow(); const row=[...document.querySelectorAll('.turn[data-s], .tr[data-s]')].reverse().find(r=>+r.dataset.s<=at+0.5); if(row) row.scrollIntoView({block:'center'}); }, 300), {once:true}); }
  }catch(e){ box.innerHTML = `<div class="card small" style="border-color:var(--rec)">Couldn't open the recording (${esc(folderError(e))}). Check that the folder is available (if it's in Google Drive, OneDrive or Dropbox, that their app is running), then reopen this meeting.</div>`; }
}
function drawActions(){
  const m=current(); const el=$('#actions'); if(!m||!el) return; const M=m.meta;
  el.innerHTML = `<div class="row actbar">
      <button class="btn small ${M.kept?'on':''}" id="btnKeep" title="Mark that you've reviewed this and want to keep it">${M.kept?'✓ Kept':'Keep'}</button>
      <button class="btn small" id="btnCopyNotes" title="Copies the title, your notes and the transcript">⧉ Copy transcript</button>
      <span style="flex:1"></span>
      ${DeskFS?shareButton(m)+cutButton(m):''}${DeskFS?'<button class="btn small ghost" id="btnFiles" title="Video, audio and other files of this meeting">📂 Files</button>':''}
      <button class="btn small ghost" id="btnMove" title="Move to another folder">📁 ${esc(m.path.length?m.path[m.path.length-1]:(Drive.root&&Drive.root.multi?Drive.root.name:'Top level'))} ▾</button>
      <button class="btn small ghost" id="btnMore" title="More">⋯</button>
      <input type="file" id="replFile" accept="video/*" hidden>
    </div>
    <div id="delBox"></div>`;
  $('#btnCopyNotes').onclick = () => copyText(exportMarkdown(m, true));
  bindCut(m); bindShare(m);
  $('#btnKeep').onclick = async () => { M.kept=!M.kept; await saveMeta(m); drawActions(); renderSide(); };
  $('#btnMove').onclick = e => { const cur=pkey(m.path); popMenu(e.currentTarget, [''].concat(state.folders.map(pkey)).filter(k=>k!==cur).map(k=>({ label: k ? '📁 '+k.split('/').join(' › ') : (Drive.root&&Drive.root.multi?Drive.root.name+' (usual place)':'Top level'), fn: async()=>{ await moveMeeting(m,k); drawActions(); renderSide(); } }))); };
  const bf=$('#btnFiles'); if(bf) bf.onclick = e => filesPanel(e.currentTarget, m);
  $('#btnMore').onclick = e => popMenu(e.currentTarget, [
    ...(DeskFS?[{ label:'Export notes as PDF…', fn:()=>exportMeeting(m,'pdf',false) }, { label:'Export notes and transcript as PDF…', fn:()=>exportMeeting(m,'pdf',true) },
      { label:'Export notes as Word…', fn:()=>exportMeeting(m,'docx',false) }, { label:'Export notes and transcript as Word…', fn:()=>exportMeeting(m,'docx',true) }]:[]),
    { label:'Replace video…', fn:()=>$('#replFile').click() },
    { label:'Delete meeting', danger:true, fn:()=>confirmDelete(m) } ]);
  $('#replFile').onchange = e => { const f=e.target.files[0]; e.target.value=''; if(f) replaceVideo(m,f); };
}
async function moveMeeting(m, dest){
  if(pkey(m.path)===dest) return;
  const destPath = dest?dest.split('/'):[];
  const btn=$('#btnMove'); if(btn){ btn.disabled=true; btn.textContent='Moving…'; }
  try{
    const target = await dirAt(destPath, true);
    let name=m.dirName, i=2; while(await exists(target,name)) name=m.dirName+' ('+(i++)+')';
    let moved=false;
    if(typeof m.dir.move==='function'){ try{ await m.dir.move(target, name); moved=true; }catch(e){ console.warn('direct move failed, copying', e); } }
    if(!moved){
      // copy then delete (slower: Drive downloads and re-uploads the files)
      const nd = await target.getDirectoryHandle(name,{create:true});
      for await (const [n,h] of m.dir.entries()){ if(h.kind==='file'){ if(btn) btn.textContent='Copying '+n+'…'; await writeFile(nd, n, await h.getFile()); } }
      await m.parent.removeEntry(m.dirName,{recursive:true});
      m.dir = nd;
    } else { m.dir = await target.getDirectoryHandle(name); }
    m.parent = target; m.path = destPath; m.dirName = name;
    toast('Moved to '+folderLabel(destPath));
  }catch(e){ toast('Could not move: '+folderError(e), true); }
  renderSide(); openMeeting(m.meta.id);
}
async function replaceVideo(m, f){
  toast('Copying the new video…');
  try{
    const name='video.'+extFor(f); const old=m.meta.files.video;
    await writeFile(m.dir, name, f);
    if(old && old!==name){ try{ await m.dir.removeEntry(old); }catch(e){} }
    m.meta.files.video=name; m.meta.sizes.video=f.size; m.meta.hasVideo=/^video\//.test(f.type||'video/');
    await saveMeta(m); toast('Video replaced'); openMeeting(m.meta.id);
  }catch(e){ toast('Could not replace the video: '+folderError(e), true); }
}
function confirmDelete(m){
  $('#delBox').innerHTML = `<div class="card" style="border-color:var(--rec);margin-top:12px"><h2>Delete “${esc(m.meta.title)}”?</h2>
    <p class="small">The recording, transcript and notes go to the <b>Recycle Bin</b> (or Google Drive's Trash, if this folder is in Google Drive), so you can restore them if needed.</p>
    <div class="row"><button class="btn" id="dNo">Keep it</button><button class="btn rec" id="dYes">Move to Trash</button></div></div>`;
  $('#dNo').onclick=()=>{ $('#delBox').innerHTML=''; };
  $('#dYes').onclick=async()=>{
    try{ stopWork(m); if(playerUrl){ const p=$('#player'); if(p){ p.pause(); p.removeAttribute('src'); p.load(); } URL.revokeObjectURL(playerUrl); playerUrl=null; }
      await m.parent.removeEntry(m.dirName,{recursive:true}); state.meetings=state.meetings.filter(x=>x!==m); toast('Moved to the Trash'); renderNew(); }
    catch(e){ toast('Could not delete: '+folderError(e), true); }
  };
}
function seek(sec){ if(state.rec){ toast('Playback is off while recording.'); return; } const p=$('#player'); if(!p) return; p.currentTime=sec; p.play().catch(()=>{}); }
function highlightNow(){ if(state.tab!=='transcript') return; const p=$('#player'); if(!p) return; const t=p.currentTime; const rows=[...document.querySelectorAll('.tr[data-s], .turn[data-s]')]; let cur=null; for(const r of rows){ if(+r.dataset.s<=t) cur=r; else break; } rows.forEach(r=>r.classList.toggle('now', r===cur)); }
function drawTab(){
  const m=current(); if(!m) return;
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('on', t.dataset.t===state.tab));
  const body=$('#tabBody');
  if(state.tab==='summary') return drawSummary(m, body);
  if(state.tab==='transcript') return drawTranscript(m, body);
  return drawNotes(m, body);
}
async function driveSummary(m){ try{ const fh=await m.dir.getFileHandle('summary.md'); const f=await fh.getFile(); return {text:await f.text(), at:f.lastModified}; }catch(e){ return null; } }
function drawSummary(m, body){
  const M=m.meta, hasT = M.transcript && M.transcript.length;
  if(state.notesBusy===M.id){ body.innerHTML = `<div class="card"><h2>Writing the notes…</h2><p class="muted small">${esc(state.notesMsg||'Gemini is reading the transcript. Usually under a minute.')}</p><div class="progress"><div class="indet"></div></div><div class="row" style="margin-top:10px"><button class="btn small" id="notesStop">Stop</button></div></div>`; $('#notesStop').onclick=()=>stopWork(m); return; }
  if(state.pasteMode===M.id && hasT){ body.innerHTML = noNotesCard(m); bindNoNotes(m); return; }
  if(M.notesJson) return drawGemNotes(m, body);
  body.innerHTML = '<div class="card muted small">Looking for notes…</div>';
  driveSummary(m).then(ds=>{
    if(state.currentId!==M.id || state.tab!=='summary') return;
    const text = ds ? ds.text : M.summary;
    if(text){
      body.innerHTML = staleCard(m) + `<div class="card"><div class="md">${md(text.replace(/^# .*\n+/,''))}</div>${ds?`<div class="md-src">Saved as summary.md in this meeting's folder · ${esc(niceDate(ds.at))}</div>`:''}</div>
        <div class="row"><button class="btn small" id="cpSum">⧉ Copy</button>${!ds?'<button class="btn small ghost" id="edSum">✎ Edit / paste</button>':''}${hasGemKey()&&hasT?'<button class="btn small ghost" id="reGem">✦ Rewrite with Gemini</button>':''}${!hasGemKey()&&hasT?'<button class="btn small ghost" id="reAI">✦ Notes with key facts (Copy for AI)</button>':''}</div>${askCard()}`;
      $('#cpSum').onclick=()=>copyText(text); bindStale(m); const e=$('#edSum'); if(e) e.onclick=()=>editSummary(m); const rg=$('#reGem'); if(rg) rg.onclick=()=>geminiNotes(m); const ra=$('#reAI'); if(ra) ra.onclick=()=>{ state.pasteMode=M.id; drawTab(); }; bindAsk(m, body); return;
    }
    if(!hasT){ body.innerHTML = `<div class="card"><p>Make the transcript first (Transcript tab). Then the notes can be written.</p><button class="btn primary" id="goTx">Go to Transcript</button></div>`; $('#goTx').onclick=()=>{state.tab='transcript'; drawTab();}; return; }
    body.innerHTML = noNotesCard(m); bindNoNotes(m);
  });
}
function editSummary(m){
  const paste = state.pasteMode===m.meta.id || !m.meta.summary;
  $('#tabBody').innerHTML = `<div class="card">${paste?'<p class="small muted">Paste the AI\'s whole answer here, then Save.</p>':''}<textarea id="sumEd" style="width:100%;min-height:320px" placeholder="${paste?'Paste the whole answer here':'Paste or edit the summary (Markdown)'}">${paste?'':esc(m.meta.summary||'')}</textarea>
    <div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn" id="sumCancel">Cancel</button><button class="btn primary" id="sumSave">Save</button></div></div>`;
  $('#sumCancel').onclick=()=>drawTab();
  $('#sumSave').onclick=async()=>{ const v=$('#sumEd').value.trim(); if(!v) return toast('Nothing pasted yet.', true); state.pasteMode=null;
    const n=pastedNotes(m, v); if(n){ m.meta.notesJson=n; m.meta.summary=notesMarkdown(m.meta, n); delete m.meta.notesStale; await saveMeta(m); hubSendNotes(m); try{ await writeFile(m.dir,'summary.md',m.meta.summary); }catch(e){} renderSide(); drawTab(); toast('Notes added.'); return; }
    m.meta.summary=v; delete m.meta.notesJson; await saveMeta(m); try{ await writeFile(m.dir,'summary.md',m.meta.summary); }catch(e){} renderSide(); drawTab(); };
}
const SPK_COLORS=['#1f5f4a','#8a3ffc','#c8321e','#0072c3','#a35b00','#007d79','#9f1853','#4d5358'];
function spkColor(M,k){ if(k==='You') return 'var(--accent)'; const keys=Object.keys(M.speakers||{}).filter(x=>x!=='You'); const i=keys.indexOf(k); return SPK_COLORS[1+((i<0?0:i)%(SPK_COLORS.length-1))]; }
function drawTranscript(m, body){
  const M=m.meta, hasT = M.transcript && M.transcript.length, running = state.tx && state.tx.id===M.id;
  const qi = txQueue.findIndex(q=>q.m.meta.id===M.id);
  if(qi>=0){ body.innerHTML = `<div class="card"><h2>Waiting in the queue (#${qi+1})</h2><p class="small muted">Starts automatically after “${esc(titleOf(state.tx&&state.tx.id))}”${qi?` and ${qi} other${qi>1?'s':''}`:''}. You can keep using the recorder; leave this tab open.</p><button class="btn small" id="txUnqueue">Remove from queue</button></div>`;
    $('#txUnqueue').onclick=()=>{ txQueue.splice(txQueue.findIndex(q=>q.m.meta.id===M.id),1); renderSide(); drawTab(); }; return; }
  const defModel = LS.get('mr_model', MODELS[1].id);
  const canChannels = !!(M.files.mic && M.files.sys);
  const controls = running ? `<div class="card"><h2>${txLabel()}…</h2><div class="progress"><div id="txBar"></div></div><div class="small muted" id="txMsg">Starting…</div><div class="row" style="margin-top:10px"><button class="btn small" id="txCancel">Stop</button></div></div>` : `
    <h2>${hasT?'Re-transcribe':'Make the transcript'}</h2>
    ${DeskFS&&hubM(m)?'<p class="small muted" style="margin:0 0 8px">Hub meeting: transcribed with the company Gemini.</p>':''}${DeskFS&&!PRO.active&&!hubM(m)?proUpsell('Gemini transcripts (most accurate, good with Hindi–English) and automatic notes'):''}${DeskFS&&PRO.active&&!hubM(m)?`<select id="txEng" style="width:100%;margin-bottom:8px"><option value="gemini" ${useGeminiPref()?'selected':''}>Gemini: most accurate${LS.get('mr_gem_key','')?'':' (add your key in Settings)'}</option><option value="local" ${useGeminiPref()?'':'selected'}>On this laptop: free and private, draft quality</option></select>`:''}
    <p class="small muted" style="margin-top:-4px" id="txWhere">Runs on this laptop; nothing is uploaded. Models download once (internet needed the first time).</p>
    <div class="grid2" id="txLocal"><select id="txModel">${MODELS.map(x=>`<option value="${x.id}" ${x.id===defModel?'selected':''}>${esc(x.label)}</option>`).join('')}</select>
    <select id="txLang">${LANGS.map(l=>`<option value="${l.v}" ${l.v===LS.get('mr_lang','english')?'selected':''}>Language spoken: ${l.l}</option>`).join('')}</select></div>
    <select id="txTask" style="margin-top:10px;width:100%"><option value="transcribe" ${LS.get('mr_task','transcribe')==='transcribe'?'selected':''}>Write it in the language spoken</option><option value="translate" ${LS.get('mr_task','transcribe')==='translate'?'selected':''}>Translate to English (for Hindi, Kannada or other non-English meetings)</option></select>
    <label class="row small" id="txSpkRow" style="margin-top:10px;gap:8px"><input type="checkbox" id="txSpk" ${LS.get('mr_spk','1')==='1'?'checked':''}> Also identify who is speaking ${canChannels?'(you vs others is automatic for this recording; this also tells the others apart)':'(adds a few minutes)'}</label>
    <p class="small muted" id="txHint" style="margin:6px 0 0"></p>
    <div class="row" style="margin-top:12px"><button class="btn primary" id="txGo">${hasT?'↻ Re-transcribe':'▶ Transcribe'}</button></div>`;
  let list='';
  if(hasT){
    const speakers = hasSpeakers(M) ? [...new Set(M.transcript.map(t=>t.spk).filter(Boolean))] : [];
    const talk = k => M.transcript.filter(t=>t.spk===k).reduce((a,t)=>a+Math.max(0,(t.end||t.start)-t.start),0);
    const spkPanel = `<div class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Speakers</h2>
        ${running?'':`<span class="row small"><select id="spkK" title="If you know how many people spoke, choose it for better results"><option value="0">Number of speakers: auto</option>${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}" ${(M.spkInfo&&M.spkInfo.k===n)?'selected':''}>${n} ${canChannels?'other ':''}speaker${n>1?'s':''}</option>`).join('')}</select><button class="btn small" id="spkGo">${speakers.length?'↻ Identify again':'Identify speakers'}</button></span>`}</div>
      ${speakers.length ? `<p class="small muted" style="margin:6px 0 10px">Detected automatically, so it can be wrong. Rename each one below; click a name in the conversation to fix a single turn.</p>
        <div class="spks">${speakers.map(k=>`<div class="spk"><span class="dotc" style="background:${spkColor(M,k)}"></span><input type="text" data-spk="${esc(k)}" value="${esc(spkName(M,k))}"><span class="small muted">${fmt(talk(k)*1000)}</span>
          <label class="small" title="The person who recorded this meeting"><input type="radio" name="meSpk" data-me="${esc(k)}" ${k==='You'?'checked':''}> This is me</label>
          ${k==='You'?'':`<label class="small" title="A colleague on your side (for Promises: Our side / Other side)"><input type="checkbox" data-side="${esc(k)}" ${(M.ourSide||[]).includes(k)?'checked':''}> On my side</label>`}</div>`).join('')}</div>`
      : `<p class="small muted" style="margin:6px 0 0">Not identified yet. ${canChannels?'This recording kept your voice separate, so “You” vs “Others” is reliable; voice matching then separates the others.':'Voice matching groups lines by voice (Speaker 1, 2…). Works best when voices differ and people don\'t talk over each other.'}</p>`}
    </div>`;
    const editing = state.txEdit===M.id;
    const conv = editing ? editUnitsHtml(M) : hasSpeakers(M)
      ? turns(M).map((t,ti)=>`<div class="turn" data-s="${t.start}"><div class="who"><button class="nm" data-turn="${ti}" style="color:${spkColor(M,t.spk)}">${esc(spkName(M,t.spk))}</button><span class="ts" data-seek="${t.start}">${fmt(t.start*1000)}</span></div><div class="x">${esc(t.text)}</div></div>`).join('')
      : M.transcript.map(t=>`<div class="tr" data-s="${t.start}"><span class="ts" data-seek="${t.start}">${fmt(t.start*1000)}</span><span class="x">${esc(t.text)}</span></div>`).join('');
    list = spkPanel + `<div class="card"><div class="row txsearch"><input type="text" id="txSearch" placeholder="Search transcript" style="flex:1">${DeskFS?`<button class="btn small ${editing?'on':''}" id="txEditBtn" title="Fix words, delete lines or remove a part">${editing?'✓ Done editing':'✎ Edit'}</button>`:''}<button class="btn small" id="cpTx">⧉ Copy</button></div>${editing?editBarHtml(M):''}<div id="txList">${conv}</div></div>`;
  } else if(M.live && M.live.length) list = `<div class="card"><h2>Live captions <span class="small muted" style="font-weight:400">· your mic only, rough</span></h2>${M.live.map(l=>`<div class="tr"><span class="ts" data-seek="${l.t/1000}">${fmt(l.t)}</span><span class="x">${esc(l.text)}</span></div>`).join('')}</div>`;
  body.innerHTML = running ? controls + list
    : errCard(state.txErr&&state.txErr[M.id]) + (hasT ? `<details class="card"><summary style="cursor:pointer"><b>↻ Re-transcribe</b> <span class="small muted">${/^gemini/.test(M.transcriptModel||'')?'with different settings':'with Gemini for a more accurate transcript, or with different settings'}</span></summary><div style="margin-top:12px">${controls}</div></details>` + gemWebCard(m) + list
    : `<div class="card">${controls}</div>` + gemWebCard(m) + list);
  body.querySelectorAll('[data-seek]').forEach(el=>el.onclick=()=>seek(+el.dataset.seek)); bindErr(body); bindGemWeb(m);
  const hint=()=>{ const h=$('#txHint'); if(!h) return; const tr=$('#txTask').value==='translate', lg=$('#txLang').value, mdl=$('#txModel').value;
    h.textContent = !tr ? (lg==='kannada' ? 'Tip: Kannada works best with the Best model, and is still rough.' : lg==='hindi' ? 'Tip: use Balanced or Best for Hindi.' : '')
      : lg==='english' ? 'The meeting is set to English, so there is nothing to translate. Choose the language spoken.'
      : mdl.includes('turbo') ? 'The Best model cannot translate, so Balanced (Whisper Small) will be used for translation.'
      : lg==='' ? 'Choosing the language spoken gives better results than auto-detect.' : 'Translation quality is good for Hindi; rougher for Kannada.'; };
  ['#txTask','#txLang','#txModel'].forEach(id=>{ const el=$(id); if(el) el.onchange=hint; }); hint();
  const eng=()=>{ const e=$('#txEng'); if(!e) return; const g=e.value==='gemini'; ['#txLocal','#txSpkRow','#txHint'].forEach(id=>{ const el=$(id); if(el) el.style.display=g?'none':''; });
    $('#txWhere').textContent = g ? "Sends the meeting's audio to Google Gemini, which works out the language and who is speaking. Usually takes a few minutes." : 'Runs on this laptop; nothing is uploaded. A draft: expect some wrong or missing words. Models download once (internet needed the first time).'; };
  if($('#txEng')){ $('#txEng').onchange=eng; eng(); }
  if(DeskFS && hubM(m)){ ['#txLocal','#txSpkRow','#txHint'].forEach(id=>{ const el=$(id); if(el) el.style.display='none'; }); const w=$('#txWhere'); if(w) w.textContent="Sends the meeting's audio to the company Gemini through Hub. Usually takes a few minutes."; }
  const go=$('#txGo'); if(go) go.onclick=()=>{ if($('#txEng')){ if($('#txEng').value==='gemini' && !LS.get('mr_gem_key','')){ toast('Add your Gemini API key in Settings first, or choose "On this laptop".', true); openSettings(); return; } LS.set('mr_engine',$('#txEng').value); } LS.set('mr_model',$('#txModel').value); LS.set('mr_lang',$('#txLang').value); LS.set('mr_task',$('#txTask').value); LS.set('mr_spk',$('#txSpk').checked?'1':'0'); startTranscribe(m, $('#txModel').value, $('#txLang').value, $('#txTask').value, {spk:$('#txSpk').checked}); };
  const sg=$('#spkGo'); if(sg) sg.onclick=()=>startSpeakers(m, +$('#spkK').value);
  const c=$('#txCancel'); if(c) c.onclick=()=>{ const t=state.tx; if(t){ const x=state.meetings.find(q=>q.meta.id===t.id); if(x) stopWork(x, true); else t.cancel=true; } };
  const cp=$('#cpTx'); if(cp) cp.onclick=()=>copyText(transcriptText(m));
  body.querySelectorAll('input[data-me]').forEach(r=>r.onchange=()=>setMe(m, r.dataset.me));
  body.querySelectorAll('input[data-side]').forEach(c=>c.onchange=async()=>{ const s=new Set(M.ourSide||[]); c.checked?s.add(c.dataset.side):s.delete(c.dataset.side); M.ourSide=[...s]; await saveMeta(m); if(M.notesJson) toast('Saved. The Promises on the Summary tab now use your sides.'); });
  body.querySelectorAll('input[data-spk]').forEach(inp=>inp.onchange=async()=>{ M.speakers=Object.assign({},M.speakers||{}); M.speakers[inp.dataset.spk]=inp.value.trim()||spkName({},inp.dataset.spk); await saveMeta(m); drawTab(); });
  body.querySelectorAll('[data-turn]').forEach(btn=>btn.onclick=e=>{ e.stopPropagation(); turnMenu(m, btn, +btn.dataset.turn); });
  bindTxEdit(m, body);
  const se=$('#txSearch'); if(se) se.oninput=()=>{ const q=se.value.trim().toLowerCase(); let first=null; body.querySelectorAll('#txList .tr, #txList .turn').forEach(r=>{ const hit=q && r.textContent.toLowerCase().includes(q); r.classList.toggle('hit',!!hit); if(hit&&!first) first=r; }); if(first) first.scrollIntoView({block:'center'}); };
  if(running) updateTxUI();
}
function turnMenu(m, btn, ti){
  const M=m.meta; const t=turns(M)[ti]; if(!t) return;
  document.querySelectorAll('.spkmenu').forEach(x=>x.remove());
  const keys=[...new Set(Object.keys(M.speakers||{}).concat(M.transcript.map(x=>x.spk).filter(Boolean)))];
  const menu=document.createElement('div'); menu.className='spkmenu';
  menu.innerHTML = `<div class="small muted" style="padding:4px 8px">This turn was said by…</div>` + keys.map(k=>`<button data-k="${esc(k)}"><span class="dotc" style="background:${spkColor(M,k)}"></span>${esc(spkName(M,k))}</button>`).join('') + `<button data-k="__new">＋ Someone else</button>`;
  btn.parentElement.appendChild(menu);
  menu.querySelectorAll('button').forEach(b=>b.onclick=async e=>{ e.stopPropagation(); let k=b.dataset.k;
    if(k==='__new'){ let n=1; while((M.speakers||{})['S'+n]) n++; k='S'+n; M.speakers=Object.assign({},M.speakers||{}); M.speakers[k]='Speaker '+n; }
    t.idx.forEach(i=>M.transcript[i].spk=k); menu.remove(); await saveMeta(m); drawTab(); });
  setTimeout(()=>document.addEventListener('click', function close(){ menu.remove(); document.removeEventListener('click', close); }), 0);
}
function drawNotes(m, body){
  const M=m.meta;
  body.innerHTML = `<div class="card">
    <div class="notes-in"><input type="text" id="pNote" placeholder="Add a note at the current playback time"><button class="btn" id="pAdd">Add</button></div>
    <div class="nlist">${M.notes.length? M.notes.map((n,i)=>({n,i})).sort((a,b)=>a.n.t-b.n.t).map(({n,i})=>`<div class="n"><span class="ts" data-seek="${n.t/1000}">${fmt(n.t)}</span><span class="kind">${esc(n.kind)}</span><span style="flex:1">${esc(n.text)}</span><button class="btn small ghost" data-del="${i}" title="Remove">✕</button></div>`).join('') : '<div class="muted small">No notes yet.</div>'}</div></div>`;
  body.querySelectorAll('[data-seek]').forEach(el=>el.onclick=()=>seek(+el.dataset.seek));
  body.querySelectorAll('[data-del]').forEach(el=>el.onclick=async()=>{ M.notes.splice(+el.dataset.del,1); await saveMeta(m); drawTab(); });
  const add=async()=>{ const v=$('#pNote').value.trim(); if(!v) return; const p=$('#player'); M.notes.push({t:(p?p.currentTime:0)*1000, kind:'Note', text:v}); await saveMeta(m); drawTab(); };
  $('#pAdd').onclick=add; $('#pNote').onkeydown=e=>{ if(e.key==='Enter') add(); };
}

/* ---------- TRANSCRIPTION (Whisper in a worker) ---------- */
{{worker}}

/* Long recordings: Chrome can't unpack more than roughly an hour of audio in one go ("Unable to decode audio data"),
   so the file is cut into ~10-minute pieces at its natural boundaries (MP4 fragments / WebM clusters). Each piece
   gets the file's header in front so it can be decoded on its own, without copying the file. */
class ByteReader{
  constructor(blob){ this.b=blob; this.start=0; this.buf=null; }
  async bytes(pos, len){
    if(!this.buf || pos<this.start || pos+len>this.start+this.buf.length){
      this.start=pos; this.buf=new Uint8Array(await this.b.slice(pos, Math.min(this.b.size, pos+Math.max(len, 1<<20))).arrayBuffer());
    }
    return this.buf.subarray(pos-this.start, Math.min(this.buf.length, pos-this.start+len));
  }
}
async function mp4Pieces(blob, target){
  const r=new ByteReader(blob); let pos=0, hdrEnd=-1, cur=null; const out=[];
  while(pos+8<=blob.size){
    const h=await r.bytes(pos,16); if(h.length<8) break;
    const dv=new DataView(h.buffer,h.byteOffset,h.length);
    let size=dv.getUint32(0); const type=String.fromCharCode(h[4],h[5],h[6],h[7]);
    if(size===1){ if(h.length<16) break; size=Number(dv.getBigUint64(8)); } else if(size===0) size=blob.size-pos;
    if(size<8) return null;
    if(type==='moof'){ if(hdrEnd<0) hdrEnd=pos; if(cur && cur[1]-cur[0]>=target){ out.push(cur); cur=null; } if(!cur) cur=[pos,pos]; }
    if(cur) cur[1]=Math.min(blob.size, pos+size);
    pos+=size;
  }
  if(cur) out.push(cur);
  if(hdrEnd<0 || out.length<2) return null;
  return out.map(([a,b])=>new Blob([blob.slice(0,hdrEnd), blob.slice(a,b)], {type:blob.type}));
}
async function ebml(r, pos){
  const h=await r.bytes(pos,12); if(h.length<2) return null;
  let il=1; while(il<=4 && !(h[0] & (0x80>>(il-1)))) il++; if(il>4) return null;
  let id=0; for(let i=0;i<il;i++) id=id*256+h[i];
  const f=h[il]; let sl=1; while(sl<=8 && !(f & (0x80>>(sl-1)))) sl++; if(sl>8 || il+sl>h.length) return null;
  let size=f & (0xFF>>sl), allOnes = size===(0xFF>>sl);
  for(let i=1;i<sl;i++){ const v=h[il+i]; size=size*256+v; if(v!==0xFF) allOnes=false; }
  return { id, dataStart: pos+il+sl, size, unknown: allOnes };
}
async function webmPieces(blob, target){
  const r=new ByteReader(blob);
  let e=await ebml(r,0); if(!e || e.id!==0x1A45DFA3) return null;
  e=await ebml(r, e.dataStart+e.size); if(!e || e.id!==0x18538067) return null;
  const segEnd = e.unknown ? blob.size : Math.min(blob.size, e.dataStart+e.size);
  const TOP=[0x1F43B675,0x1C53BB6B,0x1254C367,0x114D9B74,0x1549A966,0x1654AE6B,0x1043A770,0x1941A469];
  let p=e.dataStart, hdrEnd=-1, cur=null; const out=[];
  while(p<segEnd){
    const c=await ebml(r,p); if(!c) break;
    if(c.id===0x1F43B675){
      if(hdrEnd<0) hdrEnd=p;
      let end;
      if(c.unknown){ let q=c.dataStart; while(q<segEnd){ const k=await ebml(r,q); if(!k || k.unknown){ q=segEnd; break; } if(TOP.includes(k.id)) break; q=k.dataStart+k.size; } end=Math.min(q,segEnd); }
      else end=Math.min(segEnd, c.dataStart+c.size);
      if(end<=p) break;
      if(cur && cur[1]-cur[0]>=target){ out.push(cur); cur=null; }
      if(!cur) cur=[p,end]; else cur[1]=end;
      p=end;
    } else { if(c.unknown) break; p=c.dataStart+c.size; }
  }
  if(cur) out.push(cur);
  if(hdrEnd<0 || out.length<2) return null;
  return out.map(([a,b])=>new Blob([blob.slice(0,hdrEnd), blob.slice(a,b)], {type:blob.type}));
}
async function audioPieces(blob, durationMs){
  const secs = durationMs/1000;
  if(secs && secs < 20*60) return [blob];                       // short: decode in one go
  const target = secs ? Math.max(256*1024, blob.size*600/secs) : 8*1048576;   // about 10 minutes per piece
  try{
    const head = new Uint8Array(await blob.slice(0,12).arrayBuffer());
    const isWebm = head[0]===0x1A && head[1]===0x45 && head[2]===0xDF && head[3]===0xA3;
    const isMp4 = String.fromCharCode(head[4],head[5],head[6],head[7])==='ftyp';
    const parts = isWebm ? await webmPieces(blob, target) : isMp4 ? await mp4Pieces(blob, target) : null;
    if(parts && parts.length>1) return parts;
  }catch(e){ console.warn('could not split audio', e); }
  return [blob];
}
function updateTxUI(){ const tx=state.tx; if(!tx) return; const b=$('#txBar'), m=$('#txMsg'); if(b) b.style.width=Math.round(tx.frac*100)+'%'; if(m) m.textContent=tx.msg;
  const bd=$('#txBadge'); if(bd) bd.textContent='⏳ '+txLabel()+' '+txPct()+'%';
  const bn=$('#txBannerPct'); if(bn){ bn.textContent=txPct()+'%'; const lb=bn.previousElementSibling; if(lb) lb.textContent=txLabel(); } }
const txQueue = [];   // jobs waiting their turn: {m, model, lang, task, spk, k, onlySpk}
const titleOf = id => { const x=state.meetings.find(k=>k.meta.id===id); return x?x.meta.title:'another meeting'; };
function txPct(){ return state.tx ? Math.round(state.tx.frac*100) : 0; }
function txLabel(){ return state.tx && state.tx.phase==='spk' ? 'Identifying speakers' : 'Transcribing'; }
function startTranscribe(m, model, lang, task, extra){ return queueJob(Object.assign({m, model, lang, task, spk: LS.get('mr_spk','1')==='1', k:0, onlySpk:false}, extra||{})); }
/* Stop everything running or queued for a meeting: transcript, speakers, notes. gone = the meeting is being deleted */
function stopWork(m, keep){
  const id=m.meta.id; if(!keep) m.gone=true;
  const i=txQueue.findIndex(q=>q.m.meta.id===id); if(i>=0) txQueue.splice(i,1);
  if(state.tx && state.tx.id===id){ state.tx.cancel=true; state.tx.msg='Stopping…'; if(DeskFS) desk.geminiCancel(id).catch(()=>{}); }
  if(state.notesBusy===id){ (state.notesStop=state.notesStop||{})[id]=1; if(DeskFS) desk.geminiCancel('notes:'+id).catch(()=>{}); }
  renderSide();
}
/* After a recording: ask whether to keep and transcribe it (Settings can make this automatic) */
function afterPrompt(m){
  // m is a saved meeting, or { meta:{title,durationMs}, ready } while it is still saving
  const ready = m.ready || Promise.resolve(m);
  let box=$('#afterBox'); if(!box){ box=document.createElement('div'); box.id='afterBox'; document.body.appendChild(box); }
  const d=document.createElement('div'); d.className='card afterq'; box.appendChild(d);
  let saved=!m.ready, failed=false, view='ask';
  const close=()=>{ d.remove(); };
  const status=()=>failed?'':saved?'':'<p class="small muted" style="margin:0 0 8px"><span class="spin"></span> Saving in the background. Choose now; it is applied when saving finishes.</p>';
  const ask=()=>{ view='ask'; d.innerHTML=`<div class="row" style="align-items:flex-start"><h2 style="flex:1;margin:0 0 4px">${saved?'Recording saved':'Recording stopped'}</h2><button class="btn small ghost" data-x title="Keep it without a transcript">✕</button></div>
    <p class="small" style="margin:0 0 10px"><b>${esc(m.meta.title)}</b>${m.meta.durationMs?' · '+Math.max(1,Math.round(m.meta.durationMs/60000))+' min':''}. What would you like to do?</p>${status()}
    <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn primary small" data-t>Keep &amp; transcribe</button><button class="btn small" data-k>Keep only</button><button class="btn small rec" data-d>Discard</button></div>
    <p class="small muted" style="margin:10px 0 0">If you close this, the recording is kept. To skip this question, choose “Always keep and transcribe” under After each meeting in Settings.</p>`;
    d.querySelector('[data-x]').onclick=close;
    d.querySelector('[data-k]').onclick=()=>{ close(); toast(saved?'Kept. You can transcribe it later from its Transcript tab.':'It will be kept. You can transcribe it later from its Transcript tab.'); };
    d.querySelector('[data-t]').onclick=()=>{ close(); if(!saved) toast('Transcription starts as soon as saving finishes.'); ready.then(x=>{ if(!x.gone) startTranscribe(x); }).catch(()=>{}); };
    d.querySelector('[data-d]').onclick=sure; };
  const sure=()=>{ view='sure'; d.innerHTML=`<h2 style="margin:0 0 4px">Discard “${esc(m.meta.title)}”?</h2><p class="small" style="margin:0 0 10px">Are you sure? The recording goes to the Recycle Bin (or Trash), so you can still restore it.</p>
    <div class="row" style="gap:6px"><button class="btn small" data-n>No, go back</button><button class="btn small rec" data-y>Yes, discard</button></div>`;
    d.querySelector('[data-n]').onclick=ask;
    d.querySelector('[data-y]').onclick=async()=>{ close(); if(!saved) toast('It will be discarded when saving finishes.'); try{ const x=await ready; await discardMeeting(x); toast('Discarded'); }catch(e){ if(!failed) toast('Could not discard: '+folderError(e), true); } }; };
  ready.then(()=>{ saved=true; if(d.isConnected && view==='ask') ask(); }, ()=>{ failed=true; close(); });
  ask();
}
async function discardMeeting(m){
  stopWork(m);
  if(state.currentId===m.meta.id && playerUrl){ const p=$('#player'); if(p){ p.pause(); p.removeAttribute('src'); p.load(); } URL.revokeObjectURL(playerUrl); playerUrl=null; }
  await m.parent.removeEntry(m.dirName,{recursive:true}); state.meetings=state.meetings.filter(x=>x!==m);
  if(state.currentId===m.meta.id && state.view==='meeting') renderNew(); else renderSide();
}
function startSpeakers(m, k){ return queueJob({m, onlySpk:true, spk:true, k}); }
async function queueJob(job){
  const m=job.m;
  if(state.tx){
    if(state.tx.id===m.meta.id || txQueue.some(q=>q.m.meta.id===m.meta.id)){ toast('This meeting is already being processed or waiting'); return; }
    txQueue.push(job);
    toast(`Added to the queue. It starts after “${titleOf(state.tx.id)}”${txQueue.length>1?` and ${txQueue.length-1} other${txQueue.length>2?'s':''}`:''}.`);
    renderSide(); if(state.currentId===m.meta.id) drawTab(); return;
  }
  await runJob(job);
  const next = txQueue.shift();
  if(next){ renderSide(); if(state.currentId===next.m.meta.id) drawTab(); queueJob(next); }
}
async function runJob(job){
  const m=job.m, M=m.meta;
  if(state.rec && (job.onlySpk || !useGemini(job.m))){ state.txWait=M.id; renderSide(); toast('Transcription on this laptop starts when the recording ends, so it doesn\'t slow the recording.'); while(state.rec || state.prep) await new Promise(r=>setTimeout(r,2000)); state.txWait=null; }
  let { model, lang, task } = job;
  model = model || LS.get('mr_model', MODELS[1].id);
  lang = (lang===undefined) ? LS.get('mr_lang','english') : lang;
  task = task || LS.get('mr_task','transcribe');
  if(lang==='english') task='transcribe';
  if(task==='translate' && model.includes('turbo')) model='onnx-community/whisper-small';
  state.txErr = state.txErr||{}; delete state.txErr[M.id];
  const tx = state.tx = { id:M.id, frac:0, phase: job.onlySpk?'spk':'tx', msg:'Reading the audio…', cancel:false };
  renderSide();
  if(state.currentId===M.id){ state.tab='transcript'; drawTab(); }
  let ok=false;
  try{
    const gem = !job.onlySpk && useGemini(job.m);
    if(gem) await transcribeGemini(m, task, tx);
    else if(!job.onlySpk){ await transcribeInto(m, model, lang, task, tx); }
    if(M.transcript && M.transcript.length){
      if(gem){ if(M.files.mic && M.files.sys){ tx.phase='spk'; tx.frac=0; tx.msg='Working out which voice is yours…'; updateTxUI(); renderSide(); await findYou(m, tx); } }
      else if(M.files.mic && M.files.sys){ tx.phase='spk'; tx.frac=0; tx.msg='Working out which lines are yours…'; updateTxUI(); renderSide(); await labelYouThem(m, tx); }
      if(job.spk && !gem){ tx.phase='spk'; tx.frac=0; renderSide(); await identifySpeakers(m, job.k||0, tx); }
      await saveMeta(m);
    }
    ok=true;
  }catch(e){
    if(tx.cancel) e=new Error('cancelled');
    if(e.message!=='cancelled') logErr('transcribe', e.message);
    if(e.message!=='cancelled') state.txErr[M.id]=(tx.phase==='spk'?'Speaker identification stopped: ':'Transcription stopped: ')+e.message;
    if(e.message==='cancelled') toast('Stopped'); else toast((tx.phase==='spk'?'Speaker identification stopped: ':'Transcription stopped: ')+e.message, true);
    try{ if(!m.gone && M.transcript && M.transcript.length) await saveMeta(m); }catch(_){}
  }
  state.tx=null;
  if(ok) toast(M.transcript && M.transcript.length ? (hasSpeakers(M)?'Transcript and speakers ready':'Transcript ready') : 'No speech was found in this recording');
  renderSide();
  if(!m.gone && state.currentId===M.id && state.view==='meeting') openMeeting(M.id);
  if(ok && M.transcript && M.transcript.length && !job.onlySpk && M.files.mic && M.files.sys && LS.get('mr_drop_voice','1')==='1') dropVoiceTracks(m).catch(e=>logErr('voice files', e.message));
  if(ok && /^gemini:/.test(M.transcriptModel||'') && M.transcript && M.transcript.length && !job.onlySpk && hasGemKey(m)) geminiNotes(m);
}
function useGeminiPref(){ return !!PRO.active && LS.get('mr_engine','gemini')==='gemini'; }
function useGemini(m){ return !!(DeskFS && ((m && hubM(m)) || (useGeminiPref() && LS.get('mr_gem_key','')))); }
async function transcribeGemini(m, task, tx){
  const M=m.meta; let name=M.files.audio||M.files.video; if(!name) throw new Error('no audio file found');
  state.gemTx=tx;
  // an imported video has no separate sound file: take the sound out first (about 8 times cheaper than sending the video)
  if(!M.files.audio && M.files.video && window.desk && desk.mediaAudio && m.dir.path){
    try{ const a=await desk.mediaAudio({ dir:m.dir.path, video:M.files.video }); M.files.audio=a.name; M.sizes=M.sizes||{}; M.sizes.audio=a.size; await saveMeta(m); name=a.name; }
    catch(e){ logErr('audio-only', e.message);
      const go = await askBox('Send the full video to Gemini?', `<p class="small">The sound could not be taken out of “${esc(M.title||'this meeting')}”, so only the whole video can be sent. That uses about <b>8 times more</b> Gemini credits than sending the sound only.</p><p class="small muted">${esc(e.message)}</p>`, ['Send the full video', 'Skip this one']);
      if(go!==0){ state.gemTx=null; throw new Error('Skipped: the sound could not be taken out, and you chose not to send the full video.'); } }
  }
  const fh=await m.dir.getFileHandle(name);
  const r=await desk.geminiTranscribe({ job:M.id, file:fh.path, key:gemKeyFor(m), model:LS.get('mr_gem_model','')||undefined, durationMs:M.durationMs, translate:task==='translate' });
  state.gemTx=null;
  if(tx.cancel) throw new Error('cancelled');
  const ids={}, names={}; let n=0;
  const segs=r.items.map((it,i)=>{ const key=it.spk.toLowerCase()||'speaker'; if(!ids[key]){ ids[key]='S'+(++n); if(!/^speaker\s*\d+$/i.test(it.spk) && it.spk) names[ids[key]]=it.spk; }
    const nx=r.items[i+1]; return { start:+it.start.toFixed(2), end:nx?+Math.max(it.start, nx.start).toFixed(2):+Math.max(it.start, (M.durationMs||0)/1000).toFixed(2), text:it.text, spk:ids[key] }; });
  M.transcript=segs; M.transcriptModel='gemini:'+r.model; M.transcriptTask=task;
  M.speakers=names; M.spkInfo={engine:'gemini'};
}
/* with separate mic and computer-sound files: the Gemini speaker heard mostly on your mic is you */
async function findYou(m, tx){
  const M=m.meta; const orig=M.transcript.map(t=>t.spk), names=Object.assign({}, M.speakers||{});
  await labelYouThem(m, tx);
  const votes={}; M.transcript.forEach((t,i)=>{ const v=votes[orig[i]]=votes[orig[i]]||{you:0,all:0}; v.all++; if(t.spk==='You') v.you++; });
  let best=null; for(const [k,v] of Object.entries(votes)) if(v.all>=2 && v.you/v.all>0.6 && (!best || v.you>votes[best].you)) best=k;
  M.transcript.forEach((t,i)=>{ t.spk = orig[i]===best ? 'You' : orig[i]; });
  delete names[best]; M.speakers=Object.assign(names, best?{You:'You'}:{}); M.spkInfo={engine:'gemini', channels:true};
}
/* Whisper sometimes gets stuck repeating a word or phrase ("done done done…"): keep one copy, and drop repeated lines */
function unloop(t){
  let w=t.split(/\s+/).filter(Boolean); const k=x=>x.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  for(let n=1;n<=8;n++){ const o=[]; for(let i=0;i<w.length;){ const g=w.slice(i,i+n).map(k).join(' '); let r=1;
      while(i+(r+1)*n<=w.length && w.slice(i+r*n,i+(r+1)*n).map(k).join(' ')===g) r++;
      if(r>=3 && g.trim()){ o.push(...w.slice(i,i+n)); i+=r*n; } else { o.push(w[i]); i++; } } w=o; }
  return w.join(' ');
}
function cleanLoops(segs){
  const out=[]; const k=x=>x.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  for(const s of segs){ const text=unloop(s.text); if(!text || JUNK.test(text)) continue; const last=out[out.length-1];
    if(last && k(last.text)===k(text) && s.start-last.start<30) continue; out.push(Object.assign({}, s, {text})); }
  return out;
}
async function transcribeInto(m, model, lang, task, tx){
  const M=m.meta;
  const src = (await readFile(m,'audio')) || (await readFile(m,'video'));
  if(!src) throw new Error('no audio file found');
  const pieces = await audioPieces(src, M.durationMs);
  tx.msg='Loading the speech model…'; updateTxUI();
  const w = await getWorker(model, (msg,f)=>{ tx.msg=msg; tx.frac=f*0.15; updateTxUI(); });
  const SR=16000, CH=30*SR;
  const totalSamples = Math.max(1, (M.durationMs/1000)*SR);
  const segs=[]; const t0=performance.now(); let spoken=0, base=0;
  let buf = new Float32Array(0);
  for(let pi=0; pi<pieces.length; pi++){
    if(tx.cancel) throw new Error('cancelled');
    if(pieces.length>1){ tx.msg=`Preparing part ${pi+1} of ${pieces.length}…`; updateTxUI(); }
    let pcm;
    try{ pcm = await decodeTo16k(pieces[pi]); }
    catch(e){ if(pieces.length===1 && M.durationMs>20*60*1000) throw new Error('this recording is too long for Chrome to read in one go, and it could not be split. Tell Claude: "long recording won\'t decode".'); throw e; }
    const nb = new Float32Array(buf.length+pcm.length); nb.set(buf); nb.set(pcm, buf.length); buf=nb; pcm=null;
    const last = pi===pieces.length-1;
    while(buf.length>=CH || (last && buf.length>0)){
      if(tx.cancel) throw new Error('cancelled');
      const len=Math.min(CH, buf.length); const part=buf.slice(0,len); const start=base;
      buf = buf.slice(len); base += len;
      if(len < SR*0.8 || rms(part) < 0.003) continue;
      const r = await runChunk(state.engine, part, lang||null, task);
      const off = start/SR;
      if(r.chunks && r.chunks.length){ for(const c of r.chunks){ const txt=(c.text||'').trim(); if(!txt || JUNK.test(txt)) continue; const ts=c.timestamp||[]; const st=ts[0]!=null?ts[0]:0; segs.push({start:+(off+st).toFixed(2), end: ts[1]!=null ? +(off+ts[1]).toFixed(2) : null, text:txt}); } }
      else if(r.text && !JUNK.test(r.text)) segs.push({start:off, end:off+len/SR, text:r.text.trim()});
      spoken++;
      const per=(performance.now()-t0)/Math.max(1,base/SR), left=Math.round(per*Math.max(0,totalSamples-base)/SR/1000);
      tx.frac = 0.15 + 0.85*Math.min(1, base/totalSamples);
      tx.msg = `Transcribing ${fmt(base/SR*1000)} of ${fmt(M.durationMs)}${spoken>1?` · about ${left>90?Math.round(left/60)+' min':left+' s'} left`:''} · ${state.workerDevice==='webgpu'?'using your GPU':'using your CPU'}`;
      updateTxUI();
      if(spoken % 20 === 0){ M.transcript = segs.slice(); saveMeta(m).catch(()=>{}); }
    }
  }
  M.transcript = mergeSegs(cleanLoops(segs)); M.transcriptModel = model; M.transcriptTask = task;
  // a fresh transcript means earlier speaker labels no longer line up
  delete M.spkInfo;
}

/* ---------- SPEAKERS ---------- */
/* 1) You vs others: new recordings keep your microphone and the computer sound as separate files, so each line can be
      labelled by which of the two was louder at that moment (each track is first scaled to its own typical level).
   2) Voice matching: a speaker-recognition model turns a few seconds of each line into a "voiceprint"; lines whose
      voiceprints are close are grouped as one speaker. Good when voices differ and people don't talk over each other. */
async function envelope(blob, durationMs, tx, label){
  const pieces = await audioPieces(blob, durationMs); const FR=1600; const env=[]; let carry=new Float32Array(0);
  for(let i=0;i<pieces.length;i++){
    if(tx.cancel) throw new Error('cancelled');
    tx.msg = label+(pieces.length>1?` (part ${i+1} of ${pieces.length})`:''); updateTxUI();
    const pcm = await decodeTo16k(pieces[i]);
    const all = new Float32Array(carry.length+pcm.length); all.set(carry); all.set(pcm, carry.length);
    const n = Math.floor(all.length/FR);
    for(let j=0;j<n;j++){ let s=0; for(let q=j*FR;q<(j+1)*FR;q+=2) s+=all[q]*all[q]; env.push(Math.sqrt(s/(FR/2))); }
    carry = all.slice(n*FR);
  }
  return Float32Array.from(env);   // one value per 0.1 s
}
function normEnv(env){ const v=Array.from(env).filter(x=>x>0.004).sort((a,b)=>a-b); const ref=v.length?v[Math.floor(v.length*0.8)]:1; return env.map(x=>x/(ref||1)); }
async function labelYouThem(m, tx){
  const M=m.meta;
  const mic = normEnv(await envelope(await readFile(m,'mic'), M.durationMs, tx, 'Measuring your microphone…')); tx.frac=0.4; updateTxUI();
  const sys = normEnv(await envelope(await readFile(m,'sys'), M.durationMs, tx, 'Measuring the computer sound…')); tx.frac=0.8; updateTxUI();
  const avg = (e,a,b) => { let s=0,n=0; for(let i=a;i<b && i<e.length;i++){ s+=e[i]; n++; } return n?s/n:0; };
  for(const t of M.transcript){ const a=Math.floor(t.start*10), b=Math.max(a+1, Math.ceil((t.end||t.start+3)*10)); t.spk = avg(mic,a,b) > avg(sys,a,b) ? 'You' : 'Them'; }
  M.speakers = Object.assign({You:'You', Them:'Others'}, M.speakers||{});
  M.spkInfo = Object.assign({}, M.spkInfo||{}, {channels:true});
}
async function identifySpeakers(m, k, tx){
  const M=m.meta, T=M.transcript;
  const channels = !!(M.spkInfo && M.spkInfo.channels);
  const useSys = channels && M.files.sys;
  // which lines to match: with separate tracks only the "others" lines; otherwise all of them
  const idx = T.map((t,i)=>i).filter(i=> !channels || T[i].spk!=='You');
  if(!idx.length) return;
  tx.msg='Loading the speaker-recognition model…'; updateTxUI();
  const w = await getSpeakerEngine((msg,f)=>{ tx.msg=msg; tx.frac=f*0.1; updateTxUI(); });
  const src = useSys ? await readFile(m,'sys') : ((await readFile(m,'audio')) || (await readFile(m,'video')));
  const targets = idx.map(i=>({i, start:T[i].start, end:T[i].end||T[i].start+4})).sort((a,b)=>a.start-b.start);
  const SR=16000, pieces=await audioPieces(src, M.durationMs); const embs=new Map();
  let buf=new Float32Array(0), base=0, ti=0;
  for(let pi=0; pi<pieces.length; pi++){
    if(tx.cancel) throw new Error('cancelled');
    const pcm=await decodeTo16k(pieces[pi]); const nb=new Float32Array(buf.length+pcm.length); nb.set(buf); nb.set(pcm,buf.length); buf=nb;
    const last=pi===pieces.length-1, bufEnd=base+buf.length;
    while(ti<targets.length){
      if(tx.cancel) throw new Error('cancelled');
      const t=targets[ti]; const s0=Math.floor(t.start*SR), e0=Math.min(Math.floor(t.end*SR), s0+8*SR);
      if(e0>bufEnd && !last) break;
      const a=Math.max(0,s0-base), b=Math.min(buf.length, e0-base);
      if(b-a >= SR*1.2){ const v=await runEmbed(w, buf.slice(a,b)); let n=0; for(const x of v) n+=x*x; n=Math.sqrt(n)||1; embs.set(t.i, Float32Array.from(v, x=>x/n)); }
      ti++; tx.frac=0.1+0.85*ti/targets.length; tx.msg=`Identifying speakers: ${ti} of ${targets.length} lines`; updateTxUI();
    }
    const keep = ti<targets.length ? Math.max(0, Math.min(buf.length, Math.floor(targets[ti].start*SR)-base)) : buf.length;
    buf=buf.slice(keep); base+=keep;
  }
  const ids=[...embs.keys()]; if(!ids.length) return;
  const vecs=ids.map(i=>embs.get(i)), wts=ids.map(i=>Math.max(1,(T[i].end||T[i].start+3)-T[i].start));
  const lab = clusterVoices(vecs, wts, k);
  // name clusters S1, S2… in order of first appearance
  const order=[]; ids.slice().sort((a,b)=>T[a].start-T[b].start).forEach(i=>{ const c=lab[ids.indexOf(i)]; if(!order.includes(c)) order.push(c); });
  ids.forEach((i,j)=>{ T[i].spk='S'+(order.indexOf(lab[j])+1); });
  // short lines with no voiceprint take the speaker of the nearest line before them
  let prev=null; for(const i of idx){ if(embs.has(i)) prev=T[i].spk; else T[i].spk = prev || (channels?'Them':'S1'); }
  const sp = Object.assign({}, M.speakers||{});
  order.forEach((c,j)=>{ const key='S'+(j+1); if(!sp[key]) sp[key]='Speaker '+(j+1); });
  M.speakers = sp;
  M.spkInfo = Object.assign({}, M.spkInfo||{}, {voices:order.length, k:k||0, at:Date.now()});
}
function clusterVoices(vecs, wts, k){
  const dot=(a,b)=>{ let s=0; for(let i=0;i<a.length;i++) s+=a[i]*b[i]; return s; };
  const normv=v=>{ let n=0; for(const x of v) n+=x*x; n=Math.sqrt(n)||1; return v.map(x=>x/n); };
  const N=vecs.length, D=vecs[0].length;
  if(k && k>=1){ // fixed number of speakers: k-means on the unit sphere, best of a few starts
    k=Math.min(k,N); let best=null;
    for(let rep=0; rep<4; rep++){
      const cents=[vecs[Math.floor((rep*0.37%1)*N)]];
      while(cents.length<k){ let bi=0, bd=-1; for(let i=0;i<N;i++){ const d=1-Math.max(...cents.map(c=>dot(c,vecs[i]))); if(d>bd){ bd=d; bi=i; } } cents.push(vecs[bi]); }
      let lab=new Array(N).fill(0);
      for(let it=0; it<20; it++){
        lab=vecs.map(v=>{ let bj=0,bs=-2; cents.forEach((c,j)=>{ const s=dot(c,v); if(s>bs){ bs=s; bj=j; } }); return bj; });
        for(let j=0;j<k;j++){ const c=new Float32Array(D); let any=false; vecs.forEach((v,i)=>{ if(lab[i]===j){ any=true; for(let d=0;d<D;d++) c[d]+=v[d]*wts[i]; } }); if(any) cents[j]=normv(c); }
      }
      const score=vecs.reduce((a,v,i)=>a+dot(cents[lab[i]],v)*wts[i],0);
      if(!best || score>best.score) best={score, lab};
    }
    return best.lab;
  }
  // automatic: group very similar lines first, then merge groups while they are alike enough
  const groups=[];
  vecs.forEach((v,i)=>{ let bj=-1,bs=0.86; groups.forEach((g,j)=>{ const s=dot(g.c,v); if(s>bs){ bs=s; bj=j; } });
    if(bj<0) groups.push({sum:Float32Array.from(v,x=>x*wts[i]), c:v, w:wts[i], mem:[i]}); else { const g=groups[bj]; for(let d=0;d<D;d++) g.sum[d]+=v[d]*wts[i]; g.w+=wts[i]; g.c=normv(g.sum); g.mem.push(i); } });
  const THR=0.74;
  while(groups.length>1){
    let ba=-1,bb=-1,bs=-2;
    for(let a=0;a<groups.length;a++) for(let b=a+1;b<groups.length;b++){ const s=dot(groups[a].c,groups[b].c); if(s>bs){ bs=s; ba=a; bb=b; } }
    if(bs<THR) break;
    const A=groups[ba], B=groups[bb]; for(let d=0;d<D;d++) A.sum[d]+=B.sum[d]; A.w+=B.w; A.c=normv(A.sum); A.mem=A.mem.concat(B.mem); groups.splice(bb,1);
  }
  // fold tiny groups (under 3% of speaking time) into the closest real one
  const total=groups.reduce((a,g)=>a+g.w,0);
  const big=groups.filter(g=>g.w>=total*0.03); const keep = big.length?big:groups;
  const lab=new Array(N).fill(0);
  groups.forEach(g=>{ let tgt=keep.indexOf(g); if(tgt<0){ let bs2=-2; keep.forEach((h,j)=>{ const s=dot(h.c,g.c); if(s>bs2){ bs2=s; tgt=j; } }); } g.mem.forEach(i=>lab[i]=tgt); });
  return lab;
}
{{merge}}

/* ---------- EXPORT ---------- */
/* "This is me": make speaker k the recorder ("You"); the previous "You" becomes a normal speaker */
async function setMe(m, k){
  const M=m.meta; if(k==='You') return;
  const used=new Set(M.transcript.map(t=>t.spk)); let n=1; while(used.has('S'+n)) n++; const fresh='S'+n;
  const had=used.has('You'), sp=Object.assign({},M.speakers||{});
  M.transcript.forEach(t=>{ if(t.spk==='You') t.spk=fresh; else if(t.spk===k) t.spk='You'; });
  if(had){ sp[fresh]=sp.You||'Speaker '+n; } delete sp.You; if(sp[k]){ sp.You=sp[k]; delete sp[k]; } M.speakers=sp;
  M.ourSide=(M.ourSide||[]).filter(x=>x!==k).map(x=>x==='You'?fresh:x);
  if(M.notesJson) M.notesStale=true;
  await saveMeta(m); toast('Updated. Rewrite the notes so promises and facts use the right person.'); drawTab();
}
function spkName(M, k){ if(!k) return ''; const n=(M.speakers||{})[k]; return n || (k==='You'?'You':k==='Them'?'Others':k.replace(/^S(\d+)$/,'Speaker $1')); }
function hasSpeakers(M){ return (M.transcript||[]).some(t=>t.spk); }
function turns(M){ // consecutive lines by the same speaker become one turn
  const out=[];
  (M.transcript||[]).forEach((t,i)=>{ const last=out[out.length-1]; if(last && t.spk && last.spk===t.spk && t.start-last.endAt<20){ last.text+=' '+t.text; last.idx.push(i); last.endAt=t.end||t.start; } else out.push({spk:t.spk||'', start:t.start, endAt:t.end||t.start, text:t.text, idx:[i]}); });
  return out;
}
function transcriptText(m){ const M=m.meta; if(!hasSpeakers(M)) return (M.transcript||[]).map(t=>`[${fmt(t.start*1000)}] ${t.text}`).join('\n');
  return turns(M).map(t=>`[${fmt(t.start*1000)}] ${spkName(M,t.spk)}: ${t.text}`).join('\n'); }
function transcriptFile(m){
  const M=m.meta; const spks=[...new Set((M.transcript||[]).map(t=>t.spk).filter(Boolean))].map(k=>spkName(M,k)+(k==='You'?' (me)':''));
  return [`# ${M.title}`, `Date: ${niceDate(M.createdAt)}`, `Duration: ${fmt(M.durationMs||0)}`, spks.length?`Speakers: ${spks.join(', ')}`:'Speakers: not identified', `Recorder-ID: ${M.id}`, '---', transcriptText(m)].join('\n');
}
function notesText(m){ return (m.meta.notes||[]).slice().sort((a,b)=>a.t-b.t).map(n=>`- [${fmt(n.t)}] ${n.kind!=='Note'?n.kind+': ':''}${n.text}`).join('\n'); }
function exportMarkdown(m, forNotesApp, forFile){
  const M=m.meta;
  const parts=[`# ${M.title}`, `Date: ${niceDate(M.createdAt)}  \nDuration: ${fmt(M.durationMs||0)}`];
  if(M.summary && !forNotesApp) parts.push(M.summary);
  if(M.notes && M.notes.length) parts.push('## My notes during the meeting\n'+notesText(m));
  if(forFile){ if(M.transcript && M.transcript.length) parts.push('_Full transcript: transcript.txt in this folder._'); return parts.join('\n\n'); }
  if(M.transcript && M.transcript.length) parts.push('## Transcript\n'+transcriptText(m));
  else if(M.live && M.live.length) parts.push('## Rough live captions (my mic only)\n'+M.live.map(l=>`[${fmt(l.t)}] ${l.text}`).join('\n'));
  return parts.join('\n\n');
}

/* ---------- SUMMARY via Anthropic API (optional) ---------- */
{{prompt}}

{{md}}

/* ---------- settings ---------- */
function openSettings(){
  $('#defModel').innerHTML = MODELS.map(x=>`<option value="${x.id}">${esc(x.label)}</option>`).join('');
  $('#defModel').value = LS.get('mr_model', MODELS[1].id);
  const dn=$('#driveName'); if(dn) dn.textContent = Drive.root ? Drive.root.name : 'not connected';
  if(DeskFS){ drawPlaces(); $('#txEngine').value=LS.get('mr_engine','gemini'); $('#gemKey').value=LS.get('mr_gem_key',''); $('#gemModel').value=LS.get('mr_gem_model',''); $('#gemMsg').textContent=''; $('#autoAll').value=LS.get('mr_after','ask'); $('#dropVoice').checked=LS.get('mr_drop_voice','1')==='1'; $('#vidKeep').value=LS.get('mr_vid_days','0'); }
  hubSettingsDraw(); proSettingsDraw();
  if(DeskFS){ $('#recSetBox').hidden=false; $('#keysSec').hidden=false; recSettingsDraw(); }
  fmtDraw(); googleSettings(); if(DeskFS) extSettings();
  $('#settings').showModal();
}
$('#btnSettings').onclick = openSettings;
$('#setCancel').onclick = () => $('#settings').close();
$('#setSave').onclick = () => {
  if(DeskFS){ LS.set('mr_engine',$('#txEngine').value); LS.set('mr_gem_key',$('#gemKey').value.trim()); LS.set('mr_gem_model',$('#gemModel').value.trim()); }
  if(DeskFS){ LS.set('mr_after',$('#autoAll').value); LS.set('mr_drop_voice',$('#dropVoice').checked?'1':'0'); const vd=$('#vidKeep').value, was=LS.get('mr_vid_days','0'); LS.set('mr_vid_days',vd); if(vd!=='0' && vd!==was) setTimeout(()=>cleanVideos(true),300); }
  LS.set('mr_model', $('#defModel').value);
  if(DeskFS) recSettingsSave();
  $('#settings').close(); toast('Settings saved');
  if(state.view==='meeting') drawActions();
};
$('#setDrive').onclick = async () => { if(state.rec){ toast('Stop the recording first'); return; } try{ await Drive.pick(); $('#settings').close(); state.folder=''; await afterConnect(); }catch(e){ if(e.name!=='AbortError') toast(folderError(e), true); } };

/* ---------- boot ---------- */
$('#btnNew').onclick = async () => { if(state.rec){ renderRecording(); return; } if(state.prep){ return; } if(!Drive.root) return renderConnect();
  let perm; try{ perm = await withTimeout(Drive.permission(false), 10000, 'Checking folder access'); }catch(e){ return renderDriveStuck(e.message); }
  if(perm!=='granted') return renderConnect(perm);   // never show the recording screen without permission to save
  if(!state.scanned) return afterConnect(); renderNew(); };
$('#search').oninput = e => { state.query=e.target.value; renderSide(); };
(async function boot(){
  try{ await IDB.open(); }catch(e){ toast('Browser storage is unavailable; recordings cannot be protected against crashes.', true); }
  await Drive.load();
  try{ await proInit(); }catch(e){ logErr('licence', e.message); }
  await loadKeys(); applyFormats(); if(DeskFS){ detectStart(); extInit(); }
  try{ state.legacy = await IDB.legacyAll() || []; }catch(e){ state.legacy=[]; }
  await loadPending();
  if(state.pending.length){ $('#main').innerHTML = `<div class="wrap"><p class="muted">Opening your recordings…</p>${pendingCard()}</div>`; bindPending(); }
  let perm;
  try{ perm = await withTimeout(Drive.permission(false), 10000, 'Checking folder access'); }
  catch(e){
    // Chrome hangs on the saved folder link itself: forget it, so choosing the folder again starts fresh
    try{ await IDB.del('root'); }catch(_){} Drive.root=null;
    renderConnect('none');
    $('#connMsg').innerHTML = '<b>Chrome stopped responding to the saved folder link, so it has been reset.</b> Choose your folder again below; your recordings in Drive are untouched.';
    return;
  }
  if(perm==='granted') await afterConnect();
  else renderConnect(perm);
})();
