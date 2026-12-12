/* ---------- Send to AI: copy the meeting with a ready instruction and open the chosen AI (works with any plan) ---------- */
const AI_SITES = [
  { k: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { k: 'claude', name: 'Claude', url: 'https://claude.ai/new' },
  { k: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
  { k: 'copilot', name: 'Copilot', url: 'https://copilot.microsoft.com/' },
];
const AI_TASKS = [
  { k: 'mom', name: 'Minutes of meeting', p: 'Write clear minutes of meeting (MOM) from this meeting: attendees if known, key points, decisions agreed, open items, and action items with owner and date. Keep figures exactly as stated.' },
  { k: 'email', name: 'Follow-up email', p: 'Draft a short, polite follow-up email to the other side of this meeting: thank them, confirm what was agreed, list next steps with dates, and ask about anything still open. Do not add figures or promises that were not said.' },
  { k: 'whatsapp', name: 'WhatsApp message', p: 'Write a short WhatsApp message (5–8 lines) summarising this meeting and the next steps, in a friendly professional tone.' },
  { k: 'tasks', name: 'Task list', p: 'List every task and promise from this meeting as a checklist: who, what, by when (only if stated).' },
  { k: 'ask', name: 'Just the meeting (I will ask)', p: 'Here is a meeting from my recorder. Read it and wait for my question.' },
];
function sendToAI(m) {
  let d = $('#sendAIDlg'); if (d) d.remove();
  d = document.createElement('dialog'); d.id = 'sendAIDlg'; document.body.appendChild(d);
  const last = LS.get('mr_ai_site', 'chatgpt');
  d.innerHTML = `<div class="row sethead"><h2 style="flex:1;margin:0">Send to AI</h2><button class="btn small ghost" data-x>✕</button></div>
    <p class="small muted" style="margin:0 0 10px">The meeting and your instruction are copied. The AI opens in your browser: paste (Ctrl+V) and press Enter.</p>
    <label>What do you want?</label><select id="aiTask" style="width:100%">${AI_TASKS.map(t => `<option value="${t.k}">${esc(t.name)}</option>`).join('')}</select>
    <label>Which AI?</label><div class="row" style="gap:6px;flex-wrap:wrap">${AI_SITES.map(a => `<button class="btn small${a.k === last ? ' primary' : ''}" data-ai="${a.k}">${a.name}</button>`).join('')}</div>
    ${typeof claudeHint === 'function' ? claudeHint() : ''}`;
  d.querySelector('[data-x]').onclick = () => d.close();
  d.onclick = e => { if (e.target === d) d.close(); };
  d.querySelectorAll('[data-ai]').forEach(b => b.onclick = async () => {
    const site = AI_SITES.find(a => a.k === b.dataset.ai), task = AI_TASKS.find(t => t.k === $('#aiTask').value);
    let material = exportMarkdown(m, true); const MAX = 60000;
    if (material.length > MAX) material = material.slice(0, MAX) + '\n\n[The rest of the transcript was cut to fit. Ask me for more if needed.]';
    await copyText(task.p + '\n\n--- MEETING: ' + m.meta.title + ' ---\n' + material);
    LS.set('mr_ai_site', site.k); d.close();
    if (window.desk && desk.openExternal) desk.openExternal(site.url).catch(() => {}); else window.open(site.url, '_blank', 'noopener');
    toast('Copied. Paste it into ' + site.name + ' and press Enter.');
  });
  d.showModal();
}
