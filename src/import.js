// Turns an uploaded .html or .zip into a checked list of files plus advice.
import { unzipSync } from 'fflate';
import { cleanMeta, oops, slug, ID } from './store.js';
const MAX = 300 * 1024 * 1024, MAX_FILES = 8000;
const dec = b => new TextDecoder().decode(b);

export function readUpload(name, data) {
  let files;
  if (/\.html?$/i.test(name)) files = new Map([['index.html', data]]);
  else if (/\.zip$/i.test(name)) files = unzip(data);
  else throw oops(400, 'Upload a single .html file or a .zip.');
  let man = {};
  if (files.has('game.json')) {
    try { man = JSON.parse(dec(files.get('game.json'))); } catch (e) { throw oops(400, `game.json is not valid JSON: ${e.message}`); }
    if (!man || typeof man !== 'object' || Array.isArray(man)) throw oops(400, 'game.json must be an object.');
  }
  const type = man.type || (files.has('index.html') ? 'html' : null);
  if (!type) throw oops(400, 'Found neither index.html nor game.json at the top of the zip.');
  if (!['html', 'server'].includes(type)) throw oops(400, `game.json: "type" must be "html" or "server", not "${type}".`);
  if (type === 'html' && !files.has('index.html')) throw oops(400, 'An "html" game needs index.html at the top of the zip.');
  let start = null;
  if (type === 'server') {
    start = String(man.start || 'server.js').replace(/^\.\//, '');
    if (!/\.[cm]?js$/.test(start) || !files.has(start)) throw oops(400, `game.json: "start" must name a JavaScript file in the zip. "${start}" was not found.`);
    if (files.has('package.json')) {
      let deps; try { deps = Object.keys(JSON.parse(dec(files.get('package.json'))).dependencies || {}); } catch { throw oops(400, 'package.json is not valid JSON.'); }
      const missing = deps.filter(d => !files.has(`node_modules/${d}/package.json`));
      if (missing.length) throw oops(400, `Missing dependencies: ${missing.join(', ')}. Run "npm install" and include node_modules in the zip.`);
    }
  }
  const html = files.has('index.html') ? dec(files.get('index.html')) : '', stem = name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const found = html.match(/<title[^>]*>([^<]{1,80})/i)?.[1].trim().replace(/&amp;/g, '&');
  const given = {}; for (const k of ['title', 'description', 'players', 'controls', 'keys', 'phones', 'join']) if (man[k] !== undefined) given[k] = man[k];
  const meta = cleanMeta({ title: found || stem || 'Untitled', phones: type === 'server' ? 'play' : 'no', ...given });
  const id = man.id !== undefined ? String(man.id) : slug(meta.title) || slug(stem) || 'game';
  if (!ID.test(id)) throw oops(400, 'game.json: "id" may only use lowercase letters, numbers and dashes.');
  if (!given.controls) { const all = [...files].filter(([f]) => /\.(html?|m?js)$/.test(f) && !f.startsWith('node_modules/')).map(([, b]) => dec(b)).join('\n'); meta.controls = guess(all); }
  return { files, id, meta, info: { type, start }, notes: advise(files, type, meta) };
}
function guess(code) {
  const c = []; if (/key(down|up|press)/i.test(code)) c.push('keyboard'); if (/mouse(down|move|up)|onclick|['"]click['"]|pointerdown/i.test(code)) c.push('mouse');
  if (/touchstart|pointerdown/i.test(code)) c.push('touch'); if (/getGamepads/.test(code)) c.push('gamepad'); return c.length ? c : ['mouse'];
}
function unzip(data) {
  let total = 0, count = 0, raw;
  try {
    raw = unzipSync(data, { filter: f => {
      if (f.name.endsWith('/') || /(^|\/)(__MACOSX|\.git|\.DS_Store)(\/|$)/.test(f.name)) return false;
      total += f.originalSize; count++;
      if (total > MAX || count > MAX_FILES) throw oops(413, 'The zip is too big once unpacked (limit 300 MB, 8000 files).');
      return true;
    } });
  } catch (e) { throw e.status ? e : oops(400, `Could not read the zip: ${e.message}`); }
  let names = Object.keys(raw);
  if (!names.length) throw oops(400, 'The zip is empty.');
  for (const n of names) if (n.includes('\\') || n.includes('\0') || n.startsWith('/') || n.split('/').some(p => p === '..' || p === '.' || p === '')) throw oops(400, `Bad file name in the zip: ${n}`);
  const top = names[0].split('/')[0] + '/', strip = names.every(n => n.startsWith(top)) ? top.length : 0; // people often zip the folder
  return new Map(names.map(n => [n.slice(strip), raw[n]]));
}
function advise(files, type, meta) {
  const notes = [], web = [...files].filter(([f]) => /\.(html?|css|m?js)$/.test(f) && !/(^|\/)(node_modules|vendor|test)\//.test(f)).map(([f, b]) => [f, dec(b)]);
  const where = (re, only = /./) => web.filter(([f, s]) => only.test(f) && re.test(s)).map(([f]) => f).slice(0, 3).join(', ');
  let f;
  if ((f = where(/saved from url=|_files\//i, /html?$/))) notes.push(`${f}: this looks like a browser "Save page as" copy. Its extra files may be missing. Upload the original file from Claude if you have it.`);
  if ((f = where(/\b(src|href)\s*=\s*["']\/(?!\/)/i, /html?$/))) notes.push(`${f}: a link starts with "/". Games live under /play/<id>/, so use relative links.`);
  if ((f = where(/\bfetch\(\s*["'`]\/(?!\/)/))) notes.push(`${f}: fetch() uses a path starting with "/". Use a relative path.`);
  if ((f = where(/new WebSocket\([^\n]*location\.host(\}?[`'"]?\s*\)|[^\n]{0,4}\/["'`])/))) notes.push(`${f}: the WebSocket address ignores the page's path, so it may not connect. Build it with new URL('./', location.href).`);
  if ((f = where(/<(script|link)[^>]+(src|href)\s*=\s*["'](https?:)?\/\/(?![^"']*w3\.org)/i, /html?$/))) notes.push(`${f}: loads files from the internet, so it will not work offline.`);
  if (type === 'server' && !web.some(([, s]) => /process\.env\.PORT|env\[['"]PORT/.test(s))) notes.push('Nothing reads process.env.PORT. The server must listen on that port.');
  if (!meta.controls.includes('gamepad')) notes.push('No controller support listed. The console will turn controller buttons into key presses instead.');
  return notes;
}
