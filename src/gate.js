// The grown-ups' section. Locked devices are never told these games exist, and the server refuses to serve them.
import crypto from 'node:crypto';
import { oops } from './store.js';
const NAME = 'shelf_unlock', PASS_LINK = 10 * 60e3, PASS = 12 * 3600e3, TRIES = 5, WINDOW = 5 * 60e3;
const sha = s => crypto.createHash('sha256').update(s).digest(), token = () => crypto.randomBytes(16).toString('base64url');

export class Gate {
  constructor(store, { pin = '', minutes = 30 } = {}) {
    this.store = store; this.pin = /^\d{4,12}$/.test(pin) ? sha(pin) : null; this.idle = minutes * 60e3; this.sessions = new Map(); this.links = new Map(); this.fails = [];
  }
  session(req) { return this.sessions.get(new RegExp(`(?:^|;\\s*)${NAME}=([\\w-]{22})`).exec(req.headers.cookie || '')?.[1]); }
  // Unlocked while a grown-ups' game is connected, and for a while after it was last used.
  unlocked(req) { const s = this.session(req); return !!s && s.until > 0 && (s.open > 0 || s.until > Date.now()); }
  allows(req, id) { return !this.store.get(id).adult || this.unlocked(req) || (this.session(req)?.passes.get(id) || 0) > Date.now(); }
  touch(req, id) { if (this.store.get(id).adult && this.unlocked(req)) this.session(req).until = Date.now() + this.idle; }
  hold(req, id, sock) { // a live game keeps this device unlocked
    if (!this.store.get(id).adult || !this.unlocked(req)) return; const s = this.session(req); s.open++; sock.once('close', () => { s.open--; if (s.until) s.until = Date.now() + this.idle; });
  }
  start(req, res) {
    const now = Date.now(); for (const [k, s] of this.sessions) if (!s.open && s.until < now && ![...s.passes.values()].some(t => t > now)) this.sessions.delete(k);
    let s = this.session(req); if (s) return s;
    const id = token(), secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : ''; s = { until: 0, open: 0, passes: new Map() }; this.sessions.set(id, s);
    res.setHeader('set-cookie', `${NAME}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PASS / 1000}${secure}`); return s;
  }
  unlock(req, res, pin) {
    const now = Date.now(); this.fails = this.fails.filter(t => t > now - WINDOW); if (!this.pin) throw oops(403, 'No PIN has been set up yet.');
    if (this.fails.length >= TRIES) throw oops(429, 'Too many wrong PINs. Try again in 5 minutes.');
    if (!crypto.timingSafeEqual(sha(String(pin)), this.pin)) { this.fails.push(now); throw oops(401, 'Wrong PIN.'); }
    this.start(req, res).until = now + this.idle;
  }
  lock(req) { const s = this.session(req); if (s) { s.until = 0; s.passes.clear(); } }
  // A QR code shown by an unlocked screen lets a phone into that one game, without the PIN.
  link(req, id) {
    if (!this.unlocked(req)) throw oops(403, 'Locked.'); const now = Date.now(); for (const [k, l] of this.links) if (l.until < now) this.links.delete(k);
    const t = token(); this.links.set(t, { id, until: now + PASS_LINK }); return t;
  }
  redeem(req, res, id, t) { const l = this.links.get(t); if (!l || l.id !== id || l.until < Date.now()) return; this.start(req, res).passes.set(id, Date.now() + PASS); }
  state(req) { return !this.pin || ![...this.store.games.values()].some(g => g.adult && !g.hidden) ? 'none' : this.unlocked(req) ? 'open' : 'locked'; }
}
