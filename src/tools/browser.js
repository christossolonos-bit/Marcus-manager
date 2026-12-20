// The agents' own browser: a real, visible Microsoft Edge window with its own profile
// (data/browser-profile), driven through the DevTools protocol. Chris's everyday browser,
// tabs and saved passwords are never touched. Sign-ins made in this window are remembered.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

let profileDir = '';
let port = 9333;
let exe = '';
let conn = null; // { ws, targetId, pending, nextId }
let queue = Promise.resolve();
let lastDialog = ''; // a pop-up box the page showed (alert/confirm), reported on the next look

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

let settingsFile = '';
let speed = 'fast'; // 'fast': shorter waits and several steps at once; 'careful': one step at a time, full waits

export function initBrowser(dataDir) {
  profileDir = path.join(dataDir, 'browser-profile');
  settingsFile = path.join(dataDir, 'settings.json');
  try { speed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).browserSpeed === 'careful' ? 'careful' : 'fast'; } catch { /* default */ }
  port = Number(process.env.BROWSER_DEBUG_PORT || 9333);
  exe = process.env.BROWSER_PATH || EDGE_PATHS.find((p) => fs.existsSync(p)) || '';
}
export const browserAvailable = () => !!exe;
export const getSpeed = () => speed;
export function setSpeed(v) {
  speed = v === 'careful' ? 'careful' : 'fast';
  let all = {};
  try { all = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { /* new file */ }
  fs.writeFileSync(settingsFile, JSON.stringify({ ...all, browserSpeed: speed }, null, 2));
  return speed;
}
const fast = () => speed === 'fast';

/** Runs browser jobs one at a time, so two agents never click in the same window at once. */
export function withBrowser(job) {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const debugJson = async (p) => (await fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(2000) })).json();

async function isRunning() {
  try { await debugJson('/json/version'); return true; } catch { return false; }
}

async function launch() {
  if (!exe) throw new Error('Microsoft Edge was not found on this computer.');
  fs.mkdirSync(profileDir, { recursive: true });
  const child = spawn(exe, [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeStartupBoost',
    '--window-size=1280,900', '--new-window', 'about:blank',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 40; i++) { await sleep(250); if (await isRunning()) return; }
  throw new Error('The browser window did not start.');
}

async function pages() {
  return (await debugJson('/json/list')).filter((t) => t.type === 'page' && !t.url.startsWith('devtools://'));
}

function attach(target) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const c = { ws, targetId: target.id, pending: new Map(), nextId: 1 };
    ws.onopen = () => { conn = c; resolve(c); };
    ws.onerror = () => reject(new Error('Could not connect to the browser window.'));
    ws.onclose = () => {
      if (conn === c) conn = null;
      for (const p of c.pending.values()) p.reject(new Error('The browser tab was closed.'));
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      // While we are attached, Edge hands pop-up boxes to us instead of showing them, and the
      // page (and closing the window) waits until they are answered. So answer them at once:
      // "Leave site?" and alerts are accepted, confirm/prompt boxes are cancelled (the safe choice).
      // Live view: a frame of the tab (kept in memory only, never saved); Edge waits for the ack.
      if (msg.method === 'Page.screencastFrame') {
        c.ws.send(JSON.stringify({ id: c.nextId++, method: 'Page.screencastFrameAck', params: { sessionId: msg.params.sessionId } }));
        gotFrame(Buffer.from(msg.params.data, 'base64'));
        return;
      }
      if (msg.method === 'Page.javascriptDialogOpening') {
        const { type, message } = msg.params;
        const accept = type === 'beforeunload' || type === 'alert';
        if (type !== 'beforeunload') lastDialog = `The page showed a ${type} box saying "${String(message).slice(0, 200)}"${accept ? '' : ' (it was cancelled for safety)'}.`;
        c.ws.send(JSON.stringify({ id: c.nextId++, method: 'Page.handleJavaScriptDialog', params: { accept } }));
        return;
      }
      const p = msg.id && c.pending.get(msg.id);
      if (!p) return;
      c.pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    };
  });
}

function send(method, params = {}) {
  const c = conn;
  if (!c) return Promise.reject(new Error('The browser is not open.'));
  return new Promise((resolve, reject) => {
    const id = c.nextId++;
    const timer = setTimeout(() => { c.pending.delete(id); reject(new Error(`The browser did not answer (${method}).`)); }, 20000);
    c.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    c.ws.send(JSON.stringify({ id, method, params }));
  });
}

