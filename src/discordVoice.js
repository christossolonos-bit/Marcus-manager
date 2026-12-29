// Discord voice calls, in the style of real Lyra: the agent sits in a voice channel, hears everyone,
// answers only sentences that start with her name, and speaks with her Fish voice.
//  - Joins when Chris @mentions her with "join" while he is in a voice channel; "leave" sends her away.
//  - Leaves by herself when nobody is left in the channel.
//  - While she speaks, only words that start with her name stop her ("Luna, stop" / "Luna, wait, …"); noise, coughs
//    and people talking to each other never do.
//  - Chris can end the call by voice ("Luna, good night": she says goodbye and leaves) or pass it to another agent
//    ("let me talk to Jarvis" / "Jarvis, …"): that agent then answers in the call, to its own name and with its own voice.
import {
  joinVoiceChannel, createAudioPlayer, createAudioResource, entersState,
  AudioPlayerStatus, VoiceConnectionStatus, EndBehaviorType, NoSubscriberBehavior, StreamType,
} from '@discordjs/voice';
import OpusScript from 'opusscript';
import * as dc from './discord.js';
import { hear, loudness } from './hearing.js';
import { voicePieces } from './voice.js';
import { findSong, findStation, searchStations, openTrack, describe } from './music.js';
import { isGoodbye, handOver, calledLast, spokenNames, replyIsGoodbye } from '../public/voicechat.js';

const FRAME_MS = 20;               // Discord sends one Opus packet every 20 ms
const SILENCE_MS = () => Number(process.env.VOICE_SILENCE_MS || 900);      // pause that ends a sentence
const MIN_SPEECH_MS = 500;         // shorter sounds are coughs and clicks
const EARLY_CHECK_MS = 1200;       // while she speaks: after this much talking, check early whether it starts with her name
const EMPTY_LEAVE_MS = 30000;      // leave this long after the last person left
const HEAR_PER_MIN = () => Number(process.env.HEARING_PER_MIN || 30); // speech-to-text requests per minute, at most
const REMEMBER_MS = 10 * 60 * 1000; // the call's transcript keeps the last 10 minutes

const sessions = new Map(); // guildId -> Session
let nameOf = () => 'Luna', replyFn = null, voiceFor = null, agentList = () => [], firstAgent = () => 'luna';
let isWorking = () => false, steerFn = () => false, clipFor = async () => null;

/**
 * reply({ text, owner, who, user, guild, people, recent }) -> reply text (the agent's turn, in a call)
 *   people: names of everyone in the call; recent: what was said lately ("Name: words" lines)
 * speak(text, signal) -> Ogg Opus stream (one Fish request)
 */
export function initDiscordVoice({ name, reply, speak, working, steer, clip, agents, agent }) {
  nameOf = typeof name === 'function' ? name : () => name; replyFn = reply; voiceFor = speak;
  if (agents) agentList = agents;
  if (agent) firstAgent = typeof agent === 'function' ? agent : () => agent;
  if (working) isWorking = working;
  if (steer) steerFn = steer;
  if (clip) clipFor = clip;
  dc.setCommandHook(command);
  // Chris approved someone who spoke to her in a call: answer what they said (if they're still in the call)
  dc.onGuestApproved((userId) => {
    for (const s of sessions.values()) {
      const h = s.heldGuest;
      if (h?.userId !== userId) continue;
      s.heldGuest = null;
      if (!dc.humansIn(s.guild, s.channelId).includes(userId)) continue;
      s.queue = s.queue.then(() => s.answer({ text: h.text, owner: false, who: h.who, userId })).catch((e) => console.warn('[voice-call] reply:', e.message));
    }
  });
  dc.setVoiceStateHook(({ guild, user, before, after }) => {
    const s = sessions.get(guild);
    if (!s) return;
    if (user === dc.botId() && !after) return s.destroy(); // she was disconnected or moved out
    if (before === s.channelId || after === s.channelId) s.checkEmpty();
    // joins and leaves go in the call's transcript, so she knows who came and went
    if (user !== dc.botId() && before !== after && (before === s.channelId || after === s.channelId)) {
      dc.memberName(guild, user).then((name) => s.note(name, after === s.channelId ? '(joined the call)' : '(left the call)'));
    }
  });
}

