// Discord bot connection (no packages: Discord's gateway over Node's built-in WebSocket).
//  - In servers the bot answers only when it is @mentioned (or someone replies to it).
//  - In DMs it only answers its owner (the Discord account that owns the bot app, plus DISCORD_OWNER_IDS).
//  - Everyone else is treated as public: limited tools, no private memory, a per-person cooldown and a daily cap.
//  - Guests: someone new who talks to the bot is held until Chris presses Approve in a DM from the bot (Approve / Deny
//    buttons). DISCORD_GUESTS=open answers everyone, as before. The idea comes from OpenSteward (MIT License).
import fs from 'node:fs';
import path from 'node:path';
const API = 'https://discord.com/api/v10';
const INTENTS = 1 | 128 | 512 | 4096 | 32768; // guilds, voice states, guild messages, DMs, message content

let token, onMessage, me = null, owners = new Set();
let ws = null, seq = null, sessionId = null, resumeUrl = null, beat = null, acked = true, stopped = false, retry = 0;
const cooldown = new Map(); // user id -> last time
let publicToday = { day: '', count: 0 };
// Voice: who is in which voice channel, and the hooks @discordjs/voice needs (it rides on this connection).
const voiceStates = new Map(); // guildId -> Map(userId -> { channel, bot })
const adapters = new Map(); // guildId -> methods from @discordjs/voice
const names = new Map(); // `${guild}:${user}` -> display name
const places = new Map(); // guild or channel id -> name
/** Server or channel name, if known. */
export const placeName = (id) => places.get(id) || null;
/** A member's name if it's already known (no request). */
export const knownName = (guild, user) => names.get(`${guild}:${user}`) || null;
const guildIds = new Set(); // the servers the bot is in
const voiceChannels = new Map(); // voice channel id -> { guild, name, position, parent, limit }
const parents = new Map(); // category id -> position
let mapHook = null, speakingHook = null, commandHook = null, voiceStateHook = null;
/** Called whenever the picture that voiceMap() gives may have changed. */
export function setVoiceMapHook(fn) { mapHook = fn; }
/** Who is talking right now, in a call the bot is in: fn(userId, on). */
export function setSpeakingHook(fn) { speakingHook = fn; }
export const speakingNow = (user, on) => { if (user) speakingHook?.(user, on); };
function noteChannel(c, guild) {
  if (c.type === 4) parents.set(c.id, c.position ?? 0);
  if (c.type === 2) voiceChannels.set(c.id, { guild, name: c.name, position: c.position ?? 0, parent: c.parent_id || null, limit: c.user_limit || 0 }); else voiceChannels.delete(c.id);
}
/** Every voice channel in the bot's servers with the people in it: { connected, bot, guilds: [{ id, name, channels: [{ id, name, limit, people }] }] }. */
export function voiceMap() {
  const list = [...guildIds].map((id) => ({
    id, name: places.get(id) || 'Server',
    channels: [...voiceChannels].filter(([, c]) => c.guild === id).sort(([, a], [, b]) => (parents.get(a.parent) ?? -1) - (parents.get(b.parent) ?? -1) || a.position - b.position).map(([cid, c]) => ({
      id: cid, name: c.name, limit: c.limit,
      people: [...(voiceStates.get(id) || new Map())].filter(([, v]) => v.channel === cid).map(([uid, v]) => ({ id: uid, name: names.get(`${id}:${uid}`) || 'Someone', me: owners.has(uid), self: uid === me?.id, bot: v.bot, muted: !!v.muted, live: !!v.live })),
    })),
  })).filter((g) => g.channels.length);
  return { connected: discordStatus().connected, bot: me?.id || null, guilds: list };
}
/** The call Chris is in right now ({ guild, channel }) or null. */
export function ownerVoice() { for (const [guild, users] of voiceStates) for (const [id, v] of users) if (owners.has(id)) return { guild, channel: v.channel }; return null; }
/** The address of someone's profile picture, if the bot sees them in a voice channel. */
export function faceUrl(user) {
  if (!/^\d{5,25}$/.test(user)) return null;
  for (const [, users] of voiceStates) { const v = users.get(user); if (v) return v.avatar ? `https://cdn.discordapp.com/avatars/${user}/${v.avatar}.png?size=128` : `https://cdn.discordapp.com/embed/avatars/${(BigInt(user) >> 22n) % 6n}.png`; } return null;
}
export function setCommandHook(fn) { commandHook = fn; }
export function setVoiceStateHook(fn) { voiceStateHook = fn; }
export const botId = () => me?.id;
export const isOwner = (id) => owners.has(id);
/** The voice channel a user is in right now (or null). */
export const voiceChannelOf = (guild, user) => voiceStates.get(guild)?.get(user)?.channel || null;
/** The voice calls Chris (the owner) is in right now: [{ guild, channel, people: [names] }]. */
export function ownerCalls() {
  const out = [];
  for (const [guild, users] of voiceStates) for (const [id, v] of users) {
    if (!owners.has(id)) continue;
    const people = [...users].filter(([, x]) => x.channel === v.channel).map(([uid, x]) =>
      uid === me?.id ? `${me.username} (this app's bot)` : `${names.get(`${guild}:${uid}`) || 'someone'}${owners.has(uid) ? ' (Chris)' : ''}${x.bot ? ' (a bot)' : ''}`);
    out.push({ guild: places.get(guild) || 'a server', channel: places.get(v.channel) || 'a voice channel', people });
  }
  return out;
}
/** People (not bots) in a voice channel. */
export const humansIn = (guild, channel) => [...(voiceStates.get(guild) || new Map())].filter(([, v]) => v.channel === channel && !v.bot).map(([id]) => id);
/** Adapter for @discordjs/voice's joinVoiceChannel. */
export function voiceAdapterCreator(guildId) {
  return (methods) => {
    adapters.set(guildId, methods);
    return {
      sendPayload: (payload) => { if (ws?.readyState !== 1) return false; ws.send(JSON.stringify(payload)); return true; },
      destroy: () => adapters.delete(guildId),
    };
  };
}
/** A member's name in a server (cached). */
export async function memberName(guild, user) {
  const k = `${guild}:${user}`;
  if (names.has(k)) return names.get(k);
  const m = await api('GET', `/guilds/${guild}/members/${user}`).catch(() => null);
  const name = m?.nick || m?.user?.global_name || m?.user?.username || 'Someone';
  names.set(k, name);
  return name;
}
/** Sends Chris (the bot app's owner) a direct message. Returns true if sent. */
export async function dmOwner(text) {
  if (!me || !token) return false;
  const id = [...owners][0];
  if (!id) return false;
  const ch = await api('POST', '/users/@me/channels', { recipient_id: id }).catch(() => null);
  if (!ch) return false;
  for (const part of splitForDiscord(text)) await api('POST', `/channels/${ch.id}/messages`, { content: part, allowed_mentions: { parse: [] } });
  return true;
}
export const say = (channel, content) => api('POST', `/channels/${channel}/messages`, { content: content.slice(0, 1900), allowed_mentions: { parse: [] } }).catch(() => {});
/** Public (not Chris) limits: a cooldown per person and a daily cap. Returns 'ok', 'cooldown' or 'daily'. */
export function publicTurn(userId) {
  const now = Date.now(), last = cooldown.get(userId) || 0;
  if (now - last < Number(process.env.DISCORD_PUBLIC_COOLDOWN_S || 20) * 1000) return 'cooldown';
  const day = new Date().toISOString().slice(0, 10);
  if (publicToday.day !== day) publicToday = { day, count: 0 };
  if (publicToday.count >= Number(process.env.DISCORD_PUBLIC_DAILY || 60)) return 'daily';
  cooldown.set(userId, now); publicToday.count++;
  return 'ok';
}
function trackVoice(d) {
  if (!voiceStates.has(d.guild_id)) voiceStates.set(d.guild_id, new Map());
  const g = voiceStates.get(d.guild_id);
  const before = g.get(d.user_id)?.channel || null;
  const old = g.get(d.user_id);
  if (d.channel_id) g.set(d.user_id, { channel: d.channel_id, bot: d.member?.user ? !!d.member.user.bot : !!old?.bot, muted: d.self_mute || d.mute || d.self_deaf || d.deaf, live: !!d.self_stream, avatar: d.member?.user ? d.member.user.avatar : old?.avatar });
  else g.delete(d.user_id);
  if (d.member) names.set(`${d.guild_id}:${d.user_id}`, d.member.nick || d.member.user?.global_name || d.member.user?.username);
  else if (d.channel_id && !names.has(`${d.guild_id}:${d.user_id}`)) memberName(d.guild_id, d.user_id).then(() => mapHook?.());
  mapHook?.();
  return before;
}