/** Makes sure the window is open and we are attached to its current tab. */
async function ensure({ front = false } = {}) {
  let launched = false;
  if (!await isRunning()) { await launch(); launched = true; }
  const list = await pages();
  if (!list.length) {
    await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    return ensure({ front });
  }
  if (!conn || !list.some((t) => t.id === conn.targetId)) {
    conn?.ws.close();
    await attach(list[0]);
    await send('Page.enable');
    await send('Runtime.enable');
  }
  if (front || launched) await send('Page.bringToFront').catch(() => {});
  return launched;
}

async function evaluate(fnSource, ...args) {
  const expr = `(${fnSource})(${args.map((a) => JSON.stringify(a)).join(',')})`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'Page script failed');
  return r.result.value;
}

async function settle(ms = 15000) {
  const end = Date.now() + ms;
  await sleep(fast() ? 200 : 400);
  while (Date.now() < end) {
    try { if (await evaluate(() => document.readyState) === 'complete') break; } catch { /* navigating */ }
    await sleep(fast() ? 150 : 300);
  }
  await sleep(fast() ? 250 : 600);
}

/** After a click, a link may have opened a new tab: follow it. */
async function followNewTab(before) {
  await sleep(fast() ? 250 : 500);
  const now = await pages();
  const fresh = now.find((t) => !before.has(t.id));
  if (fresh) {
    conn?.ws.close();
    await attach(fresh);
    await send('Page.enable');
    await send('Runtime.enable');
  }
}

// ---------- public actions ----------
export function checkUrl(raw) {
  let s = String(raw || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  const u = new URL(s);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only normal web addresses (http/https) can be opened.');
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1)/i.test(u.hostname)) throw new Error('Local network addresses cannot be opened.');
  return u.href;
}

const tabSeen = new Map(); // tab id -> order it was first seen

/** The open tabs, numbered from 1 (the one the agent works in is marked). Empty when the window is closed. */
export async function tabs() {
  if (!await isRunning()) return [];
  // the browser lists the last-used tab first; number them in the order they were opened instead
  const list = await pages();
  for (const t of [...list].reverse()) if (!tabSeen.has(t.id)) tabSeen.set(t.id, tabSeen.size);
  list.sort((a, b) => tabSeen.get(a.id) - tabSeen.get(b.id));
  return list.map((t, i) => ({ n: i + 1, id: t.id, title: t.title || '(no title)', url: t.url, current: conn?.targetId === t.id }));
}

function pickTab(list, which) {
  const q = String(which ?? '').trim().toLowerCase();
  return !q || /^(this|current|that|it)$/.test(q) ? (list.find((x) => x.current) || list.at(-1))
    : /^\d+$/.test(q) ? list[Number(q) - 1]
    : list.find((x) => x.title.toLowerCase().includes(q) || x.url.toLowerCase().includes(q));
}

/** Switches to a tab (by number or words from its title/address): it comes to the front and the agent works in it. */
export async function switchTab(which) {
  const list = await tabs();
  const t = list.length ? pickTab(list, which) : null;
  if (!t) return { page: null, list };
  if (conn?.targetId !== t.id) {
    conn?.ws.close(); conn = null;
    await attach((await pages()).find((p) => p.id === t.id));
    await send('Page.enable');
    await send('Runtime.enable');
  }
  await fetch(`http://127.0.0.1:${port}/json/activate/${t.id}`).catch(() => {});
  await send('Page.bringToFront').catch(() => {});
  return { page: await look(), list };
}

/** Opens a site in a new tab and works there. */
export async function openInNewTab(url) {
  await ensure();
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  conn?.ws.close(); conn = null;
  await attach(t);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.bringToFront').catch(() => {});
  return open(url);
}

/** Closes one tab: by number, by words in its title or address, or the current one when nothing is given. */
export async function closeTab(which) {
  const list = await tabs();
  if (!list.length) return { closed: null, left: [] };
  const t = pickTab(list, which);
  if (!t) return { closed: null, left: list };
  if (conn?.targetId === t.id) { conn.ws.close(); conn = null; }
  await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => {});
  await sleep(400);
  return { closed: t, left: await tabs() };
}