/** For the agent outside the call (e.g. Chris asking on the page): where she is, who's there, what was said lately. */
export function callSummary() {
  return [...sessions.values()].map((s) => {
    const people = dc.humansIn(s.guild, s.channelId).map((id) => `${dc.knownName(s.guild, id) || 'someone'}${dc.isOwner(id) ? ' (Chris)' : ''}`);
    const lines = s.transcript.slice(-12).map((l) => `${l.who}: ${l.text}`).join('\n').slice(-1200);
    return `You are in a voice call right now: channel "${dc.placeName(s.channelId) || '?'}" in the server "${dc.placeName(s.guild) || '?'}", since ${new Date(s.started).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Other people in it with you right now (from Discord, live): ${people.length ? people.join(', ') : 'nobody else, only you'}.${lines ? `\nLast things said in it:\n${lines.replace(/[[\]]/g, '')}` : ''}`;
  }).join('\n\n');
}

export const voiceStatus = () => [...sessions.values()].map((s) => ({ guild: s.guild, channel: s.channelId, speaking: s.speaking, since: s.started }));

// ---- wake word ----
// the name the agent answering the call answers to (and what speech-to-text often hears instead)
const namesRe = (id) => [...new Set([...spokenNames({ id, name: nameOf(id) }), "luna's"])].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/** Its name anywhere (used only for short "Luna, stop" commands). */
function named(text, id) { return new RegExp(`\\b(${namesRe(id)})\\b`, 'i').test(text); }
/** The sentence starts with its name ("Luna, …", also "Hey Luna, …" / "OK Luna …"): only then is it for it. */
function startsWithName(text, id) {
  return new RegExp(`^\\W*(?:(?:hey|hi|hello|ok|okay|oh|yo|so|um|uh|and)\\W+){0,2}(${namesRe(id)})\\b`, 'i').test(text);
}
const STOP = /\b(stop|quiet|shush|shut up|enough|be quiet)\b/i;

// ---- text commands: "@Luna join" / "@Luna leave" ----
async function command({ text, owner, user, guild, channel }) {
  const t = text.toLowerCase().trim();
  const wantsJoin = /^(please\s+)?(join|come( in| here| over)?|hop in|get in)\b/.test(t) || /\b(join|come (in)?to|hop in(to)?) (the |my |our |this )?(vc|voice|call|channel|voice chat|voice channel)\b/.test(t);
  const wantsLeave = /^(please\s+)?(leave|disconnect|go away|bye|get out)\b/.test(t) || /\b(leave|exit) (the |this )?(vc|voice|call|channel)\b/.test(t);
  if (!wantsJoin && !wantsLeave) return null;
  if (!owner) return wantsJoin ? "Only Chris can invite me into a voice call. 🌙" : null;
  if (wantsLeave) {
    const s = sessions.get(guild);
    if (!s) return "I'm not in a voice call here.";
    s.destroy(); return 'Okay, I left the call. 👋';
  }
  const vc = dc.voiceChannelOf(guild, user);
  if (!vc) return 'Join a voice channel first, then ask me again, and I\'ll come to that one.';
  if (sessions.get(guild)?.channelId === vc) return "I'm already here with you. 🎧";
  await join(guild, vc, channel);
  return `I'm in! Say "${nameOf(firstAgent())}" when you want me, and I'll answer. 🎧`;
}

export async function join(guild, channelId, textChannel) {
  sessions.get(guild)?.destroy();
  const connection = joinVoiceChannel({ guildId: guild, channelId, adapterCreator: dc.voiceAdapterCreator(guild), selfDeaf: false, selfMute: false });
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20000);
  } catch {
    connection.destroy();
    throw new Error("the voice connection didn't open within 20 seconds");
  }
  const s = new Session(connection, guild, channelId, textChannel);
  sessions.set(guild, s);
  console.log(`[voice-call] joined a voice channel in server ${guild}`);
  return s;
}

