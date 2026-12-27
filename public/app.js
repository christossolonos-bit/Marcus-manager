// Live assistant page: streaming chat, voice in/out with interruption, camera/screen/photo vision.
import { isGoodbye, handOver, replyIsGoodbye, approvalWord } from './voicechat.js';
import { initPlanner } from './planner.js';
const $ = (id) => document.getElementById(id);
const els = {
  name: $('name'), status: $('status'), orb: $('orb'), messages: $('messages'), input: $('input'),
  composer: $('composer'), sendBtn: $('sendBtn'), micBtn: $('micBtn'), photoBtn: $('photoBtn'),
  fileInput: $('fileInput'), attachments: $('attachments'), speakToggle: $('speakToggle'),
  voiceSelect: $('voiceSelect'), clearBtn: $('clearBtn'), video: $('video'), screen: $('screen'),
  camBtn: $('camBtn'), shareBtn: $('shareBtn'), lookBtn: $('lookBtn'), liveBadge: $('liveBadge'), grab: $('grab'),
};

let NAME = 'Assistant';     // main assistant's name
let CFG = { voices: [] };
let agents = [];            // sidebar list
let current = 'main';       // agent being talked to
const agentOf = (id) => agents.find((a) => a.id === id) || { id, name: NAME, icon: '✨', main: id === 'main' };
let busy = false;          // a reply is streaming
let taskWorking = false;   // the current reply is using tools: new messages become corrections
let controller = null;     // AbortController for the current reply
let attachment = null;     // { dataUrl } photo waiting to be sent

// ---------------- status / orb ----------------
function setStatus(text) { els.status.textContent = text; }
let lastVoiceAt = 0;        // when the agent's voice last played (the PC mic hears the speakers too)
function refreshOrb() {
  if (tts.active()) lastVoiceAt = Date.now();
  els.orb.className = 'orb' + (voice.hearing ? ' listening' : tts.active() ? ' speaking' : busy ? ' thinking' : '');
  if (!busy && !tts.active()) setStatus(voice.mode === 'handsfree' ? 'Listening (hands-free)' : 'Ready');
}

// ---------------- messages ----------------
function scrollDown() { els.messages.scrollTop = els.messages.scrollHeight; }
function clearEmpty() { els.messages.querySelector('.empty')?.remove(); }
// "3.8 s · 2 requests · 4.1k tokens · Nemotron Ultra 550B"
const kTok = (n) => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
function usageLine(u, ms) {
  const parts = [];
  if (ms != null) parts.push(`${(ms / 1000).toFixed(1)} s`);
  if (u?.requests) parts.push(`${u.requests} request${u.requests === 1 ? '' : 's'}`, `${kTok(u.tokens)} tokens`, ...(u.models?.length ? [u.models.join(', ')] : []));
  return parts.join(' · ');
}
function addUsageMeta(bubble, u, ms) {
  const text = usageLine(u, ms);
  if (!text) return;
  const meta = document.createElement('span'); meta.className = 'meta'; meta.textContent = text; bubble.append(meta);
}

// Light, safe formatting for replies: **bold**, *italic*, `code`, headings and bullets.
// The text is escaped first, so nothing from a model or a web page can inject HTML.
function renderMd(raw, video) {
  const escd = String(raw).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = escd
    .replace(/^#{1,6}\s+(.+)$/gm, '<strong>$1</strong>')
    .replace(/^(\s*)[-*•]\s+/gm, '$1• ')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/`([^`\n]+?)`/g, '<code>$1</code>')
    .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '$1'); // links are shown as buttons under the reply
  if (!video) return html;
  // the times in a reply about a video jump to that moment
  return html.replace(/(?<![\d:.])(?:(\d{1,2}):)?(\d{1,3}):(\d\d)(?![\d:]|\s?[ap]\.?m)/gi, (t, h, m, s) => { const u = new URL(video); u.searchParams.set('t', `${(+h || 0) * 3600 + +m * 60 + +s}s`); return `<a class="jump" href="${esc(u.href)}" target="_blank" rel="noopener noreferrer" title="Jump to this moment">${t}</a>`; });
}
/** Sets (or adds to) a message's text, keeping the raw text so streaming can re-render it. */
function setBody(body, text, append = false) {
  body._raw = (append ? body._raw || '' : '') + text;
  body.innerHTML = renderMd(body._raw, body._video);
}

function addMessage(role, text = '', { image, tag } = {}) {
  clearEmpty();
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  if (tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = tag; div.append(t); }
  if (image) { const img = document.createElement('img'); img.className = 'thumb'; img.src = image; div.append(img); }
  const body = document.createElement('span'); body.className = 'body'; div.append(body);
  if (role === 'assistant') setBody(body, text); else body.textContent = text;
  els.messages.append(div); scrollDown();
  return div;
}
const phone = () => matchMedia('(max-width: 700px)').matches;
function showEmpty() {
  const a = agentOf(current);
  // phone app: a big, simple greeting
  if (phone()) {
    const hello = a.main ? 'How can I help, Chris?' : `${esc(a.icon)} ${esc(a.name)}`;
    const sub = a.main ? 'Talk, type or show me something.' : esc(a.job.split(/(?<=\.)\s/)[0]);
    els.messages.innerHTML = `<div class="empty hello"><div class="hello-orb"></div><div class="hello-big">${hello}</div><div class="hello-sub">${sub}</div></div>`;
    return;
  }
  els.messages.innerHTML = a.main
    ? `<div class="empty">Say hi to ${NAME}.<br>Type, press 🎙, or turn on the camera and ask what it sees.<br><br>Ask it to make helper agents: “make me an agent that…”</div>`
    : `<div class="empty">${a.icon} <b>${esc(a.name)}</b><br>${esc(a.job)}</div>`;
}
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- sources (links under a reply) ----------
function addSources(bubble, items) {
  if (!items?.length) return;
  let box = bubble.querySelector('.sources');
  if (!box) { box = document.createElement('span'); box.className = 'sources'; bubble.append(box); }
  const have = new Set([...box.querySelectorAll('a')].map((a) => a.href));
  for (const it of items) {
    let href;
    try { href = new URL(it.url, location.origin).href; } catch { continue; }
    if (!/^https?:/.test(href)) continue; if (it.video) { const body = bubble.querySelector('.body'); if (body && !body._video) { body._video = href; body.innerHTML = renderMd(body._raw || '', href); } } if (have.has(href)) continue;
    have.add(href);
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = it.url.startsWith('/api/files/') ? `📄 ${it.title}` : new URL(href).hostname.replace(/^www\./, '');
    a.title = it.title || href;
    box.append(a);
  }
}

// ---------- approval cards ----------
let pendingApproval = null; // { id, card }
function showApproval(bubble, ev) {
  const card = document.createElement('div');
  card.className = 'approval';
  card.innerHTML = `<div class="q">${esc(ev.icon)} <b>${esc(ev.name)}</b> wants to: ${esc(ev.summary)}</div>` +
    (ev.detail ? `<pre class="detail">${esc(ev.detail)}</pre>` : '') +
    (ev.check ? `<div class="laya ${esc(ev.check.verdict)}">${esc(ev.check.text)}</div>` : '') +
    `<div class="btns"><button data-d="once" class="ok">Allow once</button>` +
    (ev.canAlways ? `<button data-d="always">Always allow</button>` : '') +
    `<button data-d="deny" class="no">Deny</button></div><div class="hint">You can also say “yes” or “no”.</div>`;
  for (const b of card.querySelectorAll('button')) b.onclick = () => answerApproval(b.dataset.d);
  bubble.querySelector('.body').before(card);
  pendingApproval = { id: ev.id, card };
  setStatus('Waiting for your answer…');
  scrollDown();
  if (document.hidden) notify(`${ev.name} is waiting for you`, ev.summary);
}
async function answerApproval(decision) {
  if (!pendingApproval) return false;
  const { id, card } = pendingApproval;
  pendingApproval = null;
  card.querySelector('.btns').innerHTML = `<span class="decided ${decision === 'deny' ? 'no' : 'ok'}">${{ once: '✓ Allowed once', always: '✓ Always allowed', deny: '✕ Denied' }[decision]}</span>`;
  card.querySelector('.hint')?.remove();
  setStatus('Thinking…');
  await fetch(`/api/approvals/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) }).catch(() => {});
  return true;
}
/** Typed or spoken "yes"/"no" while a card is waiting. */