/** Closes the whole browser window (all its tabs). Sign-ins are kept for next time. */
export async function closeBrowser() {
  if (!await isRunning()) return false;
  conn?.ws.close(); conn = null;
  const { webSocketDebuggerUrl } = await debugJson('/json/version');
  await new Promise((resolve) => {
    const ws = new WebSocket(webSocketDebuggerUrl);
    const done = () => { try { ws.close(); } catch {} resolve(); };
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    ws.onmessage = done; ws.onerror = done; ws.onclose = done;
    setTimeout(done, 3000);
  });
  for (let i = 0; i < 20 && await isRunning(); i++) await sleep(250);
  return true;
}

export async function showWindow() {
  await ensure({ front: true });
  return { ok: true };
}

export async function open(url) {
  await ensure();
  const nav = await send('Page.navigate', { url: checkUrl(url) });
  if (nav?.errorText) throw new Error(`The site didn't load (${nav.errorText}). It may be down or blocking visitors; try another site.`);
  await settle();
  const page = await look();
  if (/^chrome-error:/.test(page.url)) throw new Error("The site didn't load. It may be down or blocking visitors; try another site.");
  return page;
}

const LOOK = (max) => {
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=combobox],[role=searchbox],[contenteditable=""],[contenteditable=true]';
  document.querySelectorAll('[data-ai-n]').forEach((e) => e.removeAttribute('data-ai-n'));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(e);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
  };
  const items = [];
  let n = 0;
  for (const e of document.querySelectorAll(sel)) {
    if (items.length >= max) break;
    if (!visible(e) || e.closest('[aria-hidden=true]')) continue;
    const tag = e.tagName.toLowerCase();
    const type = (e.getAttribute('type') || '').toLowerCase();
    const role = e.getAttribute('role');
    let label = clean(e.getAttribute('aria-label') || (tag === 'input' || tag === 'textarea' || tag === 'select' ? '' : e.innerText) || e.getAttribute('title') || e.getAttribute('alt') || e.querySelector('img')?.alt || '');
    if (!label && e.id) label = clean(document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText);
    if (!label && (tag === 'input' || tag === 'textarea')) label = clean(e.closest('label')?.innerText);
    const place = clean(e.getAttribute('placeholder'));
    let kind;
    if (tag === 'a') kind = 'link';
    else if (tag === 'select') kind = 'dropdown';
    else if (tag === 'textarea' || e.isContentEditable) kind = 'text box';
    else if (tag === 'input') kind = type === 'password' ? 'PASSWORD box' : ['checkbox', 'radio'].includes(type) ? type : ['submit', 'button', 'reset', 'image'].includes(type) ? 'button' : `${type || 'text'} box`;
    else kind = role || 'button';
    let extra = '';
    if (tag === 'input' && ['checkbox', 'radio'].includes(type)) extra = e.checked ? ' [ticked]' : ' [not ticked]';
    else if (tag === 'select') extra = ` [chosen: ${clean(e.options[e.selectedIndex]?.text)}; options: ${[...e.options].slice(0, 12).map((o) => clean(o.text)).join(' | ')}]`;
    else if ((tag === 'input' || tag === 'textarea') && type !== 'password' && e.value && !['submit', 'button'].includes(type)) extra = ` [contains: "${clean(e.value).slice(0, 60)}"]`;
    else if (['submit', 'button'].includes(type) && e.value) label = label || clean(e.value);
    n++;
    e.setAttribute('data-ai-n', String(n));
    const r = e.getBoundingClientRect();
    const where = r.bottom < 0 ? ' (above)' : r.top > innerHeight ? ' (below, scroll down)' : '';
    items.push(`[${n}] ${kind}: ${(label || place || '(no label)').slice(0, 90)}${place && label ? ` (hint: ${place.slice(0, 40)})` : ''}${extra}${where}`);
  }
  const text = clean(document.body?.innerText || '').slice(0, 7000);
  const scroll = Math.round(scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight) * 100) || 0;
  return { title: document.title, url: location.href, text, items, scroll };
};

export async function look() {
  await ensure();
  const page = await evaluate(LOOK.toString(), 150);
  if (lastDialog) { page.text = `(${lastDialog})\n${page.text}`; lastDialog = ''; }
  return page;
}

