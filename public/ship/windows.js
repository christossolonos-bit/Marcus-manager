// The ship's floating windows: folders, files and web pages, in front of Chris while the ship goes on behind them.
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `The server said ${r.status}`); return d; });
const get = async (url) => { const r = await fetch(url), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `The server said ${r.status}`); return d; };
const size = (n) => n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;
const fileUrl = (p) => `/api/ship/file?path=${encodeURIComponent(p)}`;
const ICON = { folder: '📁', drive: '💽', image: '🖼️', video: '🎬', audio: '🎵', pdf: '📕', text: '📄', other: '📦' };

/** on: { note(text), focus(bool), changed() }; box: where the windows live. */
export function makeWindows(box, on) {
  const all = new Set(), webs = new Map(); let top = 10, front = null;
  const focused = () => !!document.activeElement?.closest?.('.win');
  document.addEventListener('focusin', () => on.focus(focused())); document.addEventListener('focusout', () => setTimeout(() => on.focus(focused()), 0));

  function frame(title, w, h) {
    const n = all.size % 5, W = Math.min(w, innerWidth - 40), H = Math.min(h, innerHeight - 90), win = el('section', 'win'); win.tabIndex = -1;
    const bar = el('header'), name = el('b', '', title), tools = el('span', 'tools'), body = el('div', 'body'), foot = el('p', 'foot'), grip = el('i', 'grip');
    const max = el('button', '', '⛶'), x = el('button', 'x', '✕'); max.title = 'Larger or smaller'; x.title = 'Close'; max.type = x.type = 'button'; bar.append(name, tools, max, x); foot.hidden = true; win.append(bar, body, foot, grip); box.append(win);
    const put = (l, t, ww, hh) => { ww = Math.max(340, Math.min(innerWidth, ww)); hh = Math.max(240, Math.min(innerHeight, hh)); l = Math.max(120 - ww, Math.min(innerWidth - 120, l)); t = Math.max(0, Math.min(innerHeight - 50, t)); Object.assign(win.style, { left: `${l}px`, top: `${t}px`, width: `${ww}px`, height: `${hh}px` }); };
    put((innerWidth - W) / 2 + n * 26, Math.max(10, (innerHeight - H) / 2 - 20 + n * 22), W, H);
    const me = { win, body, tools, name, alive: true, resized() {}, closed() {}, raise() { front = me; win.style.zIndex = ++top; }, focus() { me.raise(); (me.first || win).focus({ preventScroll: true }); }, say(t) { foot.textContent = t || ''; foot.hidden = !t; clearTimeout(me.quiet); if (t) me.quiet = setTimeout(() => { foot.hidden = true; }, 9000); },
      close() { if (!me.alive) return; me.alive = false; all.delete(me); me.closed(); win.remove(); front = [...all].at(-1) || null; on.focus(false); on.changed(); if (front) front.focus(); } };
    const drag = (e, move) => { if (e.button) return; e.preventDefault(); const r = win.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, t = e.currentTarget; t.setPointerCapture(e.pointerId); win.classList.add('moving'); t.onpointermove = (q) => move(r, q.clientX - sx, q.clientY - sy); t.onpointerup = t.onpointercancel = () => { t.onpointermove = t.onpointerup = t.onpointercancel = null; win.classList.remove('moving'); me.resized(); }; };
    bar.addEventListener('pointerdown', (e) => { if (!e.target.closest('button, input')) { drag(e, (r, dx, dy) => put(r.left + dx, r.top + dy, r.width, r.height)); me.focus(); } }); grip.addEventListener('pointerdown', (e) => drag(e, (r, dx, dy) => put(r.left, r.top, r.width + dx, r.height + dy)));
    let was = null; const big = () => { const r = win.getBoundingClientRect(); if (was) { put(was.left, was.top, was.width, was.height); was = null; } else { was = r; put(12, 8, innerWidth - 24, innerHeight - 16); } me.resized(); }; max.onclick = big; bar.ondblclick = (e) => { if (!e.target.closest('button, input')) big(); };
    x.onclick = () => me.close(); win.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !win.classList.contains('webwin') && e.target.tagName !== 'INPUT') me.close(); }); win.addEventListener('pointerdown', () => me.raise(), true); all.add(me); me.raise(); on.changed(); return me;
  }
  const button = (me, text, title, fn) => { const b = el('button', '', text); b.type = 'button'; b.title = title; b.onclick = fn; me.tools.append(b); return b; };
  const outside = (me, path) => post('/api/ship/file/open', { path }).then((r) => on.note(r.how === 'folder' ? 'Programs are not started from here, so its folder opened instead.' : 'It is opening in its own app.'), (e) => me.say(`It did not open: ${e.message}`));

  // ---------- folders ----------
  function folder(path, title) {
    const me = frame(title || 'Files', 860, 560); let at = path, list = []; const up = button(me, '↑', 'The folder above', () => go(at.parent)), back = button(me, '←', 'Back', () => { const p = past.pop(); if (p) go(p, true); }); const past = []; me.tools.prepend(back); const find = el('input'); find.placeholder = 'Find in this folder'; find.setAttribute('aria-label', 'Find in this folder'); me.tools.append(find); button(me, '⧉', 'Open this folder in Windows', () => at.path !== 'thispc' && outside(me, at.path));
    const grid = el('div', 'files'); me.body.append(grid); me.first = grid; grid.tabIndex = 0; find.oninput = () => draw(); find.onkeydown = (e) => { if (e.key === 'Escape') { find.value = ''; draw(); grid.focus(); } }; let run = 0;
    const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); e.target.src = e.target.dataset.src; } }, { root: me.body, rootMargin: '200px' });
    function draw() {
      const q = find.value.trim().toLowerCase(), shown = list.filter((i) => !q || i.name.toLowerCase().includes(q)); grid.replaceChildren(...shown.slice(0, 600).map((i) => {
        const b = el('button', 'file'); b.type = 'button'; b.title = i.name; const pic = el('span', 'pic', ICON[i.kind] || ICON.other);
        if (i.kind === 'image' && i.size < 6e6) { const m = new Image(); m.alt = ''; m.dataset.src = fileUrl(i.path); m.onload = () => pic.replaceChildren(m); seen.observe(b); b.dataset.src = ''; Object.defineProperty(b, 'src', { set() { m.src = m.dataset.src; } }); }
        b.append(pic, el('span', 'n', i.name), el('small', '', i.kind === 'drive' ? `${size(i.free)} free of ${size(i.size)}` : i.dir ? '' : size(i.size))); b.onclick = () => i.dir ? go(i.path) : i.kind === 'other' ? outside(me, i.path) : file(i.path, i.name, shown.filter((x) => x.kind === 'image')); return b;
      })); if (!shown.length) grid.append(el('p', 'none', q ? 'Nothing here has that name.' : 'This folder is empty.')); else if (shown.length > 600 || at.more) grid.append(el('p', 'none', 'There is more in here. Type part of a name above to find it.'));
    }
    async function go(p, isBack) { if (!p) return; const n = ++run; me.name.textContent = 'Opening…'; try { const d = await get(`/api/ship/folder?path=${encodeURIComponent(p)}`); if (n !== run || !me.alive) return; if (at?.path && !isBack) past.push(at.path); at = d; list = d.items.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true })); find.value = ''; draw(); me.body.scrollTop = 0; } catch (e) { if (n === run) me.say(`It did not open: ${e.message}.`); } if (n !== run) return; me.name.textContent = at?.name || title || 'Files'; me.name.title = at?.path || ''; up.disabled = !at?.parent; back.disabled = !past.length; }
    me.closed = () => seen.disconnect(); go(path); me.focus(); return me;
  }

  // ---------- one file ----------
  const kindOf = (p) => { const e = /\.([^.\\]+)$/.exec(p)?.[1].toLowerCase() || ''; return /^(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/.test(e) ? 'image' : /^(mp4|m4v|webm|mov|mkv)$/.test(e) ? 'video' : /^(mp3|wav|ogg|m4a|flac|opus|aac)$/.test(e) ? 'audio' : e === 'pdf' ? 'pdf' : 'text'; };
  function file(path, title, series = []) {
    const kind = kindOf(path), me = frame(title, kind === 'audio' ? 520 : 920, kind === 'audio' ? 250 : 640); let now = path; me.first = me.body; me.body.tabIndex = 0;
    const show = () => {
      me.body.replaceChildren(); me.body.className = `body ${kind}`; const wrong = () => me.say('This file does not play or show in here. Use ⧉ to open it in its own app.');
      if (kind === 'text') { const pre = el('pre', '', 'Reading…'); me.body.append(pre); get(`/api/ship/text?path=${encodeURIComponent(now)}`).then((d) => { pre.textContent = d.text || '(This file is empty.)'; if (d.cut) me.say('Only the beginning is shown, because the file is very long.'); }, (e) => { pre.textContent = `It could not be read: ${e.message}.`; }); return; }
      const m = document.createElement(kind === 'image' ? 'img' : kind === 'pdf' ? 'iframe' : kind); if (kind === 'video' || kind === 'audio') { m.controls = true; m.autoplay = true; } if (kind === 'image') m.alt = title; if (kind === 'pdf') m.title = title; m.onerror = wrong; m.src = fileUrl(now); me.body.append(m);
    };
    if (kind === 'image' && series.length > 1) { const step = (d) => { const i = series.findIndex((x) => x.path === now), n = series[(i + d + series.length) % series.length]; now = n.path; title = me.name.textContent = n.name; show(); }; button(me, '‹', 'The picture before', () => step(-1)); button(me, '›', 'The next picture', () => step(1)); me.win.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); }); }
    button(me, '⧉', 'Open it in its own app', () => outside(me, now)); me.closed = () => { const m = me.body.querySelector('video, audio'); if (m) { m.pause(); m.removeAttribute('src'); m.load(); } }; show(); me.focus(); return me;
  }

  // ---------- a web page ----------
  function web(url, title, known) {
    const me = frame(title || 'Browser', 1180, 780); let id = known?.id || null, state = {}, sending = false, queue = [], typed = false;
    const back = button(me, '←', 'Back', () => act('back')), fwd = button(me, '→', 'Forward', () => act('forward')), load = button(me, '⟳', 'Load again', () => act(state.loading ? 'stop' : 'reload'));
    const line = el('input', 'address'); line.placeholder = 'Type an address or what to search for'; line.setAttribute('aria-label', 'Address'); line.spellcheck = false; me.tools.append(line);
    const img = el('canvas', 'page'), pen = img.getContext('2d'), stop = new AbortController(); const keys = el('textarea', 'keys'); keys.setAttribute('aria-label', 'Web page'); keys.spellcheck = false; const hello = el('p', 'none', 'Starting the browser…'); me.body.className = 'body web'; me.body.append(img, keys, hello); me.first = keys; me.win.classList.add('webwin');
    line.onfocus = () => { typed = true; line.select(); }; line.onblur = () => { typed = false; address(); }; line.onkeydown = (e) => { if (e.key === 'Enter') { const t = line.value; keys.focus(); hello.hidden = true; act('go', { url: t }); } else if (e.key === 'Escape') keys.focus(); };
    const address = () => { if (!typed) line.value = state.url || ''; };
    const act = (action, more = {}) => id ? post(`/api/ship/web/${id}/do`, { action, ...more }).then((s) => { if (s.id) got(s); return s; }, (e) => { me.say(`${e.message[0].toUpperCase()}${e.message.slice(1)}.`); return {}; }) : Promise.resolve({});
    // clicks and keys go out in order, a few at a time; of many mouse moves only the last counts
    function put(e) { if (!id) return; const l = queue.at(-1); if (l && e.t === 'move' && l.t === 'move') queue[queue.length - 1] = e; else if (l && e.t === 'wheel' && l.t === 'wheel') { l.dx += e.dx; l.dy += e.dy; } else queue.push(e); pump(); }
    async function pump() { if (sending) return; sending = true; while (queue.length && me.alive) { const events = queue; queue = []; try { const r = await post(`/api/ship/web/${id}/input`, { events }); if (r.list) choose(r.list); } catch (e) { if (me.alive) me.say(`${e.message}.`); } } sending = false; }
    const spot = (e) => { const r = img.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; }, mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0); let clicks = 0, lastDown = 0, held = false;
    img.addEventListener('pointerdown', (e) => { e.preventDefault(); keys.focus(); me.body.querySelector('.list')?.remove(); clicks = e.timeStamp - lastDown < 450 ? clicks + 1 : 1; lastDown = e.timeStamp; held = e.button === 0; img.setPointerCapture(e.pointerId); put({ t: 'move', ...spot(e) }); put({ t: 'down', b: e.button, n: clicks, mods: mods(e), ...spot(e) }); });
    img.addEventListener('pointerup', (e) => { held = false; put({ t: 'up', b: e.button, n: clicks, mods: mods(e), ...spot(e) }); }); img.addEventListener('pointermove', (e) => put({ t: 'move', held, mods: mods(e), ...spot(e) })); img.addEventListener('contextmenu', (e) => e.preventDefault());
    img.addEventListener('wheel', (e) => { e.preventDefault(); const k = e.deltaMode ? 33 : 1; put({ t: 'wheel', dx: e.deltaX * k, dy: e.deltaY * k, mods: mods(e), ...spot(e) }); }, { passive: false });
    const key = (e) => { if (e.isComposing || e.keyCode === 229) return; const c = e.code, ctrl = e.ctrlKey && !e.altKey;
      if (ctrl && (c === 'KeyV' || c === 'KeyC' || c === 'KeyX')) { if (e.type === 'keydown' && c !== 'KeyV') { e.preventDefault(); act('copy').then((r) => { if (r.text) navigator.clipboard?.writeText(r.text).catch(() => me.say('The browser did not allow copying.')); if (c === 'KeyX' && r.text) put({ t: 'keydown', key: 'Delete', code: 'Delete', vk: 46 }); }); } return; } // paste arrives below
      if (ctrl && c === 'KeyL') { e.preventDefault(); if (e.type === 'keydown') line.focus(); return; } if (c === 'F11' || c === 'F12') return; e.preventDefault(); put({ t: e.type, key: e.key, code: c, vk: e.keyCode, mods: e.getModifierState('AltGraph') ? 0 : mods(e) }); };
    keys.addEventListener('keydown', key); keys.addEventListener('keyup', key); keys.addEventListener('paste', (e) => { e.preventDefault(); const text = e.clipboardData.getData('text/plain'); if (text) put({ t: 'text', text }); }); const spill = () => { if (keys.value) put({ t: 'text', text: keys.value }); keys.value = ''; }; keys.addEventListener('compositionend', spill); keys.addEventListener('input', (e) => { if (!e.isComposing) spill(); }); // text without key presses: the emoji panel, dictation, other alphabets
    function choose(l) { const m = el('div', 'list'), r = img.getBoundingClientRect(), b = me.body.getBoundingClientRect(); m.style.left = `${Math.max(4, Math.min(b.width - 230, l.x * r.width))}px`; const y = l.y * r.height; if (y > b.height * 0.6) m.style.bottom = `${b.height - y + 30}px`; else m.style.top = `${y}px`; l.items.forEach((o, i) => { const x = el('button', i === l.at ? 'at' : '', o.text || ' '); x.type = 'button'; x.disabled = o.off; x.onclick = () => { m.remove(); keys.focus(); put({ t: 'choose', i }); }; m.append(x); }); me.body.append(m); (m.querySelector('.at') || m.firstChild)?.focus(); }
    function ask(d) { me.body.querySelector('.ask')?.remove(); if (!d) return; const m = el('form', 'ask'), t = el('p', '', d.text || (d.type === 'beforeunload' ? 'Leave this page? What you typed may be lost.' : '')); m.append(t); let i = null; if (d.type === 'prompt') { i = el('input'); i.value = d.value; m.append(i); } const ok = el('button', '', d.type === 'beforeunload' ? 'Leave' : 'OK'); m.append(ok); if (d.type !== 'alert') { const no = el('button', '', 'Cancel'); no.type = 'button'; no.onclick = () => { act('dialog', { ok: false }); keys.focus(); }; m.append(no); } m.onsubmit = (e) => { e.preventDefault(); act('dialog', { ok: true, text: i?.value }); keys.focus(); }; me.body.append(m); (i || ok).focus(); }
    function got(s) { if (s.closed) return me.close(); const d = JSON.stringify(s.dialog || null) !== JSON.stringify(state.dialog || null); state = s; me.name.textContent = s.url ? s.title || s.url : title || 'Browser'; back.disabled = !s.back; fwd.disabled = !s.forward; load.textContent = s.loading ? '✕' : '⟳'; me.win.classList.toggle('loading', !!s.loading); if (s.url) hello.hidden = true; address(); if (d) ask(s.dialog); if (s.note) me.say(s.note); }
    async function watch() { // the page's pictures, drawn as they come; of several waiting, only the newest
      try {
        const r = (await fetch(`/api/ship/web/${id}/picture`, { signal: stop.signal })).body.getReader(); let buf = new Uint8Array(0), next = null, busy = false;
        const paint = async () => { if (busy) return; busy = true; while (next) { const b = next; next = null; const p = await createImageBitmap(new Blob([b], { type: 'image/jpeg' })).catch(() => null); if (!p) continue; if (img.width !== p.width || img.height !== p.height) { img.width = p.width; img.height = p.height; } pen.drawImage(p, 0, 0); p.close(); } busy = false; };
        for (;;) { const { done, value } = await r.read(); if (done) break; const b = new Uint8Array(buf.length + value.length); b.set(buf); b.set(value, buf.length); buf = b; while (buf.length >= 4) { const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true); if (buf.length < 4 + n) break; next = buf.slice(4, 4 + n); buf = buf.subarray(4 + n); } paint(); }
      } catch { /* closed */ }
      if (me.alive) setTimeout(() => me.alive && watch(), 1000);
    }
    const room = () => ({ w: Math.round(me.body.clientWidth), h: Math.round(me.body.clientHeight) }); me.resized = () => { const r = room(); if (id && (r.w !== me.rw || r.h !== me.rh)) { me.rw = r.w; me.rh = r.h; act('size', r); } };
    const ready = (s) => { id = s.id; me.id = id; webs.set(id, me); me.got = got; got(s); if (!s.url && !url) { hello.textContent = 'Type an address above, or what you want to search for.'; line.focus(); } watch(); me.rw = me.rh = 0; me.resized(); };
    me.closed = () => { stop.abort(); if (id) { webs.delete(id); post(`/api/ship/web/${id}/close`).catch(() => {}); } }; if (known) ready(known); else post('/api/ship/web', { url, ...room() }).then((s) => { if (me.alive) ready(s); else post(`/api/ship/web/${s.id}/close`).catch(() => {}); }, (e) => { hello.textContent = `The browser did not open: ${e.message}.`; }); me.focus(); return me;
  }
  addEventListener('resize', () => { for (const m of all) m.resized(); });

  return {
    folder, file, web, get open() { return all.size > 0; }, get focused() { return focused(); }, closeAll() { for (const m of [...all]) m.close(); },
    /** News about a web window from the server. */
    news(s) { const m = webs.get(s.id); if (m) m.got(s); else if (s.opened && webs.has(s.opened)) web(s.url, s.title, s); },
  };
}
