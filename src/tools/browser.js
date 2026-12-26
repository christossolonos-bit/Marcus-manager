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
  ytFile = path.join(dataDir, 'youtube-account.json');
  try { ytKnown = JSON.parse(fs.readFileSync(ytFile, 'utf8')); } catch { /* not read yet */ }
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

// the browser's tab list sends titles HTML-escaped ("MARVEL&#39;S"): turn them back into plain text
const unescape = (t) => String(t || '').replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, c) => {
  const k = c.toLowerCase();
  if (k[0] === '#') return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1)));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k];
});
async function pages() {
  return (await debugJson('/json/list')).filter((t) => t.type === 'page' && !t.url.startsWith('devtools://')).map((t) => ({ ...t, title: unescape(t.title) }));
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

// What the page is like now: enough to tell whether it is still filling up, and whether it is another page than before.
const STATE = () => {
  let h = 0; const links = document.querySelectorAll('a[href]');
  for (let i = 0; i < links.length && i < 300; i++) for (const c of links[i].getAttribute('href')) h = (h * 31 + c.charCodeAt(0)) | 0;
  return { ready: document.readyState, url: location.href, links: h, n: document.querySelectorAll('a[href],button,input,textarea').length, len: (document.body?.innerText || '').length };
};
const pageState = () => evaluate(STATE.toString()).catch(() => null);
/**
 * Waits until the page can be used. Big sites (YouTube) never say they have finished loading, so in fast mode it is ready
 * when it has something on it and has stopped growing. from: the page before a click or Enter; then its successor is waited
 * for first (`change` ms), because a site like YouTube shows the old results for a moment.
 */
async function settle(ms = 15000, from = null, change = 700) {
  if (fast()) {
    const start = Date.now(), end = start + Math.min(ms, 7000);
    const near = (a, b) => Math.abs(a - b) <= Math.max(2, b * 0.03);
    let prev = null, still = 0;
    while (Date.now() < end) {
      await sleep(120);
      const s = await pageState();
      if (!s || s.ready === 'loading') { prev = null; still = 0; continue; }
      const waited = Date.now() - start;
      if (from && s.url === from.url && s.links === from.links && waited < change) continue;
      if (from && s.url !== from.url && s.links === from.links && waited < 3000) continue; // new address, old page
      still = prev && prev.url === s.url && near(s.n, prev.n) && near(s.len, prev.len) ? still + 1 : 0;
      prev = s;
      const filled = s.n > 5 && s.len > 200;
      if (still >= (filled ? 2 : s.ready === 'complete' ? 5 : Infinity)) return;
    }
    return;
  }
  const end = Date.now() + ms;
  await sleep(400);
  while (Date.now() < end) {
    try { if (await evaluate(() => document.readyState) === 'complete') break; } catch { /* navigating */ }
    await sleep(300);
  }
  await sleep(600);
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

/** While an agent works in the browser: if its window was minimized, it comes back (so Chris sees what it does). */
export async function keepOnScreen() {
  if (!await isRunning() || !conn) return;
  try {
    const { windowId, bounds } = await send('Browser.getWindowForTarget', { targetId: conn.targetId });
    if (bounds?.windowState === 'minimized') { await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await send('Page.bringToFront'); }
  } catch { /* an older browser */ }
}
/** Puts the browser window on Chris's screen: restored if it was minimized, and in front of other windows. */
export async function showWindow() {
  const launched = await ensure({ front: true });
  try {
    const { windowId, bounds } = await send('Browser.getWindowForTarget', { targetId: conn.targetId });
    const state = bounds?.windowState === 'minimized' ? 'normal' : bounds?.windowState || 'normal';
    // Windows only lets a window jump in front when it is restored, so minimize and restore it
    if (launched) await sleep(800); // a new window: let it finish opening first
    await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } }); await sleep(150);
    await send('Browser.setWindowBounds', { windowId, bounds: { windowState: state } });
    await send('Page.bringToFront');
  } catch { /* an older browser: the tab came to the front at least */ }
  return { ok: true, launched, tab: (await tabs()).find((t) => t.current) };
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
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=combobox],[role=searchbox],[role=textbox],[contenteditable=""],[contenteditable=true],[tabindex="0"]';
  document.querySelectorAll('[data-ai-n]').forEach((e) => e.removeAttribute('data-ai-n'));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(e);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
  };
  // what is on screen comes first, then what is nearest to it, so a long page (YouTube) never hides what Chris sees
  // a focusable area inside a link or button is the same item, counted once
  const extraOnly = (e) => e.matches('[tabindex="0"]') && !e.matches(sel.replace(',[tabindex="0"]', ''));
  const all = [...document.querySelectorAll(sel)].filter((e) => visible(e) && !e.closest('[aria-hidden=true]') && !(extraOnly(e) && e.parentElement?.closest('a[href],button,[role=button],[role=link]')));
  const gap = (e) => { const r = e.getBoundingClientRect(); return r.bottom < 0 ? -r.bottom : r.top > innerHeight ? r.top - innerHeight : 0; };
  const chosen = new Set(all.map((e, i) => [e, gap(e), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, max).map((x) => x[0]));
  const items = [];
  let n = 0;
  // Videos are listed by their title. A thumbnail has no words of its own (or only its length, "12:34"), so it takes the
  // title of the other link to the same video; when that link is listed too, the thumbnail is left out.
  const name = (e) => clean(e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || e.querySelector('img')?.alt || '');
  const bare = (s) => !s || /^((\d+:)?\d+:\d\d|LIVE|SHORTS|Now playing|\s)+$/i.test(s);
  const target = (e) => { try { const u = new URL(e.href); return /(^|\.)youtube\.com$/.test(u.hostname) && u.searchParams.get('v') ? 'v=' + u.searchParams.get('v') : u.href; } catch { return ''; } };
  const isVideo = (e) => /youtube\.com\/(watch\?|shorts\/.)|vimeo\.com\/\d+|twitch\.tv\/videos\/\d|dailymotion\.com\/video\//.test(e.href || '');
  const titled = new Map();
  for (const e of all) if (e.tagName === 'A' && !bare(name(e)) && !titled.has(target(e))) titled.set(target(e), e);
  const areas = [];
  for (const e of all) {
    if (!chosen.has(e)) continue;
    if (extraOnly(e)) { if (areas.some((p) => p.contains(e))) continue; areas.push(e); }
    const tag = e.tagName.toLowerCase();
    const type = (e.getAttribute('type') || '').toLowerCase();
    const role = e.getAttribute('role');
    let label = clean(e.getAttribute('aria-label') || (tag === 'input' || tag === 'textarea' || tag === 'select' ? '' : e.innerText) || e.getAttribute('title') || e.getAttribute('alt') || e.querySelector('img')?.alt || '');
    if (!label && e.id) label = clean(document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText);
    if (!label && (tag === 'input' || tag === 'textarea')) label = clean(e.closest('label')?.innerText);
    if (tag === 'a' && bare(label)) {
      const twin = titled.get(target(e));
      if (twin && twin !== e && chosen.has(twin)) continue;
      if (twin && twin !== e) label = name(twin);
    }
    const place = clean(e.getAttribute('placeholder'));
    let kind;
    if (tag === 'a') kind = isVideo(e) && !bare(label) ? 'video' : /(^|\.)google\./.test(location.hostname) && e.querySelector('h3') ? 'result' : 'link';
    else if (tag === 'select') kind = 'dropdown';
    else if (tag === 'textarea' || e.isContentEditable) kind = 'text box';
    else if (tag === 'input') kind = type === 'password' ? 'PASSWORD box' : ['checkbox', 'radio'].includes(type) ? type : ['submit', 'button', 'reset', 'image'].includes(type) ? 'button' : `${type || 'text'} box`;
    else if (role === 'textbox') kind = 'text box';
    else kind = role || 'button';
    let extra = '';
    if (tag === 'input' && ['checkbox', 'radio'].includes(type)) extra = e.checked ? ' [ticked]' : ' [not ticked]';
    else if (tag === 'select') extra = ` [chosen: ${clean(e.options[e.selectedIndex]?.text)}; options: ${[...e.options].slice(0, 12).map((o) => clean(o.text)).join(' | ')}]`;
    else if (e.hasAttribute('data-ai-secret')) extra = ''; // a password box the page has turned into plain text
    else if ((tag === 'input' || tag === 'textarea') && type !== 'password' && e.value && !['submit', 'button'].includes(type)) extra = ` [contains: "${clean(e.value).slice(0, 60)}"]`;
    // what is in a text box right now, so a posted comment isn't mistaken for one still waiting in the box
    else if (kind === 'text box' && tag !== 'input' && tag !== 'textarea') {
      const now = clean(e.innerText);
      extra = now && now !== label && now !== place ? ` [contains: "${now.slice(0, 60)}"]` : ' [empty]';
    } else if (kind.endsWith(' box') && kind !== 'PASSWORD box' && (tag === 'input' || tag === 'textarea') && !e.value) extra = ' [empty]';
    else if (['submit', 'button'].includes(type) && e.value) label = label || clean(e.value);
    n++;
    e.setAttribute('data-ai-n', String(n));
    const r = e.getBoundingClientRect();
    const where = r.bottom < 0 ? ' (above)' : r.top > innerHeight ? ' (below, scroll down)' : '';
    items.push(`[${n}] ${kind}: ${(label || place || '(no label)').slice(0, 90)}${place && label ? ` (hint: ${place.slice(0, 40)})` : ''}${extra}${where}`);
  }
  const text = clean(document.body?.innerText || '').slice(0, 7000);
  const scroll = Math.round(scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight) * 100) || 0;
  // what the page's video or sound is really doing (the player's own time label can be stale)
  const t2 = (s) => Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : 'live';
  const media = [...document.querySelectorAll('video,audio')].filter((v) => v.duration > 0 && (v.tagName === 'AUDIO' || v.getBoundingClientRect().width > 80)).slice(0, 3)
    .map((v) => `${v.tagName === 'VIDEO' ? 'video' : 'sound'} ${v.ended ? 'finished' : v.paused ? 'paused' : 'PLAYING'} at ${t2(v.currentTime)} of ${t2(v.duration)}${v.muted ? ' (muted)' : ''}${v.closest('.ad-showing') ? ' (this is an ADVERT before the video, and its length, not the video\'s)' : ''}`);
  return { title: document.title, url: location.href, text, items, scroll, media };
};

