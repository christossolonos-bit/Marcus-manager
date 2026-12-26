// What a video says, from its captions, with the times. Works for YouTube and other sites yt-dlp knows; nothing is
// downloaded except the caption text.
import { videoInfo } from '../music.js';

const clock = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };
const PART = 40_000;
const seen = new Map(); // the last few, so a question about the same video doesn't fetch it again

/** The best captions: written by a person in the video's own language, then English, then the automatic ones. */
function pickTrack(j) {
  const hand = j.subtitles || {}, auto = j.automatic_captions || {}, lang = String(j.language || '').split('-')[0], keys = (o) => Object.keys(o).filter((k) => k !== 'live_chat' && o[k]?.some((t) => t.ext === 'json3' || t.ext === 'vtt'));
  const like = (o, l) => l && keys(o).find((k) => k === l || k.startsWith(`${l}-`)), orig = keys(auto).find((k) => k.endsWith('-orig'));
  const [from, key, made] = [[hand, like(hand, lang)], [hand, !lang && like(hand, 'en')], [auto, orig, 1], [auto, like(auto, lang), 1], [hand, like(hand, 'en')], [hand, keys(hand)[0]], [auto, like(auto, 'en'), 1]].find((x) => x[1]) || [];
  if (!key) return null; const t = from[key].find((x) => x.ext === 'json3') || from[key].find((x) => x.ext === 'vtt'); return { url: t.url, ext: t.ext, lang: key.replace(/-orig$/, ''), auto: !!made };
}
function cues(text, ext) {
  if (ext === 'json3') return (JSON.parse(text).events || []).filter((e) => e.segs).map((e) => ({ at: (e.tStartMs || 0) / 1000, t: e.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim() })).filter((c) => c.t);
  const out = []; for (const b of text.split(/\n\s*\n/)) { const m = /(?:(\d+):)?(\d\d):(\d\d)[.,]\d+\s*-->/.exec(b); if (!m) continue; const t = b.slice(b.indexOf('\n', m.index) + 1).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); if (t && t !== out.at(-1)?.t) out.push({ at: (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3], t }); } return out;
}
/** Lines of about half a minute, each with its time. */
function lines(list) { const out = []; for (const c of list) { const l = out.at(-1); if (!l || c.at - l.at >= 30) out.push({ at: c.at, t: c.t }); else l.t += ` ${c.t}`; } return out.map((l) => `[${clock(l.at)}] ${l.t}`); }

/** { title, channel, url, length, text, part, parts, about } */
export async function videoText(address, part = 1) {
  let u; try { u = new URL(/^https?:/i.test(address) ? address : `https://${address}`); } catch { throw new Error('Give the address of the video.'); }
  if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(u.hostname) || !u.hostname.includes('.')) throw new Error('That address is not a video on the web.');
  const id = /(?:^|\.)youtu\.be$/i.test(u.hostname) ? u.pathname.slice(1).split('/')[0] : /(?:^|\.)youtube\.com$/i.test(u.hostname) ? u.searchParams.get('v') || /^\/(?:shorts|live|embed)\/([\w-]+)/.exec(u.pathname)?.[1] : '';
  if (/(?:^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname) && !/^[\w-]{6,20}$/.test(id || '')) throw new Error('That is a YouTube page, but not a video. Open the video, or give its address.');
  const url = id ? `https://www.youtube.com/watch?v=${id}` : u.href;
  let v = seen.get(url);
  if (!v) {
    const j = await videoInfo(url), track = pickTrack(j);
    v = { title: j.title || url, channel: j.channel || j.uploader || '', url, yt: !!id, length: j.duration ? clock(j.duration) : j.is_live ? 'live now' : '', chapters: (j.chapters || []).map((c) => `[${clock(c.start_time)}] ${c.title}`), info: String(j.description || '').slice(0, 1500), about: '', text: '' };
    if (track) {
      const r = await fetch(track.url, { signal: AbortSignal.timeout(20000) }).catch(() => null); if (!r?.ok) throw new Error(r?.status === 429 ? 'YouTube is limiting caption requests right now. Try again in a while.' : 'The captions could not be fetched right now.');
      v.text = lines(cues(await r.text(), track.ext)).join('\n'); v.about = `${track.auto ? 'automatic captions, so names and rare words can be wrong' : 'captions written by a person'}, language ${track.lang}`;
    }
    seen.set(url, v); if (seen.size > 6) seen.delete(seen.keys().next().value);
  }
  const cuts = [0]; while (v.text.length - cuts.at(-1) > PART) cuts.push(v.text.lastIndexOf('\n', cuts.at(-1) + PART) + 1 || cuts.at(-1) + PART); const n = Math.max(1, Math.min(cuts.length, Number(part) || 1));
  return { ...v, text: v.text.slice(cuts[n - 1], cuts[n]), part: n, parts: cuts.length };
}