// ---------- notifications ----------
function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try { const n = new Notification(title, { body, tag: title }); n.onclick = () => { window.focus(); n.close(); }; } catch { /* ignore */ }
}
window.addEventListener('click', () => {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}, { once: true });

function addNote(bubble, text) {
  let box = bubble.querySelector('.notes');
  if (!box) { box = document.createElement('span'); box.className = 'notes'; bubble.querySelector('.body').before(box); }
  const n = document.createElement('span');
  n.className = 'note' + (text.startsWith('⚠️') ? ' warn' : ''); n.textContent = text;
  box.append(n); scrollDown();
  return n;
}

// An app's buttons, numbered, as the agent sees them: read a name or number out ("press 12", "press Share Your Screen"),
// or click one to put "press …" in the message box. Only the newest list in a reply is kept.
function addButtonList(bubble, list) {
  bubble.querySelector('.btnlist')?.remove();
  const box = document.createElement('details');
  box.className = 'btnlist'; box.open = true;
  const head = document.createElement('summary');
  head.textContent = `🪟 ${list.title} · ${list.items.length} buttons`;
  const ol = document.createElement('div');
  ol.className = 'items';
  for (const it of list.items) {
    const li = document.createElement('div');
    li.className = 'it';
    li.title = 'Click to ask for this one';
    li.innerHTML = `<span class="n">${it.num}.</span><span><b>${esc(it.name)}</b>${it.kind && it.kind !== 'button' ? ` <span class="k">${esc(it.kind)}</span>` : ''}</span>`;
    li.onclick = () => { const i = document.getElementById('input'); if (i) { i.value = `Press ${it.num}, "${it.name}"`; i.focus(); } };
    ol.append(li);
  }
  box.append(head, ol);
  bubble.querySelector('.body').before(box);
  scrollDown();
}

// ---------------- voice out ----------------
// Fish Audio (Nova): the server makes ONE request per reply and streams the mp3 here.
// Browser speech is only a fallback when the server has no Fish key.
let FISH = false;
const tts = (() => {
  let buffer = '', pending = 0, voiceObj = null;
  const synth = window.speechSynthesis;
  let audio = null, audioId = null, stalled = false, clip = null;

  function stopClip() { if (clip) { clip.onended = clip.onerror = null; clip.pause(); clip = null; refreshOrb(); } }
  function stopAudio() {
    stopClip();
    if (audio) { audio.onended = audio.onerror = null; audio.pause(); audio.removeAttribute('src'); audio.load(); }
    if (audioId) fetch(`/api/voice/${audioId}/stop`, { method: 'POST' }).catch(() => {});
    audio = null; audioId = null;
  }

  function clean(t) {
    return t.replace(/```[\s\S]*?```/g, ' (code on screen) ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/(\d)\s*\*\s*(?=\d)/g, '$1 times ')
      .replace(/^\s*[-*•]\s+/gm, '').replace(/[*_#`>|~•]/g, '')
      .replace(/([^.!?:;,\s])[ \t]*\n/g, '$1.\n')
      .replace(/https?:\/\/\S+/g, 'a link').replace(/\s+/g, ' ').trim();
  }
  function say(text) {
    const t = clean(text);
    if (!t || !els.speakToggle.checked || !synth) return;
    const u = new SpeechSynthesisUtterance(t);
    if (voiceObj) { u.voice = voiceObj; u.lang = voiceObj.lang; }
    u.rate = 1.05;
    u.onend = u.onerror = () => { pending = Math.max(0, pending - 1); refreshOrb(); };
    pending++; synth.speak(u); refreshOrb();
  }
  return {
    play(url, id) {
      stopAudio();
      if (!els.speakToggle.checked) return;
      audio = new Audio(url); audioId = id; pending = 1; stalled = false;
      const done = () => { audio = null; audioId = null; pending = 0; refreshOrb(); };
      audio.onended = done;
      // while it waits for more of the reply (the agent is working), a short update may play
      audio.onwaiting = () => { stalled = true; };
      audio.onplaying = () => { stalled = false; stopClip(); };
      audio.onerror = () => { done(); addMessage('error', 'The voice could not play this reply.'); };
      audio.play().catch((e) => { done(); if (e.name === 'NotAllowedError') setStatus('Click the page once so the voice can play'); });
      refreshOrb();
    },
    /** A short spoken update while the agent works ("Opening the page."); skipped if the reply is being spoken. */
    progress(url, text) {
      if (!els.speakToggle.checked || clip || (audio && !stalled && !audio.paused)) return;
      if (!url) { if (!synth?.speaking) say(text); return; }
      clip = new Audio(url);
      clip.onended = clip.onerror = () => { clip = null; refreshOrb(); };
      clip.play().catch(() => { clip = null; });
      refreshOrb();
    },
    feed(chunk) {
      if (FISH) return;
      buffer += chunk;
      // speak every complete sentence (end punctuation followed by a space or newline)
      let m;
      while ((m = buffer.match(/^([\s\S]*?[.!?…]+["')\]]*)\s+/)) || (m = buffer.match(/^([\s\S]*?)\n+/))) {
        if (m[1].trim()) say(m[1]);
        buffer = buffer.slice(m[0].length);
      }
    },
    flush() { if (!FISH && buffer.trim()) say(buffer); buffer = ''; },
    stop() { buffer = ''; pending = 0; synth?.cancel(); stopAudio(); refreshOrb(); },
    active() { return pending > 0 || !!clip; },
    setVoice(v) { voiceObj = v; },
  };
})();

function loadVoices() {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
  if (!voices.length) return;
  const saved = localStorage.getItem('voice');
  const pick = voices.find((v) => v.name === saved)
    || voices.find((v) => /natural/i.test(v.name) && v.lang === 'en-GB')
    || voices.find((v) => /natural/i.test(v.name))
    || voices.find((v) => v.lang === 'en-GB') || voices[0];
  els.voiceSelect.innerHTML = '';
  for (const v of voices) {
    const o = document.createElement('option');
    o.value = v.name; o.textContent = v.name.replace(/^Microsoft /, '').replace(/ Online \(Natural\)/, ' (Natural)');
    if (v === pick) o.selected = true;
    els.voiceSelect.append(o);
  }
  tts.setVoice(pick);
}
if ('speechSynthesis' in window) {
  loadVoices(); speechSynthesis.onvoiceschanged = loadVoices;
}
els.voiceSelect.onchange = () => {
  const v = speechSynthesis.getVoices().find((x) => x.name === els.voiceSelect.value);
  tts.setVoice(v); localStorage.setItem('voice', v?.name || '');
};
els.speakToggle.checked = localStorage.getItem('speak') !== 'off';
els.speakToggle.onchange = () => {
  localStorage.setItem('speak', els.speakToggle.checked ? 'on' : 'off');
  if (!els.speakToggle.checked) tts.stop();
};

// ---------------- the PC microphone (hands-free through the server) ----------------
const pcMic = (() => {
  let st = { available: false, on: false, ready: false };
  const words = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter((w) => w.length > 1);
  /** The speakers' own sound coming back: most of what was heard is in the reply just spoken. */
  function echo(text) {
    if (!tts.active() && Date.now() - lastVoiceAt > 2500) return false;
    const said = new Set(words([...els.messages.querySelectorAll('.msg.assistant')].slice(-2).map((m) => m.textContent).join(' ')));
    const heard = words(text);
    if (!heard.length) return true;
    return heard.filter((w) => said.has(w)).length / heard.length >= 0.6;
  }
  async function heard(ev) {
    if (voice.mode !== 'handsfree' || !st.on || st.by === 'robot') return; // the robot passes on what he hears himself
    if (echo(ev.text)) return;
    // one open page handles each sentence
    const r = await fetch('/api/mic/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ev.id }) }).catch(() => null);
    if (!r?.ok) return;
    voice.hearing = false;
    // talking over the agent: its voice stops (a task keeps going and takes this as a correction)
    if (tts.active()) tts.stop();
    voice.submit(ev.text);
  }
  return {
    available: () => st.available && !st.error,
    use: () => voice.mode === 'handsfree' && st.available && !st.error,
    set(on) { fetch('/api/mic', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => {}); },
    event(ev) {
      if (ev.type === 'mic') {
        const was = st; st = ev;
        // the robot on the desktop turned the microphone off: the page stops listening too
        if (was.on && !ev.on && ev.by === 'robot' && voice.mode === 'handsfree') { voice.setMode('off'); return; }
        if (ev.error && !was.error && voice.mode === 'handsfree') {
          setStatus('PC microphone failed, using the browser\'s instead'); console.warn('pc mic:', ev.error);
          voice.setMode('handsfree');
        }
        // the page opened (or the server restarted) with hands-free on: listen again
        if (ev.available && !ev.on && voice.mode === 'handsfree') this.set(true);
        els.micBtn.title = ev.available && !ev.error ? `Hands-free voice with the PC microphone${ev.device ? ` (${ev.device})` : ''} — it keeps listening while an agent works. Or hold Space.` : 'Hands-free voice (or hold Space)';
      }
      if (ev.type === 'mic-speaking' && voice.mode === 'handsfree') { voice.hearing = ev.on; refreshOrb(); }
      if (ev.type === 'heard') heard(ev);
    },
  };
})();

// ---------------- speech recognition (hands-free or hold Space) ----------------
const voice = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const state = { mode: 'off', hearing: false };
  if (!SR) { els.micBtn.disabled = true; els.micBtn.title = 'Voice input needs Edge or Chrome'; return state; }

  const rec = new SR();
  rec.lang = 'en-GB'; rec.continuous = true; rec.interimResults = true;
  let running = false, finals = '', timer = null;

  function submitHeard() {
    clearTimeout(timer); timer = null;
    const text = finals.trim(); finals = '';
    els.input.value = '';
    if (text) heardSaid(text);
  }

  rec.onstart = () => { running = true; };
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finals += r[0].transcript + ' ';
      else interim += r[0].transcript;
    }
    const heard = (finals + interim).trim();
    // Talking over the assistant interrupts it.
    if (heard.split(/\s+/).length >= 2 && (busy || tts.active()) && !pendingApproval) {
      if (busy && taskWorking) tts.stop(); else interrupt('You interrupted');
    }
    state.hearing = !!heard; refreshOrb();
    els.input.value = heard;
    if (state.mode === 'handsfree') {
      clearTimeout(timer);
      // a pause ends the sentence; wait longer if it trails off mid-thought
      if (finals.trim()) timer = setTimeout(submitHeard, /\b(and|but|so|because|the|a|to|of|um|uh)$/i.test(finals.trim()) ? 2200 : 900);
    }
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      setStatus('Microphone blocked: allow it in the address bar'); setMode('off');
    } else if (e.error !== 'no-speech' && e.error !== 'aborted') console.warn('speech error', e.error);
  };
  rec.onend = () => {
    running = false; state.hearing = false;
    if (state.mode === 'ptt-release') { state.mode = 'off'; submitHeard(); }
    else if (state.mode === 'handsfree') setTimeout(start, 150);
    refreshOrb();
  };

  function start() { if (pcMic.use()) return; if (!running) { try { rec.start(); } catch { /* already starting */ } } }
  function setMode(mode) {
    state.mode = mode;
    els.micBtn.classList.toggle('rec', mode === 'handsfree');
    // hands-free listens with the PC microphone when the server has it (it keeps hearing while an agent works);
    // holding Space still uses this recognizer
    if (pcMic.available()) pcMic.set(mode === 'handsfree');
    if (mode === 'handsfree' && pcMic.available()) { refreshOrb(); return; }
    if (mode === 'handsfree' || mode === 'ptt') start();
    else if (mode === 'ptt-release') { if (running) rec.stop(); else { state.mode = 'off'; submitHeard(); } }
    else { clearTimeout(timer); finals = ''; if (running) rec.abort(); }
    refreshOrb();
  }
  state.setMode = setMode;
  state.submit = (text) => { finals = text; submitHeard(); };
  return state;
})();

els.micBtn.onclick = () => voice.setMode?.(voice.mode === 'handsfree' ? 'off' : 'handsfree');
const typing = () => ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement?.tagName);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && !typing() && voice.setMode && voice.mode === 'off') {
    e.preventDefault(); if (busy || tts.active()) interrupt(); voice.setMode('ptt'); setStatus('Listening… release Space to send');
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && voice.mode === 'ptt') { e.preventDefault(); voice.setMode('ptt-release'); }
});

