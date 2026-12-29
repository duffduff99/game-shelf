// Games on disk:  games/<id>/{meta.json, cover, save/, versions/<n>/...}
import fs from 'node:fs/promises';
import path from 'node:path';

export const KEEP = 5; // versions kept for rollback
export const CONTROLS = ['keyboard', 'mouse', 'touch', 'gamepad'];
export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
export const oops = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

const KEY = /^[A-Za-z0-9]{1,20}$/;
export const DEFAULT_KEYS = { move: 'arrows', a: 'Space', b: 'Escape', x: 'KeyX', y: 'KeyZ', start: 'Enter' };
export function cleanMeta(m) {
  const out = {}, text = (v, n) => String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
  if (m.title !== undefined) { out.title = text(m.title, 60); if (!out.title) throw oops(400, 'The title is empty.'); }
  if (m.description !== undefined) out.description = text(m.description, 240);
  if (m.players !== undefined) out.players = text(m.players, 12);
  if (m.controls !== undefined) { if (!Array.isArray(m.controls)) throw oops(400, '"controls" must be a list.'); out.controls = CONTROLS.filter(c => m.controls.includes(c)); }
  if (m.phones !== undefined) out.phones = ['play', 'pad', 'no'].includes(m.phones) ? m.phones : 'no'; // everyone's own screen, controller for the TV, or neither
  if (m.join !== undefined) { out.join = String(m.join).replace(/^\.?\//, ''); if (!/^[A-Za-z0-9._~/?=&-]{0,100}$/.test(out.join) || out.join.split('/').includes('..')) throw oops(400, '"join" must be a simple path such as "join.html".'); }
  if (m.hidden !== undefined) out.hidden = !!m.hidden;
  if (m.adult !== undefined) out.adult = !!m.adult; // grown-ups only: needs the PIN
  if (m.keys !== undefined) {
    const k = { ...DEFAULT_KEYS, ...m.keys }; out.keys = { move: ['arrows', 'wasd', 'off'].includes(k.move) ? k.move : 'arrows' };
    for (const b of ['a', 'b', 'x', 'y', 'start']) out.keys[b] = KEY.test(k[b]) ? k[b] : '';
  }
  return out;
}

export class Store {
  constructor(dir) { this.dir = path.resolve(dir); this.root = path.join(this.dir, 'games'); this.games = new Map(); }
  async load() {
    await fs.mkdir(this.root, { recursive: true });
    for (const id of await fs.readdir(this.root)) {
      if (!ID.test(id)) continue;
      try { this.games.set(id, JSON.parse(await fs.readFile(path.join(this.root, id, 'meta.json'), 'utf8'))); }
      catch (e) { console.error(`Skipping "${id}": ${e.message}`); }
    }
  }
  get(id) { const g = this.games.get(id); if (!g) throw oops(404, 'No such game.'); return g; }
  at(id, ...p) { return path.join(this.root, id, ...p); }
  files(id, v = this.get(id).current) { return this.at(id, 'versions', String(v)); }
  saves(id) { return this.at(id, 'save'); }
  async write(g) { // write then rename, so a power cut cannot leave half a file
    this.games.set(g.id, g); const f = this.at(g.id, 'meta.json');
    const job = (this.queue || Promise.resolve()).catch(() => {}).then(async () => { const now = this.games.get(g.id); if (!now) return; await fs.writeFile(f + '.tmp', JSON.stringify(now, null, 2)); await fs.rename(f + '.tmp', f); });
    this.queue = job; return job;
  }
  async edit(id, m) { const g = { ...this.get(id), ...cleanMeta(m) }; await this.write(g); return g; }
  // Unpack files as the next version, without switching to it yet.
  async stage(id, files) {
    const old = this.games.get(id), n = Math.max(0, ...(old?.versions || []).map(v => v.n)) + 1, dir = this.files(id, n);
    await fs.rm(dir, { recursive: true, force: true }); let size = 0;
    for (const [name, data] of files) { const f = path.join(dir, name); if (!f.startsWith(dir + path.sep)) throw oops(400, `Bad file name: ${name}`); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, data); size += data.length; }
    await fs.mkdir(this.saves(id), { recursive: true });
    return { n, dir, size };
  }
  async unstage(id, n) { await fs.rm(this.files(id, n), { recursive: true, force: true }); if (!this.games.has(id)) await fs.rm(this.at(id), { recursive: true, force: true }); }
  async activate(id, n, info, meta) {
    const old = this.games.get(id), v = { n, at: new Date().toISOString(), ...info };
    const g = old ? { ...old, adult: !!(old.adult || meta.adult), current: n, versions: [...old.versions, v] } : { id, description: '', players: '1', controls: ['keyboard', 'mouse'], hidden: false, adult: false, phones: 'no', join: '', keys: DEFAULT_KEYS, plays: 0, last: null, cover: null, ...meta, added: v.at, current: n, versions: [v] };
    const drop = g.versions.slice(0, -KEEP); g.versions = g.versions.slice(-KEEP); await this.write(g);
    for (const d of drop) await fs.rm(this.files(id, d.n), { recursive: true, force: true });
    return g;
  }
  async use(id, n) { const g = this.get(id); if (!g.versions.some(v => v.n === n)) throw oops(404, 'That version is gone.'); await this.write({ ...g, current: n }); }
  async remove(id) { this.get(id); this.games.delete(id); await fs.rm(this.at(id), { recursive: true, force: true }); }
  async played(id) { const g = this.get(id); await this.write({ ...g, plays: (g.plays || 0) + 1, last: new Date().toISOString() }); }
  async cover(id, data) {
    const g = this.get(id), h = data.subarray(0, 12), is = (o, s) => h.toString('latin1', o, o + s.length) === s;
    const type = is(1, 'PNG') ? 'image/png' : h[0] === 0xff && h[1] === 0xd8 ? 'image/jpeg' : is(0, 'GIF8') ? 'image/gif' : is(0, 'RIFF') && is(8, 'WEBP') ? 'image/webp' : null;
    if (!type) throw oops(400, 'Covers must be PNG, JPEG, WebP or GIF.');
    await fs.writeFile(this.at(id, 'cover'), data); await this.write({ ...g, cover: { type, v: Date.now() } });
  }
  type(id, n) { const g = this.get(id), v = g.versions.find(v => v.n === (n ?? g.current)); return v; }
}
