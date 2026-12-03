// Child processes that speak newline-delimited JSON over stdio, and a JSON-RPC 2.0 peer on top.
// Prompts always travel over stdin as JSON; never on the command line and never through a shell.
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
// AIDESK_TRACE=<file>: append every line in and out (for debugging an engine).
const TRACE = process.env.AIDESK_TRACE || '';
function trace(dir, line) { if (TRACE) try { fs.appendFileSync(TRACE, dir + ' ' + line.slice(0, 4000) + String.fromCharCode(10)); } catch {} }

class JsonlProcess extends EventEmitter {
  constructor(exe, args, options) {
    super();
    this.exited = false;
    this.stderrTail = '';
    this.proc = spawn(exe, args, { cwd: options.cwd, env: options.env || process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        trace('<<', line);
        let msg;
        try { msg = JSON.parse(line); } catch { this.emit('raw', line); continue; }
        this.emit('message', msg);
      }
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d).slice(-4000); this.emit('stderr', d); });
    this.proc.on('error', (err) => { this.exited = true; this.emit('exit', -1, String(err && err.message || err)); });
    this.proc.on('exit', (code) => { this.exited = true; this.emit('exit', code, this.stderrTail); });
    this.proc.stdin.on('error', () => {});
  }
  write(obj) { if (this.exited) return; const line = JSON.stringify(obj); trace('>>', line); this.proc.stdin.write(line + String.fromCharCode(10)); }
  kill() { if (!this.exited) { try { this.proc.stdin.end(); } catch {} try { this.proc.kill(); } catch {} } }
}

class RpcPeer extends EventEmitter {
  // emits 'notification' (method, params) and 'request' (method, params, id); answer with respond()/fail().
  constructor(jsonl) {
    super();
    this.io = jsonl;
    this.nextId = 1;
    this.pending = new Map();
    jsonl.on('message', (m) => this._onMessage(m));
    jsonl.on('exit', (code, tail) => {
      for (const { reject } of this.pending.values()) reject(new Error('Tiến trình đã thoát (' + code + '). ' + (tail || '').slice(-600)));
      this.pending.clear();
      this.emit('exit', code, tail);
    });
  }
  _onMessage(m) {
    if (m.method && m.id !== undefined && m.id !== null) return this.emit('request', m.method, m.params || {}, m.id);
    if (m.method) return this.emit('notification', m.method, m.params || {});
    if (m.id !== undefined && this.pending.has(m.id)) {
      const { resolve, reject } = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) reject(Object.assign(new Error(m.error.message || 'Lỗi'), { data: m.error }));
      else resolve(m.result);
    }
  }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (this.io.exited) return reject(new Error('Tiến trình đã thoát'));
      this.pending.set(id, { resolve, reject });
      this.io.write({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) { this.io.write({ jsonrpc: '2.0', method, params }); }
  respond(id, result) { this.io.write({ jsonrpc: '2.0', id, result }); }
  fail(id, code, message) { this.io.write({ jsonrpc: '2.0', id, error: { code, message } }); }
}

module.exports = { JsonlProcess, RpcPeer };