/** Is Chris in a Discord voice channel the bot could come to (or is it there already)? */
export const chrisInCall = () => dc.discordStatus().connected && dc.ownerCalls().length > 0;

/** What is going on in the call, for working out what Chris wants there (src/intent.js). */
export function callState() {
  const s = currentCall(), m = s?.music, t = m?.current || m?.loading;
  const people = s ? dc.humansIn(s.guild, s.channelId).map((id) => dc.isOwner(id) ? 'Chris' : dc.knownName(s.guild, id)).filter(Boolean).slice(0, 8).join(', ') : '';
  return { inCall: !!s, chrisInCall: chrisInCall(), playing: t ? t.title : '', paused: !!m?.paused, volume: m?.volume, people };
}

/** Chris says "join the call" to an agent (on the page or in writing): it comes to the channel he is in. */
export async function joinChris(agentId) {
  if (!dc.discordStatus().connected) return "NOT DONE: the Discord bot isn't connected right now.";
  const at = dc.ownerCalls()[0];
  if (!at) return 'NOT DONE: Chris is not in a Discord voice channel yet (or it is in a server the bot is not in). Ask him to join one first and then tell you again.';
  let s = sessions.get(at.guildId);
  const already = s?.channelId === at.channelId;
  if (!already) s = await join(at.guildId, at.channelId, null);
  if (agentId) s.agentId = agentId; // the one he asked answers there
  return `DONE: ${already ? 'you were already' : 'you are now'} in the voice channel "${at.channel}" with Chris. In the call he says "${nameOf(s.agentId)}, …" to talk to you.`;
}
export function leaveCall() {
  if (!sessions.size) return 'You are not in a voice call.';
  leaveAll(); return 'DONE: you left the voice call.';
}