export const discordEnabled = () => !!process.env.DISCORD_TOKEN;
export const discordStatus = () => ({ connected: !!(ws && ws.readyState === 1 && me), bot: me?.username || null });

async function api(method, path, body) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(API + path, {
      method, headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (local assistant, 1.0)' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) { const j = await res.json().catch(() => ({})); await new Promise((r) => setTimeout(r, (j.retry_after || 1) * 1000 + 100)); continue; }
    if (!res.ok) throw new Error(`Discord ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  }
  throw new Error('Discord kept rate-limiting');
}

// ---------- guests (people other than Chris) ----------
let GUESTS_FILE = '';
let guests = {}; // userId -> { name, status: 'approved'|'denied'|'pending', at, asked, where }
const held = new Map(); // userId -> the message waiting for Chris's answer: { channel, messageId, text, pictures, guild, who }
let voiceHeld = null; // (userId) => void, set by the voice code: a held call request to answer after approval
export function initGuests(dataDir) {
  GUESTS_FILE = path.join(dataDir, 'discord-guests.json');
  try { guests = JSON.parse(fs.readFileSync(GUESTS_FILE, 'utf8')); } catch { guests = {}; }
}
const saveGuests = () => { if (GUESTS_FILE) fs.writeFileSync(GUESTS_FILE, JSON.stringify(guests, null, 1)); };
const guestsOpen = () => String(process.env.DISCORD_GUESTS || 'ask').toLowerCase() === 'open';
export const onGuestApproved = (fn) => { voiceHeld = fn; };

/**
 * May this person talk to the bot? 'ok', 'denied' or 'waiting' (Chris was asked, or is asked now, with buttons).
 * where: a short description for Chris ("in #general on My Server", "in the voice call on My Server"); text: what they said.
 */
export async function guestCheck(userId, who, where, text) {
  if (owners.has(userId) || guestsOpen()) return 'ok';
  const g = guests[userId];
  if (g?.status === 'approved') return 'ok';
  if (g?.status === 'denied') return 'denied';
  // ask Chris (once, and again after a day if he hasn't answered)
  if (!g || Date.now() - Date.parse(g.asked || 0) > 86400000) {
    guests[userId] = { name: who, status: 'pending', at: g?.at || new Date().toISOString(), asked: new Date().toISOString(), where };
    saveGuests();
    await askOwnerAbout(userId, who, where, text).catch((e) => console.warn('[discord] could not ask Chris about a guest:', e.message));
  }
  return 'waiting';
}

async function askOwnerAbout(userId, who, where, text) {
  const id = [...owners][0];
  if (!me || !id) return;
  const ch = await api('POST', '/users/@me/channels', { recipient_id: id });
  const said = String(text || '').replace(/\s+/g, ' ').slice(0, 300);
  await api('POST', `/channels/${ch.id}/messages`, {
    content: `👋 **${who}** wants to talk to me ${where}${said ? `:\n> ${said}` : '.'}\nShould I talk with them? (I'll remember your answer.)`,
    allowed_mentions: { parse: [] },
    components: [{ type: 1, components: [
      { type: 2, style: 3, label: 'Approve', custom_id: `guest:approve:${userId}` },
      { type: 2, style: 4, label: 'Deny', custom_id: `guest:deny:${userId}` },
    ] }],
  });
}

/** Chris's answer, from a button or from the assistant (the discord_guests tool). Answers a held message if approved. */
export async function setGuest(userId, status, name) {
  const g = guests[userId] || { name: name || 'Someone', at: new Date().toISOString() };
  if (status === 'remove') { delete guests[userId]; saveGuests(); held.delete(userId); return true; }
  guests[userId] = { ...g, status, decided: new Date().toISOString() };
  saveGuests();
  const h = held.get(userId);
  held.delete(userId);
  if (status === 'approved') {
    if (h) handle(h.message, true).catch((e) => console.warn('[discord]', e.message)); // answer what they said
    voiceHeld?.(userId);
  } else if (h) {
    await api('POST', `/channels/${h.message.channel_id}/messages`, { content: "Sorry, I can't chat with you here. 🌙", message_reference: { message_id: h.message.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] } }).catch(() => {});
  }
  return true;
}
/** The guest list, for the assistant: [{ id, name, status, at, where }]. */
export const listGuests = () => Object.entries(guests).map(([id, g]) => ({ id, ...g }));
/** Finds a guest by name or id. */
export const findGuest = (q) => {
  const s = String(q || '').trim().toLowerCase();
  return listGuests().find((g) => g.id === s) || listGuests().find((g) => String(g.name).toLowerCase() === s) || listGuests().find((g) => String(g.name).toLowerCase().includes(s)) || null;
};

