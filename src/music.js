// Music for Discord voice calls: songs from YouTube (through yt-dlp, signed in with the YouTube account
// that is signed in to the agents' browser) and live internet radio (the free Radio Browser directory).
// Audio is never saved: ffmpeg reads the stream and hands raw sound to the call.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { exportCookies } from './tools/browser.js';

let cookieFile = '';
export function initMusic(dataDir) { cookieFile = path.join(dataDir, 'youtube-cookies.txt'); }

// Windows cuts a very long PATH short, so a program can be installed and still not be found by its name:
// then the usual install folders are searched, newest first.
const found = new Map();
function findProgram(name) {
  if (found.has(name) && fs.existsSync(found.get(name))) return found.get(name);
  const exe = process.platform === 'win32' ? `${name}.exe` : name, local = process.env.LOCALAPPDATA || '';
  const inside = (dir, match, sub) => { // <dir>/<each folder that matches>/<sub>
    try { return fs.readdirSync(dir).filter((d) => match.test(d)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((d) => path.join(dir, d, sub)); } catch { return []; }
  };
  const dirs = () => [
    ...String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean),
    ...(process.platform !== 'win32' ? [] : [
      ...inside(path.join(local, 'Microsoft/WinGet/Packages'), /ffmpeg|yt-dlp/i, '').flatMap((p) => [p, ...inside(p, /./, 'bin')]),
      path.join(local, 'Microsoft/WinGet/Links'),
      ...inside(path.join(local, 'Programs/Python'), /^Python3/i, 'Scripts'),
      'C:/ffmpeg/bin', path.join(process.env.ProgramFiles || 'C:/Program Files', 'ffmpeg/bin'), 'C:/ProgramData/chocolatey/bin',
    ]),
  ];
  const at = dirs().map((d) => path.join(d.replace(/"/g, ''), exe)).find((p) => fs.existsSync(p));
  if (at) found.set(name, at);
  return at || name;
}
const YTDLP = () => process.env.YT_DLP_PATH || findProgram('yt-dlp');
const FFMPEG = () => process.env.FFMPEG_PATH || findProgram('ffmpeg');

const UTF8 = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }; // titles with any character, also on Windows

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, env: UTF8 });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error(`${cmd} took too long`)); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed on this PC`) : e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error((err.split('\n').filter((l) => /ERROR/.test(l)).pop() || err.trim().split('\n').pop() || `${cmd} failed`).replace(/^ERROR:\s*/, '').slice(0, 200))); });
  });
}

/** yt-dlp settings: node runs YouTube's player code; the YouTube sign-in comes from the agents' browser. */
async function ytArgs(signedIn = true) {
  if (!signedIn) return ['--no-warnings', '--js-runtimes', `node:${process.execPath}`, '--no-playlist'];
  await exportCookies(['youtube.com', 'google.com'], cookieFile).catch(() => false); // fresh when the browser is open
  return ['--no-warnings', '--js-runtimes', `node:${process.execPath}`, '--no-playlist', ...(fs.existsSync(cookieFile) ? ['--cookies', cookieFile] : [])];
}

const clock = (s) => { s = Math.round(Number(s) || 0); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };

/** Everything yt-dlp knows about one video, captions included (nothing is downloaded). */
export async function videoInfo(url) { return JSON.parse(await run(YTDLP(), [...await ytArgs(), '--skip-download', '-J', url], 45000)); }

/** What yt-dlp is given for words or a YouTube link. */
export const songTarget = (q) => /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(String(q).trim()) ? String(q).trim() : `ytsearch1:${String(q).trim()}`;

/** The best YouTube match for words (or a YouTube link). */
export async function findSong(query) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Say which song to play.');
  const target = songTarget(q);
  const out = await run(YTDLP(), [...await ytArgs(), '--flat-playlist', '--print', '%(id)s\t%(title)s\t%(duration)s\t%(channel)s', target], 45000);
  const [id, title, duration, channel] = out.trim().split('\n')[0]?.split('\t') || [];
  if (!id) throw new Error(`Nothing on YouTube matched "${q}".`);
  return { kind: 'youtube', id, title, channel: channel && channel !== 'NA' ? channel : '', seconds: Number(duration) || 0, length: Number(duration) ? clock(duration) : '' };
}

/** A station name short enough to say ("IBIZA CHILLOUT LOUNGE - Ambient, Deep House, …" -> "IBIZA CHILLOUT LOUNGE"). */
function shortName(name) {
  let n = String(name || '').replace(/\s+/g, ' ').trim();
  if (n.length <= 60) return n;
  const cut = n.split(/\s+[-–|:]\s+|\s*[|(]\s*/)[0].trim();
  return cut.length >= 3 && cut.length <= 60 ? cut : `${n.slice(0, 57).replace(/\s+\S*$/, '')}…`;
}

/**
 * Radio stations for a name, a style, a language or a country ("BBC Radio 1", "jazz", "Greek", "italian 80s"),
 * most listened first, working ones only, no duplicates. Each: { title, url, country, tags, bitrate }.
 */
export async function searchStations(query, limit = 10) {
  const full = String(query || '').replace(/\b(play|put on|tune in to|listen to|find|search for|stations?)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const q = full.replace(/\b(radio|fm)\b/gi, ' ').replace(/\s+/g, ' ').trim() || full;
  if (!q) throw new Error('Say which station or style.');
  const get = async (pathAndQuery) => {
    const r = await fetch(`https://all.api.radio-browser.info/json/stations/${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}limit=${limit + 10}&hidebroken=true&order=clickcount&reverse=true`,
      { headers: { 'User-Agent': 'MarcusAssistant/1.0' }, signal: AbortSignal.timeout(12000) }).catch(() => null);
    return r?.ok ? r.json() : [];
  };
  const ask = (kind, value) => get(`${kind}/${encodeURIComponent(value)}`);
  // A name ("BBC Radio 1", "Kiss FM") and a style, language or country ("jazz", "Greek") are all looked up at once.
  // Stations whose name has the whole phrase come first (when it is a name of 2+ words); the rest by listeners.
  const [byFull, byShort, byTag, byLang, byCountry] = await Promise.all([
    ask('byname', full), q !== full ? ask('byname', q) : [], ask('bytag', q.toLowerCase()), ask('bylanguage', q.toLowerCase()), ask('bycountry', q),
  ]);
  // a style only counts when it is one of the station's first three ("jazz" is not a Christmas station that also plays jazz)
  const mainStyle = (x) => String(x.tags || '').toLowerCase().split(',').slice(0, 3).some((t) => t.trim().includes(q.toLowerCase()));
  byTag.splice(0, byTag.length, ...byTag.filter(mainStyle));
  const named = q.split(/\s+/).length >= 2 || /\bfm\b/i.test(full) ? [...byFull, ...byShort] : [];
  let list = [...named, ...[...byFull, ...byShort, ...byTag, ...byLang, ...byCountry].filter((x) => !named.includes(x)).sort((a, b) => (b.clickcount || 0) - (a.clickcount || 0))];
  if (!list.length) { // several styles at once ("italian 80s"): stations tagged with all of them, then with any one
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
    list = await get(`search?tagList=${encodeURIComponent(words.join(','))}`);
    for (const w of words) { if (list.length) break; list = await ask('bytag', w); }
  }
  const good = list.filter((x) => x.url_resolved && x.lastcheckok);
  const seen = new Set();
  return (good.length ? good : list.filter((x) => x.url_resolved))
    .filter((x) => { const k = x.name.trim().toLowerCase(); return !seen.has(k) && seen.add(k); })
    .slice(0, limit)
    .map((x) => ({ title: shortName(x.name), url: x.url_resolved, country: x.country || '', tags: String(x.tags || '').split(',').filter(Boolean).slice(0, 3).join(', '), bitrate: x.bitrate || 0 }));
}

