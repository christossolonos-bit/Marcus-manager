// The browser in the ship's floating windows: a hidden Microsoft Edge with a profile of its own (data/ship-browser), so
// Chris's everyday browser and the agents' browser are never touched. It is driven through a pipe that only this
// program holds (no open port), and it ends with it. Pages come out as pictures; his clicks and keys go in through the
// browser's own test interface, never through Windows. What he types is not kept or written to a log.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { checkUrl } from './browser.js';

const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
const MAX = 3; // windows at the same time
let profile = '', tell = () => {}, b = null, starting = null;
const wins = new Map(); // id -> { id, target, session, title, url, loading, back, forward, w, h, res, frame … }
export function initShipWeb(dataDir, onChange) { profile = path.join(dataDir, 'ship-browser'); tell = onChange; }

function start() {
  return starting ||= (async () => {
    const exe = process.env.BROWSER_PATH || EDGE.find((p) => fs.existsSync(p)); if (!exe) throw new Error('Microsoft Edge was not found on this PC');
    fs.mkdirSync(profile, { recursive: true }); // (Edge starts itself a second time unless told not to, and the pipe would be lost)
    const proc = spawn(exe, ['--headless=new', '--edge-skip-compat-layer-relaunch', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeStartupBoost,Translate', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    const me = b = { proc, in: proc.stdio[3], pending: new Map(), next: 1 }; let rest = [];
    const gone = () => { if (b === me) { b = null; starting = null; } for (const p of me.pending.values()) p.no(new Error('the browser closed')); me.pending.clear(); for (const w of [...wins.values()]) if (w.of === me) drop(w); };
    proc.on('exit', gone); proc.on('error', gone); me.in.on('error', () => {}); proc.stdio[4].on('error', () => {});
    proc.stdio[4].on('data', (chunk) => { let i; while ((i = chunk.indexOf(0)) >= 0) { rest.push(chunk.subarray(0, i)); chunk = chunk.subarray(i + 1); const m = JSON.parse(Buffer.concat(rest).toString('utf8')); rest = []; receive(me, m); } if (chunk.length) rest.push(chunk); });
    const v = await send('Browser.getVersion');
    me.agent = v.userAgent.replace(/Headless(Edg|Chrome)/g, '$1'); // sites give the normal page, as this same Edge gets with a window
    await send('Target.setDiscoverTargets', { discover: true }); await send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true });
    me.first = (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page').map((t) => t.targetId); return me;
  })().catch((e) => { starting = null; try { b?.proc.kill(); } catch { /* already gone */ } throw e; });
}
function send(method, params = {}, sessionId) {
  const me = b; if (!me) return Promise.reject(new Error('the browser is not open'));
  return new Promise((yes, no) => { const id = me.next++, timer = setTimeout(() => { me.pending.delete(id); no(new Error('the browser did not answer')); }, 20_000); me.pending.set(id, { yes: (v) => { clearTimeout(timer); yes(v); }, no: (e) => { clearTimeout(timer); no(e); } }); me.in.write(`${JSON.stringify({ id, method, params, sessionId })}\0`); });
}
const run = (w, fn, ...args) => send('Runtime.evaluate', { expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`, returnByValue: true, userGesture: true }, w.session).then((r) => r.result?.value);
const view = (w, extra = {}) => ({ id: w.id, title: w.title, url: w.url === 'about:blank' ? '' : w.url, loading: w.loading, back: w.back, forward: w.forward, dialog: w.dialog, ...extra });
const say = (w, extra) => tell(view(w, extra));
function receive(me, m) {
  if (m.id) { const p = me.pending.get(m.id); me.pending.delete(m.id); return m.error ? p?.no(new Error(m.error.message)) : p?.yes(m.result); }
  const p = m.params, w = m.sessionId ? [...wins.values()].find((x) => x.session === m.sessionId) : null;
  if (m.method === 'Target.targetInfoChanged') { const x = [...wins.values()].find((y) => y.target === p.targetInfo.targetId); if (x && x.url !== p.targetInfo.url) { x.url = p.targetInfo.url; history(x); } } else if (m.method === 'Target.targetDestroyed') { const x = [...wins.values()].find((y) => y.target === p.targetId); if (x) drop(x); } else if (m.method === 'Target.targetCreated' && p.targetInfo.type === 'page' && p.targetInfo.openerId) { // a page opened another one: it gets a window too
    const by = [...wins.values()].find((y) => y.target === p.targetInfo.openerId); if (!by) return; if (wins.size >= MAX) { send('Target.closeTarget', { targetId: p.targetInfo.targetId }).catch(() => {}); return say(by, { note: `It wants to open another window, but ${MAX} are open already.` }); }
    adopt(p.targetInfo.targetId, by.w, by.h).then((n) => say(n, { opened: by.id })).catch(() => {});
  } else if (m.method === 'Browser.downloadWillBegin') { const x = [...wins.values()].at(-1); if (x) say(x, { note: 'Downloading is off in here. Open the page in your own browser for that.' }); }
  if (!w) return;
  if (m.method === 'Page.screencastFrame') { w.frame = Buffer.from(p.data, 'base64'); w.ack = p.sessionId; flush(w); } else if (m.method === 'Page.frameStartedLoading' && p.frameId === w.target) { w.loading = true; say(w); } else if (m.method === 'Page.frameStoppedLoading' && p.frameId === w.target) { w.loading = false; history(w); } else if (m.method === 'Page.frameNavigated' && !p.frame.parentId) { w.url = p.frame.url; history(w); } else if (m.method === 'Page.javascriptDialogOpening') { w.dialog = { type: p.type, text: String(p.message).slice(0, 600), value: p.defaultPrompt || '' }; say(w); } else if (m.method === 'Page.javascriptDialogClosed') { w.dialog = null; say(w); } else if (m.method === 'Page.fileChooserOpened') say(w, { note: 'Choosing a file does not work in here. Open the page in your own browser for that.' });
}
async function history(w, quiet) { // where it is, its title, and whether back and forward lead anywhere
  const h = await send('Page.getNavigationHistory', {}, w.session).catch(() => null), was = JSON.stringify(view(w)), now = h?.entries[h.currentIndex];
  if (now) { w.back = h.currentIndex > 0 && h.entries[h.currentIndex - 1].url !== 'about:blank'; w.forward = h.currentIndex < h.entries.length - 1; w.url = now.url; w.title = now.title; }
  if (!quiet || JSON.stringify(view(w)) !== was) say(w);
}
setInterval(() => { for (const w of wins.values()) if (w.res && w.session && !w.dialog) history(w, true); }, 1500).unref(); // titles change without any news
// one picture at a time: the next is asked for when the last one has gone out, so a slow moment never piles up
function flush(w) { if (!w.frame) return; if (w.res) { if (w.res.writableNeedDrain) { w.res.once('drain', () => flush(w)); return; } const n = Buffer.alloc(4); n.writeUInt32LE(w.frame.length); w.res.write(n); w.res.write(w.frame); } if (w.ack != null) { send('Page.screencastFrameAck', { sessionId: w.ack }, w.session).catch(() => {}); w.ack = null; } }
async function adopt(target, width, height) {
  const w = { id: randomUUID(), of: b, target, title: '', url: '', loading: true, back: false, forward: false, w: width, h: height, dialog: null, quiet: null };
  wins.set(w.id, w);
  try {
    w.session = (await send('Target.attachToTarget', { targetId: target, flatten: true })).sessionId;
    await Promise.all([send('Page.enable', {}, w.session), send('Emulation.setUserAgentOverride', { userAgent: b.agent }, w.session), send('Page.setInterceptFileChooserDialog', { enabled: true }, w.session).catch(() => {}), size(w, width, height)]);
    await cast(w); idle(w); return w;
  } catch (e) { drop(w); throw e; }
}
const cast = (w) => send('Page.startScreencast', { format: 'jpeg', quality: 72, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 }, w.session);
const size = (w, width, height) => { w.w = Math.round(Math.max(320, Math.min(1900, width || 1100))); w.h = Math.round(Math.max(240, Math.min(1150, height || 700))); return send('Emulation.setDeviceMetricsOverride', { width: w.w, height: w.h, deviceScaleFactor: 1, mobile: false }, w.session); };
function idle(w) { clearTimeout(w.quiet); w.quiet = setTimeout(() => shipWebClose(w.id), 20_000); } // nobody is looking any more: the ship was closed
function drop(w) { if (!wins.delete(w.id)) return; clearTimeout(w.quiet); w.res?.end(); tell({ id: w.id, closed: true }); if (!wins.size && b) { const me = b; setTimeout(() => { if (b === me && !wins.size) stopShipWeb(); }, 20_000).unref(); } }
const need = (id) => { const w = wins.get(id); if (!w) throw new Error('that window is closed'); return w; };

const address = (text) => { const t = String(text || '').trim(); if (!t) return 'about:blank'; if (/^https?:\/\//i.test(t)) return checkUrl(t); if (/^[^\s/]+\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(t) && !/@/.test(t.split('/')[0])) return checkUrl(`https://${t}`); if (/^[a-z][a-z0-9+.-]*:\S/i.test(t) && !/\s/.test(t)) throw new Error('only normal web addresses open in here'); return `https://www.google.com/search?q=${encodeURIComponent(t)}`; };
export async function shipWebOpen({ url, w, h }) {
  const to = address(url); if (wins.size >= MAX) throw new Error(`${MAX} browser windows are open already`); await start();
  const target = b.first.shift() || (await send('Target.createTarget', { url: 'about:blank', newWindow: true })).targetId; const win = await adopt(target, w, h); win.loading = false;
  if (to !== 'about:blank') send('Page.navigate', { url: to }, win.session).then((r) => r.errorText && say(win, { note: `It could not be opened: ${r.errorText.replace(/^net::/, '')}` })).catch(() => {}); return view(win);
}
export const shipWebClose = async (id) => { const w = wins.get(id); if (!w) return; const t = w.target; drop(w); await send('Target.closeTarget', { targetId: t }).catch(() => {}); };
/** The page as a running picture: each one is its length (4 bytes) and then a JPEG. */
export function shipWebPicture(id, res) {
  const w = need(id); w.res?.end(); clearTimeout(w.quiet); w.res = res; res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' }); res.flushHeaders(); flush(w);
  res.on('close', () => { if (w.res === res) { w.res = null; if (wins.has(id)) idle(w); } });
}
const BUTTON = { 0: 'left', 1: 'middle', 2: 'right' };
/** What he did in the window, in order. */
export async function shipWebInput(id, events) {
  const w = need(id); let answer = {};
  for (const e of (Array.isArray(events) ? events : []).slice(0, 200)) {
    const mods = Number(e.mods) || 0, x = Math.max(0, Math.min(1, Number(e.x) || 0)) * w.w, y = Math.max(0, Math.min(1, Number(e.y) || 0)) * w.h;
    const mouse = (type, more) => send('Input.dispatchMouseEvent', { type, x, y, modifiers: mods, ...more }, w.session);
    if (e.t === 'move') mouse('mouseMoved', { buttons: e.held ? 1 : 0, button: e.held ? 'left' : 'none' }).catch(() => {});
    else if (e.t === 'down') {
      if (!e.b) { const list = await run(w, pickList, x, y).catch(() => null); if (list) { answer = { list }; continue; } } // a drop-down list is drawn outside the page, so the ship shows it
      await mouse('mousePressed', { button: BUTTON[e.b] || 'left', buttons: 1, clickCount: Math.min(3, Number(e.n) || 1) });
    } else if (e.t === 'up') await mouse('mouseReleased', { button: BUTTON[e.b] || 'left', clickCount: Math.min(3, Number(e.n) || 1) });
    else if (e.t === 'wheel') mouse('mouseWheel', { deltaX: Number(e.dx) || 0, deltaY: Number(e.dy) || 0 }).catch(() => {});
    else if (e.t === 'text') await send('Input.insertText', { text: String(e.text || '').slice(0, 100_000) }, w.session);
    else if (e.t === 'keydown' || e.t === 'keyup') { const text = e.t === 'keydown' ? (e.key === 'Enter' ? '\r' : String(e.key).length === 1 && !(mods & 2 && !(mods & 1)) ? e.key : undefined) : undefined; await send('Input.dispatchKeyEvent', { type: e.t === 'keyup' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', key: String(e.key), code: String(e.code || ''), windowsVirtualKeyCode: Number(e.vk) || 0, nativeVirtualKeyCode: Number(e.vk) || 0, modifiers: mods, text, unmodifiedText: text }, w.session); } else if (e.t === 'choose') await run(w, chooseItem, Number(e.i));
  }
  return answer;
}
/* these two run inside the page */
function pickList(x, y) { const s = document.elementFromPoint(x, y)?.closest?.('select'); if (!s || s.disabled || s.multiple || s.size > 1) return null; window.__shipList = s; s.focus(); const r = s.getBoundingClientRect(); return { x: r.left / innerWidth, y: r.bottom / innerHeight, at: s.selectedIndex, items: [...s.options].slice(0, 400).map((o) => ({ text: o.label || o.text, off: o.disabled })) }; }
function chooseItem(i) { const s = window.__shipList; if (!s || !s.options[i] || s.options[i].disabled) return; s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }
export async function shipWebDo(id, { action, url, w: width, h: height, ok, text }) {
  const w = need(id);
  if (action === 'go') { const r = await send('Page.navigate', { url: address(url) }, w.session); if (r.errorText && r.errorText !== 'net::ERR_ABORTED') throw new Error(`it could not be opened (${r.errorText.replace(/^net::/, '')})`); } else if (action === 'reload') await send('Page.reload', {}, w.session); else if (action === 'stop') await send('Page.stopLoading', {}, w.session);
  else if (action === 'back' || action === 'forward') { const h = await send('Page.getNavigationHistory', {}, w.session), to = h.entries[h.currentIndex + (action === 'back' ? -1 : 1)]; if (to) await send('Page.navigateToHistoryEntry', { entryId: to.id }, w.session); } else if (action === 'size') await size(w, width, height);
  else if (action === 'dialog') await send('Page.handleJavaScriptDialog', { accept: !!ok, promptText: text == null ? undefined : String(text) }, w.session); else if (action === 'copy') return { text: await run(w, () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.type !== 'password' && a.selectionStart != null ? a.value.slice(a.selectionStart, a.selectionEnd) : String(getSelection()); }) || '' }; else throw new Error('unknown action'); return view(w);
}
export function stopShipWeb() { const me = b; if (!me) return; b = null; starting = null; me.in.end(`${JSON.stringify({ id: 1e9, method: 'Browser.close' })}\0`); setTimeout(() => { try { me.proc.kill(); } catch { /* closed */ } }, 4000).unref(); }
