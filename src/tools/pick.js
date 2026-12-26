// Finds the item on the browser page that Chris named: "click on the Iron Man trailer", "open the second video",
// "press subscribe". Only the item list is read (names and video titles), no picture. Returns { item, label } when one
// item clearly is the one; otherwise null, and the agent chooses from the list itself.
import { itemLabel } from './browser.js';

const ORDER = /\b(click|tap|press|choose|pick|select|open|play|watch|put on|go (?:to|on|into))\b\s+(?:on\s+)?(.+)/i;
const NOT_NOW = /\b(don'?t|do not|never|did you|have you|why|how (do|can|to)|when (i|you|we)|if (i|you|we)|without)\b/i;
const OTHER_APP = /\b(in|on) (discord|spotify|obs|whatsapp|steam|the app|my (pc|computer|desktop))\b/i;
const NTH = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5, sixth: 6, '6th': 6, last: -1 };
const FILLER = new Set('the a an that this one my your of on at in to for from by with about called titled named says saying which is it video videos link button tab result thumbnail title page site website please now me channel and marcus luna jarvis patrick joker'.split(' '));

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const parse = (line) => {
  const m = /^\[(\d+)\] ([^:]+): (.*)$/.exec(line);
  return m && { item: Number(m[1]), kind: m[2], label: itemLabel(line).replace(/^[^:]+:\s*/, '').replace(/ \(hint: [^)]*\)/, ''), above: /\(above\)$/.test(line) };
};

function byName(want, list) {
  const w = words(want).filter((x) => !FILLER.has(x));
  if (!w.length) return null;
  const scored = list.map((i) => {
    const have = words(i.label);
    const hit = w.filter((x) => have.some((h) => h === x || (x.length > 3 && (h.startsWith(x) || (h.length > 3 && x.startsWith(h)))))).length;
    return { ...i, score: hit / w.length, exact: have.join(' ') === w.join(' ') || have.join(' ') === words(want).join(' ') };
  }).filter((i) => i.score === 1 || (w.length >= 4 && i.score >= 0.75));
  if (!scored.length) return null;
  const exact = scored.filter((i) => i.exact);
  const top = exact.length ? exact : scored.filter((i) => i.score === Math.max(...scored.map((x) => x.score)));
  // the same thing listed twice is one thing; two different ones: the agent decides
  return new Set(top.map((i) => i.label)).size === 1 ? { ...top[0], words: w.length } : null;
}

export function pickItem(text, page) {
  const said = String(text || '').replace(/[\u2018\u2019]/g, "'").trim();
  const m = ORDER.exec(said);
  if (!m || NOT_NOW.test(said.slice(0, m.index)) || OTHER_APP.test(said)) return null;
  const clicks = /^(click|tap|press|choose|pick|select)$/i.test(m[1]);
  const items = page.items.map(parse).filter((i) => i && i.label && i.label !== '(no label)');
  const videos = items.filter((i) => i.kind === 'video');
  // up to where the next step starts: "click the first video and then pause it"
  const parts = [m[2], m[2].split(/,|\bthen\b|\band (?=then|click|press|play|pause|tell|scroll|read|go|see|look)/i)[0]].map((s) => s.replace(/[.?!\s]+$/, ''));
  for (const want of new Set(parts)) {
    const n = /\b(first|second|third|fourth|fifth|sixth|last|[1-6](?:st|nd|rd|th))\b\s+(\w+\s+)?(video|result|link|one)s?$/i.exec(want);
    if (n && !n[2]) {
      const results = items.filter((i) => i.kind === 'result'); // Google's own results
      const all = /link/i.test(n[3]) ? items.filter((i) => i.kind === 'link' || i.kind === 'result') : /video/i.test(n[3]) || !results.length ? videos : results;
      const list = all.filter((i) => !i.above).length ? all.filter((i) => !i.above) : all;
      const nth = NTH[n[1].toLowerCase()];
      const it = nth < 0 ? list.at(-1) : list[nth - 1];
      return it ? { item: it.item, label: it.label } : null;
    }
    const isVideo = /\bvideos?\b|\bthumbnail\b/i.test(want) || /^(play|watch|put on)$/i.test(m[1]);
    const found = isVideo && videos.length ? byName(want, videos) : byName(want, /\bbutton\b/i.test(want) ? items.filter((i) => i.kind === 'button') : items);
    // "open …" / "go to …" may be about something else than this page, so more of its name has to match
    if (found && (clicks || isVideo || found.words >= 2)) return { item: found.item, label: found.label };
  }
  return null;
}