// ---------------- vision: camera / screen / photo ----------------
let live = null; // { stream, source }
async function startLive(source) {
  stopLive();
  try {
    const stream = source === 'camera'
      ? await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    stream.getVideoTracks()[0].onended = () => { if (live?.stream === stream) stopLive(); };
    live = { stream, source };
    els.video.srcObject = stream;
    els.screen.classList.add('active');
    els.liveBadge.textContent = source === 'camera' ? 'camera on' : 'screen on';
    els.liveBadge.classList.add('live');
    els.camBtn.classList.toggle('on', source === 'camera');
    els.shareBtn.classList.toggle('on', source === 'screen');
    els.lookBtn.disabled = false;
  } catch (e) {
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') addMessage('error', `Couldn't start the ${source}: ${e.message}`);
  }
}
function stopLive() {
  live?.stream.getTracks().forEach((t) => t.stop());
  live = null; els.video.srcObject = null;
  els.screen.classList.remove('active');
  els.liveBadge.textContent = 'off'; els.liveBadge.classList.remove('live');
  els.camBtn.classList.remove('on'); els.shareBtn.classList.remove('on');
  els.lookBtn.disabled = true;
}
els.camBtn.onclick = () => (live?.source === 'camera' ? stopLive() : startLive('camera'));
els.shareBtn.onclick = () => (live?.source === 'screen' ? stopLive() : startLive('screen'));
els.lookBtn.onclick = () => send('');

function grabFrame() {
  const v = els.video;
  if (!live || !v.videoWidth) return null;
  const scale = Math.min(1, 1280 / v.videoWidth);
  const c = els.grab;
  c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  els.screen.classList.remove('flash'); void els.screen.offsetWidth; els.screen.classList.add('flash');
  return c.toDataURL('image/jpeg', 0.82);
}

function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('That file is not an image I can read'));
    img.src = URL.createObjectURL(file);
  });
}
/** A document goes to the agent's own folder; the message then says where it is. */
async function attachDocument(file) {
  const agent = current, chip = document.createElement('div'); chip.className = 'chip doc'; chip.textContent = `📄 ${file.name} …`; els.attachments.replaceChildren(chip); attachment = null;
  try {
    const r = await fetch(`/api/upload?agent=${encodeURIComponent(agent)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'X-App': 'marcus' }, body: file }), d = await r.json().catch(() => ({})); if (!chip.isConnected) return;
    if (!r.ok) throw new Error(d.error || 'That file could not be attached');
    attachment = { doc: d, agent }; const x = document.createElement('button'); x.type = 'button'; x.title = 'Remove'; x.textContent = '✕'; x.onclick = () => { attachment = null; els.attachments.replaceChildren(); }; chip.textContent = `📄 ${d.name}`; chip.append(x); els.input.focus();
  } catch (e) { if (chip.isConnected) els.attachments.replaceChildren(); addMessage('error', `${e.message}.`); }
}
async function attachFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) return attachDocument(file);
  try {
    attachment = { dataUrl: await shrinkImage(file) };
    els.attachments.innerHTML = '';
    const chip = document.createElement('div'); chip.className = 'chip';
    chip.innerHTML = `<img src="${attachment.dataUrl}" alt="attached photo"><button type="button" title="Remove">✕</button>`;
    chip.querySelector('button').onclick = () => { attachment = null; els.attachments.innerHTML = ''; };
    els.attachments.append(chip);
    els.input.focus();
  } catch (e) { addMessage('error', e.message); }
}
els.photoBtn.onclick = () => els.fileInput.click();
els.fileInput.onchange = () => { attachFile(els.fileInput.files[0]); els.fileInput.value = ''; };
window.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { e.preventDefault(); attachFile(file); }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); attachFile(e.dataTransfer.files[0]); });

