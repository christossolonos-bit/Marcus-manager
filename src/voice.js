// Fish Audio voice: at most 5 requests per reply (FISH_MAX_REQUESTS).
// The first sentence is sent as soon as it is written, so the voice starts while the reply is still
// being written; the rest follows in a few bigger pieces, one request at a time. The bytes are kept in
// memory and play as one audio stream, so replays never trigger another Fish call.
import { recordFish } from './usage.js';
import crypto from 'node:crypto';

const API = 'https://api.fish.audio/v1/tts';
const jobs = new Map(); // id -> { chunks, done, error, waiters, created }

export function voiceEnabled() {
  return !!(process.env.FISH_API_KEY && process.env.FISH_VOICE_ID);
}

/** Cast voices from FISH_VOICES ("Nova:id,Lyra:id,…"). */
export function voiceList() {
  const list = String(process.env.FISH_VOICES || '').split(',').map((p) => p.trim().split(':'))
    .filter(([n, id]) => n && /^[a-f0-9]{32}$/.test(id || '')).map(([name, id]) => ({ name, id }));
  if (!list.length && process.env.FISH_VOICE_ID) list.push({ name: 'Nova', id: process.env.FISH_VOICE_ID });
  return list;
}

/** Fish voice id for a voice name; falls back to the default voice. */
export function voiceIdFor(name) {
  const v = voiceList().find((x) => x.name.toLowerCase() === String(name || '').toLowerCase());
  return v?.id || process.env.FISH_VOICE_ID;
}

/** Cleans text for speaking: no markdown, links or code. */
function speakable(text) {
  // No markdown is ever read aloud: links keep their words, bullets and symbols go.
  return text.replace(/```[\s\S]*?```/g, ' ')
    // a table: its header row and |---| line are not read; each row is read as one short sentence
    .replace(/^[^\n]*\|[^\n]*\n\s*\|?\s*:?-{2,}[-:| ]*\n/gm, '').replace(/^\s*\|?\s*:?-{2,}[-:| ]*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, (_, row) => row.split('|').map((c) => c.trim()).filter(Boolean).join(', ') + '.').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\d)\s*\*\s*(?=\d)/g, '$1 times ')
    .replace(/^\s*[-*•]\s+/gm, '').replace(/[*_#`>|~•]/g, '')
    .replace(/([^.!?:;,\s])[ \t]*\n/g, '$1.\n') // a line break is a pause: end the line with a full stop
    .replace(/https?:\/\/\S+/g, 'the link').replace(/\s+/g, ' ').trim();
}

function wake(job) { for (const w of job.waiters.splice(0)) w(); }

// ---- model choice: S3 first; S2.1 when S3 is slow or busy ----
const PRIMARY = () => process.env.FISH_TTS_MODEL || 's3-pro-free';
const FALLBACK = () => process.env.FISH_TTS_FALLBACK ?? 's2.1-pro-free'; // empty = no fallback
const SLOW_MS = () => Number(process.env.FISH_SLOW_MS || 2500);      // no audio from S3 by then = too slow right now
const REST_MS = 5 * 60 * 1000;                                       // then use S2.1 for 5 minutes before trying S3 again
let primaryRestUntil = 0;
export const voiceModelNow = () => (Date.now() < primaryRestUntil && FALLBACK() ? FALLBACK() : PRIMARY());

/**
 * One Fish TTS request. Uses S3 unless it was slow lately; if S3 sends no audio within SLOW_MS (or is busy),
 * that attempt is dropped, S3 rests for 5 minutes and the same text goes to S2.1 at once.
 * Returns an async iterator of audio chunks. onAttempt() is called for every request made.
 */
async function fishAudio(payload, signal, { onAttempt, mayRetry = true } = {}) {
  const model = voiceModelNow();
  const canFallBack = mayRetry && FALLBACK() && model !== FALLBACK();
  const slow = new AbortController();
  const timer = canFallBack ? setTimeout(() => slow.abort(), SLOW_MS()) : null;
  onAttempt?.(); recordFish();
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.FISH_API_KEY}`, 'Content-Type': 'application/json', model },
      body: JSON.stringify({ ...payload, reference_id: payload.reference_id }),
      signal: AbortSignal.any([signal, slow.signal, AbortSignal.timeout(90000)]),
    });
    if (!res.ok) {
      const msg = `Fish ${res.status} (${model}): ${(await res.text()).slice(0, 200)}`;
      throw Object.assign(new Error(msg), { busy: true }); // busy (429), down (5xx) or refusing this model
    }
    const reader = res.body.getReader();
    const first = await reader.read(); // the first audio must come in time too
    clearTimeout(timer);
    return (async function* () {
      if (!first.done) yield first.value;
      for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; }
    })();
  } catch (e) {
    clearTimeout(timer);
    if (signal.aborted) throw e;
    if (canFallBack) { // too slow, busy, or failed: the other model takes this piece
      primaryRestUntil = Date.now() + REST_MS;
      console.warn(`[voice] ${model} ${slow.signal.aborted ? `was slow (no audio in ${SLOW_MS()} ms)` : `failed: ${e.message.slice(0, 120)}`}; using ${FALLBACK()} for 5 minutes`);
      return fishAudio(payload, signal, { onAttempt, mayRetry: false });
    }
    throw e;
  }
}

const MAX_PIECES = () => Math.max(1, Number(process.env.FISH_MAX_REQUESTS || 5)); // Fish requests per reply, at most
const FIRST_MIN = 25; // the first piece is at least this many characters (so "Sure." alone isn't a request)

/** Where the complete sentences in `text` end (index after the sentence and its spaces), outside code blocks. */
function sentenceEnds(text) {
  const out = [];
  const re = /[.!?…]+["')\]]*\s+|\n+/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (((text.slice(0, end).match(/```/g) || []).length % 2) === 0) out.push(end);
  }
  return out;
}