/** A button press (Approve / Deny). Only Chris's presses count. */
async function interaction(d) {
  if (d.type !== 3) return; // components only
  const user = d.user?.id || d.member?.user?.id;
  const [kind, action, target] = String(d.data?.custom_id || '').split(':');
  if (kind !== 'guest') return;
  const reply = (body) => api('POST', `/interactions/${d.id}/${d.token}/callback`, body).catch((e) => console.warn('[discord] button answer:', e.message));
  if (!owners.has(user)) return reply({ type: 4, data: { content: 'Only Chris can answer this.', flags: 64 } });
  const name = guests[target]?.name || 'them';
  await setGuest(target, action === 'approve' ? 'approved' : 'denied');
  const head = String(d.message?.content || '').split('\n')[0];
  return reply({ type: 7, data: { content: `${head}\n${action === 'approve' ? `✅ Approved: I'll talk with ${name}.` : `🚫 Denied: I won't talk with ${name}.`}`, components: [] } });
}

/** Splits a reply into pieces of at most 1,900 characters, at paragraph or sentence ends. */
export function splitForDiscord(text, max = 1900) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = Math.max(rest.lastIndexOf('\n', max), rest.lastIndexOf('. ', max) + 1, rest.lastIndexOf(' ', max));
    const at = cut > max / 2 ? cut : max;
    parts.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function send(op, d) { if (ws?.readyState === 1) ws.send(JSON.stringify({ op, d })); }

