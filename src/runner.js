// Starts a multiplayer game's server when somebody opens it, stops it when it sits idle.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { oops } from './store.js';
const wait = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const answers = port => new Promise(r => { const s = net.connect(port, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });

export class Runner {
  constructor(store, { idleMs = 5 * 60e3, bootMs = 15e3, memory = 512 } = {}) {
    Object.assign(this, { store, idleMs, bootMs, memory }); this.live = new Map(); this.logs = new Map();
    this.timer = setInterval(() => this.sweep(), Math.min(10e3, idleMs)); this.timer.unref();
  }
  log(id, text) { const l = this.logs.get(id) || []; for (const s of String(text).split('\n')) if (s.trim()) l.push(s.slice(0, 500)); this.logs.set(id, l.slice(-200)); }
  async launch(id, dir, start, save) {
    const port = await freePort();
    // Node's permission model keeps each game to its own folder: no reading other games, no starting programs.
    const args = ['--permission', `--allow-fs-read=${dir}`, `--allow-fs-read=${save}`, `--allow-fs-write=${save}`, `--max-old-space-size=${this.memory}`, path.join(dir, start)];
    const child = spawn(process.execPath, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, NODE_ENV: 'production', TZ: process.env.TZ || '', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: save, BASE_PATH: `/play/${id}/` } });
    const p = { id, child, port, sockets: new Set(), seen: Date.now(), exited: false, tail: [] };
    const hear = d => { this.log(id, d); p.tail.push(String(d)); if (p.tail.length > 40) p.tail.shift(); }; child.stdout.on('data', hear); child.stderr.on('data', hear);
    p.gone = new Promise(r => { const end = why => { if (p.exited) return; p.exited = true; this.log(id, `[stopped: ${why}]`); for (const s of p.sockets) s.destroy(); r(); }; child.on('exit', (c, s) => end(s || `exit code ${c}`)); child.on('error', e => end(e.message)); });
    for (const t = Date.now(); Date.now() - t < this.bootMs && !p.exited; await wait(60)) if (await answers(port)) return p;
    const quit = p.exited; await this.kill(p);
    throw oops(502, quit ? 'The game crashed while starting.' : `The game did not start listening on process.env.PORT within ${this.bootMs / 1000} seconds.`, { log: p.tail.join('').slice(-2500) });
  }
  // Everyone who opens a stopped game shares one start-up.
  open(id) {
    const cur = this.live.get(id); if (cur && !(cur.p?.exited)) return cur.ready;
    const v = this.store.type(id), e = {};
    e.ready = this.launch(id, this.store.files(id), v.start, this.store.saves(id)).then(p => { e.p = p; p.gone.then(() => { if (this.live.get(id) === e) this.live.delete(id); }); return p; }, err => { if (this.live.get(id) === e) this.live.delete(id); throw err; });
    this.live.set(id, e); return e.ready;
  }
  async trial(id, dir, start, save) { // does this upload actually run?
    const p = await this.launch(id, dir, start, save);
    try {
      const r = await fetch(`http://127.0.0.1:${p.port}/`, { signal: AbortSignal.timeout(5000) }), body = await r.text();
      if (!r.ok) throw oops(422, `The game started, but its front page answered ${r.status}.`, { log: p.tail.join('').slice(-2500) });
      if (!/<html|<!doctype|<body|<script/i.test(body)) throw oops(422, 'The game started, but its front page is not a web page.');
    } catch (e) { throw e.status ? e : oops(422, `The game started, but its front page did not load: ${e.message}`); }
    finally { await this.kill(p); }
  }
  async kill(p) { if (!p.exited) { p.child.kill('SIGTERM'); await Promise.race([p.gone, wait(3000)]); if (!p.exited) p.child.kill('SIGKILL'); } await p.gone; }
  async stop(id) { const e = this.live.get(id); if (!e) return; this.live.delete(id); try { await this.kill(await e.ready); } catch {} }
  sweep() { for (const [id, { p }] of this.live) if (p && !p.exited && !p.sockets.size && Date.now() - p.seen > this.idleMs) { this.log(id, '[idle, shutting down]'); this.stop(id); } }
  status(id) { const e = this.live.get(id); return { running: !!e?.p && !e.p.exited, online: e?.p ? e.p.sockets.size : 0 }; }
  async close() { clearInterval(this.timer); await Promise.all([...this.live.keys()].map(id => this.stop(id))); }
}
