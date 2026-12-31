import { read, nearest, step, fakeKey, menuButtons } from './pad.js';
const $ = id => document.getElementById(id), el = (t, x, c) => { const e = document.createElement(t); if (x != null) e.textContent = x; if (c) e.className = c; return e; };
const DIRS = ['up', 'down', 'left', 'right'], phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
// An installed app has no Back button, so there a phone keeps the shelf around the game to offer a way out.
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches, direct = phone && !installed;
if (phone && installed) { document.body.classList.add('app'); document.querySelector('meta[name=viewport]').content += ',maximum-scale=1,user-scalable=no'; }
let games = [], publicUrl = '', grownups = 'none', focusId = null, playing = null, sig = '';

// ---------- shelf ----------
const hue = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
async function refresh() {
  if (playing) return;
  try { const r = await (await fetch('api/games', { cache: 'no-store' })).json(); games = r.games; publicUrl = r.publicUrl; grownups = r.grownups; } catch { return; }
  const s = JSON.stringify([games, grownups]); if (s !== sig) { sig = s; draw(); }
}
function draw() {
  const had = document.activeElement?.classList.contains('box'), inBar = [...$('hints').children].indexOf(document.activeElement);
  const slotFor = g => {
    const slot = el('div', null, 'slot'), b = el('button', null, 'box'); slot.setAttribute('role', 'listitem'); b.dataset.id = g.id; b.style.setProperty('--h', hue(g.id)); b.setAttribute('aria-label', g.title);
    if (g.cover) { const i = el('img'); i.src = `covers/${g.id}?${g.cover}`; i.alt = ''; b.append(i); } else b.append(el('i'), el('b', g.title));
    if (g.online) b.append(el('em', `${g.online} playing`));
    b.onfocus = () => show(g); b.onmousemove = e => { if (!phone && (e.movementX || e.movementY) && document.activeElement !== b) b.focus({ preventScroll: true }); }; // only a mouse that really moves, not boxes scrolling under it
    b.onclick = () => launch(g); slot.append(b); return slot;
  }, kids = games.filter(g => !g.adult), adult = games.filter(g => g.adult);
  $('shelf').replaceChildren(...(adult.length && kids.length ? [el('h2', 'Everyone')] : []), ...kids.map(slotFor), ...(adult.length ? [el('h2', 'Grown-ups')] : []), ...adult.map(slotFor));
  $('lock').hidden = grownups === 'none'; $('lock').textContent = grownups === 'open' ? 'Lock' : 'Grown-ups';
  settle(); $('empty').hidden = games.length > 0; $('empty').textContent = grownups === 'locked' ? 'Everything on this shelf is for grown-ups.' : 'The shelf is empty. Turn on the admin page (ADMIN_ENABLED) and add your first game from a computer.';
  const cur = games.find(g => g.id === focusId) || kids[0] || games[0]; if (!cur) { focusId = null; for (const k of ['title', 'desc', 'facts']) $(k).replaceChildren(); hints(null); }
  if (cur) { show(cur); if (inBar >= 0 && $('hints').children[inBar]) $('hints').children[inBar].focus(); else if (had || !document.activeElement || document.activeElement === document.body) box(cur.id)?.focus({ preventScroll: true }); }
}
const box = id => $('shelf').querySelector(`[data-id="${id}"]`), current = () => games.find(g => g.id === focusId);
const NAMES = { keyboard: 'Keyboard', mouse: 'Mouse', touch: 'Touch', gamepad: 'Controller' };
function show(g) { focusId = g.id; document.documentElement.style.setProperty('--hue', hue(g.id)); details(g); hints(g); box(g.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
function details(g) {
  $('title').textContent = g.title; $('desc').textContent = g.description;
  const f = [g.players && `${g.players} player${g.players === '1' ? '' : 's'}`, g.controls.map(c => NAMES[c]).join(', '), g.phones === 'play' && 'Phones can play along', g.phones === 'pad' && 'Phones are the controllers'].filter(Boolean).map(t => el('li', t));
  if (g.online) f.push(el('li', `${g.online} playing now`, 'on')); $('facts').replaceChildren(...f);
}
// Reserve room for the tallest description, so the shelf never moves under a finger or mouse.
function settle() { const h = $('info'); h.style.minHeight = ''; let most = 0; for (const g of games) { details(g); most = Math.max(most, h.offsetHeight); } h.style.minHeight = most + 'px'; if (current()) details(current()); }
addEventListener('resize', settle);
function hints(g) {
  const h = (k, cls, key, text, fn) => { const b = el('button'), p = el('kbd', k, 'pad ' + cls), q = el('kbd', key, 'keys'); b.append(p, q, text); b.tabIndex = -1; b.onclick = fn; return b; };
  $('hints').replaceChildren(...(g ? [h('A', 'a', 'Enter', 'Play', () => launch(current()))] : []), ...(g && g.phones !== 'no' ? [h('Y', 'y', 'J', 'Join by phone', () => join(current()))] : []), ...(grownups !== 'none' ? [h('X', 'x', 'G', grownups === 'open' ? 'Lock grown-ups\' games' : 'Grown-ups\' games', toggleLock)] : []));
}

// ---------- playing ----------
function launch(g) {
  if (!g) return; if (direct) { location.href = `play/${g.id}/`; return; } // phones get the game itself, not a frame
  history.pushState({ game: g.id }, '', '#' + g.id); open(g);
}
let depth = 0;
function open(g) {
  playing = g; armed = false; $('home').inert = true; $('stage').hidden = false; $('loading').hidden = false;
  // A new frame every time. Reusing one adds a step to the browser's history, and leaving would then only undo that step.
  const old = $('game'), f = old.cloneNode(); f.removeAttribute('src'); depth = history.length;
  f.onload = () => { if (!playing || f !== $('game')) return; $('loading').hidden = true; shield(f.contentWindow); f.contentWindow.focus(); toast(plugged ? 'Hold View + Menu for the shelf menu' : 'Use the tab on the left edge for the shelf menu'); };
  f.src = `play/${g.id}/`; old.replaceWith(f);
}
// While a shelf menu is open, the game underneath sees controllers with nothing pressed.
function shield(win) {
  try {
    const real = win.navigator.getGamepads.bind(win.navigator);
    Object.defineProperty(win.navigator, 'getGamepads', { configurable: true, value: () => armed && !document.querySelector('dialog[open]') ? real() : [...real()].map(p => p && { id: p.id, index: p.index, connected: p.connected, mapping: p.mapping, timestamp: p.timestamp, axes: p.axes.map(() => 0), buttons: p.buttons.map(() => ({ pressed: false, touched: false, value: 0 })) }) });
  } catch {}
}
function quit() { if (!playing) return; for (const d of document.querySelectorAll('dialog[open]')) d.close(); release(); playing = null; const f = $('game'), blank = f.cloneNode(); blank.removeAttribute('src'); f.replaceWith(blank); $('stage').hidden = true; $('home').inert = false; box(focusId)?.focus(); sig = ''; refresh(); }
addEventListener('popstate', () => { const g = games.find(g => '#' + g.id === location.hash); if (g && !playing) open(g); else if (!g) quit(); });
let toastT; function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 4000); }
function menu() { if (!playing || $('pause').open || $('join').open) return; release(); $('ptitle').textContent = playing.title; $('pjoin').hidden = playing.phones === 'no'; $('pause').showModal(); }
async function join(g) {
  if (!g || g.phones === 'no') return;
  const base = publicUrl || location.origin + location.pathname.replace(/[^/]*$/, '').replace(/\/$/, ''), url = `${base}/play/${g.id}/${g.join || ''}`; let code = url;
  if (g.adult) try { code += (url.includes('?') ? '&' : '?') + 'pass=' + (await ask('pass', { id: g.id })).pass; } catch { if (!playing) { sig = ''; refresh(); askPin(); } return; }
  const q = window.qrcode(0, 'M'); q.addData(code); q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); $('addr').textContent = url.replace(/^https?:\/\//, '');
  $('how').textContent = g.phones === 'pad' ? 'Point your phone camera here. Your phone becomes your controller, so keep this screen on the game.' : 'Point your phone camera here. You play on your own screen, in the same match as everyone else.'; $('soon').hidden = !g.adult;
  $('join').showModal();
}
// ---------- grown-ups' games ----------
const ask = async (path, body) => { const r = await fetch('api/' + path, { method: 'POST', headers: { 'x-shelf': '1' }, body: JSON.stringify(body || {}) }), b = await r.json(); if (!r.ok) throw new Error(b.error); return b; };
let typed = '';
const dots = () => { $('dots').textContent = '●'.repeat(typed.length) || 'Enter the PIN'; };
function askPin() { typed = ''; $('perr').textContent = ''; dots(); $('pin').showModal(); $('pad').firstElementChild.focus(); }
async function pinKey(k) {
  if (k === 'del') typed = typed.slice(0, -1); else if (k !== 'ok') { if (typed.length < 12) typed += k; }
  else if (typed) { const pin = typed; typed = ''; try { await ask('unlock', { pin }); $('pin').close(); await refresh(); const g = games.find(g => g.adult); if (g) box(g.id)?.focus(); return; } catch (e) { $('perr').textContent = e.message; $('pad').firstElementChild.focus(); } }
  dots();
}
for (const [k, t] of [...'123456789'].map(n => [n, n]).concat([['del', '⌫'], ['0', '0'], ['ok', 'OK']])) { const b = el('button', t); b.dataset.k = k; if (k === 'del') b.setAttribute('aria-label', 'Delete'); b.onclick = () => pinKey(k); $('pad').append(b); }
async function toggleLock() { if (grownups === 'locked') askPin(); else if (grownups === 'open') { await ask('lock'); await refresh(); } }
$('lock').onclick = toggleLock;