let lastItems = []; // the item lines of the last look, to find an item again when the page has rebuilt itself
export async function look() {
  await ensure();
  const page = await evaluate(LOOK.toString(), 150);
  lastItems = page.items;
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

/** Item n's number now: sites like Google rebuild the page after it loads and the numbers are lost; then it is found by its words. */
export async function numberNow(n) {
  await ensure();
  const said = itemLabel(lastItems[Number(n) - 1]);
  if (!said || /\(no label\)/.test(said) || await evaluate((k) => !!document.querySelector(`[data-ai-n="${k}"]`), Number(n))) return Number(n);
  const same = (await look()).items.map((l, i) => [itemLabel(l), i + 1]).filter(([l]) => l === said);
  return same.length === 1 ? same[0][1] : Number(n);
}

/** Facts about numbered element n, for the safety checks. */
export async function info(n) {
  await ensure();
  const i = await evaluate(INFO.toString(), Number(n));
  if (!i) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  return i;
}

/**
 * Tags item n before anything else can renumber the page (another look, an approval card while the page changes).
 * Returns the tag for click/type, or null if there is no item n.
 */
export async function markItem(n) {
  await ensure();
  return evaluate((num, tag) => {
    const e = document.querySelector(`[data-ai-n="${num}"]`);
    if (!e) return null;
    document.querySelectorAll(`[data-ai-pick]`).forEach((x) => x.removeAttribute('data-ai-pick'));
    e.setAttribute('data-ai-pick', tag);
    return tag;
  }, Number(n), `p${Date.now().toString(36)}`);
}

/** Where item n is on Chris's screen: [x, y, w, h] in screen pixels (for the robot), or null. */
export async function onScreen(n, pick) {
  return evaluate((num, tag) => {
    const e = document.querySelector(`[data-ai-pick="${tag}"]`) || document.querySelector(`[data-ai-n="${num}"]`);
    if (!e || document.hidden) return null;
    e.scrollIntoView({ block: 'center', inline: 'center' });
    const r = e.getBoundingClientRect(), side = (outerWidth - innerWidth) / 2, z = devicePixelRatio;
    return [(screenX + side + r.left) * z, (screenY + outerHeight - innerHeight - side + r.top) * z, r.width * z, r.height * z].map(Math.round);
  }, Number(n), pick || '');
}

// The chosen item, by its tag (or its number). Pages like YouTube reuse a box for another video while you wait, so
// when it no longer says what it said (label), the item that does is used instead; none: null.
const FIND = (num, pick, label) => {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const say = (e) => clean(e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || '').slice(0, 120);
  let e = (pick && document.querySelector(`[data-ai-pick="${pick}"]`)) || document.querySelector(`[data-ai-n="${num}"]`);
  if (label && (!e || say(e) !== label)) {
    e = [...document.querySelectorAll('a[href],button,input,textarea,select,summary,[role],[tabindex],[contenteditable]')].find((x) => say(x) === label && x.getBoundingClientRect().width > 1) || null;
    if (!e) return 'gone';
  }
  if (!e) return null;
  document.querySelectorAll('[data-ai-act]').forEach((x) => x.removeAttribute('data-ai-act'));
  e.setAttribute('data-ai-act', '1');
  return 'ok';
};

export async function click(n, { pick, label } = {}) {
  await ensure();
  const before = new Set((await pages()).map((t) => t.id));
  const found = await evaluate(FIND.toString(), Number(n), pick || '', label || '');
  if (found === 'gone') throw new Error(`The page changed: "${String(label).slice(0, 60)}" isn't there any more. Look at the page again (browser_look) and choose from the new numbers.`);
  const box = found && await evaluate(() => {
    const e = document.querySelector('[data-ai-act]');
    if (!e) return null;
    if (e.tagName === 'A' && e.target && e.target !== '_self') e.target = '_self';
    e.scrollIntoView({ block: 'center', inline: 'center' });
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  });
  if (!box) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  await sleep(150);
  const hit = await evaluate((num, x, y) => {
    const e = document.querySelector('[data-ai-act]');
    const at = document.elementFromPoint(x, y);
    return !!(e && at && (e === at || e.contains(at) || at.contains(e)));
  }, Number(n), box.x, box.y);
  const from = await pageState();
  if (hit) {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  } else {
    await evaluate(() => document.querySelector('[data-ai-act]')?.click());
  }
  await followNewTab(before);
  await settle(8000, from);
  return look();
}

export async function type(n, text, { submit = false, clear = true, pick } = {}) {
  await ensure();
  let kind = await evaluate((num, value, wipe, tag) => {
    const e = (tag && document.querySelector(`[data-ai-pick="${tag}"]`)) || document.querySelector(`[data-ai-n="${num}"]`);
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    // a box that only shows a hint until it is clicked (YouTube's "Add a comment..."): click it first
    if (e.tagName !== 'SELECT' && !e.matches('input,textarea') && !e.isContentEditable) return 'click';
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
  }, Number(n), String(text), clear, pick || '');
  if (!kind) throw new Error(`There is no item [${n}] on the page now. Use browser_look to see the current numbers.`);
  if (kind === 'click') {
    const mark = await evaluate((num, tag) => { const e = (tag && document.querySelector(`[data-ai-pick="${tag}"]`)) || document.querySelector(`[data-ai-n="${num}"]`); if (e) e.setAttribute('data-ai-typing', '1'); return !!e; }, Number(n), pick || '');
    if (mark) await click(n, { pick });
    await sleep(600);
    kind = await evaluate((wipe) => {
      const ok = (x) => x && (x.matches('input:not([type=hidden]),textarea') || x.isContentEditable) && x.getBoundingClientRect().width > 2;
      const was = document.querySelector('[data-ai-typing]');
      was?.removeAttribute('data-ai-typing');
      let box = ok(document.activeElement) ? document.activeElement : null;
      for (let up = was, i = 0; !box && up && i < 6; up = up.parentElement, i++) box = [...up.querySelectorAll('[contenteditable=""],[contenteditable=true],textarea,input:not([type=hidden])')].find(ok) || null;
      if (!box) return 'nobox';
      box.focus();
      if (wipe) document.execCommand('selectAll');
      return 'text';
    }, clear);
    if (kind === 'nobox') throw new Error('Clicking that box opened nothing to type in. If the site needs a sign-in to comment, ask Chris to sign in with the 🌐 Browser button.');
  }
  if (kind === 'nooption') throw new Error(`That dropdown has no option matching "${text}".`);
  if (kind === 'text') {
    if (clear) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }));
    await send('Input.insertText', { text: String(text) });
  }
  if (submit) {
    const before = new Set((await pages()).map((t) => t.id)), from = await pageState();
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await followNewTab(before);
    await settle(10000, from, 2500);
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
  const was = (await look()).url, from = await pageState();
  await evaluate(() => history.back());
  await settle(8000, from, 1500);
  const p = await look();
  // nothing real before this page (a site like YouTube changes its filters without a history step): stay
  if (/^(about:blank|chrome:\/\/newtab|edge:\/\/newtab|about:newtab)/.test(p.url) && !/^about:/.test(was)) {
    await send('Page.navigate', { url: was });
    await settle(8000);
    return { ...(await look()), stayed: true };
  }
  return p;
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

// ---------- signing in with a saved sign-in ----------
// What a sign-in page shows now. Only what can be seen on the page itself counts (no frames from other sites).
const SIGNIN_LOOK = () => {
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 20 && r.height > 8 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && !e.disabled && !e.readOnly; };
  const attrs = (e) => [e.name, e.id, e.autocomplete, e.placeholder, e.getAttribute('aria-label'), e.labels?.[0]?.innerText].join(' ').toLowerCase();
  const mark = (e, as) => { document.querySelectorAll(`[data-ai-sign="${as}"]`).forEach((x) => x.removeAttribute('data-ai-sign')); e?.setAttribute('data-ai-sign', as); };
  const boxes = [...document.querySelectorAll('input')].filter(seen), pass = boxes.filter((e) => e.type === 'password' && !/one-time|otp|new-password/.test(attrs(e)));
  const code = boxes.find((e) => /one-time-code|\botp\b|verification|security code|2fa|two.?factor|authenticat/.test(attrs(e)));
  const text = boxes.filter((e) => ['text', 'email', 'tel', ''].includes(e.getAttribute('type') || '') && e !== code && !/search|\bq\b|captcha/.test(attrs(e)));
  const user = text.find((e) => /\busername\b|\bemail\b/.test(e.autocomplete || '')) || text.find((e) => /user|e-?mail|login|identifier|phone|account/.test(attrs(e))) || (pass[0]?.form && text.find((e) => e.form === pass[0].form)) || null;
  mark(pass[0], 'pass'); mark(user, 'user');
  const captcha = [...document.querySelectorAll('iframe')].some((f) => /captcha|challenges\.cloudflare|arkoselabs/i.test(f.src) && seen(f) && f.getBoundingClientRect().height > 60);
  const link = pass.length || user ? null : [...document.querySelectorAll('a[href],button,[role=button]')].find((e) => /^(log ?in|sign ?in|σύνδεση|είσοδος)$/i.test((e.innerText || e.getAttribute('aria-label') || '').trim()) && e.getBoundingClientRect().width > 5);
  mark(link, 'link');
  return { url: location.href, pass: pass.length, newPass: boxes.filter((e) => e.type === 'password').length > 1, user: !!user, code: !!code, captcha, link: !!link };
};
// Puts a value in a marked box, checking in the very same moment that the page and the box are still the right ones.
const SIGNIN_FILL = (as, value, site) => {
  const h = location.hostname.toLowerCase(), e = document.querySelector(`[data-ai-sign="${as}"]`);
  if (location.protocol !== 'https:' || !(h === site || h.endsWith(`.${site}`))) return 'moved';
  if (!e || (as === 'pass' && e.type !== 'password')) return 'nobox';
  const to = e.form?.getAttribute('action') && new URL(e.form.getAttribute('action'), location.href); if (to && to.protocol === 'http:') return 'unsafe';
  if (as === 'pass') e.setAttribute('data-ai-secret', '1');
  e.focus(); e.select(); if (!document.execCommand('insertText', false, value) || e.value !== value) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }
  return e.value === value ? 'ok' : 'nobox';
};
/**
 * Signs in on the site the sign-in was saved for. secret(url) gives the password; it goes straight into the page and is
 * in no result, error or log. Returns { state: 'in' | 'code' | 'captcha' | 'wrong' | 'nobox' | 'moved' | 'unsafe', page }.
 */
