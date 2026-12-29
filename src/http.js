// Small helpers: static files with ranges, JSON, and the proxy to running games.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8', glb: 'model/gltf-binary' };

export function json(res, status, body) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); }
export function page(res, status, title, text, home = false) {
  const e = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>${e(title)}</title><body style="background:#13201f;color:#f4ecd9;font:20px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;padding:20px;text-align:center"><h1 style="margin:0">${e(title)}</h1><p>${e(text)}</p><p><a style="color:#ffcf4a" ${home ? 'href="/" target="_top">Back to the shelf' : 'href="">Try again'}</a></p>`);
}
export async function sendFile(req, res, root, rel, type) {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
  let file = path.join(root, rel); if (file !== root && !file.startsWith(root + path.sep)) return page(res, 404, 'Not found', '');
  let st; try { st = await fs.promises.stat(file); if (st.isDirectory()) { file = path.join(file, 'index.html'); st = await fs.promises.stat(file); } } catch { return page(res, 404, 'Not found', 'There is nothing at this address.'); }
  const tag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const h = { 'content-type': type || TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache', etag: tag, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' };
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, h); return res.end(); }
  let start = 0, end = st.size - 1, code = 200; const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); // iPhones need ranges to play sound files
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(end, +m[2]); } else start = Math.max(0, st.size - +m[2]);
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    code = 206; h['content-range'] = `bytes ${start}-${end}/${st.size}`;
  }
  h['content-length'] = Math.max(0, end - start + 1); res.writeHead(code, h);
  if (req.method === 'HEAD' || !st.size) return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}
function forwardHeaders(req, prefix) {
  const h = { ...req.headers, 'x-forwarded-prefix': prefix };
  if (h.cookie) { h.cookie = h.cookie.split(/;\s*/).filter(c => !c.startsWith('shelf_')).join('; '); if (!h.cookie) delete h.cookie; } // games never see the admin login or the unlock
  return h;
}
export function proxy(req, res, p, url, prefix) {
  p.seen = Date.now();
  const up = http.request({ host: '127.0.0.1', port: p.port, method: req.method, path: url, headers: forwardHeaders(req, prefix) }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); r.on('error', () => res.destroy()); });
  up.on('error', () => { if (!res.headersSent) page(res, 502, 'The game stopped', 'It may have crashed. Trying again restarts it.'); else res.destroy(); });
  res.on('close', () => up.destroy()); req.pipe(up);
}
export function proxySocket(req, sock, head, p, url, prefix) {
  const up = net.connect(p.port, '127.0.0.1'); p.sockets.add(sock); p.seen = Date.now();
  const end = () => { p.sockets.delete(sock); p.seen = Date.now(); up.destroy(); sock.destroy(); };
  for (const s of [up, sock]) { s.setNoDelay(true); s.on('error', end); s.on('close', end); }
  up.on('connect', () => { up.write(`GET ${url} HTTP/1.1\r\n` + Object.entries(forwardHeaders(req, prefix)).flatMap(([k, v]) => [].concat(v).map(x => `${k}: ${x}\r\n`)).join('') + '\r\n'); if (head.length) up.write(head); up.pipe(sock); sock.pipe(up); });
}
export async function body(req, max) {
  const out = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error(`Too big. The limit is ${Math.round(max / 1048576)} MB.`), { status: 413 }); out.push(c); } return Buffer.concat(out);
}