const INFO = (n) => {
  const e = document.querySelector(`[data-ai-n="${n}"]`);
  if (!e) return null;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const tag = e.tagName.toLowerCase();
  const form = e.form || e.closest('form');
  const attrs = ['type', 'name', 'id', 'autocomplete', 'inputmode', 'aria-label', 'placeholder'].map((a) => e.getAttribute(a) || '').join(' ').toLowerCase();
  return {
    tag, type: (e.getAttribute('type') || '').toLowerCase(), attrs,
    label: clean(e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || '').slice(0, 120),
    inForm: !!form,
    searchForm: !!(form && (form.getAttribute('role') === 'search' || /search/i.test(form.action + ' ' + form.id + ' ' + form.className))) || /search|\bq\b|query/.test(attrs) || e.getAttribute('type') === 'search' || e.getAttribute('role') === 'searchbox',
    href: e.href || '',
  };
};

/** Facts about numbered element n, for the safety checks. */
export async function info(n) {
  await ensure();
  const i = await evaluate(INFO.toString(), Number(n));
  if (!i) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  return i;
}

export async function click(n) {
  await ensure();
  const before = new Set((await pages()).map((t) => t.id));
  const box = await evaluate((num) => {
    const e = document.querySelector(`[data-ai-n="${num}"]`);
    if (!e) return null;
    if (e.tagName === 'A' && e.target && e.target !== '_self') e.target = '_self';
    e.scrollIntoView({ block: 'center', inline: 'center' });
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  }, Number(n));
  if (!box) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  await sleep(150);
  const hit = await evaluate((num, x, y) => {
    const e = document.querySelector(`[data-ai-n="${num}"]`);
    const at = document.elementFromPoint(x, y);
    return !!(e && at && (e === at || e.contains(at) || at.contains(e)));
  }, Number(n), box.x, box.y);
  if (hit) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  } else {
    await evaluate((num) => document.querySelector(`[data-ai-n="${num}"]`)?.click(), Number(n));
  }
  await followNewTab(before);
  await settle(8000);
  return look();
}

export async function type(n, text, { submit = false, clear = true } = {}) {
  await ensure();
  const kind = await evaluate((num, value, wipe) => {
    const e = document.querySelector(`[data-ai-n="${num}"]`);
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    if (e.tagName === 'SELECT') {
      const want = value.toLowerCase();
      const opt = [...e.options].find((o) => o.text.trim().toLowerCase() === want) || [...e.options].find((o) => o.text.toLowerCase().includes(want));
      if (!opt) return 'nooption';
      e.value = opt.value;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
      return 'select';
    }
    e.focus();
    if (wipe) {
      if ('select' in e && typeof e.select === 'function') e.select();
      else document.execCommand('selectAll');
    }
    return 'text';
  }, Number(n), String(text), clear);
  if (!kind) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  if (kind === 'nooption') throw new Error(`That dropdown has no option matching "${text}".`);
  if (kind === 'text') {
    if (clear) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }));
    await send('Input.insertText', { text: String(text) });
  }
  if (submit) {
    const before = new Set((await pages()).map((t) => t.id));
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await followNewTab(before);
    await settle(10000);
  } else await sleep(300);
  return look();
}

export async function scroll(direction = 'down') {
  await ensure();
  await evaluate((d) => {
    if (d === 'top') scrollTo(0, 0);
    else if (d === 'bottom') scrollTo(0, document.documentElement.scrollHeight);
    else scrollBy(0, (d === 'up' ? -0.8 : 0.8) * innerHeight);
  }, direction);
  await sleep(500);
  return look();
}

export async function back() {
  await ensure();
  await evaluate(() => history.back());
  await settle(8000);
  return look();
}

/** A JPEG of what the window shows now, as a data URL (for the vision model). */
export async function screenshot() {
  await ensure();
  const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
  return `data:image/jpeg;base64,${data}`;
}

// ---------- live view ----------
// Chris can watch the agents' browser in the chat page (also on his phone). While someone watches,
// Edge sends a small picture of the tab each time it changes. Pictures stay in memory only.
const live = { frame: null, seq: 0, at: 0, wantedUntil: 0, castConn: null, waiters: [] };

function gotFrame(buf) {
  live.frame = buf; live.seq++; live.at = Date.now();
  for (const w of live.waiters.splice(0)) w();
}

