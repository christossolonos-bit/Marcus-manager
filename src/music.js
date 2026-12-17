// Music for Discord voice calls: songs from YouTube (through yt-dlp, signed in with the YouTube account
// that is signed in to the agents' browser) and live internet radio (the free Radio Browser directory).
// Audio is never saved: ffmpeg reads the stream and hands raw sound to the call.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { exportCookies } from './tools/browser.js';

let cookieFile = '';
export function initMusic(dataDir) { cookieFile = path.join(dataDir, 'youtube-cookies.txt'); }

const YTDLP = () => process.env.YT_DLP_PATH || 'yt-dlp';
const FFMPEG = () => process.env.FFMPEG_PATH || 'ffmpeg';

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
async function ytArgs() {
  await exportCookies(['youtube.com', 'google.com'], cookieFile).catch(() => false); // fresh when the browser is open
  return ['--no-warnings', '--js-runtimes', 'node', '--no-playlist', ...(fs.existsSync(cookieFile) ? ['--cookies', cookieFile] : [])];
}

const clock = (s) => { s = Math.round(Number(s) || 0); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };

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

/** A live radio station for a name or a style ("BBC Radio 1", "jazz", "Greek"). */
export async function findStation(query) {
  const full = String(query || '').replace(/\b(play|put on|tune in to|listen to)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const q = full.replace(/\b(radio|station|fm)\b/gi, ' ').replace(/\s+/g, ' ').trim() || full;
  if (!q) throw new Error('Say which station or style.');
  const ask = async (kind, value) => {
    const u = `https://all.api.radio-browser.info/json/stations/${kind}/${encodeURIComponent(value)}?limit=8&hidebroken=true&order=clickcount&reverse=true`;
    const r = await fetch(u, { headers: { 'User-Agent': 'MarcusAssistant/1.0' }, signal: AbortSignal.timeout(12000) });
    return r.ok ? r.json() : [];
  };
  // the full name first ("BBC Radio 1"), then without "radio" ("Kiss FM" -> "Kiss"), then as a style or a country
  let list = await ask('byname', full);
  if (!list.length && q !== full) list = await ask('byname', q);
  if (!list.length) list = await ask('bytag', q.toLowerCase());
  if (!list.length) list = await ask('bycountry', q);
  if (!list.length) { // several styles at once ("italian 80s"): stations tagged with all of them, then with any one
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
    const r = await fetch(`https://all.api.radio-browser.info/json/stations/search?tagList=${encodeURIComponent(words.join(','))}&limit=8&hidebroken=true&order=clickcount&reverse=true`, { headers: { 'User-Agent': 'MarcusAssistant/1.0' }, signal: AbortSignal.timeout(12000) }).catch(() => null);
    list = r?.ok ? await r.json() : [];
    for (const w of words) { if (list.length) break; list = await ask('bytag', w); }
  }
  const good = list.filter((x) => x.url_resolved && x.lastcheckok);
  const all = (good.length ? good : list.filter((x) => x.url_resolved)).slice(0, 5);
  if (!all.length) throw new Error(`No radio station matched "${q}".`);
  const view = (x) => ({ title: x.name.trim(), url: x.url_resolved, country: x.country || '', tags: String(x.tags || '').split(',').slice(0, 3).join(', ') });
  // the next best matches, tried in turn if a station is silent (off air) or doesn't answer
  return { kind: 'radio', ...view(all[0]), others: all.slice(1).map(view) };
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
  for (const st of [{ title: track.title, url: track.url, country: track.country, tags: track.tags }, ...(track.others || [])]) {
    const ff = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
      '-i', st.url, '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    ff.on('error', () => {});
    const first = [];
    let got = 0;
    const ok = await new Promise((resolve) => {
      const need = 48000 * 4 * 2; // 2 seconds
      const timer = setTimeout(() => done(false), 8000);
      const onData = (d) => { first.push(d); got += d.length; if (got >= need) done(loudness(Buffer.concat(first)) > 0.003); };
      function done(v) { clearTimeout(timer); ff.stdout.off('data', onData); ff.stdout.off('end', onEnd); resolve(v); }
      const onEnd = () => done(false);
      ff.stdout.on('data', onData); ff.stdout.once('end', onEnd);
    });
    if (!ok) { try { ff.kill(); } catch {} console.warn(`[music] radio "${st.title}" is silent or not answering; trying the next one`); continue; }
    ff.stdout.pause();
    Object.assign(track, st);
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
  const procs = [];
  const warn = (who) => (d) => { const t = String(d).trim(); if (t && !/^\[download\]|^\[youtube\]|^\[info\]|^\[hlsnative\]/.test(t)) console.warn(`[music] ${who}:`, t.slice(0, 160)); };
  const ff = spawn(FFMPEG(), [
    '-hide_banner', '-loglevel', 'error',
    ...(track.kind === 'radio' ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-i', track.url] : ['-i', 'pipe:0']),
    '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1',
  ], { windowsHide: true, stdio: [track.kind === 'radio' ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  procs.push(ff);
  ff.stderr.on('data', warn('ffmpeg'));
  ff.on('error', (e) => console.warn('[music]', e.code === 'ENOENT' ? 'ffmpeg is not installed on this PC' : e.message));
  if (track.kind !== 'radio') {
    const source = track.id ? `https://www.youtube.com/watch?v=${track.id}` : songTarget(track.query);
    const yt = spawn(YTDLP(), [...await ytArgs(), '-f', 'bestaudio/best', '--quiet', '-o', '-', source], { windowsHide: true, env: UTF8, stdio: ['ignore', 'pipe', 'pipe'] });
    procs.push(yt);
    yt.stderr.on('data', warn('yt-dlp'));
    yt.on('error', (e) => console.warn('[music]', e.code === 'ENOENT' ? 'yt-dlp is not installed on this PC' : e.message));
    yt.stdout.pipe(ff.stdin);
    ff.stdin.on('error', () => {}); // ffmpeg stopped first
    yt.stdout.on('error', () => {});
  }
  return { stream: ff.stdout, stop: () => { for (const p of procs) { try { p.kill(); } catch {} } } };
}

export const describe = (t) => t.kind === 'radio'
  ? `the radio station "${t.title}"${t.country ? ` (${t.country}${t.tags ? `, ${t.tags}` : ''})` : ''}`
  : `"${t.title}"${t.channel ? ` by ${t.channel}` : ''}${t.length ? ` (${t.length})` : ''}`;