/** The best station for words, with the next matches kept (tried in turn if one is silent, or for "another station"). */
export async function findStation(query) {
  const all = await searchStations(query, 8);
  if (!all.length) throw new Error(`No radio station matched "${query}".`);
  return { kind: 'radio', ...all[0], others: all.slice(1), asked: query };
}

/** Loudness (0..1) of raw 16-bit sound. */
function loudness(buf) {
  let sum = 0, n = 0;
  for (let i = 0; i + 1 < buf.length; i += 4) { const v = buf.readInt16LE(i) / 32768; sum += v * v; n++; }
  return n ? Math.sqrt(sum / n) : 0;
}

/**
 * Starts a radio station and listens to its first 2 seconds: a station that sends silence (off air at night)
 * or nothing at all is skipped for the next match. The track then names the station that really plays.
 */
async function openRadio(track) {
  const { PassThrough } = await import('node:stream');
  const tries = [{ title: track.title, url: track.url, country: track.country, tags: track.tags }, ...(track.others || [])];
  for (const [i, st] of tries.entries()) {
    const ff = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-i', st.url, '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    ff.on('error', () => {});
    const first = [];
    let got = 0;
    const ok = await new Promise((resolve) => {
      ff.once('error', () => done(false));
      const need = 48000 * 4 * 2; // 2 seconds
      const timer = setTimeout(() => done(false), 8000);
      const onData = (d) => { first.push(d); got += d.length; if (got >= need) done(loudness(Buffer.concat(first)) > 0.003); };
      function done(v) { clearTimeout(timer); ff.stdout.off('data', onData); ff.stdout.off('end', onEnd); resolve(v); }
      const onEnd = () => done(false);
      ff.stdout.on('data', onData); ff.stdout.once('end', onEnd);
    });
    if (!ok) { try { ff.kill(); } catch {} console.warn(`[music] radio "${st.title}" is silent or not answering; trying the next one`); continue; }
    ff.stdout.pause();
    Object.assign(track, st, { others: tries.slice(i + 1) }); // the ones after it, for "another station"
    const out = new PassThrough();
    out.write(Buffer.concat(first));
    ff.stdout.pipe(out);
    return { stream: out, stop: () => { try { ff.kill(); } catch {} } };
  }
  throw new Error(`None of the stations for "${track.title}" is sending sound right now (they may be off air). Try another station or style.`);
}

