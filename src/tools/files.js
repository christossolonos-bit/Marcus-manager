// Files: each agent has its own workspace folder. Anything outside it needs approval.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

let WORKSPACE;
export function initFiles(workspaceDir) {
  WORKSPACE = workspaceDir;
  fs.mkdirSync(WORKSPACE, { recursive: true });
}

export function workspaceOf(agentId) {
  const dir = path.join(WORKSPACE, agentId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Resolves a path for an agent. Relative paths live in its workspace. Returns { full, inside, shown }. */
export function resolvePath(agentId, p) {
  const ws = workspaceOf(agentId);
  const raw = String(p || '').trim().replace(/^["']|["']$/g, '');
  // "Downloads/bill.pdf" is Chris's own folder, unless the agent has one by that name (these can be kept in OneDrive)
  const own = !path.isAbsolute(raw) && /^(downloads|documents|desktop|pictures)(?=$|[\\/])/i.test(raw) && !fs.existsSync(path.join(ws, raw)) && [os.homedir(), path.join(os.homedir(), 'OneDrive')].map((h) => path.join(h, raw)).find((p) => fs.existsSync(p));
  const full = path.resolve(own || (path.isAbsolute(raw) ? raw : path.join(ws, raw || '.')));
  const inside = full === ws || full.startsWith(ws + path.sep);
  return { full, inside, shown: inside ? (path.relative(ws, full) || '.').replaceAll('\\', '/') : full };
}

const TEXT = /\.(txt|md|markdown|csv|tsv|json|log|ini|cfg|conf|yaml|yml|xml|html?|css|js|mjs|ts|py|bat|ps1|sh|srt|vtt)$/i;
const MAX_READ = 60_000;

export function listFiles(full) {
  if (!fs.existsSync(full)) return [];
  if (!fs.statSync(full).isDirectory()) throw new Error('That is a file, not a folder.');
  // newest first, so in a full Downloads folder the file he means is on the list
  const when = (e) => { try { return fs.statSync(path.join(full, e.name)).mtimeMs; } catch { return 0; } };
  return fs.readdirSync(full, { withFileTypes: true }).map((e) => ({ e, t: when(e) })).filter((x) => x.t).sort((a, b) => b.t - a.t).slice(0, 200).map(({ e }) => {
    const st = fs.statSync(path.join(full, e.name));
    return { name: e.name + (e.isDirectory() ? '/' : ''), size: e.isDirectory() ? undefined : st.size, modified: st.mtime.toISOString().slice(0, 16).replace('T', ' ') };
  });
}

export function readFile(full) {
  if (!fs.existsSync(full)) throw new Error('No such file.');
  const st = fs.statSync(full);
  if (st.isDirectory()) throw new Error('That is a folder; list it instead.');
  if (!TEXT.test(full) && st.size > 0) {
    const head = fs.readFileSync(full).subarray(0, 4000);
    if (head.includes(0)) throw new Error('That is not a text file, so it cannot be read here.');
  }
  const text = fs.readFileSync(full, 'utf8');
  return { text: text.slice(0, MAX_READ), truncated: text.length > MAX_READ, size: st.size };
}

export function writeFile(full, content, append = false) {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const text = String(content ?? '');
  if (text.length > 500_000) throw new Error('That is too much text for one file write.');
  if (append) fs.appendFileSync(full, (fs.existsSync(full) && !fs.readFileSync(full, 'utf8').endsWith('\n') ? '\n' : '') + text);
  else fs.writeFileSync(full, text);
  return fs.statSync(full).size;
}

/** Keeps a copy of a file that is about to be replaced, in the trash folder. */
export function keepCopy(full) { const trash = path.join(WORKSPACE, '.trash'); fs.mkdirSync(trash, { recursive: true }); fs.copyFileSync(full, path.join(trash, `${Date.now()}-${path.basename(full)}`)); }

/** "Deletes" by moving into workspace/.trash so nothing is lost by mistake. */
export function deleteFile(full) {
  if (!fs.existsSync(full)) throw new Error('No such file.');
  if (fs.statSync(full).isDirectory()) throw new Error('Only single files can be deleted.');
  const trash = path.join(WORKSPACE, '.trash');
  fs.mkdirSync(trash, { recursive: true });
  const dest = path.join(trash, `${Date.now()}-${path.basename(full)}`);
  try { fs.renameSync(full, dest); } catch { fs.copyFileSync(full, dest); fs.rmSync(full); }
  return dest;
}
