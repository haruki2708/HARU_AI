// Lists outside sessions for a folder through the Codex and Antigravity servers and rebuilds one Antigravity session
// (no model call). node tests/sessions_engines.js <folder>
const fs = require('node:fs'); const path = require('node:path');
const S = require('../src/main/sessions');
const Reduce = require('../src/shared/reduce');
const { CodexHub } = require('../src/main/engines/codex');
const { AgyHub, AgyEngine } = require('../src/main/engines/agy');
const cwd = process.argv[2];
const settings = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'AI Desk', 'settings.json'), 'utf8'));
const shared = { setModels() {}, setAccount() {}, setCommands() {}, setUsageData() {}, refreshUsage() {}, usage: {} };
(async () => {
  const cx = new CodexHub(settings, shared), ag = new AgyHub(settings, shared);
  try { const l = await S.listCodex(cx, cwd); console.log('codex', l.length, l.slice(0, 3).map((x) => x.title.slice(0, 50))); if (l[0]) { const r = await S.importCodex(cx, l[0].id); console.log('  codex rebuilt items', r.items.length, r.items.slice(0, 4).map((i) => i.k + ':' + (i.text || i.title || '').slice(0, 40).replace(/\n/g, ' '))); } } catch (e) { console.log('codex error', e.message); }
  try {
    const l = await S.listAgy(ag, cwd); console.log('agy', l.length, l.slice(0, 3).map((x) => x.title.slice(0, 50)));
    if (l[0]) {
      const t = { id: 'x', engine: 'agy', cwd, items: [], engineSession: l[0].id, model: '' };
      const e = new AgyEngine(t, (ev) => Reduce.apply(t, ev), settings, shared, ag);
      await e.loadHistory();
      console.log('  agy rebuilt items', t.items.length, 'model', t.model, t.items.slice(0, 6).map((i) => i.k + ':' + (i.text || i.title || '').slice(0, 40).replace(/\n/g, ' ')));
    }
  } catch (e) { console.log('agy error', e.message); }
  cx.stop && cx.stop(); ag.stop && ag.stop(); setTimeout(() => process.exit(0), 300);
})();