async function startCast() {
  if (!conn || live.castConn === conn) return;
  const c = conn;
  live.castConn = c;
  await send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1000, maxHeight: 800, everyNthFrame: 2 })
    .catch(() => { if (live.castConn === c) live.castConn = null; });
}

setInterval(() => {
  // nobody watching for a few seconds: stop the pictures
  if (live.castConn && Date.now() > live.wantedUntil) {
    const c = live.castConn; live.castConn = null;
    if (conn === c) send('Page.stopScreencast').catch(() => {});
  }
}, 2000).unref();

/**
 * The newest picture of the browser for the live view. Waits up to `waitMs` for one newer than `after`.
 * Returns { closed: true } when the window is closed, or { frame, seq, title, url }.
 */
export async function liveFrame(after = 0, waitMs = 2500) {
  live.wantedUntil = Date.now() + 6000;
  if (!await isRunning()) { live.frame = null; return { closed: true }; }
  if (!conn) await Promise.race([withBrowser(() => ensure()).catch(() => {}), sleep(3000)]); // attach to the open tab (never launches: it is running)
  if (conn && live.castConn !== conn) {
    await startCast();
    // the first picture of a page that isn't changing: take one directly
    if (!live.frame || live.seq <= after) {
      const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }).catch(() => null);
      if (shot?.data) gotFrame(Buffer.from(shot.data, 'base64'));
    }
  }
  if (live.seq <= after) await new Promise((r) => { live.waiters.push(r); setTimeout(r, waitMs); });
  const t = conn ? (await pages().catch(() => [])).find((x) => x.id === conn.targetId) : null;
  return { frame: live.frame, seq: live.seq, title: t?.title || '', url: t?.url || '' };
}

/** For browser_do: what an item line says, without its number or where it is on the page. */
export const itemLabel = (line) => String(line || '').replace(/^\[\d+\]\s*/, '').replace(/\s*\((above|below, scroll down)\)$/, '').replace(/\s*\[(ticked|not ticked|chosen: .*|contains: .*)\]$/, '');

// ---------- Chris takes over ----------
// While Chris has the browser, the agents don't touch it: their next browser step waits until he gives it back.
// He can use the window on the PC, or the live view in the chat page (taps become clicks, and he can type).
const hold = { on: false, reason: '', since: 0, waiters: [], listeners: [] };
export const isHeld = () => hold.on;
export const holdState = () => ({ on: hold.on, reason: hold.reason, since: hold.since });
export function onHoldChange(fn) { hold.listeners.push(fn); }
export function holdBrowser(reason = '') {
  if (!hold.on) { hold.on = true; hold.since = Date.now(); }
  hold.reason = reason;
  for (const f of hold.listeners) f(holdState());
}
export function releaseBrowser() {
  if (!hold.on) return false;
  hold.on = false; hold.reason = '';
  for (const w of hold.waiters.splice(0)) w();
  for (const f of hold.listeners) f(holdState());
  return true;
}
/** Waits until Chris gives the browser back, `stop()` says to stop waiting, or the time runs out. Returns why. */
export function waitReleased({ signal, maxMs = 15 * 60 * 1000, stop } = {}) {
  return new Promise((resolve) => {
    if (!hold.on) return resolve('released');
    const end = (why) => { clearInterval(t); clearTimeout(to); resolve(why); };
    const t = setInterval(() => {
      if (signal?.aborted) end('stopped');
      else if (stop?.()) end('message');
    }, 400);
    const to = setTimeout(() => end('timeout'), maxMs);
    hold.waiters.push(() => end('released'));
  });
}

/** Chris's own action from the live view (only while he has the browser). x and y are 0..1 of the picture. */
export async function remote(action, { x, y, text, key, direction } = {}) {
  if (!hold.on) throw new Error('Take over the browser first.');
  await ensure();
  if (action === 'click') {
    const vp = await evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const px = Math.max(0, Math.min(1, Number(x))) * vp.w, py = Math.max(0, Math.min(1, Number(y))) * vp.h;
    const before = new Set((await pages()).map((t) => t.id));
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    await followNewTab(before);
  } else if (action === 'type') {
    await send('Input.insertText', { text: String(text || '').slice(0, 2000) }); // never logged
  } else if (action === 'key') {
    const k = { Enter: [13, '\r'], Backspace: [8, ''], Tab: [9, ''], Escape: [27, ''] }[key];
    if (!k) throw new Error('Unknown key');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: k[0], text: k[1] || undefined });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: k[0] });
  } else if (action === 'scroll') {
    await evaluate((d) => scrollBy(0, (d === 'up' ? -0.7 : 0.7) * innerHeight), direction);
  } else if (action === 'back') {
    await evaluate(() => history.back());
  } else throw new Error('Unknown action');
  return { ok: true };
}