/** One piece of the reply (one Fish request, or two if S3 was too slow); its audio is added to the job as it arrives. */
async function fishPiece(job, text, voiceId) {
  const clean = speakable(text);
  if (!clean) return;
  const t0 = Date.now();
  const audio = await fishAudio({ text: clean, reference_id: voiceId, format: 'mp3', mp3_bitrate: 128, latency: 'balanced', normalize: true },
    job.abort.signal, { onAttempt: () => job.requests++, mayRetry: job.requests < MAX_PIECES() - 1 });
  for await (const chunk of audio) {
    if (!job.firstAudio) job.firstAudio = Date.now() - job.created;
    job.chunks.push(Buffer.from(chunk)); wake(job);
  }
  job.log.push(`${clean.length} chars in ${Date.now() - t0} ms`);
}

/**
 * A voice that is fed while the reply is still being written. The first complete sentence goes to Fish
 * straight away; later sentences go in a few bigger pieces, one request at a time, so there are never more
 * than FISH_MAX_REQUESTS (5) Fish requests per reply. All pieces play as one continuous audio stream (one URL).
 * Returns { id, push(text), end(), stop() }, or null when the voice is off.
 */
export function voiceStream(voiceId = process.env.FISH_VOICE_ID) {
  if (!voiceEnabled()) return null;
  const id = crypto.randomBytes(8).toString('hex');
  const job = { chunks: [], done: false, error: null, waiters: [], created: Date.now(), abort: new AbortController(), requests: 0, log: [], firstAudio: 0 };
  jobs.set(id, job);
  let text = '', taken = 0, ended = false, busy = false;

  const next = () => {
    if (busy || job.done) return;
    const pending = text.slice(taken);
    let cut = 0;
    if (ended || job.requests >= MAX_PIECES() - 1) {
      // the last request takes everything that is left (and waits for the end of the reply)
      if (ended) cut = pending.length;
    } else {
      const ends = sentenceEnds(pending);
      if (job.requests === 0) cut = ends.find((e) => pending.slice(0, e).trim().length >= FIRST_MIN) || 0;
      else cut = ends.at(-1) || 0; // every complete sentence that is waiting
    }
    if (!pending.trim() || !cut) {
      if (ended && !pending.trim()) finish();
      return;
    }
    const piece = pending.slice(0, cut);
    taken += cut;
    busy = true;
    fishPiece(job, piece, voiceId).then(() => { busy = false; next(); }, (e) => {
      busy = false;
      if (!job.abort.signal.aborted) { job.error = e.message; console.error('[voice]', e.message); }
      finish();
    });
  };
  const finish = () => {
    if (job.done) return;
    job.done = true; wake(job);
    if (job.requests && !job.abort.signal.aborted) {
      const kb = Math.round(job.chunks.reduce((n, c) => n + c.length, 0) / 1024);
      console.log(`[voice] ${job.requests} Fish request(s) (${job.log.join(', ')}), first audio ${job.firstAudio} ms, ${kb} KB`);
    }
  };

  // forget old clips (keep memory small)
  for (const [k, j] of jobs) if (Date.now() - j.created > 15 * 60 * 1000) jobs.delete(k);
  return {
    id,
    started: () => job.requests > 0,
    push(d) { if (!ended) { text += d; next(); } },
    end() { ended = true; next(); },
    stop() { job.abort.abort(); finish(); },
  };
}

