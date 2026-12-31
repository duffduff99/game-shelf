// Controller input: one merged state for every connected pad, plus helpers for games that lack support.
export const B = { a: 0, b: 1, x: 2, y: 3, view: 8, menu: 9, up: 12, down: 13, left: 14, right: 15, home: 16 };
export function read() {
  const out = { down: new Set(), any: false }; let pads = []; try { pads = navigator.getGamepads(); } catch {}
  for (const p of pads) {
    if (!p?.connected) continue; out.any = true;
    for (const [k, i] of Object.entries(B)) if (p.buttons[i]?.pressed) out.down.add(k);
    const [x = 0, y = 0] = p.axes; if (x < -0.55) out.down.add('left'); if (x > 0.55) out.down.add('right'); if (y < -0.55) out.down.add('up'); if (y > 0.55) out.down.add('down');
  }
  return out;
}
// Pick the nearest element in a direction.
export function nearest(from, list, dir) {
  const a = from.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2; let best = null, score = Infinity;
  for (const el of list) {
    if (el === from) continue; const r = el.getBoundingClientRect(), dx = r.left + r.width / 2 - ax, dy = r.top + r.height / 2 - ay;
    const along = { left: -dx, right: dx, up: -dy, down: dy }[dir], across = Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    if (along < 4 || ((dir === 'up' || dir === 'down') && Math.abs(dy) < Math.min(a.height, r.height) / 2)) continue; // something beside it is not above or below it
    const s = along + across * 2.5; if (s < score) { score = s; best = el; }
  }
  return best;
}
// Move around rows of boxes: up and down go one row at a time and remember the column, left and right carry on into the next row.
// Measures the slots, because the highlighted box itself is drawn bigger and higher.
let column = null;
export function step(from, list, dir) {
  const at = b => { const s = b.parentElement; return { x: s.offsetLeft + s.offsetWidth / 2, y: s.offsetTop }; }, me = at(from), i = list.indexOf(from);
  if (dir === 'left' || dir === 'right') { column = null; return list[i + (dir === 'left' ? -1 : 1)] || null; }
  if (column?.b !== from) column = { x: me.x };
  const ys = list.map(b => at(b).y).filter(y => dir === 'down' ? y > me.y + 4 : y < me.y - 4); if (!ys.length) return null;
  const y = dir === 'down' ? Math.min(...ys) : Math.max(...ys), row = list.filter(b => Math.abs(at(b).y - y) <= 4);
  const to = row.reduce((m, b) => Math.abs(at(b).x - column.x) < Math.abs(at(m).x - column.x) - 1 ? b : m); column.b = to; return to;
}
const KEYNAME = { Space: ' ', Digit0: '0' }, CODES = { Space: 32, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, ShiftLeft: 16, Backspace: 8 };
export function fakeKey(win, type, code) {
  const letter = /^Key([A-Z])$/.exec(code)?.[1], digit = /^Digit(\d)$/.exec(code)?.[1], key = KEYNAME[code] ?? digit ?? letter?.toLowerCase() ?? code.replace(/(Left|Right)$/, m => code.startsWith('Arrow') ? m : ''), n = CODES[code] || (letter || digit || '').charCodeAt(0) || 0;
  const el = win.document.activeElement || win.document.body || win.document; el.dispatchEvent(new win.KeyboardEvent(type, { key, code, keyCode: n, which: n, bubbles: true, cancelable: true }));
}
// If a menu is covering the middle of the game, return its buttons; during play return nothing.
export function menuButtons(win) {
  const d = win.document, W = win.innerWidth, H = win.innerHeight, layers = new Set();
  for (const [x, y] of [[.5, .5], [.5, .3], [.5, .75]]) { let e = d.elementFromPoint(W * x, H * y); if (!e || /^(CANVAS|HTML|BODY|VIDEO)$/.test(e.tagName)) continue; while (e.parentElement && e.parentElement !== d.body && win.getComputedStyle(e).position !== 'fixed') e = e.parentElement; layers.add(e); }
  const out = [];
  for (const l of layers) for (const b of [l, ...l.querySelectorAll('button,a[href],input,select,[role=button],[onclick]')]) {
    if (b === l && !b.matches('button,a[href],[role=button],[onclick]')) continue; if (b.disabled || out.includes(b)) continue;
    const r = b.getBoundingClientRect(), s = win.getComputedStyle(b); if (r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none') out.push(b);
  }
  return out;
}