// ---------- watching a page ----------
/** The page's visible text now (for watching it), optionally after reloading it. */
export async function pageText({ reload = false } = {}) {
  await ensure();
  if (reload) { await send('Page.reload', { ignoreCache: true }); await settle(15000); }
  return evaluate(() => ({ text: String(document.body?.innerText || '').replace(/\s+/g, ' ').trim(), url: location.href, title: document.title }));
}

// ---------- sign-in for yt-dlp ----------
/**
 * Writes the browser's cookies for the given sites (e.g. youtube.com, google.com) to a cookies.txt file, so
 * yt-dlp is signed in with the same account as the agents' browser. Only while the browser is open; otherwise
 * the last file stays. The file is in data/ (never uploaded) and holds only these sites' cookies.
 */
export async function exportCookies(domains, file) {
  if (!await isRunning()) return false;
  const { webSocketDebuggerUrl } = await debugJson('/json/version');
  const cookies = await new Promise((resolve, reject) => {
    const ws = new WebSocket(webSocketDebuggerUrl);
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('The browser did not answer.')); }, 5000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Storage.getCookies' }));
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id !== 1) return; clearTimeout(timer); try { ws.close(); } catch {} msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result.cookies || []); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('Could not reach the browser.')); };
  });
  const mine = cookies.filter((c) => domains.some((d) => c.domain.replace(/^\./, '') === d || c.domain.endsWith(`.${d}`)));
  if (!mine.some((c) => /youtube\.com$/.test(c.domain))) return false;
  const lines = mine.map((c) => [c.domain, c.domain.startsWith('.') ? 'TRUE' : 'FALSE', c.path, c.secure ? 'TRUE' : 'FALSE', c.session || !c.expires || c.expires < 0 ? 0 : Math.floor(c.expires), c.name, c.value].join('\t'));
  fs.writeFileSync(file, `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`);
  return true;
}

// ---------- the YouTube account (so the agents know who they comment or like as) ----------
let ytState = null; // { signedIn, name, handle, at }
/** The last known YouTube sign-in of the agents' browser, or null if never checked. */
export const youtubeState = () => ytState;

/** Sends one DevTools command over a WebSocket and waits for its answer. */
function cdpOnce(wsUrl, method, params = {}, ms = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('The browser did not answer.')); }, ms);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id !== 1) return; clearTimeout(timer); try { ws.close(); } catch {} msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('Could not reach the browser.')); };
  });
}

/**
 * Checks which YouTube account the agents' browser is signed in to: { signedIn, name, handle }.
 * Opens the browser if it is closed. The account name is read in a background tab that is closed again,
 * so the tab Chris may be watching is left alone.
 */
export async function youtubeAccount() {
  if (!await isRunning()) await launch();
  const signedIn = await youtubeSignedIn();
  if (!signedIn) { ytState = { signedIn: false, at: Date.now() }; return ytState; }
  const { webSocketDebuggerUrl } = await debugJson('/json/version');
  const { targetId } = await cdpOnce(webSocketDebuggerUrl, 'Target.createTarget', { url: 'https://www.youtube.com/account', background: true });
  let name = '', handle = '';
  try {
    for (let i = 0; i < 24 && !handle && !name; i++) {
      await sleep(500);
      const t = (await debugJson('/json/list')).find((x) => x.id === targetId);
      if (!t?.webSocketDebuggerUrl) continue;
      // YouTube's own account-switcher data (the same the avatar menu uses), else the page text
      const expr = `(async () => {
        try {
          const r = await fetch('/getAccountSwitcherEndpoint', { credentials: 'include' });
          const j = JSON.parse((await r.text()).replace(/^\)\]\}'\s*/, ''));
          const s = JSON.stringify(j);
          const pick = (k) => { const m = s.match(new RegExp('"' + k + '":\\{"simpleText":"([^"]+)"')); return m ? m[1] : ''; };
          const sel = s.match(/"accountName":\{"simpleText":"([^"]+)"\}[^]*?"channelHandle":\{"simpleText":"([^"]+)"\}[^]*?"isSelected":true/);
          if (sel) return { name: sel[1], handle: sel[2] };
          if (pick('accountName')) return { name: pick('accountName'), handle: pick('channelHandle') };
        } catch (e) {}
        const text = document.body ? document.body.innerText : '';
        const h = text.match(/@[A-Za-z0-9._-]{3,}/);
        return { name: '', handle: h ? h[0] : '' };
      })()`;
      const r = await cdpOnce(t.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }).catch(() => null);
      name = r?.result?.value?.name || ''; handle = r?.result?.value?.handle || '';
    }
  } finally {
    await cdpOnce(webSocketDebuggerUrl, 'Target.closeTarget', { targetId }).catch(() => {});
  }
  ytState = { signedIn: true, name, handle, at: Date.now() };
  return ytState;
}