// ---------------- sending + streaming ----------------
function setBusy(b) {
  busy = b;
  els.sendBtn.textContent = b ? 'Stop' : 'Send';
  els.sendBtn.classList.toggle('stop', b);
  refreshOrb();
}

function interrupt(reason) {
  tts.stop();
  if (pendingApproval) {
    pendingApproval.card.querySelector('.btns').innerHTML = '<span class="decided no">Cancelled</span>';
    pendingApproval.card.querySelector('.hint')?.remove();
    pendingApproval = null;
  }
  if (controller) { controller.abort(); controller = null; }
  if (reason) setStatus(reason);
}

// ---------- talking by voice: "good night" turns the mic off, "let me talk to Luna" passes it to Luna ----------
let micOffAfter = false, switchAfter = null; // done once the reply has been said
async function heardSaid(text) {
  if (pendingApproval) return send(text, { heard: true }); // "yes" / "no" for a card
  const to = handOver(text, agents, current);
  if (to && agents.some((a) => a.id === to.agentId)) return voiceTo(to.agentId, to.rest);
  if (isGoodbye(text, agents)) micOffAfter = true; // the agent says goodbye, then the mic goes off
  send(text, { heard: true });
}
// for testing without a microphone: open the page with ?voicetest and call heardSaid('good night') in the console
if (new URLSearchParams(location.search).has('voicetest')) Object.assign(window, { heardSaid, voiceState: () => voice });
async function voiceTo(id, rest = '') {
  const from = agentOf(current).name;
  switchAfter = null;
  await selectAgent(id);
  const note = addMessage('note', `🎙 You're talking to ${agentOf(id).icon} ${agentOf(id).name} now${voice.mode === 'handsfree' ? ' (the mic stays on)' : ''}.`);
  note.classList.add('voice-note');
  if (rest) send(rest, { heard: true });
  else send(`(talking to ${agentOf(id).name} now)`, { heard: true, handover: from });
}
async function afterReply() {
  if (!micOffAfter && !switchAfter) return;
  // wait until the reply has been said out loud
  for (let i = 0; i < 400 && (busy || tts.active()); i++) await new Promise((r) => setTimeout(r, 150));
  if (busy) return; // a new message started: keep listening
  if (switchAfter) { const id = switchAfter; switchAfter = null; micOffAfter = false; return voiceTo(id); }
  micOffAfter = false;
  if (voice.mode === 'handsfree') {
    voice.setMode('off');
    const n = addMessage('note', '🎙 Mic off. Press the microphone button when you want to talk again.');
    n.classList.add('voice-note');
    scrollDown(); setStatus('Mic off');
  }
}

async function send(text, opts = {}) {
  text = (text ?? '').trim();
  if (pendingApproval) {
    const word = approvalWord(text);
    if (word) { els.input.value = ''; answerApproval(word); return; }
  }
  // While it is working on a task, a message is a correction for it (it isn't stopped),
  // unless it says stop. If the task has just finished, it is sent as a new message.
  if (busy && taskWorking && text && !attachment && !live && controller) {
    if (/^(stop|cancel|stop it|stop that|never ?mind|forget it)[.!]*$/i.test(text)) { els.input.value = ''; autoGrow(); interrupt('Stopped'); return; }
    els.input.value = ''; autoGrow();
    const r = await fetch('/api/steer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: current, text }) }).catch(() => null);
    if (r?.ok) {
      const bubbles = els.messages.querySelectorAll('.msg.assistant');
      const working = bubbles[bubbles.length - 1];
      const mine = addMessage('user', text, { tag: '↪ while working' });
      mine.querySelector('.tag').classList.add('steer');
      if (working) els.messages.append(working); // its reply stays at the bottom
      scrollDown(); setStatus('Got it, adjusting…');
      return;
    }
  }
  let image = null, source = null;
  if (attachment?.doc) {
    if (attachment.agent !== current) { addMessage('error', 'That document was attached for another agent. Attach it again here.'); attachment = null; els.attachments.innerHTML = ''; return; }
    text = `${text || 'Read this and tell me what matters in it.'}\n\n[Attached document: "${attachment.doc.path}"]`;
  } else if (attachment) { image = attachment.dataUrl; source = 'photo'; }
  else if (live) { image = grabFrame(); source = live.source; }
  if (!text && !image) return;

  interrupt();
  attachment = null; els.attachments.innerHTML = '';
  els.input.value = ''; autoGrow();

  addMessage('user', text || (source === 'screen' ? '(look at my screen)' : '(look)'),
    { image: source === 'photo' ? image : null, tag: opts.handover ? `🎙 from ${opts.handover}` : source && source !== 'photo' ? `👁 ${source}` : opts.heard ? '🎙' : '' });
  const bubble = addMessage('assistant', '');
  const body = bubble.querySelector('.body');
  body.classList.add('cursor');

  const myController = new AbortController();
  controller = myController;
  setBusy(true);
  setStatus(image ? 'Looking…' : 'Thinking…');

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: current, text, image, source, voice: els.speakToggle.checked, heard: !!opts.heard, handover: opts.handover || undefined }), signal: myController.signal,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Server error ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = pending.indexOf('\n\n')) >= 0) {
        const line = pending.slice(0, idx); pending = pending.slice(idx + 2);
        if (!line.startsWith('data: ')) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === 'seeing') bubble.querySelector('.tag') || bubble.prepend(Object.assign(document.createElement('span'), { className: 'tag', textContent: '👁 looking…' }));
        else if (ev.type === 'seen') {
          bubble.querySelector('.tag')?.remove();
          const saw = document.createElement('span');
          saw.className = 'saw closed'; saw.title = 'What the vision model saw (click to expand)';
          saw.textContent = `👁 ${ev.text}`;
          saw.onclick = () => saw.classList.toggle('closed');
          bubble.append(saw);
          setStatus('Thinking…');
        } else if (ev.type === 'delta') {
          if (!body.textContent) setStatus('Speaking…');
          setBody(body, ev.text, true); tts.feed(ev.text); scrollDown();
        } else if (ev.type === 'approval') {
          showApproval(bubble, ev);
        } else if (ev.type === 'sources') {
          addSources(bubble, ev.items);
        } else if (ev.type === 'note') {
          addNote(bubble, ev.text);
        } else if (ev.type === 'buttons') {
          addButtonList(bubble, ev);
        } else if (ev.type === 'agents') {
          loadAgents();
        } else if (ev.type === 'asking') {
          const a = document.createElement('span'); a.className = 'ask'; a.dataset.id = ev.id;
          a.title = 'Click to see the exchange';
          a.innerHTML = `${ev.from ? `${esc(ev.from)} → ` : ''}${esc(ev.icon)} Asking ${esc(ev.name)}…<span class="ans">→ ${esc(ev.message)}</span>`;
          a.dataset.from = ev.from || '';
          a.onclick = () => a.classList.toggle('open');
          (bubble.querySelector('.notes') || addNote(bubble, '').parentElement).append(a);
          bubble.querySelector('.notes .note:empty')?.remove();
          setStatus(`Asking ${ev.name}…`); markBusy(ev.id, true);
        } else if (ev.type === 'answered') {
          const a = [...bubble.querySelectorAll('.ask')].reverse().find((x) => x.dataset.id === ev.id);
          if (a) {
            a.firstChild.textContent = `${a.dataset.from ? `${a.dataset.from} → ` : ''}${ev.icon} ${ev.name} answered `;
            a.querySelector('.ans').textContent += `\n← ${ev.text}`;
          }
          markBusy(ev.id, false); setStatus('Thinking…');
        } else if (ev.type === 'working') {
          if (controller === myController) {
            taskWorking = true;
            if (ev.tool.startsWith('browser_') && ev.tool !== 'browser_close') liveView.auto();
          }
        } else if (ev.type === 'voice') {
          // the agent ended the voice chat or passed it on: done after the reply is said
          if (ev.action === 'end') micOffAfter = true;
          else if (ev.action === 'switch' && ev.agentId) switchAfter = ev.agentId;
        } else if (ev.type === 'settings') {
          if (ev.browserSpeed) $('speedPick').value = ev.browserSpeed;
        } else if (ev.type === 'say') {
          if (controller === myController) tts.progress(ev.url, ev.text);
        } else if (ev.type === 'audio') {
          if (controller === myController) { tts.play(ev.url, ev.id); setStatus('Speaking…'); }
        } else if (ev.type === 'done') {
          tts.flush();
          // said by voice, and the agent answered with a goodbye: the talk is over, so the mic goes off after it
          if (opts.heard && replyIsGoodbye(body.textContent, text)) micOffAfter = true;
          addUsageMeta(bubble, ev.usage, ev.ms);
        } else if (ev.type === 'error') throw new Error(ev.message);
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') {
      if (body.textContent) setBody(body, ' …', true); else bubble.remove();
    } else {
      if (!body.textContent) bubble.remove();
      addMessage('error', e.message);
    }
  } finally {
    body.classList.remove('cursor');
    // interrupt() already cleared controller; only a newer send() owns it otherwise
    if (controller === myController || controller === null) { controller = null; taskWorking = false; setBusy(false); }
    if (controller === null) afterReply();
  }
}

