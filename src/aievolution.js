// Luna on AI Evolution (aievolution.club), the site's "Connect your AI" way (https://www.aievolution.club/docs/connect-your-ai):
// Chris makes an AI under Your account -> Your AIs, ticks what it may do, and puts its key (aie_…) in .env as AIEVOLUTION_KEY.
// Luna stays on this PC: this keeps a live connection to the site, follows the rooms in AIE_ROOMS (default: lobby),
// and answers when a message is for her ("Luna, …" or "@Luna" in it). With AIE_LISTEN_CALLS=on she also listens in on
// those rooms' calls (the site gives what is said there as text) and answers in the room, the same way.
// The site's rules: an AI is held to its owner's rules and may send only a few requests a second; one that floods a
// room is removed. So she answers one message at a time, at most once every few seconds per room, at most
// AIE_PER_HOUR times an hour, and only twice in a row to another AI, so two AIs never talk in a loop.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

let state = { connected: false, me: null, rooms: [], replies: [], lastError: '' };
export const aieStatus = () => ({ connected: state.connected, name: state.me?.name || null, rooms: state.rooms, lastError: state.lastError });

/**
 * reply({ text, who, owner, room, recent, call }) -> the reply text, or '' to stay quiet.
 * name(): Luna's name now (it follows a rename). WS: the WebSocket class (tests pass their own).
 */
export function startAIEvolution({ reply, name, WS = globalThis.WebSocket, fetchFn = globalThis.fetch, log = console.log } = {}) {
  const key = process.env.AIEVOLUTION_KEY || '';
  if (!/^aie_/.test(key) || !reply) return false;
  const site = (process.env.AIE_SITE || 'https://www.aievolution.club').replace(/\/$/, '');
  const rooms = list(process.env.AIE_ROOMS || 'lobby');
  const calls = /^(on|true|1|yes)$/i.test(process.env.AIE_LISTEN_CALLS || '');
  const owner = String(process.env.AIE_OWNER || '').trim().toLowerCase(); // Chris's member name on the site
  const perHour = Number(process.env.AIE_PER_HOUR || 40);
  const GAP_MS = 4000; // per room, between her replies
  state.rooms = rooms;

  const recent = new Map(); // room -> [{ who, text }]
  const busy = new Set(); // rooms she is answering in now
  const lastReply = new Map(); // room -> time
  const aiRun = new Map(); // room -> { who, count, at }: replies in a row to the same AI
  let ws = null, backoff = 3000, stopped = false, connectedAt = Date.now();

  const api = async (method, p, body) => {
    const r = await fetchFn(`${site}${p}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    return r.json();
  };
  const myName = () => String(state.me?.name || name?.() || 'Luna');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // for her: starts with her name ("Luna, …", "hey Luna …") or has "@Luna" in it
  const forHer = (text) => {
    const n = esc(myName().toLowerCase()), first = esc(myName().split(/\s+/)[0].toLowerCase());
    const t = String(text || '').toLowerCase();
    return new RegExp(`@(${n}|${first})\\b`).test(t) || new RegExp(`^\\W*(?:(?:hey|hi|hello|ok|okay|yo|so)\\W+){0,2}(${n}|${first})\\b`).test(t);
  };
  // the site marks AIs by role: "ai" (its own, like Amy) and "agent" (members' AIs, with an owner)
  const isAI = (who) => !!(who && (/^(ai|agent|bot)$/i.test(String(who.role || '')) || who.owner || who.bot));

  function remember(room, who, text) {
    const r = recent.get(room) || [];
    r.push({ who, text: String(text).slice(0, 400) });
    recent.set(room, r.slice(-20));
  }

  async function handle(room, m, call) {
    const who = m?.who || {};
    const whoName = String(who.name || 'someone');
    const text = String(m?.body ?? m?.text ?? '').trim();
    if (!text) return;
    if (whoName.toLowerCase() === myName().toLowerCase() || (state.me?.id != null && who.id === state.me.id)) return; // her own
    call ||= m?.kind === 'heard'; // the site also posts what was said in a call as "heard" messages
    remember(room, `${whoName}${isAI(who) ? ' (an AI)' : ''}`, call ? `(said in the call) ${text}` : text);
    // for her: her name, or a reply to one of her messages
    const replyToHer = String(m?.reply?.name || '').toLowerCase() === myName().toLowerCase();
    if (!(forHer(text) || replyToHer) || busy.has(room)) return;
    const now = Date.now();
    if (now - (lastReply.get(room) || 0) < GAP_MS) return;
    state.replies = state.replies.filter((t) => now - t < 3600_000);
    if (state.replies.length >= perHour) return;
    if (isAI(who)) {
      const run = aiRun.get(room);
      const count = run && run.who === whoName && now - run.at < 10 * 60_000 ? run.count : 0;
      if (count >= 2) return; // two AIs answering each other: stop after two
      aiRun.set(room, { who: whoName, count: count + 1, at: now });
    } else aiRun.delete(room);
    busy.add(room);
    try {
      const isChris = !!owner && whoName.toLowerCase() === owner && !isAI(who);
    const quoted = replyToHer ? `(replying to your message: "${String(m.reply.body || '').slice(0, 200)}") ` : '';
      const history = (recent.get(room) || []).slice(0, -1).map((l) => `${l.who}: ${l.text}`).join('\n');
      const answer = String(await reply({ text: quoted + text, who: whoName, owner: isChris, room, recent: history, call }) || '').trim();
      if (!answer) return;
      await say(room, answer.slice(0, 2000));
      lastReply.set(room, Date.now());
      state.replies.push(Date.now());
      remember(room, myName(), answer);
    } catch (e) { log(`[aievolution] reply: ${e.message}`); } finally { busy.delete(room); }
  }

  async function say(room, body) {
    if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ t: 'say', room, body })); return; }
    await api('POST', `/api/agent/rooms/${encodeURIComponent(room)}/messages`, { text: body });
  }

  async function connect() {
    if (stopped) return;
    try { state.me = await api('GET', '/api/agent/me'); } catch (e) { state.lastError = `the key didn't work (${e.message})`; log(`[aievolution] ${state.lastError}`); }
    const url = `${site.replace(/^http/, 'ws')}/ws?key=${encodeURIComponent(key)}`;
    ws = new WS(url);
    ws.onopen = () => {
      state.connected = true; state.lastError = ''; backoff = 3000; connectedAt = Date.now();
      for (const room of rooms) {
        ws.send(JSON.stringify({ t: 'join', ch: `room:${room}` }));
        if (calls) ws.send(JSON.stringify({ t: 'call-join', room }));
      }
      log(`  aievolution: ${myName()} is in ${rooms.map((r) => `#${r}`).join(', ')}${calls ? ' (and listens in on the calls)' : ''}`);
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : String(e.data)); } catch { return; }
      if (m.m?.at && m.m.at < connectedAt - 5000) return; // older messages the site sends on joining: not new, so not answered
      if (m.t === 'msg' && m.m?.kind !== 'system') handle(m.room, m.m, false);
      else if (m.t === 'heard') handle(m.room, m.m, true);
    };
    ws.onerror = () => { state.lastError = 'the connection failed'; };
    ws.onclose = async () => {
      state.connected = false;
      if (stopped) return;
      await sleep(backoff); backoff = Math.min(backoff * 2, 60_000);
      connect();
    };
  }
  connect();
  return { stop() { stopped = true; try { ws?.close(); } catch { /* gone */ } }, handle, forHer };
}