class Session {
  constructor(connection, guild, channelId, textChannel) {
    Object.assign(this, { connection, guild, channelId, textChannel, started: Date.now() });
    this.agentId = firstAgent();      // the agent answering in the call (Chris can pass it to another one)
    this.leaveAfter = false;          // "good night": leave once the goodbye has been said
    this.switchAfter = null;          // an agent passed the call on: switch once it has finished speaking
    this.listening = new Set();
    this.queue = Promise.resolve();   // one reply at a time, in order
    this.talkingTo = null;            // user id she is answering
    this.lastSpoke = 0;               // when she last finished speaking
    this.abort = null;                // stops the current reply/voice
    this.transcript = [];             // [{ at, who, text }]: everything said in the call lately
    this.hearTimes = [];              // when speech-to-text was used (for the per-minute cap)
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.player.on('error', (e) => console.warn('[voice-call] playback:', e.message));
    this.player.on(AudioPlayerStatus.Idle, () => {
      if (this.wasPlaying) { this.lastSpoke = Date.now(); this.wasPlaying = false; }
      if (!this.inSpeech) this.backToMusic(); // a short update ended: the music carries on
    });
    connection.subscribe(this.player);
    // Music has its own player. The call hears one player at a time: while she speaks, the music player is
    // unsubscribed, which pauses it where it is; afterwards it is subscribed again and carries on.
    this.inSpeech = false;
    this.music = { queue: [], current: null, handle: null, resource: null, volume: 40, paused: false, loading: null, turn: 0 };
    this.musicPlayer = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
    this.musicPlayer.on('error', (e) => console.warn('[music] playback:', e.message));
    this.musicPlayer.on(AudioPlayerStatus.Idle, () => { if (this.music.current && !this.music.switching) this.nextTrack().catch((e) => console.warn('[music]', e.message)); });
    connection.receiver.speaking.on('start', (userId) => this.listen(userId));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([entersState(connection, VoiceConnectionStatus.Signalling, 5000), entersState(connection, VoiceConnectionStatus.Connecting, 5000)]);
      } catch { this.destroy(); }
    });
    this.checkEmpty();
  }

  get speaking() { return this.player.state.status !== AudioPlayerStatus.Idle; }

  listen(userId) {
    if (this.listening.has(userId) || userId === dc.botId()) return;
    this.listening.add(userId);
    const stream = this.connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: SILENCE_MS() } });
    const decoder = new OpusScript(48000, 2, OpusScript.Application.VOIP);
    const pcm = []; let frames = 0;
    stream.on('data', (packet) => {
      try { pcm.push(toMono(decoder.decode(packet))); } catch { return; }
      frames++;
      // Talking over her: only if the words so far start with her name (checked once, early, so she stops quickly).
      // Sounds alone never stop her.
      if (frames === EARLY_CHECK_MS / FRAME_MS && this.speaking) this.earlyCheck(userId, Buffer.concat(pcm));
    });
    stream.once('end', () => {
      this.listening.delete(userId);
      try { decoder.delete(); } catch {}
      if (frames * FRAME_MS < MIN_SPEECH_MS) return;
      const audio = Buffer.concat(pcm);
      if (loudness(audio) < 0.01) return; // background hiss
      const at = Date.now();
      // Free speech-to-text has limits: over the cap, only Chris's speech is still heard this minute.
      this.hearTimes = this.hearTimes.filter((t) => at - t < 60000);
      if (this.hearTimes.length >= HEAR_PER_MIN() && !dc.isOwner(userId)) return;
      this.hearTimes.push(at);
      this.heard(userId, audio, at).catch((e) => console.warn('[voice-call]', e.message));
    });
    stream.once('error', () => this.listening.delete(userId));
  }

  /** Adds a line to the call's transcript (kept in memory only, never saved). */
  note(who, text, at = Date.now()) {
    this.transcript.push({ at, who, text });
    this.transcript.sort((a, b) => a.at - b.at);
    this.transcript = this.transcript.filter((l) => Date.now() - l.at < REMEMBER_MS).slice(-60);
  }

  /** Everyone in the call right now (names), Chris marked. */
  async people() {
    return Promise.all(dc.humansIn(this.guild, this.channelId).map(async (id) => `${await dc.memberName(this.guild, id)}${dc.isOwner(id) ? ' (Chris)' : ''}`));
  }

  async heard(userId, audio, at) {
    const text = await hear(audio);
    if (text) return this.heardText(userId, text, at);
  }

  async heardText(userId, text, at, owner = dc.isOwner(userId), who) {
    who ||= await dc.memberName(this.guild, userId);
    this.note(owner ? `${who} (Chris)` : who, text, at); // she listens to everything, and answers only when called
    // "Luna, turn off the radio" / "Luna, stop the music": stopped at once, no need to think about it
    if (named(text, this.agentId) && (this.music.current || this.music.loading) && text.split(/\s+/).length <= 8 &&
        /\b(stop|turn (it )?off|switch (it )?off|shut (it )?off|kill)\b/i.test(text) && /\b(radio|music|song|station|playing)\b/i.test(text)) {
      if (this.speaking || this.abort) this.interrupt();
      this.stopMusic();
      console.log('[voice-call] music stopped by voice');
      return;
    }
    if (named(text, this.agentId) && STOP.test(text) && text.split(/\s+/).length <= 6) {
      // "Luna, stop": stops her talking; when she isn't talking (or it's about the music), it stops the music
      const busy = this.speaking || this.abort;
      if (busy) this.interrupt();
      if ((this.music.current || this.music.loading) && (!busy || /\b(music|song|radio|playing)\b/i.test(text))) this.stopMusic();
      return;
    }
    // Chris calls another agent: "let me talk to Jarvis", "Jarvis, can you check my email?", "Marcus?"; the one he
    // called last answers, and calling Luna again brings her back
    const to = owner ? handOver(text, agentList(), this.agentId, { called: true }) : null;
    if (to) {
      if (this.speaking || this.abort) this.interrupt();
      console.log(`[voice-call] Chris passed the call to ${to.name}`);
      this.queue = this.queue.then(() => this.switchTo(to.agentId, to.rest, userId, who)).catch((e) => console.warn('[voice-call] hand-over:', e.message));
      return;
    }
    // other people talk to the call's own agent (Luna), also while Chris is talking with another one
    const agentId = !owner && startsWithName(text, firstAgent()) ? firstAgent() : this.agentId;
    // only sentences that call it by name are for it
    if (!startsWithName(text, agentId) && !(owner && calledLast(text, { id: agentId, name: nameOf(agentId) }))) return;
    // "Luna, good night": she says goodbye, then leaves the call
    if (owner && isGoodbye(text, agentList())) this.leaveAfter = true;
    // Chris while she works on a task ("Luna, the other one"): a correction; she keeps working.
    if (owner && isWorking(this.agentId) && steerFn(text, this.agentId)) {
      if (this.speaking) this.player.stop(true); // a short update was playing
      console.log('[voice-call] Chris corrected the task');
      return;
    }
    if (!owner) {
      // someone new in the call: Chris decides first (a DM with Approve / Deny); asked once, answered after a yes
      const g = await dc.guestCheck(userId, who, `in the voice call${dc.placeName(this.guild) ? ` on ${dc.placeName(this.guild)}` : ''}`, text);
      if (g !== 'ok') { if (g === 'waiting') this.heldGuest = { text, who, userId }; return; }
      if (dc.publicTurn(userId) !== 'ok') return;
    }
    if (this.speaking || this.abort) this.interrupt(); // "Luna, wait, …" while she talks: stop and answer the new one
    console.log(`[voice-call] ${owner ? 'Chris' : 'someone'} spoke to ${nameOf(agentId)} (${text.length} chars)`);
    this.queue = this.queue.then(() => this.answer({ text, owner, who, userId, agentId: owner ? undefined : agentId })).catch((e) => console.warn('[voice-call] reply:', e.message));
  }

  async answer(turn) {
    try { await this.answerNow(turn); } finally { this.abort = null; } // null = not thinking or speaking
    if (!sessions.has(this.guild)) return;
    if (this.switchAfter) { const id = this.switchAfter; this.switchAfter = null; this.leaveAfter = false; return this.switchTo(id, '', turn.userId, turn.who); }
    if (this.leaveAfter) { this.leaveAfter = false; console.log('[voice-call] Chris said goodbye'); setTimeout(() => this.destroy(), 600); }
  }

  /** Another agent answers in the call from now on (to its own name, with its own voice); it greets Chris. */
  async switchTo(agentId, rest, userId, who) {
    if (!sessions.has(this.guild)) return;
    const from = nameOf(this.agentId);
    this.agentId = agentId;
    this.note('(call)', `Chris is talking to ${nameOf(agentId)} now (before: ${from})`);
    const text = rest || `[Chris switched the call over to you from ${from}. Greet him in one short, natural sentence; he talks to you now by starting with your name.]`;
    return this.answer({ text, owner: true, who, userId });
  }

  async answerNow({ text, owner, who, userId, agentId = this.agentId }) {
    if (!sessions.has(this.guild)) return;
    this.voiceOf = agentId; // whose turn and voice this is
    this.talkingTo = userId;
    const abort = this.abort = new AbortController();
    // what was said before this sentence (the sentence itself is the message)
    const recent = this.transcript.filter((l) => !(l.text === text)).slice(-25)
      .map((l) => `${l.who}: ${l.text}`).join('\n').slice(-2500);
    const said = { last: '', at: 0, count: 0 };
    const onWorking = (tool) => this.progress(tool, said, abort.signal);
    const onVoice = (ev) => { if (!owner) return; if (ev.action === 'end') this.leaveAfter = true; else if (ev.action === 'switch' && ev.agentId) this.switchAfter = ev.agentId; };
    const reply = await replyFn({ text, owner, who, user: userId, guild: this.guild, signal: abort.signal, people: await this.people(), recent, onWorking, agentId, onVoice });
    if (!reply || abort.signal.aborted || !sessions.has(this.guild)) return;
    if (owner && !this.switchAfter && replyIsGoodbye(reply, text.replace(/^\W*(?:(?:hey|hi|hello|ok|okay|oh|yo|so|um|uh|and)\W+){0,2}\w+\W+/i, ''))) this.leaveAfter = true; // it said goodbye to Chris: it leaves after saying it
    this.note(nameOf(agentId), reply);
    // The first sentence is voiced on its own so she starts talking sooner; the next piece is fetched
    // while she says it (2 Fish requests for a longer reply, 1 for a short one).
    const pieces = voicePieces(reply);
    this.inSpeech = true;
    try { await this.speakPieces(pieces, abort, agentId); } finally { this.inSpeech = false; this.backToMusic(); }
  }

  async speakPieces(pieces, abort, agentId = this.agentId) {
    const fetchPiece = (t) => voiceFor(t, abort.signal, agentId).catch((e) => { if (!abort.signal.aborted) console.warn('[voice-call] voice:', e.message); return null; });
    let nextStream = fetchPiece(pieces[0]);
    for (let i = 0; i < pieces.length; i++) {
      const stream = await nextStream;
      if (abort.signal.aborted || !sessions.has(this.guild)) { stream?.destroy(); return; }
      if (!stream) { if (this.textChannel) dc.say(this.textChannel, pieces.slice(i).join('')); return; } // no voice: write it instead
      nextStream = i + 1 < pieces.length ? fetchPiece(pieces[i + 1]) : null;
      this.wasPlaying = true;
      this.toSpeech();
      this.player.play(createAudioResource(stream, { inputType: StreamType.OggOpus }));
      // wait until this piece finished (or she was stopped)
      await new Promise((r) => { const done = () => { this.player.off(AudioPlayerStatus.Idle, done); r(); }; this.player.on(AudioPlayerStatus.Idle, done); });
    }
  }

  /** A short spoken update while she works ("Opening the page."): cached clips, at most one every 6 s, never over speech. */
  async progress(tool, said, signal) {
    const now = Date.now();
    if (said.count >= 6 || said.last === tool || now - said.at < 6000 || this.speaking || this.musicOn()) return; // not over music
    said.last = tool; said.at = now; said.count++;
    const buf = await clipFor(tool, this.voiceOf || this.agentId);
    if (!buf || signal.aborted || this.speaking || !sessions.has(this.guild)) return;
    const { Readable } = await import('node:stream');
    this.toSpeech();
    this.player.play(createAudioResource(Readable.from([buf], { objectMode: false }), { inputType: StreamType.OggOpus }));
  }

  // ---- music ----
  musicOn() { return !!this.music.current && !this.music.paused; }
  toSpeech() { if (this.connection.state.subscription?.player !== this.player) this.connection.subscribe(this.player); }
  backToMusic() {
    if (this.musicOn() && !this.inSpeech && !this.speaking && this.connection.state.subscription?.player !== this.musicPlayer) this.connection.subscribe(this.musicPlayer);
  }
  /** Resolves once the track's sound is there; fails (and leaves nothing playing) when it doesn't come. */
  async playTrack(track) {
    const turn = ++this.music.turn; // a newer song, or "stop", while this one loads: this one is dropped
    this.music.switching = true;
    this.music.loading = track;
    try {
      this.music.handle?.stop();
      Object.assign(this.music, { current: null, handle: null, resource: null });
      const opened = await openTrack(track);
      if (turn !== this.music.turn || !sessions.has(this.guild)) { opened.stop(); throw new Error('That song was stopped or replaced before it started, so it is not playing.'); }
      const resource = createAudioResource(opened.stream, { inputType: StreamType.Raw, inlineVolume: true });
      resource.volume.setVolume(this.music.volume / 100);
      Object.assign(this.music, { current: track, handle: opened, resource, paused: false });
      this.musicPlayer.play(resource);
      this.backToMusic();
    } finally { if (turn === this.music.turn) { this.music.switching = false; this.music.loading = null; } }
  }
  async nextTrack() {
    for (let next; (next = this.music.queue.shift());) {
      const turn = this.music.turn + 1;
      try { return await this.playTrack(next); } catch (e) {
        if (turn !== this.music.turn) return; // stopped, or something else was asked for
        console.warn('[music] skipped:', e.message);
      }
    }
    this.stopMusic();
  }
  stopMusic() {
    this.music.turn++; this.music.loading = null;
    this.music.handle?.stop();
    Object.assign(this.music, { queue: [], current: null, handle: null, resource: null, paused: false });
    this.music.switching = true; this.musicPlayer.stop(true); this.music.switching = false;
    this.toSpeech();
  }

  /** The first second of someone talking while she speaks: stop her only if it starts with her name. */
  async earlyCheck(userId, audio) {
    if (loudness(audio) < 0.01) return; // a click or hiss
    const at = Date.now();
    this.hearTimes = this.hearTimes.filter((t) => at - t < 60000);
    if (this.hearTimes.length >= HEAR_PER_MIN() && !dc.isOwner(userId)) return;
    this.hearTimes.push(at);
    const text = await hear(audio).catch(() => '');
    // Chris calling another agent stops this one too
    if (text && this.speaking && dc.isOwner(userId) && !startsWithName(text, this.agentId) && handOver(text, agentList(), this.agentId)) return this.interrupt();
    if (text && this.speaking && startsWithName(text, this.agentId)) {
      // while she works on a task only the update stops; what was said is handled when the sentence ends
      if (isWorking(this.agentId)) { this.player.stop(true); return; }
      console.log('[voice-call] interrupted by name');
      this.interrupt();
    }
  }

  interrupt() {
    this.abort?.abort();
    if (this.speaking) this.player.stop(true);
  }

  checkEmpty() {
    clearTimeout(this.emptyTimer);
    if (dc.humansIn(this.guild, this.channelId).length) return;
    this.emptyTimer = setTimeout(() => { if (!dc.humansIn(this.guild, this.channelId).length) this.destroy(); }, EMPTY_LEAVE_MS);
  }

  destroy() {
    if (sessions.get(this.guild) === this) sessions.delete(this.guild);
    clearTimeout(this.emptyTimer);
    this.interrupt();
    this.stopMusic();
    this.player.removeAllListeners();
    this.musicPlayer.removeAllListeners();
    if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) this.connection.destroy();
    console.log(`[voice-call] left the voice channel in server ${this.guild}`);
  }
}