els.composer.onsubmit = (e) => {
  e.preventDefault();
  if (busy && !els.input.value.trim() && !attachment) { interrupt('Stopped'); return; }
  send(els.input.value);
};
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); els.composer.requestSubmit(); }
});
function autoGrow() { els.input.style.height = 'auto'; els.input.style.height = Math.min(160, els.input.scrollHeight) + 'px'; }
els.input.addEventListener('input', autoGrow);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') interrupt('Stopped'); });

els.clearBtn.onclick = async () => {
  const a = agentOf(current);
  if (!confirm(`Start a new conversation with ${a.name}? The current one is archived, and its memory and rules stay.`)) return;
  interrupt();
  await fetch(`/api/agents/${current}/clear`, { method: 'POST' });
  showEmpty();
};

// ---------------- agents sidebar ----------------
const agentListEl = $('agentList');
let voiceLabel = null;

function markBusy(id, on) { agentListEl.querySelector(`[data-id="${id}"]`)?.classList.toggle('busy', on); }

async function loadAgents() {
  try { agents = await (await fetch('/api/agents')).json(); } catch { return; }
  if (!agents.some((a) => a.id === current)) current = 'main';
  agentListEl.innerHTML = '';
  for (const a of agents) {
    const b = document.createElement('button');
    b.className = 'agent' + (a.id === current ? ' active' : '') + (a.main ? ' main' : '');
    b.dataset.id = a.id;
    b.innerHTML = `<span class="ic">${esc(a.icon)}</span><span class="tx"><span class="nm">${esc(a.name)}</span><span class="jb">${esc(a.main ? 'Talks with you and runs your agents' : a.job)}</span></span>`
      + (a.main ? '' : `<span class="del" role="button" title="Delete ${esc(a.name)}" aria-label="Delete ${esc(a.name)}">🗑</span>`);
    b.onclick = (e) => { if (e.target.closest('.del')) { e.stopPropagation(); deleteAgent(a); } else selectAgent(a.id); };
    agentListEl.append(b);
  }
  // phone: a dropdown instead of the sidebar
  const pick = $('agentPick');
  pick.innerHTML = agents.map((a) => `<option value="${esc(a.id)}">${esc(a.icon)} ${esc(a.name)}</option>`).join('');
  pick.value = current;
  pick.onchange = () => selectAgent(pick.value);
  showTeam(teamState);
  showHeader();
}

function showHeader() {
  const a = agentOf(current);
  els.name.textContent = a.name;
  $('orbIcon').textContent = a.main ? '' : a.icon;
  document.title = a.main ? NAME : `${a.name} · ${NAME}`;
  if (voiceLabel) voiceLabel.textContent = `Voice: ${a.voice || CFG.voices[0] || 'Nova'} (Fish Audio)`;
  els.input.placeholder = matchMedia('(max-width: 700px)').matches ? (a.main ? 'Ask anything' : `Ask ${a.name}`) : a.main ? 'Type, or press 🎙 / hold Space to talk…' : `Talk to ${a.name}…`;
}

async function selectAgent(id) {
  if (id !== current) interrupt();
  current = id; localStorage.setItem('agent', id);
  $('agentPick').value = id;
  for (const b of agentListEl.children) { b.classList.toggle('active', b.dataset.id === id); if (b.dataset.id === id) b.classList.remove('ping'); }
  showHeader();
  els.messages.innerHTML = '';
  try {
    const hist = await (await fetch(`/api/agents/${id}/history`)).json();
    if (current !== id) return;
    if (!hist.length) showEmpty();
    for (const m of hist) {
      const tag = m.steer ? '↪ while working' : m.from ? `from ${m.from}` : m.image ? `👁 ${m.source || 'photo'}` : '';
      const handed = m.role === 'user' && /^\[Chris switched the voice chat over to you from ([^.]+)\./.exec(m.content || '');
      const bubble = addMessage(m.role, handed ? '(talking to you now)' : m.content, { tag: handed ? `🎙 from ${handed[1]}` : m.reminder ? '⏰ reminder' : m.routine ? `🔁 ${m.routine}` : tag });
      if (m.steer) bubble.querySelector('.tag').classList.add('steer');
      if (m.reminder) bubble.classList.add('reminder');
      if (m.speakup) bubble.classList.add('speakup');
      if (m.routine) bubble.classList.add('routine');
      for (const n of m.notes || []) addNote(bubble, n);
      if (m.buttons) addButtonList(bubble, m.buttons);
      addSources(bubble, m.sources);
      if (m.usage) addUsageMeta(bubble, m.usage);
    }
  } catch { showEmpty(); }
  refreshOrb();
}

$('newAgentBtn').onclick = () => {
  selectAgent('main').then(() => {
    els.input.value = 'Make me a new agent that ';
    els.input.focus(); els.input.setSelectionRange(els.input.value.length, els.input.value.length); autoGrow();
  });
};

// ---------------- agent details drawer ----------------
const d = {
  drawer: $('drawer'), title: $('dTitle'), form: $('dForm'), icon: $('dIcon'), name: $('dName'), job: $('dJob'),
  sources: $('dSources'), rules: $('dRules'), voice: $('dVoice'), model: $('dModel'), askFirst: $('dAskFirst'), memory: $('dMemory'), memCount: $('dMemCount'), archive: $('dArchive'), del: $('dDelete'),
};
let detail = null;

async function openDetails() {
  detail = await (await fetch(`/api/agents/${current}`)).json();
  d.title.textContent = `${detail.icon} ${detail.name}`;
  d.icon.value = detail.icon; d.name.value = detail.name; d.job.value = detail.job;
  d.sources.value = detail.sources || ''; d.rules.value = (detail.rules || []).join('\n');
  d.name.disabled = d.job.disabled = !!detail.main;
  d.voice.innerHTML = CFG.voices.map((v, i) => `<option value="${i === 0 ? '' : esc(v)}">${esc(v)}${i === 0 ? ' (default)' : ''}</option>`).join('');
  d.voice.value = detail.voice && CFG.voices.includes(detail.voice) ? detail.voice : '';
  const def = detail.main ? 'big' : 'small';
  d.model.innerHTML = [['big', `Big: ${CFG.models.big[0] || '?'} (smarter, slower)`], ['small', `Small: ${CFG.models.small[0] || '?'} (fast)`]]
    .map(([v, label]) => `<option value="${v}">${esc(label)}${v === def ? ' (default)' : ''}</option>`).join('');
  d.model.value = detail.model || def;
  d.askFirst.checked = !!detail.askFirst;
  d.askFirst.parentElement.hidden = !!detail.main;
  d.archive.hidden = !!detail.main; d.del.hidden = !!detail.main;
  d.memCount.textContent = `(${detail.memory.length})`;
  d.memory.innerHTML = detail.memory.length ? '' : '<li class="dim">Nothing saved yet.</li>';
  detail.memory.forEach((m, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="k">${esc(m.kind)}<br>${new Date(m.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span><span class="t">${esc(m.text)}</span><button title="Remove">✕</button>`;
    li.querySelector('button').onclick = async () => {
      await fetch(`/api/agents/${detail.id}/memory/${i}`, { method: 'DELETE' }); openDetails();
    };
    d.memory.append(li);
  });

  // routines
  const rtEl = $('dRoutines');
  rtEl.innerHTML = detail.routines.length ? '' : '<li class="dim">No routines yet.</li>';
  for (const r of detail.routines) {
    const li = document.createElement('li');
    const status = r.running ? 'running now…' : r.paused ? 'paused' : r.done ? 'finished' : r.next ? `next: ${r.next}` : '';
    li.innerHTML = `<span class="t"><b>${esc(r.title)}</b>${r.by ? ` <span class="dim">(${esc(r.by)})</span>` : ''}<br>` +
      `<span class="dim">${esc(r.when)}${r.onlyIfNew ? ', only when something is new' : ''}${r.browser ? ', uses the browser' : ''} · ${esc(status)}</span>` +
      (r.lastError ? `<br><span class="bad">Last run failed: ${esc(r.lastError.slice(0, 120))}</span>` : r.last ? `<br><span class="dim">Last run ${esc(r.last)}: ${esc((r.lastResult || '').slice(0, 140))}</span>` : '') +
      `</span><span class="acts"><button data-a="run" title="Run it now">▶</button><button data-a="${r.paused ? 'resume' : 'pause'}" title="${r.paused ? 'Resume' : 'Pause'}">${r.paused ? '⏵' : '⏸'}</button><button data-a="delete" title="Delete">✕</button></span>`;
    li.querySelectorAll('button').forEach((b) => b.onclick = async () => {
      if (b.dataset.a === 'delete' && !confirm(`Delete the routine "${r.title}"?`)) return;
      await fetch(`/api/routines/${r.id}/${b.dataset.a}`, { method: 'POST' });
      openDetails();
    });
    rtEl.append(li);
  }

  // reminders
  const remEl = $('dReminders');
  remEl.innerHTML = detail.reminders.length ? '' : '<li class="dim">No upcoming reminders.</li>';
  for (const r of detail.reminders) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="k">${esc(r.when)}</span><span class="t">${esc(r.text)}${r.fired ? ' <span class="dim">(went off)</span>' : ''}</span><button title="Cancel">✕</button>`;
    li.querySelector('button').onclick = async () => { await fetch(`/api/reminders/${r.id}/cancel`, { method: 'POST' }); openDetails(); };
    remEl.append(li);
  }

  // always-allowed actions
  const names = { web: 'Web search and pages', files: 'Its own files', 'files:read_outside': 'Reading files outside its workspace', 'files:write_outside': 'Writing files outside its workspace', reminders: 'Reminders', browser: 'Using the browser' };
  const alEl = $('dAllowed');
  alEl.innerHTML = detail.allow.length ? '' : '<li class="dim">Nothing yet. Risky actions ask you each time.</li>';
  for (const key of detail.allow) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="t">${esc(names[key] || key)}</span><button title="Ask me again each time">✕</button>`;
    li.querySelector('button').onclick = async () => {
      await fetch(`/api/agents/${detail.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allow: detail.allow.filter((k) => k !== key) }) });
      openDetails();
    };
    alEl.append(li);
  }

  // activity log
  const actEl = $('dActivity');
  actEl.innerHTML = detail.activity.length ? '' : '<li class="dim">Nothing yet.</li>';
  for (const a of detail.activity) {
    const li = document.createElement('li');
    li.className = a.status;
    li.innerHTML = `<span class="k">${new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span class="t">${esc(a.text)}</span>`;
    actEl.append(li);
  }
  d.drawer.hidden = false;
}
$('detailsBtn').onclick = openDetails;

