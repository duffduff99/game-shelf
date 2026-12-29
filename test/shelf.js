// End-to-end checks against a real shelf on temporary ports. node test/shelf.js [cat-game.zip]
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import { spawn } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate'; import { createShelf } from '../src/app.js';
let bad = 0; const ok = (c, m, x) => { console.log(c ? 'ok  ' : 'FAIL', m, c ? '' : x ?? ''); if (!c) bad++; };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shelf-')), shelf = await createShelf({ dataDir: dir, password: 'hunter2', idleMs: 1200, bootMs: 4000 });
const up = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`))), C = await up(shelf.consoleServer), A = await up(shelf.adminServer);
let cookie = ''; const adm = (p, o = {}) => fetch(A + '/api/' + p, { ...o, headers: { 'x-shelf': '1', cookie, ...o.headers } });
const zip = o => zipSync(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])));
const put = (name, data, into) => adm(`import?name=${name}${into ? '&into=' + into : ''}`, { method: 'POST', body: data }), sleep = ms => new Promise(r => setTimeout(r, ms));
// access
ok((await adm('games')).status === 401, 'admin needs a login'); ok((await adm('login', { method: 'POST', body: '{"password":"no"}' })).status === 401, 'wrong password refused');
let r = await adm('login', { method: 'POST', body: '{"password":"hunter2"}', headers: { 'x-forwarded-proto': 'https' } }); const sc = r.headers.get('set-cookie'); ok(/HttpOnly/.test(sc) && /Secure/.test(sc) && /SameSite=Strict/.test(sc), 'login cookie is locked down behind HTTPS'); cookie = sc.split(';')[0];
ok((await fetch(A + '/api/logout', { method: 'POST', headers: { cookie } })).status === 403, 'requests forged by a game page are blocked');
// installable app
r = await fetch(C + '/manifest.webmanifest'); const mf = await r.json(); ok(r.headers.get('content-type') === 'application/manifest+json' && (await Promise.all(mf.icons.map(async i => (await fetch(C + '/' + i.src)).headers.get('content-type')))).every(t => t === 'image/png'), 'app manifest and icons are served');
ok(/javascript/.test((await fetch(C + '/sw.js')).headers.get('content-type')), 'service worker is served');
// single page games
r = await (await put('my-game.html', '<!doctype html><title>Leaf Blower &amp; Co</title><script src="/x.js"></script><script>onkeydown=1</script>')).json(); ok(r.game?.id === 'leaf-blower-co' && r.game.title === 'Leaf Blower & Co' && r.notes.some(n => n.includes('relative')), 'html import: title, id and advice', JSON.stringify(r));
ok((await (await fetch(C + '/play/leaf-blower-co')).text()).includes('Leaf Blower'), 'html game is served, slash added');
r = await fetch(C + '/play/leaf-blower-co/', { headers: { range: 'bytes=0-8' } }); ok(r.status === 206 && await r.text() === '<!doctype', 'byte ranges work');
r = await put('my-game.html', '<title>Leaf Blower &amp; Co</title>v2'); ok(r.status === 409 && (await r.json()).code === 'EXISTS:leaf-blower-co', 'same game asks before updating');
await adm('games/leaf-blower-co', { method: 'PATCH', body: JSON.stringify({ title: 'Leafy', keys: { move: 'wasd', a: 'KeyJ' } }) }); await put('x.html', '<title>z</title>v2', 'leaf-blower-co');
r = await (await fetch(C + '/api/games')).json(); ok(r.games[0].title === 'Leafy' && r.games[0].keys.a === 'KeyJ', 'updating keeps edited details'); ok((await (await fetch(C + '/play/leaf-blower-co/')).text()).includes('v2'), 'update is live');
await adm('games/leaf-blower-co/use?v=1', { method: 'POST' }); ok(!(await (await fetch(C + '/play/leaf-blower-co/')).text()).includes('v2'), 'rollback works');
for (let i = 0; i < 6; i++) await put('x.html', 'n' + i, 'leaf-blower-co'); ok(shelf.store.get('leaf-blower-co').versions.length === 5, 'keeps five versions');
// bad uploads
ok((await put('a.zip', zip({ '../evil.txt': 'x', 'index.html': 'x' }))).status === 400, 'zip cannot escape its folder'); ok((await put('a.zip', new Uint8Array([1, 2, 3]))).status === 400, 'broken zip refused');
const raw = p => new Promise(done => { const u = new URL(C), s = net.connect(u.port, u.hostname, () => s.write(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); let d = ''; s.on('data', c => d += c); s.on('close', () => done(d)); });
for (const p of ['/play/leaf-blower-co/../../meta.json', '/play/leaf-blower-co/..%2f..%2fmeta.json', '/..%2f..%2fpackage.json']) ok(/ 40[04] /.test((await raw(p)).split('\r\n')[0]), `cannot climb out: ${p}`);
const man = (o = {}) => JSON.stringify({ id: 'srv', title: 'Srv', type: 'server', start: 'server.js', join: 'join.html', phones: 'pad', ...o });
r = await (await put('s.zip', zip({ 'game.json': man(), 'server.js': 'x', 'package.json': '{"dependencies":{"ws":"8"}}' }))).json(); ok(/Missing dependencies: ws/.test(r.error), 'missing node_modules explained');
r = await (await put('s.zip', zip({ 'game.json': man(), 'server.js': 'throw new Error("kaboom")' }))).json(); ok(/crashed/.test(r.error) && /kaboom/.test(r.log), 'crashing upload refused, log shown', JSON.stringify(r)); ok(!shelf.store.games.has('srv'), 'refused upload leaves nothing behind');
r = await (await put('s.zip', zip({ 'game.json': man(), 'server.js': 'setInterval(()=>{},1e3)' }))).json(); ok(/PORT/.test(r.error), 'server ignoring PORT explained');
// server game: sandboxed, saves, idles out
const code = `const http=require('http'),fs=require('fs'),t=f=>{try{return String(f())}catch(e){return 'DENIED '+e.code}};fs.appendFileSync(process.env.DATA_DIR+'/n','x');
http.createServer((q,s)=>{s.setHeader('content-type','text/html');if(q.url=='/die')process.exit(3);s.end('<html>'+JSON.stringify({url:q.url,cookie:q.headers.cookie||'',saves:t(()=>fs.readFileSync(process.env.DATA_DIR+'/n').length),other:t(()=>fs.readFileSync('${dir}/games/leaf-blower-co/meta.json')),write:t(()=>fs.writeFileSync(__dirname+'/x','x')),spawn:t(()=>require('child_process').execSync('id')),pw:process.env.ADMIN_PASSWORD||'none'}))}).listen(process.env.PORT)`;
process.env.ADMIN_PASSWORD = 'leak'; r = await (await put('s.zip', zip({ 'srv/game.json': man(), 'srv/server.js': code }))).json(); ok(r.game?.type === 'server', 'server game imported from a zipped folder', JSON.stringify(r)); ok(r.game?.join === 'join.html', 'phone join page kept');
const [q1, q2] = await Promise.all(['a?b=1', 'c'].map(async p => JSON.parse((await (await fetch(`${C}/play/srv/${p}`, { headers: { cookie: cookie + '; mine=1' } })).text()).slice(6)))); ok(q1.url === '/a?b=1' && q1.saves === '1' && q2.saves === '1', 'opened twice at once, started once', JSON.stringify(q1));
ok(q1.cookie === 'mine=1', 'games never see the admin cookie', q1.cookie); ok([q1.other, q1.write, q1.spawn].every(v => v.startsWith('DENIED')), 'game is boxed in', JSON.stringify(q1)); ok(q1.pw === 'none', 'game cannot read the admin password');
await fetch(C + '/play/srv/die').catch(() => {}); await sleep(100); ok((await fetch(C + '/play/srv/')).status === 200, 'a crashed game restarts when opened'); await sleep(2800); ok(!shelf.runner.status('srv').running, 'idle game is stopped'); ok(JSON.parse((await (await fetch(C + '/play/srv/')).text()).slice(6)).saves === '3', 'saves survive restarts');
r = await adm('games/srv/download'); ok(r.status === 200 && (await put('again.zip', new Uint8Array(await r.arrayBuffer()), 'srv')).status === 200, 'downloaded zip can be uploaded again');
ok((await adm('games/srv/cover', { method: 'PUT', body: '<svg onload=1>' })).status === 400, 'covers must be real pictures');
// the real thing
if (process.argv[2]) {
  r = await (await put('cat-game.zip', await fs.readFile(process.argv[2]))).json(); ok(r.game?.id === 'cat-game' && r.game.cover, 'cat game imports with cover', JSON.stringify(r)); console.log('     notes:', r.notes);
  const got = await new Promise(done => { const ws = new WebSocket(C.replace('http', 'ws') + '/play/cat-game/'); let n = 0; ws.onopen = () => ws.send('{"t":"join","name":"T"}'); ws.onmessage = () => { if (++n === 40) { const s = shelf.runner.status('cat-game'); ws.close(); done(s); } }; ws.onerror = () => done(null); setTimeout(() => done(null), 6000); }); ok(got?.online === 1, 'cat game plays through the shelf', got);
}
const again = await createShelf({ dataDir: dir, password: 'x' }); ok(again.store.games.size === shelf.store.games.size, 'games survive a restart'); await again.close();
// the real start-up: is the admin page really off?
const boot = async env => { const free = async () => { const s = net.createServer(), u = await up(s); s.close(); return new URL(u).port; }, [c, a] = [await free(), await free()], p = spawn(process.execPath, ['src/main.js'], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, DATA_DIR: dir, CONSOLE_PORT: c, ADMIN_PORT: a, ...env } }); let log = ''; p.stdout.on('data', d => log += d);
  for (let i = 0; i < 100 && !/Admin page is/.test(log); i++) await sleep(50); await sleep(100); const code = u => fetch(u).then(r => r.status, () => 0), r = { console: await code(`http://127.0.0.1:${c}/healthz`), admin: await code(`http://127.0.0.1:${a}/`), viaConsole: await code(`http://127.0.0.1:${c}/api/login`), log }; p.kill(); return r; };
const [b1, b2, b3, b4] = await Promise.all([{ ADMIN_PASSWORD: 'pw' }, { ADMIN_ENABLED: 'true' }, { ADMIN_ENABLED: 'true', ADMIN_PASSWORD: 'change-me' }, { ADMIN_ENABLED: 'True', ADMIN_PASSWORD: 'pw' }].map(boot));
ok(b1.console === 200 && b1.admin === 0 && b1.viaConsole === 404, 'admin page is off by default', JSON.stringify(b1)); ok(b2.admin === 0 && b3.admin === 0 && /password of your own/.test(b2.log + b3.log), 'admin page refuses a missing or example password'); ok(b4.console === 200 && b4.admin === 200, 'admin page runs when enabled', JSON.stringify(b4));
await adm('games/srv', { method: 'DELETE' }); ok((await fetch(C + '/play/srv/')).status === 404, 'removed game is gone'); await shelf.close(); await fs.rm(dir, { recursive: true });
console.log(bad ? `${bad} failed` : 'All good.'); process.exit(bad ? 1 : 0);
