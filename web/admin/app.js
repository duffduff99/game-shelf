const $ = id => document.getElementById(id), el = (t, x, c) => { const e = document.createElement(t); if (x != null) e.textContent = x; if (c) e.className = c; return e; };
async function api(path, o = {}) {
  const r = await fetch('api/' + path, { ...o, headers: { 'x-shelf': '1', ...o.headers } }), b = await r.json().catch(() => ({ error: `The server answered ${r.status}. If you use a reverse proxy, check its upload size limit.` }));
  if (!r.ok) { if (r.status === 401 && path !== 'login') gate(true); throw Object.assign(new Error(b.error || 'Something went wrong.'), b); } return b;
}
const post = (p, body) => api(p, { method: 'POST', body: body && JSON.stringify(body) });
function gate(out) { $('login').hidden = !out; $('app').hidden = out; if (out) $('pw').focus(); }
$('login').onsubmit = async e => { e.preventDefault(); $('lerr').textContent = ''; try { await post('login', { password: $('pw').value }); $('pw').value = ''; await load(); } catch (x) { $('lerr').textContent = x.message; } };
$('logout').onclick = async () => { await post('logout'); gate(true); };
$('prompt').onclick = async () => {
  const t = await (await fetch('api/prompt')).text();
  try { await navigator.clipboard.writeText(t); $('prompt').textContent = 'Copied'; setTimeout(() => { $('prompt').textContent = 'Copy Claude prompt'; }, 2000); }
  catch { $('logt').textContent = 'Claude prompt (select all and copy)'; $('logp').textContent = t; $('log').showModal(); } // plain http has no clipboard access
};
let hasPin = false; async function load() { const { games, pin } = await api('games'); hasPin = pin; gate(false); $('list').replaceChildren(...games.map(row)); }
const mb = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.ceil(n / 1e3) + ' kB';
function row(g) {
  const d = el('article', null, 'game'), info = el('div'), acts = el('div', null, 'row'); let pic;
  if (g.cover) { pic = el('img'); pic.src = `covers/${g.id}?${g.cover}`; pic.alt = ''; } else pic = el('span', 'No cover', 'none');
  const p = el('p', `${g.type === 'server' ? 'Multiplayer server' : 'Single page'}, ${mb(g.versions.find(v => v.n === g.current).size)}, opened ${g.plays} time${g.plays === 1 ? '' : 's'}${g.hidden ? ', hidden' : ''}`); info.append(el('h2', g.title), p); if (g.adult) info.append(el('p', hasPin ? 'Grown-ups only' : 'Grown-ups only. Nobody can open it until ADULT_PIN is set.', 'adult'));
  if (g.running) info.append(el('p', `Running now, ${g.online} connected`, 'on'));
  const b = (t, f, c) => { const x = el('button', t, c); x.onclick = async () => { x.disabled = true; try { await f(); } catch (e) { say(e.message, [], e.log, true); } x.disabled = false; }; acts.append(x); };
  b('Edit', () => edit(g)); b('Update', () => pick('.html,.htm,.zip', f => upload(f, g.id))); b('Cover', () => pick('image/*', async f => { await api(`games/${g.id}/cover`, { method: 'PUT', body: f }); load(); }));
  const a = el('button', 'Download'); a.onclick = () => { location.href = `api/games/${g.id}/download`; }; acts.append(a);
  if (g.type === 'server') b('Log', async () => { const { lines } = await api(`games/${g.id}/logs`); $('logt').textContent = g.title; $('logp').textContent = lines.join('\n') || 'Nothing logged yet.'; $('log').showModal(); });
  if (g.running) b('Stop', async () => { if (!g.online || confirm(`${g.online} connected. Stop ${g.title} anyway?`)) { await post(`games/${g.id}/stop`); load(); } });
  if (g.versions.length > 1) { const s = el('select'); s.setAttribute('aria-label', 'Version'); for (const v of [...g.versions].reverse()) { const o = el('option', `Version ${v.n}, ${new Date(v.at).toLocaleString()}`); o.value = v.n; o.selected = v.n === g.current; s.append(o); } s.onchange = async () => { try { await post(`games/${g.id}/use?v=${s.value}`); say(`${g.title} now uses version ${s.value}.`); } catch (e) { say(e.message, [], '', true); } load(); }; acts.append(s); }
  b('Remove', async () => { if (confirm(`Remove ${g.title}, all its versions and its saved data? This cannot be undone.`)) { await api(`games/${g.id}`, { method: 'DELETE' }); say(`${g.title} removed.`); load(); } }, 'bad');
  d.append(pic, info, acts); return d;
}
function say(text, notes = [], log = '', fail = false) { const r = $('result'); r.hidden = false; r.className = fail ? 'fail' : ''; r.replaceChildren(el('b', text)); if (notes.length) { const u = el('ul'); for (const n of notes) u.append(el('li', n)); r.append(u); } if (log) r.append(el('pre', log)); r.scrollIntoView({ block: 'nearest' }); }
function pick(accept, f) { const p = $('pick'); p.accept = accept; p.value = ''; p.onchange = () => p.files[0] && Promise.resolve(f(p.files[0])).catch(e => say(e.message, [], e.log, true)); p.click(); }
async function upload(f, into) {
  say(`Checking ${f.name}…`);
  try { const r = await api(`import?name=${encodeURIComponent(f.name)}${into ? '&into=' + into : ''}${!into && $('adult').checked ? '&adult=1' : ''}`, { method: 'POST', body: f }); say(r.updated ? `${r.game.title} updated to version ${r.game.current}.` : `${r.game.title} is on the shelf.`, r.notes); $('adult').checked = false; load(); }
  catch (e) { const id = /^EXISTS:(.+)/.exec(e.code || '')?.[1]; if (id && confirm(`${e.message} Upload this as an update? Its title, cover and saves stay.`)) return upload(f, id); say(e.message, [], e.log, true); }
}
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); };
for (const k of ['dragover', 'dragleave', 'drop']) $('drop').addEventListener(k, e => { e.preventDefault(); $('drop').classList.toggle('over', k === 'dragover'); if (k === 'drop' && e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]); });
const F = $('ef').elements, KEYS = ['a', 'b', 'x', 'y', 'start'];
for (const k of KEYS) { F['k' + k].readOnly = true; F['k' + k].onkeydown = e => { if (e.key === 'Tab') return; e.preventDefault(); e.stopPropagation(); e.target.value = e.key === 'Backspace' ? '' : e.code; }; }
const dim = () => { $('keys').disabled = [...F.c].find(c => c.value === 'gamepad').checked; }; for (const c of F.c) c.onchange = dim;
let editing; function edit(g) { editing = g.id; $('etitle').textContent = g.title; $('eerr').textContent = ''; for (const k of ['title', 'description', 'players', 'phones', 'join']) F[k].value = g[k] || ''; for (const c of F.c) c.checked = g.controls.includes(c.value); F.hidden.checked = g.hidden; F.adult.checked = g.adult; F.move.value = g.keys.move; for (const k of KEYS) F['k' + k].value = g.keys[k]; dim(); $('edit').showModal(); }
$('save').onclick = async e => { if (!$('ef').reportValidity()) return e.preventDefault(); e.preventDefault(); const keys = { move: F.move.value }; for (const k of KEYS) keys[k] = F['k' + k].value; try { await api(`games/${editing}`, { method: 'PATCH', body: JSON.stringify({ title: F.title.value, description: F.description.value, players: F.players.value, phones: F.phones.value, join: F.join.value, controls: [...F.c].filter(c => c.checked).map(c => c.value), hidden: F.hidden.checked, adult: F.adult.checked, keys }) }); $('edit').close(); load(); } catch (x) { $('eerr').textContent = x.message; } };
load().catch(() => gate(true));