export async function signIn({ site, user, start, fits, secret }) {
  await ensure();
  const press = async () => { const before = new Set((await pages()).map((t) => t.id)); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await followNewTab(before); await settle(10000); };
  const see = async (want, ms = 6000) => { const end = Date.now() + ms; let s; do { s = await evaluate(SIGNIN_LOOK.toString()).catch(() => null); if (s && want(s)) return s; await sleep(300); } while (Date.now() < end); return s || { url: '' }; };
  const done = async (state) => { await evaluate(() => { for (const e of document.querySelectorAll('[data-ai-secret]')) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); } }).catch(() => {}); return { state, page: await look() }; }; // nothing is left behind in the box
  const any = (s) => s.pass || s.user || s.code || s.captcha;
  const follow = async () => { await evaluate(() => document.querySelector('[data-ai-sign="link"]')?.click()); await settle(8000); s = await see(any); };
  let s = await see(() => true, 0);
  if (fits(s.url) && !any(s) && s.link) await follow(); // the page he is on has its own "Log in"
  if (!fits(s.url) || !any(s)) { await open(start); s = await see((x) => any(x) || x.link); if (fits(s.url) && !any(s) && s.link) await follow(); }
  let userDone = false;
  for (let round = 0; round < 4; round++) {
    if (!fits(s.url)) return done('moved'); if (s.captcha && !s.pass) return done('captcha'); if (s.code && !s.pass) return done('code'); if (s.pass && s.newPass) return done('nobox'); // making or changing a password, not signing in
    if (s.user && !userDone) { const r = await evaluate(SIGNIN_FILL.toString(), 'user', user, site); if (r !== 'ok') return done(r); userDone = true; if (!s.pass) { await press(); s = await see((x) => x.pass || x.code || x.captcha, 8000); continue; } }
    if (!s.pass) return done(userDone ? 'wrong' : 'nobox');
    const r = await evaluate(SIGNIN_FILL.toString(), 'pass', await secret(s.url), site).catch(() => 'nobox'); if (r !== 'ok') return done(r);
    await sleep(250); await press(); s = await see((x) => !x.pass || x.code || x.captcha, 7000);
    if (s.code) return done('code'); if (s.captcha) return done('captcha'); return done(s.pass ? 'wrong' : 'in');
  }
  return done('nobox');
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
let ytFile = '', ytKnown = null, ytAsked = 0; // ytKnown: the account last read ({ name, handle, at }), kept in data/
/** The last known YouTube sign-in of the agents' browser, or null if never checked. */
export const youtubeState = () => ytState;
/** The YouTube account the browser was signed in to when it was last read (name, @handle), or null. */
export const youtubeKnown = () => ytKnown;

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
  if (handle) { ytKnown = { name, handle, at: Date.now() }; try { fs.writeFileSync(ytFile, JSON.stringify(ytKnown)); } catch { /* not kept */ } }
  return ytState;
}

/** A quick check (cookies only) while the browser is open, so a sign-in or sign-out is noticed. */
export async function refreshYoutubeSignIn() {
  const now = await youtubeSignedIn().catch(() => null);
  if (now == null) return ytState;
  if (now !== !!ytState?.signedIn) ytState = { signedIn: now, at: Date.now() }; // the account changed: name unknown until checked
  else if (ytState) ytState.at = Date.now();
  // signed in, but which channel isn't known yet: read it in a background tab (at most every 30 minutes)
  if (now && !ytState?.handle && Date.now() - ytAsked > 30 * 60000) { ytAsked = Date.now(); youtubeAccount().catch(() => {}); }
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