/**
 * Starts the sound of a track: raw 48 kHz stereo, which the call encodes. A song comes through yt-dlp (which
 * handles YouTube's rules and the sign-in) into ffmpeg; a radio station goes straight into ffmpeg.
 * Returns { stream, stop }. Nothing is saved.
 */
export async function openTrack(track) {
  if (track.kind === 'radio') return openRadio(track);
  return openSong(track);
}

/**
 * A song, given back only once its sound is really there. If nothing comes, it is tried once more without the
 * YouTube sign-in (an old sign-in can block it); after that it is an error, so nobody says it is playing.
 */
async function openSong(track) {
  let why = '';
  for (const signedIn of cookieFile && fs.existsSync(cookieFile) ? [true, false] : [true]) {
    const { stream, stop, reason } = await startSong(track, signedIn);
    const first = await new Promise((resolve) => {
      const done = (v) => { clearTimeout(timer); stream.off('data', onData); stream.off('end', onEnd); stream.off('error', onEnd); stream.off('close', onEnd); if (v) stream.pause(); resolve(v); };
      const onData = (d) => done(d), onEnd = () => done(null);
      const timer = setTimeout(onEnd, 30000);
      stream.on('data', onData); stream.once('end', onEnd); stream.once('error', onEnd); stream.once('close', onEnd); if (stream.destroyed) onEnd();
    });
    if (first) {
      const { PassThrough } = await import('node:stream');
      const out = new PassThrough();
      out.write(first); stream.pipe(out);
      return { stream: out, stop };
    }
    stop();
    why = reason() || why;
    console.warn(`[music] no sound came for "${track.query || track.title}"${signedIn ? ' (with the sign-in)' : ''}: ${why || 'no reason given'}`);
  }
  throw new Error(`The song did NOT start: no sound came from YouTube${why ? ` (${why})` : ''}. Tell people it isn't playing, and offer another version or song.`);
}

async function startSong(track, signedIn) {
  const procs = [];
  let last = '';
  const warn = (who) => (d) => { const t = String(d).trim(); if (t && !/^\[download\]|^\[youtube\]|^\[info\]|^\[hlsnative\]/.test(t)) { const line = t.replace(/\s+/g, ' ').slice(0, 160); if (who === 'yt-dlp' || !last) last = line; console.warn(`[music] ${who}:`, line); } };
  const ff = spawn(FFMPEG(), [
    '-hide_banner', '-loglevel', 'error',
    '-i', 'pipe:0',
    '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1',
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  procs.push(ff);
  ff.stderr.on('data', warn('ffmpeg'));
  ff.on('error', (e) => { last = e.code === 'ENOENT' ? 'ffmpeg was not found on this PC' : e.message; console.warn('[music]', last); ff.stdout.destroy(); }); // no use waiting for sound
  {
    const source = track.id ? `https://www.youtube.com/watch?v=${track.id}` : songTarget(track.query);
    const yt = spawn(YTDLP(), [...await ytArgs(signedIn), '-f', 'bestaudio/best', '--quiet', '-o', '-', source], { windowsHide: true, env: UTF8, stdio: ['ignore', 'pipe', 'pipe'] });
    procs.push(yt);
    yt.stderr.on('data', warn('yt-dlp'));
    yt.on('error', (e) => { last = e.code === 'ENOENT' ? 'yt-dlp is not installed on this PC' : e.message; console.warn('[music]', last); });
    yt.stdout.pipe(ff.stdin);
    ff.stdin.on('error', () => {}); // ffmpeg stopped first
    yt.stdout.on('error', () => {});
  }
  return { stream: ff.stdout, reason: () => last, stop: () => { for (const p of procs) { try { p.kill(); } catch {} } } };
}

export const describe = (t) => t.kind === 'radio'
  ? `the radio station "${t.title}"${t.country ? ` (${t.country}${t.tags ? `, ${t.tags}` : ''})` : ''}`
  : `"${t.title}"${t.channel ? ` by ${t.channel}` : ''}${t.length ? ` (${t.length})` : ''}`;
