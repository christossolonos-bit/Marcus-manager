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
  const s = list.find((x) => x.url_resolved && x.lastcheckok) || list[0];
  if (!s) throw new Error(`No radio station matched "${q}".`);
  return { kind: 'radio', title: s.name.trim(), url: s.url_resolved, country: s.country || '', tags: String(s.tags || '').split(',').slice(0, 3).join(', ') };
}

/**
 * Starts the sound of a track: raw 48 kHz stereo, which the call encodes. A song comes through yt-dlp (which
 * handles YouTube's rules and the sign-in) into ffmpeg; a radio station goes straight into ffmpeg.
 * Returns { stream, stop }. Nothing is saved.
 */
export async function openTrack(track) {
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
