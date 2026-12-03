// Lists the outside-AI-Desk sessions of a folder and rebuilds the smallest Claude one (read only).
// node tests/sessions_smoke.js <folder>
const S = require('../src/main/sessions');
const cwd = process.argv[2];
const l = S.listClaude(cwd);
console.log('claude sessions in', cwd, l.length);
for (const x of l.slice(0, 5)) console.log('  ', new Date(x.updatedAt).toISOString().slice(0, 16), x.title.slice(0, 70));
const pick = l[l.length - 1];
if (pick) { const r = S.importClaude(cwd, pick.id); console.log('rebuilt', pick.id.slice(0, 8), 'items', r.items.length, 'model', r.model, r.items.slice(0, 5).map((i) => i.k + ':' + (i.text || i.title || '').slice(0, 40).replace(/\n/g, ' '))); }