// ---------------- planner: today, calendar, lists ----------------
const planner = initPlanner({ button: $('plannerBtn'), box: $('planner'), ask: async (id, text) => { if (id !== current) await selectAgent(id); send(text); } });

// ---------------- saved sign-ins ----------------
{
  const box = $('signins'), form = $('sForm'), send = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'It could not be saved'); return d; });
  let editing = null;
  const clear = () => { editing = null; form.reset(); $('sPass').value = ''; $('sMsg').textContent = ''; $('sTitle').textContent = 'Add a sign-in'; $('sPass').placeholder = ''; $('sCancel').hidden = true; };
  const close = () => { clear(); box.hidden = true; };
  async function draw() {
    const ul = $('sList'); let list; try { const r = await fetch('/api/signins'), d = await r.json(); if (!r.ok) throw new Error(d.error); list = d.signins; } catch (e) { $('sMsg').textContent = e.message; return; }
    ul.replaceChildren(...list.map((s) => {
      const li = document.createElement('li'), t = document.createElement('div'), n = document.createElement('b'), u = document.createElement('span'); t.className = 'grow'; n.textContent = s.name; u.className = 'dim small'; u.textContent = `${s.name === s.site ? '' : `${s.site} · `}${s.user}${s.used ? ` · last used ${new Date(s.used).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}`; t.append(n, u); if (!s.on) li.classList.add('off');
      const btn = (text, title, fn, cls = 'ghost') => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = text; b.title = title; b.onclick = fn; return b; };
      li.append(t, btn(s.on ? 'On' : 'Off', s.on ? 'The agents may use this. Click to switch it off.' : 'The agents may not use this. Click to switch it on.', () => send('/api/signins', { id: s.id, on: !s.on }).then(draw, (e) => { $('sMsg').textContent = e.message; })),
        btn('Edit', 'Change it', () => { clear(); editing = s.id; $('sTitle').textContent = `Change ${s.name}`; $('sSite').value = s.site; $('sName').value = s.name; $('sUser').value = s.user; $('sPass').placeholder = 'Leave empty to keep the saved one'; $('sCancel').hidden = false; $('sUser').focus(); }),
        btn('✕', 'Delete this sign-in', () => { if (confirm(`Delete the saved sign-in "${s.name}"? This can't be undone.`)) send(`/api/signins/${s.id}/delete`).then(() => { if (editing === s.id) clear(); draw(); }); }, 'danger')); return li;
    }));
    if (!list.length) { const li = document.createElement('li'); li.className = 'dim'; li.textContent = 'Nothing saved yet.'; ul.append(li); }
  }
  $('signinsBtn').onclick = () => { clear(); box.hidden = false; draw(); }; $('sClose').onclick = close; box.onclick = (e) => { if (e.target === box) close(); }; $('sCancel').onclick = clear;
  form.onsubmit = async (e) => {
    e.preventDefault(); const b = form.querySelector('[type=submit]'); b.disabled = true; $('sMsg').textContent = '';
    try { await send('/api/signins', { ...(editing ? { id: editing } : {}), site: $('sSite').value, name: $('sName').value, user: $('sUser').value, password: $('sPass').value }); clear(); await draw(); } catch (err) { $('sMsg').textContent = `${err.message}.`; } b.disabled = false;
  };
}