function connect(url) {
  ws = new WebSocket(`${url}/?v=10&encoding=json`);
  ws.onmessage = (e) => {
    const { op, d, s, t } = JSON.parse(e.data);
    if (s) seq = s;
    if (op === 10) { // hello
      clearInterval(beat); acked = true;
      beat = setInterval(() => { if (!acked) { ws.close(4000); return; } acked = false; send(1, seq); }, d.heartbeat_interval);
      if (sessionId) send(6, { token, session_id: sessionId, seq });
      else send(2, { token, intents: INTENTS, properties: { os: 'windows', browser: 'assistant', device: 'assistant' } });
    } else if (op === 11) acked = true;
    else if (op === 1) send(1, seq);
    else if (op === 7) ws.close(4000); // asked to reconnect
    else if (op === 9) { if (!d) { sessionId = null; seq = null; } setTimeout(() => ws.close(4000), 1500); }
    else if (op === 0) {
      if (t === 'READY') { me = d.user; sessionId = d.session_id; resumeUrl = d.resume_gateway_url; retry = 0; console.log(`[discord] connected as ${me.username}`); }
      if (t === 'RESUMED') retry = 0;
      if (t === 'MESSAGE_CREATE') handle(d).catch((err) => console.error('[discord]', err.message));
      if (t === 'INTERACTION_CREATE') interaction(d).catch((err) => console.error('[discord]', err.message));
      if (t === 'GUILD_CREATE') {
        places.set(d.id, d.name); guildIds.add(d.id); voiceStates.set(d.id, new Map()); // a new connection starts from what Discord says now
        for (const c of d.channels || []) { places.set(c.id, c.name); noteChannel(c, d.id); } mapHook?.();
      }
      if (t === 'GUILD_DELETE' && !d.unavailable) { guildIds.delete(d.id); voiceStates.delete(d.id); mapHook?.(); }
      if (t === 'CHANNEL_CREATE' || t === 'CHANNEL_UPDATE') { places.set(d.id, d.name); noteChannel(d, d.guild_id); mapHook?.(); }
      if (t === 'CHANNEL_DELETE') { voiceChannels.delete(d.id); mapHook?.(); }
      if (t === 'GUILD_CREATE') for (const v of d.voice_states || []) trackVoice({ ...v, guild_id: d.id, member: d.members?.find((m) => m.user?.id === v.user_id) });
      if (t === 'VOICE_STATE_UPDATE') {
        const before = trackVoice(d);
        if (d.user_id === me?.id) adapters.get(d.guild_id)?.onVoiceStateUpdate(d);
        voiceStateHook?.({ guild: d.guild_id, user: d.user_id, before, after: d.channel_id || null });
      }
      if (t === 'VOICE_SERVER_UPDATE') adapters.get(d.guild_id)?.onVoiceServerUpdate(d);
    }
  };
  ws.onclose = (e) => {
    clearInterval(beat);
    if (stopped) return;
    if ([4004, 4010, 4011, 4012, 4013, 4014].includes(e.code)) { console.error(`[discord] stopped: ${e.code} ${e.reason || '(bad token or intents)'}`); return; }
    if ([4007, 4009].includes(e.code)) { sessionId = null; seq = null; }
    const wait = Math.min(60000, 2000 * 2 ** retry++);
    setTimeout(() => connect(sessionId && resumeUrl ? resumeUrl : gatewayUrl), wait);
  };
  ws.onerror = () => {};
}
let gatewayUrl = 'wss://gateway.discord.gg';

