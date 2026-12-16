/* ---------- Free edition (open source): Pro parts are not included ---------- */
const PRO = { edition: 'free', active: false };
const PRO_URL = 'https://github.com/RefiningApps/meeting-recorder-releases/releases/latest';
async function proInit() {}
function proUpsell(what) {
  return `<p class="small muted" style="margin:0 0 8px">${esc(what)}: available in <a href="${PRO_URL}" target="_blank" rel="noopener">NiRS Meeting Recorder Pro</a> (15-day free trial).</p>`;
}
function proSettingsDraw() {
  const box = $('#licBox'); if (!box) return;
  box.innerHTML = `<p class="small">You're using the <b>Free edition</b> (open source, GPL-3.0). Recording, laptop transcripts, notes with any AI and Send to AI are free, with no limits.</p>
    <p class="small muted">Pro adds Gemini transcripts and automatic notes, Ask about your meetings, and Connect to Claude. <a href="${PRO_URL}" target="_blank" rel="noopener">Get Pro (15-day free trial)</a></p>`;
  ['#gemOnly', '#gemOnly2'].forEach(s => { const el = $(s); if (el) el.hidden = true; });
}
const HubC = { on: () => false };
function hubSettingsDraw() {}
async function hubPicker() {}
async function hubStart() {}
function hubStop() {}
async function hubAfterSave() {}
async function hubSendNotes() {}
async function hubRecovered() {}
async function hubCatchUp() {}
function gemWebCard() { return ''; }
function cutButton() { return ''; }
function coachCard() { return ''; }
function shareButton() { return ''; }
function bindShare() {}
function shareOffer() {}
function googleSettings() {}
function extSettings() {}
function extInit() {}
function bindCut() {}
function bindGemWeb() {}
