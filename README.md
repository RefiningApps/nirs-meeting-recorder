# NiRS Meeting Recorder (Free edition)

Record any meeting on your laptop: Zoom, Google Meet, Teams, WhatsApp calls, anything. No bot joins your call, and your recordings stay on your laptop.

**Made in India, for small and growing businesses:** client and sales calls, vendor meetings, internal meetings, interviews and training.

## What the Free edition does
- Records your screen or a window, your microphone and the meeting sound, for as long as you like.
- After each meeting, asks: Keep & transcribe, Keep only, or Discard.
- Transcripts on your laptop (Whisper). Nothing is uploaded.
- Notes in six formats (Auto, Client, Vendor, Internal, Interview, Training): key facts with units, GST and conditions, what was Agreed / Proposed / Still open, promises on both sides, and two WhatsApp drafts. Made with any AI you already use (copy, paste, done).
- **Send to AI:** one click copies a meeting with a ready instruction (minutes, follow-up email, WhatsApp message, task list) and opens ChatGPT, Claude, Gemini or Copilot.
- Import recordings from your phone or other apps, one at a time or a whole folder at once.
- Asks "Is the meeting over?" when nobody has spoken for a while, and has shortcuts you can change (Ctrl + Alt + R to start/stop by default).
- Windows, with a Mac beta.

## Pro
[NiRS Meeting Recorder Pro](https://github.com/RefiningApps/meeting-recorder-releases/releases/latest) adds Gemini transcripts (most accurate, good with Hindi–English, only the sound is sent), automatic notes, Ask about your meetings, Connect to Claude, cut & trim, and HD / Full HD video. 30-day free trial; a lifetime licence includes every future update; your recordings and notes are always yours, even after the trial.

## Download
See [Releases](../../releases/latest). The app isn't code-signed yet, so Windows may show "Windows protected your PC": click **More info → Run anyway**. On a Mac, right-click the app and choose **Open** the first time.

## Build it yourself
```
npm ci
python3 src/build.py
npm start
```
`src/` holds the app page (built into `app/index.html`), `electron/` the desktop shell.

## Licence
GPL-3.0. See [LICENSE](LICENSE). You may use, change and share this code; anything you distribute that is built from it must also be released under the GPL.
Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md). Privacy: see [PRIVACY.md](PRIVACY.md).

© Refining Skills Private Limited
