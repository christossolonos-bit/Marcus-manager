// Folders and files in the ship's floating windows. Only looking: nothing here changes, moves or deletes anything.
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './apps.js';

const KINDS = {
  image: { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon' },
  video: { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/mp4', mkv: 'video/x-matroska' },
  audio: { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', opus: 'audio/ogg', aac: 'audio/aac' },
  pdf: { pdf: 'application/pdf' },
};
const TEXT = /^(txt|md|log|csv|tsv|json|jsonl|xml|yml|yaml|ini|cfg|conf|toml|srt|vtt|html?|css|js|mjs|cjs|ts|tsx|jsx|py|java|c|h|cpp|cs|go|rs|rb|php|sh|sql|lua|bat|cmd|ps1|reg|vbs)$/;
// these start something when opened, so the ship shows them in their folder instead
const PROGRAM = /^(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|reg|lnk|url|jar|py|pyw|cpl|msc|inf|scf|dll|sys|gadget|application|appref-ms|chm|iso|img|vhdx?)$/;
const ext = (f) => path.extname(f).slice(1).toLowerCase();
export function kindOf(file) { const e = ext(file); for (const [k, list] of Object.entries(KINDS)) if (list[e]) return k; return TEXT.test(e) ? 'text' : 'other'; }

/** A full path on one of this PC's own drives; network addresses and odd device names are refused. */
function clean(p) {
  const s = path.win32.normalize(String(p || '')); if (!/^[a-z]:\\/i.test(s) || /[\0<>"|?*]/.test(s) || s.indexOf(':', 2) > 0) throw new Error('that is not a place on this PC'); return s;
}
const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('it did not answer')), ms))]);

export async function shipFolder(p) {
  if (!p || p === 'thispc') {
    const found = await Promise.all([...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map((d) => soon(fs.promises.statfs(`${d}:\\`), 1500).then((s) => ({ name: `Drive ${d}:`, path: `${d}:\\`, dir: true, kind: 'drive', free: s.bavail * s.bsize, size: s.blocks * s.bsize }), () => null)));
    return { path: 'thispc', name: 'This PC', parent: null, items: found.filter(Boolean) };
  }
  const full = clean(p); let list; try { list = await soon(fs.promises.readdir(full, { withFileTypes: true }), 8000); } catch (e) { throw new Error(/EPERM|EACCES/.test(e.code) ? 'Windows does not allow looking in here' : e.code === 'ENOENT' ? 'that folder is not there any more' : e.message); }
  const all = list.filter((d) => !/^(\$|desktop\.ini$|thumbs\.db$|ntuser)|^\./i.test(d.name) && d.name !== 'System Volume Information'), items = [];
  for (let i = 0; i < Math.min(all.length, 3000); i += 200) items.push(...(await Promise.all(all.slice(i, Math.min(i + 200, 3000)).map(async (d) => { const file = path.win32.join(full, d.name), s = await fs.promises.stat(file).catch(() => null); if (!s) return null; const dir = s.isDirectory(); return { name: d.name, path: file, dir, kind: dir ? 'folder' : kindOf(d.name), size: dir ? undefined : s.size, at: s.mtimeMs }; }))).filter(Boolean));
  const up = path.win32.dirname(full); return { path: full, name: path.win32.basename(full) || full, parent: up === full ? 'thispc' : up, items, more: all.length - Math.min(all.length, 3000) };
}
/** The beginning of a text file, whatever its encoding. */
export async function shipText(p) {
  const full = clean(p), f = await fs.promises.open(full, 'r'); try {
    const { size } = await f.stat(), b = Buffer.alloc(Math.min(size, 400_000)); await f.read(b, 0, b.length, 0);
    const text = b[0] === 0xff && b[1] === 0xfe ? new TextDecoder('utf-16le').decode(b) : b[0] === 0xfe && b[1] === 0xff ? new TextDecoder('utf-16be').decode(b) : (() => { try { return new TextDecoder('utf-8', { fatal: size <= b.length }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } })();
    return { text, cut: size > b.length };
  } finally { await f.close(); }
}
/** Sends a picture, a video, a sound or a PDF, in parts when the player asks for a part. Nothing else goes out this way. */
export async function shipFile(req, res, p) {
  const full = clean(p), kind = kindOf(full), type = KINDS[kind]?.[ext(full)]; if (!type) throw new Error('this kind of file is not shown here');
  const { size, mtimeMs } = await fs.promises.stat(full), head = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-cache', ETag: `"${size}-${Math.round(mtimeMs)}"`, 'Cross-Origin-Resource-Policy': 'same-origin' };
  if (kind !== 'pdf') head['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"; // a picture can't run anything
  if (req.headers['if-none-match'] === head.ETag) { res.writeHead(304, head); return res.end(); }
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); let from = 0, to = size - 1, code = 200;
  if (r && (r[1] || r[2])) { if (r[1]) { from = Number(r[1]); if (r[2]) to = Math.min(to, Number(r[2])); } else from = Math.max(0, size - Number(r[2])); if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); } code = 206; head['Content-Range'] = `bytes ${from}-${to}/${size}`; }
  res.writeHead(code, { ...head, 'Content-Length': size ? to - from + 1 : 0 }); if (!size) return res.end();
  const s = fs.createReadStream(full, { start: from, end: to }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res);
}
/** Opens a file in its own Windows app. Programs and scripts are not started: their folder opens. */
export async function shipFileOpen(p) {
  const full = clean(p), s = await fs.promises.stat(full).catch(() => null); if (!s) throw new Error('it is not there any more');
  const program = !s.isDirectory() && (PROGRAM.test(ext(full)) || !ext(full)); await launch(program ? path.win32.dirname(full) : full); return { how: program ? 'folder' : 'opened' };
}