export function leaveAll() { for (const s of [...sessions.values()]) s.destroy(); }

// Interleaved 16-bit stereo -> mono.
function toMono(stereo) {
  const out = Buffer.alloc(stereo.length / 2);
  for (let i = 0, o = 0; i < stereo.length; i += 4, o += 2) out.writeInt16LE((stereo.readInt16LE(i) + stereo.readInt16LE(i + 2)) >> 1, o);
  return out;
}

// ---------- music commands (from the agents' play_music / music_control tools) ----------
/** The call the music is for (the agents are in one call at a time). */
const currentCall = () => [...sessions.values()].at(-1) || null;
export const inCall = () => sessions.size > 0;
/** Is a song or station really playing (or paused) in the call? */
export const musicPlaying = () => !!currentCall()?.music.current;

let lastStations = []; // the last station search, so "play number 2" works

/** A numbered list of radio stations for a name, style, language or country (nothing plays yet). */
export async function findRadioStations(query) {
  lastStations = await searchStations(query, 8);
  if (!lastStations.length) return `No radio stations matched "${query}". Try a style (jazz, rock, 80s), a language or a country.`;
  return `Radio stations for "${query}" (most listened first):\n${lastStations.map((st, i) => `${i + 1}. ${st.title}${st.country ? ` (${st.country}${st.tags ? `; ${st.tags}` : ''})` : ''}`).join('\n')}\nTo play one, use play_music with station_number.`;
}