const acts = { resume: () => $('pause').close(), join: () => { $('pause').close(); join(playing); }, restart: () => { $('pause').close(); $('loading').hidden = false; $('game').contentWindow.location.reload(); }, quit: () => { // leave at once, then tidy the address, whatever the game did to the browser's history
    const tidy = history.state?.game && history.length === depth; quit(); if (tidy) history.back(); else history.replaceState(null, '', location.pathname);
  }, close: () => $('join').close() };
for (const b of document.querySelectorAll('[data-do]')) b.onclick = () => acts[b.dataset.do]();
for (const d of document.querySelectorAll('dialog')) d.onclose = () => { if (playing) $('game').contentWindow.focus(); else box(focusId)?.focus(); };
$('tab').onclick = menu;

// ---------- input ----------
function move(dir) {
  const d = document.querySelector('dialog[open]'), at = document.activeElement;
  if (d) { const list = [...d.querySelectorAll('button:not([hidden])')], cur = list.includes(at) ? at : null; (cur ? nearest(cur, list, dir) : list[0])?.focus({ preventScroll: true }); return; }
  const list = [...$('shelf').querySelectorAll('.box')], bar = [...$('hints').querySelectorAll('button')], b = bar.indexOf(at), cur = list.includes(at) ? at : box(focusId);
  if (b >= 0) { if (dir === 'up' && cur) cur.focus({ preventScroll: true }); else if (dir === 'left' || dir === 'right') bar[b + (dir === 'left' ? -1 : 1)]?.focus(); return; }
  const to = cur ? step(cur, list, dir) : list[0]; if (to) to.focus({ preventScroll: true });
  else if (dir === 'down' && $('hints').offsetParent) bar[0]?.focus(); // below the last row: the action bar
}
addEventListener('keydown', e => {
  if (playing && !document.querySelector('dialog[open]')) return;
  if ($('pin').open && /^(\d|Backspace)$/.test(e.key)) { pinKey(e.key === 'Backspace' ? 'del' : e.key); $('pad').lastElementChild.focus(); return; }
  const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
  if (dir) { e.preventDefault(); move(dir); } else if (e.key.toLowerCase() === 'j' && !playing && !$('join').open) join(current());
  else if (e.key.toLowerCase() === 'g' && !playing && !document.querySelector('dialog[open]')) toggleLock();
});
let plugged = false, prev = new Set(), repeat = {}, combo = 0, sent = new Map(), armed = true;
function release() { for (const code of sent.values()) try { fakeKey($('game').contentWindow, 'keyup', code); } catch {} sent.clear(); armed = false; }
function tick(now) {
  requestAnimationFrame(tick); const { down, any } = read();
  if (any !== plugged) { plugged = any; document.body.classList.toggle('plugged', any); document.body.classList.toggle('unplugged', !any); }
  if (!down.size) armed = true; // after a menu, wait until buttons are let go before talking to the game again
  const hit = new Set([...down].filter(b => !prev.has(b)));
  for (const d of DIRS) { if (!down.has(d)) repeat[d] = 0; else if (hit.has(d)) repeat[d] = now + 380; else if (now > repeat[d]) { repeat[d] = now + 130; hit.add(d); } }
  prev = down; const dialog = document.querySelector('dialog[open]');
  if (playing && !dialog) {
    const both = down.has('home') || (down.has('view') && down.has('menu')); if (!both) combo = 0; else if (!combo) combo = now; else if (now - combo > 600) { combo = Infinity; menu(); return; }
    if (armed && !both && !playing.controls.includes('gamepad')) assist(down, hit); return;
  }
  if (!document.hasFocus() && !playing) window.focus();
  for (const d of DIRS) if (hit.has(d)) move(d);
  if (!armed) return;
  const act = document.activeElement; if (hit.has('a')) (dialog ? act && dialog.contains(act) && act : $('hints').contains(act) ? act : current() && box(focusId))?.click();
  if (hit.has('b') && dialog) dialog.close(); if (hit.has('y') && !dialog) join(current());
  if (hit.has('x')) { if (dialog === $('pin')) pinKey('del'); else if (!dialog) toggleLock(); }
}
// For games without controller support: walk their menus, otherwise press keys for them.
function assist(down, hit) {
  let win, list; try { win = $('game').contentWindow; if (win.document.readyState !== 'complete') return; list = menuButtons(win); } catch { return; }
  const k = playing.keys, want = new Map();
  if (list.length) {
    let cur = win.document.activeElement; if (!list.includes(cur)) { cur = null; if (!down.size) { cur = list[0]; mark(win, cur); } }
    for (const d of DIRS) if (hit.has(d)) { const to = cur ? nearest(cur, list, d) : list[0]; if (to) { mark(win, to); cur = to; } }
    if (hit.has('a')) { if (cur) { cur.click(); } else mark(win, list[0]); }
  } else {
    if (k.move !== 'off') for (const [d, a, w] of [['up', 'ArrowUp', 'KeyW'], ['down', 'ArrowDown', 'KeyS'], ['left', 'ArrowLeft', 'KeyA'], ['right', 'ArrowRight', 'KeyD']]) if (down.has(d)) want.set(d, k.move === 'wasd' ? w : a);
    if (down.has('a') && k.a) want.set('a', k.a);
  }
  for (const [b, code] of [['b', k.b], ['x', k.x], ['y', k.y], ['menu', k.start]]) if (down.has(b) && code) want.set(b, code);
  if (hit.has('a') && list.length) want.delete('a');
  for (const [b, code] of sent) if (!want.has(b)) { fakeKey(win, 'keyup', code); sent.delete(b); }
  for (const [b, code] of want) if (!sent.has(b) && (hit.has(b) || prev.has(b))) { if (!hit.has(b) && !DIRS.includes(b)) continue; fakeKey(win, 'keydown', code); sent.set(b, code); }
}
function mark(win, b) {
  if (!win.document.getElementById('shelf-focus')) { const s = win.document.createElement('style'); s.id = 'shelf-focus'; s.textContent = '.shelf-on{outline:5px solid #ffcf4a!important;outline-offset:3px!important}'; win.document.head.append(s); }
  for (const o of win.document.querySelectorAll('.shelf-on')) o.classList.remove('shelf-on'); b.classList.add('shelf-on'); b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' });
}

const clock = () => { $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }; clock(); setInterval(clock, 5000);
document.body.classList.add('unplugged'); await refresh(); const at = games.find(g => '#' + g.id === location.hash); if (at && !direct) open(at); else if (location.hash) history.replaceState(null, '', location.pathname);
navigator.serviceWorker?.register('sw.js').catch(() => {}); setInterval(refresh, 8000); requestAnimationFrame(tick);