/** A quick check (cookies only) while the browser is open, so a sign-in or sign-out is noticed. */
export async function refreshYoutubeSignIn() {
  const now = await youtubeSignedIn().catch(() => null);
  if (now == null) return ytState;
  if (now !== !!ytState?.signedIn) ytState = { signedIn: now, at: Date.now() }; // the account changed: name unknown until checked
  else if (ytState) ytState.at = Date.now();
  return ytState;
}

/** Whether a YouTube account is signed in to the agents' browser (needs the browser open). */
export async function youtubeSignedIn() {
  if (!await isRunning()) return null;
  const { webSocketDebuggerUrl } = await debugJson('/json/version');
  return new Promise((resolve) => {
    const ws = new WebSocket(webSocketDebuggerUrl);
    const done = (v) => { try { ws.close(); } catch {} resolve(v); };
    setTimeout(() => done(null), 5000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Storage.getCookies' }));
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id === 1) done((msg.result?.cookies || []).some((c) => /youtube\.com$/.test(c.domain) && /^(__Secure-3PSID|SID|LOGIN_INFO)$/.test(c.name))); };
    ws.onerror = () => done(null);
  });
}

// ---------- YouTube ads: skip them once the Skip button is really ready ----------
// The Skip button shows greyed out while the ad's countdown runs; a click on it then goes through to the ad and
// opens the advertiser's site. So this waits until the button is fully shown and on top at its centre, then
// presses it with a real mouse click (YouTube ignores clicks made by scripts), and checks the ad went away.
// It talks to each YouTube tab on its own connection, so it never gets in the way of the agents' browser work.
const AD_STATE = () => {
  const player = document.querySelector('#movie_player, .html5-video-player');
  if (!player || !player.classList.contains('ad-showing')) return { ad: false };
  const sel = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot button, button[id^="skip-button"]';
  const shownFully = (b) => {
    const r = b.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    let op = 1;
    for (let e = b; e && e !== document.documentElement; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
      op *= Number(st.opacity);
    }
    return op > 0.85 && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  };
  const buttons = [...document.querySelectorAll(sel)];
  for (const b of buttons) {
    if (!shownFully(b)) continue;
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    if (!top || !(b === top || b.contains(top))) continue; // something else is on top: a click would hit it
    return { ad: true, ready: true, x, y, label: (b.innerText || b.getAttribute('aria-label') || 'Skip').replace(/\s+/g, ' ').trim() };
  }
  const left = document.querySelector('.ytp-ad-duration-remaining, .ytp-ad-preview-text-modern, .ytp-preview-ad, .ytp-ad-text')?.innerText || '';
  return { ad: true, ready: false, skippable: buttons.length > 0, text: left.replace(/\s+/g, ' ').trim().slice(0, 40) };
};