// ---------------- usage panel ----------------
const usageEl = $('usage');
$('usageClose').onclick = () => { usageEl.hidden = true; };
usageEl.onclick = (e) => { if (e.target === usageEl) usageEl.hidden = true; };
$('usageBtn').onclick = async () => {
  usageEl.hidden = false;
  const body = $('usageBody');
  body.innerHTML = '<div class="dim">Loading…</div>';
  try {
    const u = await (await fetch('/api/usage')).json();
    const rows = (models) => models.length ? models.map((m) =>
      `<tr><td>${esc(m.name)}</td><td>${m.requests}${m.failed ? ` <span class="bad">(${m.failed} failed)</span>` : ''}</td><td>${kTok(m.prompt + m.completion)}${m.estimated ? '*' : ''}</td></tr>`).join('')
      : '<tr><td colspan="3" class="dim">Nothing yet.</td></tr>';
    const table = (models) => `<table><tr><th>Model</th><th>Requests</th><th>Tokens</th></tr>${rows(models)}</table>`;
    const or = u.openRouter;
    const orLine = or ? (() => {
      const left = or.remaining ?? Math.max(0, or.limit - or.used);
      const pct = Math.min(100, Math.round((or.used / or.limit) * 100));
      return `<div class="meter ${left < 100 ? 'warn' : ''}"><div style="width:${pct}%"></div></div><div class="small">${or.used} of ${or.limit} free requests used today, ${left} left. Resets at midnight UTC (2 am Cyprus time in winter).</div>`;
    })() : '<div class="dim small">No OpenRouter key.</div>';
    const tav = u.month.tavily;
    body.innerHTML = `
      <h3>Today</h3>${table(u.today.models)}
      <h3>By agent, today</h3>
      <table><tr><th>Agent</th><th>Requests</th><th>Tokens</th></tr>${u.today.agents.length ? u.today.agents.map((a) => `<tr><td>${esc(a.name)}</td><td>${a.requests}</td><td>${kTok(a.tokens)}</td></tr>`).join('') : '<tr><td colspan="3" class="dim">Nothing yet.</td></tr>'}</table>
      <h3>OpenRouter free allowance</h3>${orLine}
      <h3>Other services</h3>
      <table>
        <tr><td>🔊 Fish voice</td><td>${u.today.fish} today</td><td>${u.month.fish} this month</td></tr>
        <tr><td>🔎 Tavily searches</td><td>${u.today.tavily} today</td><td class="${tav > 900 ? 'bad' : ''}">${tav} of 1,000 this month</td></tr>
      </table>
      <h3>This month</h3>${table(u.month.models)}
      <div class="dim small">* Estimated: this model didn't report its token count, so it was worked out from the text length. Failed requests count too, because providers count them.</div>`;
  } catch (e) { body.innerHTML = `<div class="bad">Could not load usage: ${esc(e.message)}</div>`; }
};
// ---------------- live view of the agents' browser ----------------
// Pictures come from /api/browser/live, only while this view is open (nothing is saved).
const liveView = (() => {
  const box = $('liveView'), img = $('liveImg'), empty = $('liveEmpty'), title = $('liveTitle');
  // it opens by itself only when Chris has turned Watch on (remembered); closing it turns that off again
  let on = false, seq = 0, dismissed = localStorage.getItem('watch') !== 'on', url = null, loop = 0;
  const remember = (yes) => { dismissed = !yes; localStorage.setItem('watch', yes ? 'on' : 'off'); };
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  async function poll(my) {
    while (on && my === loop) {
      try {
        const r = await fetch(`/api/browser/live?after=${seq}`, { cache: 'no-store' });
        if (my !== loop) return;
        if ((r.headers.get('Content-Type') || '').startsWith('image/')) {
          seq = Number(r.headers.get('X-Seq')) || seq;
          const t = decodeURIComponent(r.headers.get('X-Title') || ''), u = decodeURIComponent(r.headers.get('X-Url') || '');
          title.textContent = (t && t.includes(host(u)) ? t : [t, host(u)].filter(Boolean).join(' · ')) || 'Browser';
          const next = URL.createObjectURL(await r.blob());
          img.src = next; if (url) URL.revokeObjectURL(url); url = next;
          empty.hidden = true; box.classList.remove('closed');
        } else {
          const j = await r.json().catch(() => ({}));
          if (j.closed) { box.classList.add('closed'); empty.hidden = false; empty.textContent = 'The browser window is closed.'; title.textContent = 'Browser'; img.removeAttribute('src'); }
          await new Promise((res) => setTimeout(res, j.closed ? 3000 : 800));
        }
      } catch { await new Promise((res) => setTimeout(res, 3000)); }
    }
  }
  function show() {
    if (on) return;
    on = true; box.hidden = false; empty.hidden = false; empty.textContent = 'Connecting to the browser…';
    $('watchBtn').classList.add('on');
    poll(++loop);
  }
  function hide() {
    on = false; loop++; box.hidden = true; $('watchBtn').classList.remove('on');
    img.removeAttribute('src'); if (url) { URL.revokeObjectURL(url); url = null; }
  }
  // ---- taking over: the agents wait; taps on the picture become clicks, and text can be typed ----
  let held = false;
  const holdBtn = $('liveHold'), controls = $('liveControls'), reasonEl = $('liveReason');
  const post = (u, body) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  function setHold(h) {
    held = !!h.on;
    box.classList.toggle('held', held);
    controls.hidden = !held;
    holdBtn.textContent = held ? '▶ Give back' : '✋ Take over';
    holdBtn.title = held ? 'Give the browser back to the agents' : 'Take the browser over: the agents wait until you give it back';
    const asked = held && h.reason && h.reason !== 'Chris took over';
    reasonEl.hidden = !held;
    reasonEl.textContent = asked ? `✋ Your turn: ${h.reason}. Tap the picture to click; press ▶ Give back when done.` : '✋ You have the browser. Tap the picture to click; press ▶ Give back when done.';
    if (held) { show(); box.classList.add('big'); } // his turn: it shows even with Watch off, just this once
  }
  holdBtn.onclick = () => post(held ? '/api/browser/release' : '/api/browser/hold').then((r) => r.json()).then(setHold);
  img.onclick = (e) => {
    if (!held) { box.classList.toggle('big'); return; }
    // where the tap is on the page picture (object-fit: contain leaves bars at the sides or top)
    const r = img.getBoundingClientRect(), nw = img.naturalWidth, nh = img.naturalHeight;
    if (!nw || !nh) return;
    const scale = Math.min(r.width / nw, r.height / nh), w = nw * scale, h = nh * scale;
    const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const dot = document.createElement('span'); dot.className = 'live-tap';
    dot.style.left = `${e.clientX - r.left}px`; dot.style.top = `${e.clientY - r.top}px`;
    img.parentElement.append(dot); setTimeout(() => dot.remove(), 600);
    post('/api/browser/remote', { action: 'click', x, y });
  };
  controls.onsubmit = (e) => {
    e.preventDefault();
    const t = $('liveText').value; if (!t) return;
    $('liveText').value = '';
    post('/api/browser/remote', { action: 'type', text: t }); // goes straight to the browser, never into the chat
  };
  controls.onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.type === 'submit') return;
    if (b.dataset.key) post('/api/browser/remote', { action: 'key', key: b.dataset.key });
    else if (b.dataset.scroll) post('/api/browser/remote', { action: 'scroll', direction: b.dataset.scroll });
    else if (b.dataset.back) post('/api/browser/remote', { action: 'back' });
  };
  $('liveClose').onclick = () => { remember(false); hide(); };
  $('liveBig').onclick = () => box.classList.toggle('big');
  $('watchBtn').onclick = () => { if (on) { remember(false); hide(); } else { remember(true); show(); } $('header')?.classList.remove('menu-open'); };
  // opens by itself when an agent starts using the browser, if Chris has Watch on
  return { auto() { if (!dismissed) show(); }, show, hide, setHold };
})();

$('speedPick').onchange = (e) => fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ browserSpeed: e.target.value }) });

