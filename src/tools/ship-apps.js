// The ship's app deck: the desktop's shortcuts (the same list as the desktop theme), and opening one of them.
// The page only ever gets a name, a group, an icon and an id; it can open what is on this list and nothing else.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, showWindow, windows } from './apps.js';
import { kindOf } from './ship-files.js';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ship-apps.ps1');
let groupsFile = '', items = null, reading = null;
export function initShipApps(dataDir) { groupsFile = path.join(dataDir, 'desktop-groups.json'); }

function read() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return reading ||= new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-GroupsFile', groupsFile],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 40_000 }, (err, out) => {
        reading = null;
        if (err) return reject(new Error(`could not read the desktop's shortcuts: ${err.message.slice(0, 200)}`));
        try { items = JSON.parse(out.replace(/^\uFEFF/, '')).map((i) => ({ ...i, id: createHash('sha1').update(i.path).digest('hex').slice(0, 12) })); resolve(items); } catch (e) { reject(e); }
      });
  });
}
/** Every shortcut on the desktop. The last list is given at once and read again behind it, so new ones show next time. */
export async function shipApps() {
  const list = items ? (read().catch(() => {}), items) : await read();
  return list.map((i) => ({ ...i, view: viewOf(i)?.kind || '' })).map(({ id, name, group, dir, png, view }) => ({ id, name, group, dir, view, icon: png ? `data:image/png;base64,${png}` : '' }));
}

// what can also open inside the ship, in a floating window: a folder, a file it can show, a web page or a browser
function viewOf(i) {
  if (i.kind === 'shell') return i.target === 'thispc' || /^[a-z]:\\/i.test(i.target) ? { kind: 'folder', path: i.target } : null;
  if (i.dir) return { kind: 'folder', path: /^[a-z]:\\/i.test(i.target) ? i.target : i.path };
  if (/^https?:\/\//i.test(i.target)) return { kind: 'web', url: i.target };
  if (/\\(chrome|brave|msedge|firefox|opera|vivaldi|chrome_proxy|msedge_proxy)\.exe$/i.test(i.target)) { const url = /https?:\/\/[^\s"]+/i.exec(i.args || '')?.[0]; return url || !/--app/i.test(i.args || '') ? { kind: 'web', url: url || '' } : null; } // an installed web app doesn't say its address
  const file = /\.lnk$/i.test(i.path) ? i.target : i.path; const k = file ? kindOf(file) : 'other';
  return k !== 'other' && (k !== 'text' || /\.(txt|md|log|csv|json|srt)$/i.test(file)) ? { kind: 'file', path: file } : null; // a script or a saved web page keeps opening as it did
}
export async function shipView(id) { const i = (items || await read()).find((x) => x.id === id), v = i && viewOf(i); if (!v) throw new Error('that one only opens in its own window'); return { ...v, name: i.name }; }

// the program a shortcut starts, when it is one: its open window can then be found again
const program = (i) => { const m = /([^\\/]+)\.exe$/i.exec(i.target || ''); return m && !/^(update|launcher|steam|explorer|cmd|powershell|wscript|python|node)$/i.test(m[1]) ? m[1].toLowerCase() : ''; };
const windowFor = (i, list) => { const p = program(i); return p ? list.find((w) => String(w.process).toLowerCase() === p) : undefined; };
/** The ids of the shortcuts whose program has a window open now. */
export async function shipRunning() {
  if (!items) return [];
  const list = await windows();
  return items.filter((i) => windowFor(i, list)).map((i) => i.id);
}
/** Opens one from the list, or brings its window to the front when it is already open. */
export async function shipOpen(id) {
  const i = (items || await read()).find((x) => x.id === id);
  if (!i) throw new Error('that one is not on the desktop any more');
  const open = windowFor(i, await windows());
  if (open) return { name: i.name, how: 'shown', front: await showWindow(open) };
  // a place such as Downloads: its folder; "This PC" and the Recycle Bin by their Windows names
  await launch(i.kind === 'shell' && /^[a-z]:\\/i.test(i.target) ? i.target : i.path, { link: /^https?:/i.test(i.target) });
  return { name: i.name, how: 'opened' };
}