/** Voice for a reply whose text is already complete (reminders, routines, speak-ups). Returns a job id or null. */
export function startVoice(text, voiceId = process.env.FISH_VOICE_ID) {
  if (!speakable(text || '') || !voiceEnabled()) return null;
  const v = voiceStream(voiceId);
  v.push(text); v.end();
  return v.id;
}

/** Splits a complete reply into at most `max` pieces for speaking: the first sentence, then the rest. */
export function voicePieces(text, max = MAX_PIECES()) {
  const ends = sentenceEnds(text);
  const first = ends.find((e) => text.slice(0, e).trim().length >= FIRST_MIN);
  if (!first || max < 2 || !text.slice(first).trim()) return [text];
  return [text.slice(0, first), text.slice(first)];
}

export function stopVoice(id) {
  const job = jobs.get(id);
  if (job && !job.done) { job.abort.abort(); job.done = true; wake(job); }
}

/** Streams a voice job to the browser: buffered bytes first, then live ones as Fish sends them. */
export async function serveVoice(id, res) {
  const job = jobs.get(id);
  if (!job) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'Accept-Ranges': 'none' });
  let sent = 0, closed = false;
  res.on('close', () => { closed = true; });
  for (;;) {
    while (sent < job.chunks.length) res.write(job.chunks[sent++]);
    if (job.done || closed) break;
    await new Promise((r) => job.waiters.push(r));
  }
  if (job.error && sent === 0) res.destroy(); else res.end();
}

/**
 * One Fish request that streams the voice as Ogg Opus at 48 kHz: the format Discord voice uses,
 * so it plays without any conversion. Returns a Node stream (or null if there is nothing to say).
 */
export async function fishOpusStream(text, voiceId = process.env.FISH_VOICE_ID, signal) {
  const clean = speakable(text);
  if (!clean || !voiceEnabled()) return null;
  const audio = await fishAudio({ text: clean, reference_id: voiceId, format: 'opus', opus_bitrate: 64000, sample_rate: 48000, latency: 'balanced', normalize: true },
    signal || new AbortController().signal);
  const { Readable } = await import('node:stream');
  return Readable.from((async function* () { for await (const c of audio) yield Buffer.from(c); })(), { objectMode: false });
}

// ---------- short spoken updates while an agent works ----------
// A few fixed phrases ("Opening the page."). Each is made once per voice and kept on disk,
// so after the first time they cost no Fish requests at all.
export const PROGRESS = {
  browser_open: 'Opening the page.', browser_click: 'Clicking on it.', browser_type: 'Typing it in.',
  browser_do: 'Doing a few steps.', browser_scroll: 'Scrolling down.', browser_back: 'Going back.',
  browser_switch_tab: 'Switching tabs.', browser_close_tab: 'Closing the tab.', browser_look_at_screen: 'Taking a look.',
  web_search: 'Searching the web.', read_webpage: 'Reading the page.', ask_agent: 'Asking the team.',
  read_file: 'Reading it now.', write_document: 'Writing the document.', video_text: 'Going through the video.', briefing: 'Looking at your day.',
};
let cacheDir = '';
const clipJobs = new Map(); // `${voiceId}:${key}` -> Promise<Buffer>
export function initVoiceCache(dir) { cacheDir = dir; }

/** The mp3 of one progress phrase in one voice (made once, then from disk). Rejects if Fish fails. */
export async function progressClip(voiceId, key, format = 'mp3') {
  if (!PROGRESS[key] || !/^[a-f0-9]{32}$/.test(voiceId || '') || !/^(mp3|opus)$/.test(format)) throw new Error('No such clip');
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const file = path.join(cacheDir, `${voiceId}-${key}.${format}`);
  const tag = `${voiceId}:${key}:${format}`;
  if (fs.existsSync(file)) return fs.readFileSync(file);
  if (!clipJobs.has(tag)) {
    clipJobs.set(tag, (async () => {
      const payload = format === 'mp3'
        ? { text: PROGRESS[key], reference_id: voiceId, format: 'mp3', mp3_bitrate: 128, latency: 'balanced', normalize: true }
        : { text: PROGRESS[key], reference_id: voiceId, format: 'opus', opus_bitrate: 64000, sample_rate: 48000, latency: 'balanced', normalize: true };
      const parts = [];
      for await (const c of await fishAudio(payload, AbortSignal.timeout(30000))) parts.push(Buffer.from(c));
      const buf = Buffer.concat(parts);
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(file, buf);
      return buf;
    })().finally(() => clipJobs.delete(tag)));
  }
  return clipJobs.get(tag);
}