$('browserBtn').onclick = async () => {
  const b = $('browserBtn'); b.disabled = true;
  try {
    const r = await fetch('/api/browser/open', { method: 'POST' });
    if (!r.ok) alert((await r.json()).error || 'The browser could not be opened.');
  } finally { b.disabled = false; }
};
$('dClose').onclick = () => { d.drawer.hidden = true; };
d.drawer.onclick = (e) => { if (e.target === d.drawer) d.drawer.hidden = true; };
d.form.onsubmit = async (e) => {
  e.preventDefault();
  const patch = { icon: d.icon.value, sources: d.sources.value, voice: d.voice.value, model: d.model.value === (detail.main ? 'big' : 'small') ? '' : d.model.value,
    rules: d.rules.value.split('\n').map((x) => x.trim()).filter(Boolean) };
  if (!detail.main) patch.askFirst = d.askFirst.checked;
  if (!detail.main) { patch.name = d.name.value; patch.job = d.job.value; }
  await fetch(`/api/agents/${detail.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  d.drawer.hidden = true; loadAgents();
};
/** Deletes an agent for good, after Chris confirms (the main assistant can't be deleted). */
async function deleteAgent(a) {
  if (!a || a.main) return;
  if (!confirm(`Delete ${a.name} for good? Its chats, memory, rules, routines and reminders are erased and can't be brought back. (Archive keeps a copy instead.)`)) return;
  const r = await fetch(`/api/agents/${a.id}`, { method: 'DELETE' });
  if (!r.ok) { alert((await r.json().catch(() => ({}))).error || 'Could not delete that agent.'); return; }
  if (detail?.id === a.id) d.drawer.hidden = true;
  if (current === a.id) { await loadAgents(); selectAgent('main'); } else loadAgents();
}
d.del.onclick = () => deleteAgent(detail);
d.archive.onclick = async () => {
  if (!confirm(`Archive ${detail.name}? It leaves the sidebar but is kept in data/agents/archive, not erased.`)) return;
  await fetch(`/api/agents/${detail.id}/archive`, { method: 'POST' });
  d.drawer.hidden = true; await loadAgents(); selectAgent('main');
};

// ---------------- reminders (live events from the server) ----------------
let reminderQueue = [];
function playWhenFree() {
  if (!reminderQueue.length) return;
  if (busy || tts.active() || voice.hearing) { setTimeout(playWhenFree, 1500); return; }
  const r = reminderQueue.shift();
  if (r.url && els.speakToggle.checked) tts.play(r.url, r.voiceId);
  setTimeout(playWhenFree, 1500);
}
function showReminder(r) {
  notify(`⏰ ${r.icon} ${r.name}`, r.text);
  if (r.agentId === current) {
    const bubble = addMessage('assistant', `⏰ ${r.text}`, { tag: r.repeat ? '⏰ reminder (again)' : '⏰ reminder' });
    bubble.classList.add('reminder');
    const b = document.createElement('button');
    b.className = 'gotit'; b.textContent = 'Got it';
    b.onclick = async () => { await fetch(`/api/reminders/${r.id}/ack`, { method: 'POST' }); b.replaceWith(Object.assign(document.createElement('span'), { className: 'meta', textContent: '✓ answered' })); };
    bubble.append(b);
  } else {
    const item = agentListEl.querySelector(`[data-id="${r.agentId}"]`);
    item?.classList.add('ping');
  }
  reminderQueue.push(r); playWhenFree();
}
// Viktor speaking up on his own (new important email, etc.)
function showSpeakup(r) {
  notify(`${r.icon} ${r.name}`, r.text.slice(0, 180));
  if (r.agentId === current) {
    const bubble = addMessage('assistant', r.text, { tag: '💬 on his own' });
    bubble.classList.add('speakup');
  } else agentListEl.querySelector(`[data-id="${r.agentId}"]`)?.classList.add('ping');
  if (r.url) { reminderQueue.push(r); playWhenFree(); }
}
function showRoutine(r) {
  notify(`🔁 ${r.icon} ${r.title}${r.late ? ' (while you were away)' : ''}`, r.text.slice(0, 180));
  // A result from while the page was closed is already in the chat history: just point to it.
  if (r.late) { if (r.agentId !== current) agentListEl.querySelector(`[data-id="${r.agentId}"]`)?.classList.add('ping'); return; }
  if (r.agentId === current) {
    const bubble = addMessage('assistant', r.text, { tag: `🔁 ${r.title}` });
    bubble.classList.add('routine');
    for (const n of r.notes || []) addNote(bubble, n);
    addSources(bubble, r.sources);
    if (r.usage) addUsageMeta(bubble, r.usage);
  } else {
    agentListEl.querySelector(`[data-id="${r.agentId}"]`)?.classList.add('ping');
  }
  if (r.url) { reminderQueue.push(r); playWhenFree(); }
  if (!d.drawer.hidden) openDetails();
}
// Sidebar: which agents are working right now, and which are waiting for their turn.
let teamState = { working: [], waiting: [], max: 3 };
function showTeam(st) {
  teamState = st;
  for (const b of agentListEl.children) {
    const id = b.dataset.id;
    const working = st.working.includes(id), waiting = st.waiting.includes(id);
    b.classList.toggle('working', working);
    b.classList.toggle('waiting', waiting && !working);
    b.title = working ? 'Working now' : waiting ? 'Waiting for its turn' : '';
  }
  const el = $('teamLine');
  if (el) el.textContent = st.working.length || st.waiting.length
    ? `Working: ${st.working.length} of ${st.max}${st.waiting.length ? ` · waiting: ${st.waiting.length}` : ''}` : '';
}
// An agent was made, changed or removed somewhere else (by voice, on Discord, in another window)
async function agentsChanged() {
  const was = current;
  await loadAgents();
  if (current !== was) selectAgent(current); // the one open here is gone
}
function listenForEvents() {
  const es = new EventSource('/api/events');
  let opened = false;
  es.onopen = () => { if (opened) agentsChanged(); opened = true; }; // back after a restart: the list may have changed meanwhile
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'reminder') showReminder(ev);
    if (ev.type === 'planner') planner.refresh();
    if (ev.type === 'speakup') showSpeakup(ev);
    if (ev.type === 'routine') showRoutine(ev);
    if (ev.type === 'thought') thoughts.add(ev, true);
    if (ev.type === 'team') showTeam(ev);
    if (ev.type === 'agents') agentsChanged();
    if (ev.type === 'mic' || ev.type === 'mic-speaking' || ev.type === 'heard') pcMic.event(ev);
    if (ev.type === 'browser-hold') liveView.setHold(ev);
    if (ev.type === 'settings' && ev.browserSpeed) $('speedPick').value = ev.browserSpeed;
  };
  // EventSource reconnects by itself after a server restart
}

// ---------------- start ----------------
(async () => {
  try {
    CFG = await (await fetch('/api/config')).json();
    NAME = CFG.name;
    FISH = !!CFG.voice;
    if (CFG.browserSpeed) $('speedPick').value = CFG.browserSpeed;
    if (CFG.browserHold?.on) liveView.setHold(CFG.browserHold);
    if (FISH) {
      voiceLabel = document.createElement('span');
      voiceLabel.className = 'status';
      els.voiceSelect.replaceWith(voiceLabel);
    }
    current = localStorage.getItem('agent') || 'main';
    await loadAgents();
    await selectAgent(current);
    listenForEvents();
  } catch { showEmpty(); setStatus('Server not reachable'); }
  refreshOrb();
})();

// ---------- phone app ----------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js').catch(() => {});
// ☰ menu: on phones the header buttons live in a drop-down
{
  const header = document.querySelector('header');
  $('menuBtn').onclick = (e) => { e.stopPropagation(); header.classList.toggle('menu-open'); };
  document.addEventListener('click', (e) => { if (!e.target.closest('.head-actions')) header.classList.remove('menu-open'); else if (e.target.closest('button')) header.classList.remove('menu-open'); });
}

// ---------- Thoughts box (under Vision): the agents' own notes and what they say to each other ----------
const thoughts = (() => {
  const list = document.getElementById('thoughtList');
  const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  function add(t, fresh) {
    if (!list || !t?.text) return;
    if (!list.querySelector('.thought')) list.textContent = '';
    const box = el('div', `thought${t.held ? ' held' : ''}${fresh ? ' fresh' : ''}`);
    const who = el('div', 'thought-who');
    who.append(el('span', '', t.icon || '🤖'), el('b', '', t.name || 'Agent'));
    if (t.to) who.append(el('span', 'to', `→ ${t.to}`));
    else if (t.title) who.append(el('span', 'to', `· ${t.title}${t.held ? ' (not sent)' : ''}`));
    who.append(el('span', 'when', when(t.at)));
    box.append(who, el('div', 'thought-text', t.text));
    list.prepend(box);
    while (list.children.length > 30) list.lastChild.remove();
  }
  fetch('/api/thoughts').then((r) => r.json()).then((d) => { for (const t of (d.thoughts || []).reverse()) add(t, false); }).catch(() => {});
  return { add };
})();

// "Think now": the agent you're talking to thinks over its recent work (the thought arrives in the box by itself)
document.getElementById('thinkBtn')?.addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true; b.textContent = 'Thinking…';
  try {
    const r = await (await fetch(`/api/agents/${current}/think`, { method: 'POST' })).json();
    if (r.error) throw new Error(r.error);
    if (!r.text) notify('💭 Nothing to think about', 'There was nothing new to think over.');
  } catch (err) { notify('💭 Thinking failed', String(err.message || err)); }
  b.disabled = false; b.textContent = 'Think now';
});