/** Plays (or queues) a song from YouTube or a radio station in the call. Returns what to tell people. */
export async function playMusic({ what = '', source = 'auto', add = false, pick = 0 }) {
  const s = currentCall();
  if (!s) return "I'm not in a voice call right now, so there's nowhere to play music. Chris brings me in like this: he joins a voice channel in Discord and writes \"@Luna Streamer join\" (a mention) in a text channel there.";
  if (pick && (lastStations[pick - 1] || !what.trim())) { // a station from the last station search
    const st = lastStations[pick - 1];
    if (!st) return lastStations.length ? `There is no number ${pick}; the last station list had ${lastStations.length}.` : 'Search for stations first (find_radio_stations).';
    const track = { kind: 'radio', ...st, others: lastStations.filter((x) => x !== st), asked: st.title };
    if (add && s.music.current) { s.music.queue.push(track); return `Added ${describe(track)} to the queue (number ${s.music.queue.length}).`; }
    s.music.queue = [];
    await s.playTrack(track);
    return `Now playing ${describe(track)}.`;
  }
  const radio = source === 'radio' || (source === 'auto' && /\b(radio|station|fm)\b/i.test(what));
  if (radio || (add && s.music.current)) {
    const track = radio ? await findStation(what) : await findSong(what);
    if (add && s.music.current) {
      s.music.queue.push(track);
      return `Added ${describe(track)} to the queue (number ${s.music.queue.length}).`;
    }
    s.music.queue = [];
    await s.playTrack(track);
    return `Now playing ${describe(track)}.`;
  }
  // a song: the sound starts loading while its title is looked up (saves a few seconds)
  if (!what.trim()) return 'Nothing is playing: say which song, in "what" (title and artist).';
  if (!add) s.music.queue = [];
  const track = { kind: 'youtube', query: what, title: what };
  const [, info] = await Promise.all([s.playTrack(track), findSong(what).catch(() => null)]); // the title is only for saying it
  Object.assign(track, info);
  return `Now playing ${describe(track)}.`;
}