const adConns = new Map(); // targetId -> { ws, next, pending }
function adConn(t) {
  const have = adConns.get(t.id);
  if (have && have.ws.readyState === 1) return Promise.resolve(have);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    const c = { ws, next: 1, pending: new Map() };
    ws.onopen = () => { adConns.set(t.id, c); resolve(c); };
    ws.onerror = () => reject(new Error('could not reach the YouTube tab'));
    ws.onclose = () => { adConns.delete(t.id); for (const p of c.pending.values()) p(null); };
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); const p = msg.id && c.pending.get(msg.id); if (p) { c.pending.delete(msg.id); p(msg.result ?? null); } };
  });
}
function adSend(c, method, params = {}) {
  return new Promise((resolve) => {
    const id = c.next++;
    c.pending.set(id, resolve);
    setTimeout(() => { if (c.pending.delete(id)) resolve(null); }, 5000);
    c.ws.send(JSON.stringify({ id, method, params }));
  });
}
async function adState(c) {
  const r = await adSend(c, 'Runtime.evaluate', { expression: `(${AD_STATE.toString()})()`, returnByValue: true });
  return r?.result?.value ?? { ad: false };
}
async function youtubeTabs() {
  if (!await isRunning()) return [];
  return (await pages()).filter((t) => /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|shorts|live)/.test(t.url));
}
/** One look at a tab: presses Skip if it is ready. Returns what it found. */
async function skipIn(t) {
  const c = await adConn(t);
  const s = await adState(c);
  if (!s.ad || !s.ready) return s;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await adSend(c, 'Input.dispatchMouseEvent', { type, x: s.x, y: s.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
  await sleep(1200);
  const after = await adState(c);
  return { ...s, skipped: !after.ad || !after.ready, next: after.ad };
}

/**
 * Skips the ad in the YouTube tab in front (or any YouTube tab), waiting up to waitMs for the Skip button to be
 * ready. Returns { ok, text } for the agent.
 */
export async function skipYoutubeAd({ waitMs = 30_000, signal } = {}) {
  const tabsNow = await youtubeTabs();
  if (!tabsNow.length) return { ok: false, text: 'No YouTube video is open in your browser window.' };
  const t = tabsNow.find((x) => x.id === conn?.targetId) ?? tabsNow[0];
  let skipped = 0, sawAd = false, last = { ad: false };
  for (const until = Date.now() + waitMs; Date.now() < until && !signal?.aborted;) {
    last = await skipIn(t).catch(() => ({ ad: false }));
    if (last.ad) sawAd = true;
    if (last.skipped) { skipped++; if (!last.next) break; continue; } // a second ad may follow the first
    if (!last.ad) break;
    await sleep(500);
  }
  if (skipped) return { ok: true, text: `Skipped ${skipped > 1 ? `${skipped} ads` : 'the ad'}${last.next ? ', but another ad is still playing' : ''}. The video is playing.` };
  if (!last.ad) return { ok: true, text: sawAd ? 'The ad finished by itself before it could be skipped. The video is playing.' : 'No ad is playing on the YouTube video right now.' };
  return { ok: false, text: last.skippable ? `The ad is still playing and its Skip button didn't become ready in ${Math.round(waitMs / 1000)} seconds${last.text ? ` (it says "${last.text}")` : ''}.` : `This ad can't be skipped (it has no Skip button)${last.text ? `; it says "${last.text}"` : ''}. It ends by itself.` };
}

// "Always skip ads": checks the YouTube tabs every 1.5 seconds while the browser window is open.
let autoTimer = null, autoFile = '', autoBusy = false, autoSkipped = 0;
const autoListeners = [];
export function onAutoSkip(fn) { autoListeners.push(fn); }
export const autoSkipOn = () => !!autoTimer;
export function setAutoSkip(on, dataDir) {
  if (dataDir) autoFile = path.join(dataDir, 'youtube-autoskip.json');
  if (autoFile) { try { fs.writeFileSync(autoFile, JSON.stringify({ on: !!on })); } catch { /* not saved */ } }
  clearInterval(autoTimer); autoTimer = null;
  if (!on) return false;
  autoTimer = setInterval(async () => {
    if (autoBusy) return;
    autoBusy = true;
    try {
      for (const t of await youtubeTabs()) {
        const r = await skipIn(t).catch(() => null);
        if (r?.skipped) { autoSkipped++; for (const fn of autoListeners) { try { fn(autoSkipped); } catch { /* ignore */ } } }
      }
    } catch { /* the browser closed */ } finally { autoBusy = false; }
  }, 1500);
  autoTimer.unref?.();
  return true;
}
export function loadAutoSkip(dataDir) {
  autoFile = path.join(dataDir, 'youtube-autoskip.json');
  try { if (JSON.parse(fs.readFileSync(autoFile, 'utf8')).on) setAutoSkip(true); } catch { /* off */ }
}
