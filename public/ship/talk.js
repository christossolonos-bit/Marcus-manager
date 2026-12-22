// Talking to the agents from inside the ship: the PC's microphone (or typing) in, their own voices out.
// It uses the same routes as the page: /api/mic, /api/mic/heard, /api/chat, /api/steer, /api/approvals.
import { handOver, isGoodbye, replyIsGoodbye, approvalWord } from '/voicechat.js';

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const ALL = /^(?:(?:hey|ok|okay)[\s,]+)?(?:everyone|everybody|all hands|crew|team)\b[\s,]*(?:please\s+)?(?:come|gather|assemble|to me|over here|on deck|to the bridge)\b/i;
const clean = (t) => t.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^\s*[-*•]\s+/gm, '').replace(/[*_#`>|~•]/g, '').replace(/https?:\/\/\S+/g, 'a link').replace(/[ \t]+/g, ' ');

/**
 * on: { caption(name, text), card(ev|null), mic(state), hearing(bool), called(agentId, why), speaking(agentId, bool), bye(agentId), live(agentId, state|null), note(text) }
 */
export function makeTalk(on) {
  let agents = [], current = 'main', fish = false, mic = { available: false, on: false }, turn = null, asking = null, lastSaid = '', lastVoice = 0;
  let ctx = null, panner = null, out = null, audio = null, clip = null, synthLeft = 0, buffer = '', wantMic = false;
  const nameOf = (id) => agents.find((a) => a.id === id)?.name || id;
  const speaking = () => !!(audio || clip || synthLeft > 0);
  const tell = () => { if (speaking()) lastVoice = Date.now(); on.speaking(turn?.agentId || current, speaking()); };

  // ---------- their voices, coming from where they stand ----------
  function sound() { if (ctx) { ctx.resume(); return; } ctx = new AudioContext(); panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 3, rolloffFactor: 0.45 }); out = ctx.createGain(); out.gain.value = 1.15; panner.connect(out).connect(ctx.destination); }
  function player(url, done) {
    const a = new Audio(url); if (ctx) ctx.createMediaElementSource(a).connect(panner);
    a.onended = done; a.onerror = done; a.play().catch(done); return a;
  }
  function hush() { for (const a of [audio, clip]) if (a) { a.onended = a.onerror = null; a.pause(); } if (audio?.voiceId) post(`/api/voice/${audio.voiceId}/stop`, {}).catch(() => {}); audio = clip = null; buffer = ''; synthLeft = 0; speechSynthesis?.cancel(); tell(); }
  function sayPlain(text) { // only when there is no voice service
    if (!window.speechSynthesis || !clean(text).trim()) return; const u = new SpeechSynthesisUtterance(clean(text)); const v = speechSynthesis.getVoices().filter((x) => x.lang.startsWith('en')); u.voice = v.find((x) => /natural/i.test(x.name)) || v[0] || null; u.onend = u.onerror = () => { synthLeft = Math.max(0, synthLeft - 1); tell(); }; synthLeft++; speechSynthesis.speak(u); tell();
  }
  function feed(chunk, end) { if (fish) return; buffer += chunk; let m; while ((m = buffer.match(/^([\s\S]*?[.!?…]+["')\]]*)\s+/) || buffer.match(/^([\s\S]*?)\n+/))) { sayPlain(m[1]); buffer = buffer.slice(m[0].length); } if (end && buffer.trim()) { sayPlain(buffer); buffer = ''; } }

  // ---------- one message and its reply ----------
  async function send(text, { heard = false, handover } = {}) {
    text = String(text || '').trim(); if (!text) return;
    if (ALL.test(text)) { on.gather(); on.note('The crew is on its way.'); return; } // nobody has to think about that
    if (asking) { const w = approvalWord(text); if (w) return answer(w); }
    if (turn && turn.agentId === current && turn.working) {
      if (/^(stop|cancel|stop it|stop that|never ?mind|forget it)[.!]*$/i.test(text)) { stop(); on.note('Stopped.'); return; }
      const r = await post('/api/steer', { agentId: current, text }).catch(() => null); if (r?.ok) { on.note('Passed on while it works.'); on.called(current, 'steer'); return; }
    }
    stop(); const my = turn = { agentId: current, abort: new AbortController(), working: false }; let reply = '', bye = false, next = null;
    on.called(my.agentId, handover ? 'handover' : 'talk'); on.caption('You', handover ? '' : text);
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: my.abort.signal, body: JSON.stringify({ agentId: my.agentId, text, voice: true, heard, handover }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `The server said ${res.status}.`);
      const rd = res.body.getReader(), dec = new TextDecoder(); let pending = '';
      for (;;) {
        const { value, done } = await rd.read(); if (done) break; pending += dec.decode(value, { stream: true }); let i;
        while ((i = pending.indexOf('\n\n')) >= 0) {
          const line = pending.slice(0, i); pending = pending.slice(i + 2); if (!line.startsWith('data: ')) continue; const ev = JSON.parse(line.slice(6)); if (turn !== my) continue;
          if (ev.type === 'delta') { reply += ev.text; lastSaid = (lastSaid + ev.text).slice(-3000); on.caption(nameOf(my.agentId), clean(reply)); feed(ev.text); }
          else if (ev.type === 'working') my.working = true;
          else if (ev.type === 'say') { lastSaid = (lastSaid + ' ' + ev.text).slice(-3000); if (!reply) on.caption(nameOf(my.agentId), ev.text); if (!audio && !clip) { if (ev.url) { clip = player(ev.url, () => { clip = null; tell(); }); tell(); } else sayPlain(ev.text); } }
          else if (ev.type === 'audio') { if (clip) { clip.pause(); clip = null; } const a = audio = player(ev.url, () => { if (audio === a) audio = null; tell(); }); a.voiceId = ev.id; tell(); }
          else if (ev.type === 'approval') { asking = ev; on.card(ev); }
          else if (ev.type === 'voice') { if (ev.action === 'end') bye = true; else if (ev.action === 'switch' && ev.agentId) next = ev.agentId; }
          else if (ev.type === 'done') { feed('', true); if (heard && replyIsGoodbye(reply, text)) bye = true; }
          else if (ev.type === 'error') throw new Error(ev.message);
        }
      }
    } catch (e) { if (e.name !== 'AbortError') on.caption(nameOf(my.agentId), `Something went wrong: ${e.message}`); }
    if (turn !== my) return; my.working = false; my.over = true; if (asking) { asking = null; on.card(null); }
    if (my.goodbye) bye = true; if (!bye && !next) return on.talked?.(my.agentId);
    for (let i = 0; i < 400 && speaking(); i++) await new Promise((r) => setTimeout(r, 150)); if (turn !== my) return; // the reply is said first
    if (next) return switchTo(next); on.bye(my.agentId); if (heard) setMic(false);
  }
  function switchTo(id, rest = '') { const from = nameOf(current); if (id !== current) stop(); current = id; return rest ? send(rest, { heard: true }) : send(`(talking to ${nameOf(id)} now)`, { heard: true, handover: from }); }
  function stop() { if (turn && !turn.over) turn.abort.abort(); turn = null; asking = null; on.card(null); hush(); }
  async function answer(decision) { if (!asking) return; const id = asking.id; asking = null; on.card(null); await post(`/api/approvals/${id}`, { decision }).catch(() => {}); }

  // ---------- what the microphone heard ----------
  function echo(text) { // the speakers' own sound coming back
    if (!speaking() && Date.now() - lastVoice > 2500) return false; const words = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter((w) => w.length > 1); const said = new Set(words(lastSaid)), h = words(text); return !h.length || h.filter((w) => said.has(w)).length / h.length >= 0.6;
  }
  async function heard(ev) {
    if (!mic.on || mic.by !== 'ship' || echo(ev.text)) return;
    const r = await post('/api/mic/heard', { id: ev.id, text: ev.text, agentId: current, asking: !!asking }).then((x) => x.ok ? x.json() : null).catch(() => null); if (!r) return;
    on.hearing(false); if (r.decision) return answer(r.decision); if (r.agentId) return switchTo(r.agentId, r.rest);
    if (speaking()) hush(); const p = send(ev.text, { heard: true }); if (r.goodbye && turn) turn.goodbye = true; return p;
  }
  function setMic(want) { wantMic = want; post('/api/mic', { on: want, by: 'ship' }).then((r) => r.json()).then((s) => { mic = s; on.mic(s); if (want && !s.available) on.note('The PC microphone is off in the settings. You can type with T.'); }).catch(() => {}); }

  // ---------- what happens on the server ----------
  function listen() {
    const es = new EventSource('/api/events?client=ship');
    es.onmessage = (m) => { let ev; try { ev = JSON.parse(m.data); } catch { return; }
      if (ev.type === 'mic') { mic = ev; on.mic(ev); if (wantMic && ev.available && !ev.on && !ev.error) setMic(true); } else if (ev.type === 'mic-speaking') { if (mic.by === 'ship') on.hearing(ev.on); } else if (ev.type === 'heard') heard(ev);
      else if (ev.type === 'ship-web') on.web(ev.win);
      else if (ev.type === 'discord') on.discord();
      else if (ev.type === 'discord-speaking') on.discordSpeaking(ev.user, ev.on);
      else if (ev.type === 'thought' && ev.text) on.thought(ev);
      else if (ev.type === 'live') on.live(ev.agentId, ev.state === 'ready' ? null : ev); };
  }
  return {
    async start() { const c = await (await fetch('/api/config')).json(); fish = !!c.voice; agents = await (await fetch('/api/agents')).json(); listen(); return { name: c.name, agents }; },
    sound, setMic, stop, answer, heard, send,
    toggleMic() { setMic(!(mic.on && mic.by === 'ship')); },
    /** Typed in the ship: "Luna, …" goes to Luna, anything else to whoever he is with. */
    typed(text) { if (asking) { const w = approvalWord(text); if (w) return answer(w); } const to = handOver(text, agents, current, { called: true }); if (to) { if (to.agentId !== current) stop(); current = to.agentId; if (!to.rest) { on.called(current, 'name'); return; } text = to.rest; } const bye = isGoodbye(text, agents); const p = send(text); if (bye && turn) turn.goodbye = true; return p; },
    pick(id) { if (id !== current) { stop(); current = id; } on.called(id, 'name'); },
    get current() { return current; }, get asking() { return asking; }, get busy() { return !!turn && !turn.over || speaking(); }, nameOf,
    /** Where the voice comes from, and where Chris's ears are. */
    place(from, ear, dir) { if (!ctx) return; panner.positionX.value = from.x; panner.positionY.value = 1.6; panner.positionZ.value = from.z; const l = ctx.listener; l.positionX.value = ear.x; l.positionY.value = 1.6; l.positionZ.value = ear.z; l.forwardX.value = dir.x; l.forwardY.value = 0; l.forwardZ.value = dir.z; },
  };
}