/** stop | skip | pause | resume | volume | now_playing */
export function musicControl(action, volume) { // returns text, or a promise of text (other_station)
  const s = currentCall();
  if (!s) return "I'm not in a voice call right now.";
  const m = s.music;
  if (!m.current && action !== 'now_playing') return 'Nothing is playing.';
  switch (action) {
    case 'stop': { const was = m.current.kind === 'radio' ? 'the radio' : 'the music'; s.stopMusic(); return `Stopped ${was}.`; }
    case 'other_station': {
      if (m.current.kind !== 'radio') return 'A song is playing, not the radio. To play a station, use play_music.';
      const next = m.current.others?.[0];
      if (!next) return `There are no more stations from that search ("${m.current.asked || m.current.title}"). Ask for a different station or style.`;
      const track = { kind: 'radio', ...next, others: m.current.others.slice(1), asked: m.current.asked };
      return s.playTrack(track).then(() => `Switched to ${describe(track)}.`);
    }
    case 'skip': {
      const next = m.queue[0];
      s.nextTrack().catch((e) => console.warn('[music]', e.message));
      return next ? `Skipped. Next: ${describe(next)}.` : 'Skipped; the queue is empty, so the music stopped.';
    }
    case 'pause': m.paused = true; s.musicPlayer.pause(); s.toSpeech(); return 'Paused the music.';
    case 'resume': m.paused = false; s.musicPlayer.unpause(); s.backToMusic(); return 'The music is playing again.';
    case 'volume': {
      const v = Math.max(1, Math.min(100, Math.round(Number(volume)) || m.volume));
      m.volume = v; m.resource?.volume?.setVolume(v / 100);
      return `Music volume is now ${v}%.`;
    }
    default:
      return m.current
        ? `Playing ${describe(m.current)}${m.paused ? ' (paused)' : ''}, volume ${m.volume}%.${m.queue.length ? ` Up next: ${m.queue.slice(0, 5).map(describe).join('; ')}${m.queue.length > 5 ? ` and ${m.queue.length - 5} more` : ''}.` : ' Nothing queued after it.'}`
        : 'Nothing is playing right now.';
  }
}

// for tests: a call session without a real Discord connection
export const _forTests = { Session, sessions };
