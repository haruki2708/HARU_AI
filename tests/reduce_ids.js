// Message ids for file rewind go only to messages that were marked when sent, in order, skipping local slash commands.
const R = require('../src/shared/reduce');
const assert = require('node:assert');
const t = { items: [] };
R.apply(t, { t: 'user', text: 'tin cũ không có mã' });
R.apply(t, { t: 'user', text: '!git status', shell: true });
R.apply(t, { t: 'user', text: '/context', awaitId: true });          // never echoed by Claude
R.apply(t, { t: 'user', text: 'sửa file a.txt', awaitId: true });
R.apply(t, { t: 'user', text: 'rồi sửa b.txt', awaitId: true });
R.apply(t, { t: 'user_id', uuid: 'U1', text: '[Lệnh tôi vừa tự chạy…]\n...\n\nsửa file a.txt' });
R.apply(t, { t: 'user_id', uuid: 'U2', text: 'rồi sửa b.txt' });
const u = t.items.filter((x) => x.k === 'user');
assert.strictEqual(u[0].uuid, undefined, 'old message must not get an id');
assert.strictEqual(u[1].uuid, undefined, 'shell message must not get an id');
assert.strictEqual(u[2].uuid, undefined, 'slash command not echoed must not get an id');
assert.strictEqual(u[3].uuid, 'U1'); assert.strictEqual(u[3].awaitId, undefined);
assert.strictEqual(u[4].uuid, 'U2');
console.log('ok: ids land only on the sent messages, in order');
