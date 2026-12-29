import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { Store, oops } from './store.js';
import { Runner } from './runner.js';
import { readUpload } from './import.js';
import { json, page, sendFile, proxy, proxySocket, body } from './http.js';
import { Gate } from './gate.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)), WEB = path.join(HERE, '..', 'web'), QR = path.join(HERE, '..', 'node_modules', 'qrcode-generator');
const SESSION = 7 * 86400e3;

// Without a password there is no admin server at all, so nothing can be uploaded or changed.
export async function createShelf({ dataDir, password, publicUrl = '', adultPin, adultMinutes, ...opts }) {
  const store = new Store(dataDir); await store.load(); const runner = new Runner(store, opts), gate = new Gate(store, { pin: adultPin, minutes: adultMinutes }), sessions = new Map();
  const hash = password ? await secret(password) : null;
  const listed = g => { const v = store.type(g.id); return { id: g.id, title: g.title, description: g.description, players: g.players, controls: g.controls, keys: g.keys, phones: g.phones, join: g.join, cover: g.cover?.v || null, adult: !!g.adult, type: v.type, last: g.last, ...runner.status(g.id) }; };
  const guard = fn => async (req, res) => { try { await fn(req, res); } catch (e) { if (!e.status) console.error(e); if (res.headersSent) return res.destroy(); json(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the server.', log: e.log, code: e.code }); } };
  const target = url => { const m = /^\/play\/([a-z0-9-]+)(\/[^?]*)?(\?.*)?$/.exec(url); return m && store.games.has(m[1]) ? { id: m[1], rest: m[2], query: m[3] || '', prefix: `/play/${m[1]}` } : null; };
  const clean = p => { try { const s = decodeURIComponent(p); return s.includes('\0') ? null : s; } catch { return null; } };

  // ---------- the console everybody sees ----------
  const consoleServer = http.createServer(guard(async (req, res) => {
    const url = req.url.split('?')[0];
    if (url.startsWith('/play/')) {
      const t = target(req.url); if (!t) return page(res, 404, 'No such game', 'It may have been removed.');
      const q = new URLSearchParams(t.query), pass = q.get('pass');
      if (pass && store.get(t.id).adult) { gate.redeem(req, res, t.id, pass); q.delete('pass'); res.writeHead(302, { location: `${t.prefix}${t.rest || '/'}${q.size ? '?' + q : ''}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return res.end(); }
      if (!gate.allows(req, t.id)) return page(res, 403, 'This game is locked', 'Scan the code on the TV again, or unlock the grown-ups\' games on the shelf.', true);
      gate.touch(req, t.id);
      if (!t.rest) { res.writeHead(302, { location: `${t.prefix}/${t.query}` }); return res.end(); }
      if (t.rest === '/' && req.method === 'GET') store.played(t.id).catch(() => {});
      const v = store.type(t.id);
      if (v.type === 'html') { const f = clean(t.rest); return f === null ? page(res, 400, 'Bad address', '') : sendFile(req, res, store.files(t.id), f); }
      let p; try { p = await runner.open(t.id); } catch (e) { if (!e.status) throw e; return page(res, 502, 'This game would not start', e.message + ' The admin page has its log.'); }
      return proxy(req, res, p, t.rest + t.query, t.prefix);
    }
    if (url === '/api/games') return json(res, 200, { publicUrl, grownups: gate.state(req), games: [...store.games.values()].filter(g => !g.hidden && (!g.adult || gate.unlocked(req))).map(listed).sort((a, b) => (b.last || '').localeCompare(a.last || '') || a.title.localeCompare(b.title)) });
    if (['/api/unlock', '/api/lock', '/api/pass'].includes(url)) {
      if (req.method !== 'POST' || req.headers['x-shelf'] !== '1') throw oops(403, 'Blocked.');
      if (url === '/api/lock') { gate.lock(req); return json(res, 200, { ok: true }); }
      let b; try { b = JSON.parse(await body(req, 1024)); } catch (e) { throw e.status ? e : oops(400, 'Bad request.'); }
      if (url === '/api/pass') { store.get(String(b?.id)); return json(res, 200, { pass: gate.link(req, String(b.id)) }); }
      gate.unlock(req, res, b?.pin ?? ''); return json(res, 200, { ok: true });
    }
    if (url === '/healthz') return json(res, 200, { ok: true });
    const c = /^\/covers\/([a-z0-9-]+)$/.exec(url); if (c && store.games.get(c[1])?.cover && gate.allows(req, c[1])) return sendFile(req, res, store.at(c[1]), 'cover', store.get(c[1]).cover.type);
    if (url === '/qrcode.js') return sendFile(req, res, QR, 'qrcode.js');
    return sendFile(req, res, path.join(WEB, 'console'), clean(url) ?? '/nope');
  }));
  consoleServer.on('upgrade', async (req, sock, head) => {
    sock.on('error', () => {}); const t = target(req.url);
    if (!t || store.type(t.id).type !== 'server') return sock.end('HTTP/1.1 404 Not Found\r\n\r\n');
    if (!gate.allows(req, t.id)) return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    try { const p = await runner.open(t.id); if (sock.destroyed) return; gate.hold(req, t.id, sock); proxySocket(req, sock, head, p, (t.rest || '/') + t.query, t.prefix); } catch { sock.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); }
  });

  // ---------- admin ----------
  let fails = [];
  const session = req => { const m = /(?:^|;\s*)shelf_admin=([a-f0-9]{64})/.exec(req.headers.cookie || ''), t = m && sessions.get(m[1]); if (t && t > Date.now()) return m[1]; if (m) sessions.delete(m[1]); return null; };
  const busy = new Set(); // one change at a time per game
  const locked = async (id, fn) => { if (busy.has(id)) throw oops(409, 'Another change to this game is still running.'); busy.add(id); try { return await fn(); } finally { busy.delete(id); } };
  const full = g => ({ ...listed(g), hidden: g.hidden, plays: g.plays, current: g.current, versions: g.versions });

  const adminServer = !hash ? null : http.createServer(guard(async (req, res) => {
    res.setHeader('x-frame-options', 'DENY'); res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'"); res.setHeader('referrer-policy', 'no-referrer');
    const u = new URL(req.url, 'http://x'), url = u.pathname, M = req.method;
    if (!url.startsWith('/api/')) { const c = /^\/covers\/([a-z0-9-]+)$/.exec(url); if (c && session(req) && store.games.get(c[1])?.cover) return sendFile(req, res, store.at(c[1]), 'cover', store.get(c[1]).cover.type); return sendFile(req, res, path.join(WEB, 'admin'), clean(url) ?? '/nope'); }
    // Browsers will not let another site (or a game on the console's address) send this header.
    if (M !== 'GET' && req.headers['x-shelf'] !== '1') throw oops(403, 'Blocked: this did not come from the admin page.');
    const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '', cookie = (v, age) => res.setHeader('set-cookie', `shelf_admin=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`);
    if (url === '/api/login' && M === 'POST') {
      fails = fails.filter(t => t > Date.now() - 60e3); if (fails.length >= 8) throw oops(429, 'Too many wrong passwords. Wait a minute.');
      let pw = ''; try { pw = String(JSON.parse(await body(req, 4096)).password || ''); } catch (e) { if (e.status) throw e; }
      if (!await matches(pw, hash)) { fails.push(Date.now()); throw oops(401, 'Wrong password.'); }
      const t = crypto.randomBytes(32).toString('hex'); sessions.set(t, Date.now() + SESSION); cookie(t, SESSION / 1000); return json(res, 200, { ok: true });
    }
    const me = session(req); if (!me) throw oops(401, 'Log in first.');
    if (url === '/api/logout' && M === 'POST') { sessions.delete(me); cookie('', 0); return json(res, 200, { ok: true }); }
    if (url === '/api/games' && M === 'GET') return json(res, 200, { publicUrl, pin: !!gate.pin, games: [...store.games.values()].map(full).sort((a, b) => a.title.localeCompare(b.title)) });
    if (url === '/api/prompt' && M === 'GET') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(await fs.readFile(path.join(HERE, '..', 'PROMPT.md'), 'utf8')); }
    if (url === '/api/import' && M === 'POST') {
      const up = readUpload(u.searchParams.get('name') || '', await body(req, 200 * 1048576)); if (u.searchParams.get('adult')) up.meta.adult = true; const into = u.searchParams.get('into'), id = into || up.id;
      if (into) store.get(into); else if (store.games.has(id)) throw oops(409, `"${store.get(id).title}" is already on the shelf.`, { code: 'EXISTS:' + id });
      return await locked(id, async () => {
        const s = await store.stage(id, up.files), tmp = store.files(id, `${s.n}-trial`);
        try { if (up.info.type === 'server') { await fs.mkdir(tmp, { recursive: true }); await runner.trial(id, s.dir, up.info.start, tmp); } } catch (e) { await store.unstage(id, s.n); throw e; } finally { await fs.rm(tmp, { recursive: true, force: true }); }
        await runner.stop(id); const g = await store.activate(id, s.n, { size: s.size, ...up.info }, up.meta);
        const art = ['cover.png', 'cover.jpg', 'cover.webp'].find(f => up.files.has(f)); if (art) await store.cover(id, Buffer.from(up.files.get(art))).catch(e => up.notes.push(`${art}: ${e.message}`));
        json(res, 200, { game: full(store.get(id)), notes: up.notes, updated: !!into });
      });
    }
    const m = /^\/api\/games\/([a-z0-9-]+)(?:\/(\w+))?$/.exec(url); if (!m) throw oops(404, 'Not found.');
    const [, id, act] = m; store.get(id);
    if (!act && M === 'PATCH') { let b; try { b = JSON.parse(await body(req, 65536)); } catch (e) { throw e.status ? e : oops(400, 'Bad request.'); } return json(res, 200, full(await store.edit(id, b))); }
    if (!act && M === 'DELETE') return locked(id, async () => { await runner.stop(id); await store.remove(id); json(res, 200, { ok: true }); });
    if (act === 'cover' && M === 'PUT') { await store.cover(id, await body(req, 5 * 1048576)); return json(res, 200, full(store.get(id))); }
    if (act === 'use' && M === 'POST') return locked(id, async () => { await store.use(id, Number(u.searchParams.get('v'))); await runner.stop(id); json(res, 200, full(store.get(id))); });
    if (act === 'stop' && M === 'POST') { await runner.stop(id); return json(res, 200, full(store.get(id))); }
    if (act === 'logs' && M === 'GET') return json(res, 200, { lines: runner.logs.get(id) || [] });
    if (act === 'download' && M === 'GET') {
      const dir = store.files(id), files = {}; for (const f of await fs.readdir(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) { const full = path.join(f.parentPath, f.name); files[`${id}/${path.relative(dir, full)}`] = new Uint8Array(await fs.readFile(full)); }
      const z = zipSync(files); res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${id}.zip"`, 'content-length': z.length }); return res.end(z);
    }
    throw oops(404, 'Not found.');
  }));
  if (adminServer) adminServer.requestTimeout = 10 * 60e3;
  return { store, runner, consoleServer, adminServer, async close() { await runner.close(); for (const s of [consoleServer, adminServer].filter(Boolean)) { s.close(); s.closeAllConnections(); } } };
}

const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 64, (e, k) => e ? no(e) : ok(k)));
async function matches(pw, { salt, key }) { return crypto.timingSafeEqual(await scrypt(pw, salt), Buffer.from(key, 'hex')); }
async function secret(pw) { const salt = crypto.randomBytes(16).toString('hex'); return { salt, key: (await scrypt(pw, salt)).toString('hex') }; }
