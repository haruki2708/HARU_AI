// Runs one engine adapter without the window: node tests/engine_smoke.js <claude|codex|agy> <model> <effort> "<prompt>" [threadJsonToResume]
// Answers every permission prompt with its first "allow" option. Prints the events in short form.
const fs = require('node:fs');
const path = require('node:path');
const { ClaudeEngine } = require('../src/main/engines/claude');
const { CodexHub, CodexEngine } = require('../src/main/engines/codex');
const { AgyHub, AgyEngine } = require('../src/main/engines/agy');
const Reduce = require('../src/shared/reduce');
const [engineName, model, effort, prompt, resume] = process.argv.slice(2);
const cwd = 'D:/AI_DESK/probes/scratch'.split('/').join(String.fromCharCode(92));
const settings = { paths: { claude: 'C:/Users/ADMIN/.local/bin/claude.exe', codex: 'E:/npm-global/node_modules/@openai/codex/bin/codex.js', agy: 'C:/Users/ADMIN/AppData/Local/agy/bin/agy.exe' } };
const shared = { usage: {}, setModels: (e, l) => console.log('MODELS', e, l.length), setAccount: (e, a) => console.log('ACCOUNT', e, a ? 'set' : ''),
  setCommands: (e, l) => console.log('COMMANDS', e, l.length), setUsageData: (e, u) => console.log('USAGE', e, (u.rows || []).map((r) => r.label + ' ' + r.used + '%').join(', ')), refreshUsage: () => {} };
const thread = resume ? JSON.parse(fs.readFileSync(resume, 'utf8')) : { id: 't1', engine: engineName, model, effort, mode: 'ask', cwd, items: [] };
let eng;
const done = new Promise((resolve) => {
  const emit = (ev) => {
    const short = Object.assign({}, ev); for (const k of ['delta', 'text', 'output', 'detail', 'append']) if (typeof short[k] === 'string') short[k] = short[k].slice(0, 120);
    if (ev.t !== 'text' && ev.t !== 'thinking') console.log('EV', JSON.stringify(short));
    if (ev.t === 'session') thread.engineSession = ev.id;
    Reduce.apply(thread, ev);
    if (ev.t === 'permission') { const o = ev.options.find((x) => /allow/.test(x.kind)) || ev.options[0]; setTimeout(() => eng.answer(ev.reqId, o.id), 100); }
    if (ev.t === 'turn_done') resolve();
  };
  const hubs = { codex: new CodexHub(settings, shared), agy: new AgyHub(settings, shared) };
  eng = engineName === 'claude' ? new ClaudeEngine(thread, emit, settings, shared) : engineName === 'codex' ? new CodexEngine(thread, emit, settings, shared, hubs.codex) : new AgyEngine(thread, emit, settings, shared, hubs.agy);
  eng.hubs = hubs;
});
eng.send({ text: prompt, files: [] });
Promise.race([done, new Promise((r) => setTimeout(r, 150000))]).then(() => {
  fs.writeFileSync(path.join(__dirname, '..', 'probes', 'out', 'thread_' + engineName + '.json'), JSON.stringify(thread, null, 1));
  console.log('ITEMS', thread.items.map((i) => i.k + (i.k === 'text' ? ':' + JSON.stringify(i.text.slice(0, 80)) : i.k === 'tool' ? ':' + i.status + ':' + i.title.slice(0, 60) : '')).join(' | '));
  eng.dispose(); for (const h of Object.values(eng.hubs)) h.stop();
  setTimeout(() => process.exit(0), 500);
});