async function handle(m, approvedNow = false) {
  if (!me || m.author?.bot || m.author?.id === me.id) return;
  const dm = !m.guild_id;
  const mentioned = m.mentions?.some((u) => u.id === me.id) || m.referenced_message?.author?.id === me.id;
  const owner = owners.has(m.author.id);
  if (dm ? !owner : !mentioned) return;
  const text = (m.content || '').replace(new RegExp(`<@!?${me.id}>`, 'g'), '').trim();
  const pics = (m.attachments || []).filter((a) => /^image\//.test(a.content_type || '')).map((a) => a.url);
  if (!text && !pics.length) return;

  // "join" / "leave" and other commands (voice calls)
  if (commandHook && !dm) {
    const answer = await commandHook({ text, owner, user: m.author.id, guild: m.guild_id, channel: m.channel_id }).catch((e) => `Couldn't do that: ${e.message}`);
    if (answer) return api('POST', `/channels/${m.channel_id}/messages`, { content: answer, message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] } });
  }

  if (!owner && !approvedNow) {
    // someone new: Chris decides first (Approve / Deny in his DMs); the message is answered once he approves
    const who0 = m.member?.nick || m.author.global_name || m.author.username;
    const where = `in #${places.get(m.channel_id) || 'a channel'}${places.get(m.guild_id) ? ` on ${places.get(m.guild_id)}` : ''}`;
    const g = await guestCheck(m.author.id, who0, where, text);
    if (g === 'denied') return;
    if (g === 'waiting') {
      const first = !held.has(m.author.id);
      held.set(m.author.id, { message: m });
      if (first) return api('POST', `/channels/${m.channel_id}/messages`, { content: `Hi ${who0}! I need to check with Chris before we chat. I'll answer as soon as he says yes. 🌙`, message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] } });
      return;
    }
  }
  if (!owner) {
    const ok = approvedNow ? 'ok' : publicTurn(m.author.id);
    if (ok === 'cooldown') return; // quietly ignore spam
    if (ok === 'daily') {
      return api('POST', `/channels/${m.channel_id}/messages`, { content: "I've talked a lot today, so I'm resting now. Try me again tomorrow! 🌙", message_reference: { message_id: m.id, fail_if_not_exists: false }, allowed_mentions: { parse: [] } });
    }
  }

  const typing = () => api('POST', `/channels/${m.channel_id}/typing`).catch(() => {});
  typing(); const keepTyping = setInterval(typing, 8000);
  let reply;
  try {
    reply = await onMessage({
      text, pictures: pics, owner, dm,
      who: m.member?.nick || m.author.global_name || m.author.username,
      channel: m.channel_id, guild: m.guild_id,
    });
  } catch (e) {
    console.error('[discord] reply failed:', e.message);
    reply = owner ? `Something went wrong on my side: ${e.message.slice(0, 200)}` : "Sorry, my brain hiccupped. Try again in a minute? 🌙";
  } finally { clearInterval(keepTyping); }
  if (!reply) return;
  for (const [i, part] of splitForDiscord(reply).entries()) {
    await api('POST', `/channels/${m.channel_id}/messages`, {
      content: part, allowed_mentions: { parse: [] }, // never pings @everyone or anyone else
      ...(i === 0 && !dm ? { message_reference: { message_id: m.id, fail_if_not_exists: false } } : {}),
    });
  }
}

/** Starts the bot. handler({ text, pictures, owner, dm, who, channel, guild }) returns the reply text. */
export async function initDiscord(handler) {
  token = process.env.DISCORD_TOKEN;
  if (!token) return false;
  onMessage = handler;
  try {
    const app = await api('GET', '/applications/@me');
    owners = new Set([app.owner?.id, ...(app.team?.members || []).map((x) => x.user?.id),
      ...String(process.env.DISCORD_OWNER_IDS || '').split(',').map((x) => x.trim())].filter(Boolean));
    const gw = await api('GET', '/gateway/bot');
    gatewayUrl = gw.url;
    connect(gatewayUrl);
    return true;
  } catch (e) {
    console.error('[discord] could not start:', e.message);
    return false;
  }
}

export function stopDiscord() { stopped = true; clearInterval(beat); ws?.close(1000); }
