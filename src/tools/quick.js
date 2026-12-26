// Plain browser orders the server carries out itself, before the model answers: "search YouTube for lofi", "scroll down",
// "go back", "close the browser", "go to my YouTube channel". The page moves at once, and nothing is left to a model that
// might ask back or only say it did it. Anything less plain gives null, and the agent does it with its tools.
const Q = encodeURIComponent;
const SEARCH = {
  youtube: (q) => `https://www.youtube.com/results?search_query=${Q(q)}`,
  wikipedia: (q) => `https://en.wikipedia.org/w/index.php?search=${Q(q)}`,
  'google maps': (q) => `https://www.google.com/maps/search/${Q(q)}`,
  'google images': (q) => `https://www.google.com/search?udm=2&q=${Q(q)}`,
  google: (q) => `https://www.google.com/search?q=${Q(q)}`,
  amazon: (q) => `https://www.amazon.com/s?k=${Q(q)}`,
  ebay: (q) => `https://www.ebay.com/sch/i.html?_nkw=${Q(q)}`,
  reddit: (q) => `https://www.reddit.com/search/?q=${Q(q)}`,
  github: (q) => `https://github.com/search?q=${Q(q)}`,
  twitch: (q) => `https://www.twitch.tv/search?term=${Q(q)}`,
};
const SITE = `(?:the )?(${Object.keys(SEARCH).join('|').replace('youtube', 'you ?tube')})(?: (?:site|website|page))?`;
const LOOK = '(?:search(?: up)?|look(?: up)?|find|check)';
const CHANGED_MIND = /\b(no,? wait|wait,? no|never ?mind|actually,? no|forget (it|that)|scratch that)\b/i;
export const changedMind = (text) => CHANGED_MIND.test(text || '');

// "Hey Marcus, okay, can you please …": the order without what is in front of it
function order(text, me, others) {
  let s = String(text || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
  const front = /^(?:hey|hi|hello|ok|okay|yes|yeah|yep|alright|all right|right|so|well|and|then|now|please|just|(?:can|could|would|will) you|i (?:want|need) you to|i'd like you to|go ahead and|you(?:'re| are) (?:on|in) [\w ]{2,20}?(?:,| and|(?= search| look| find)))(?=[\s,.!]|$)[\s,.!]*/i;
  for (let i = 0; i < 10; i++) {
    const name = /^([\p{L}]+(?: [\p{L}]+)?)(?=[\s,.!])[\s,.!]*/u.exec(s);
    const said = name?.[1].toLowerCase(), first = said?.split(' ')[0];
    if (others.includes(said) || others.includes(first)) return ''; // said to somebody else
    const before = s;
    if (first === me) s = s.slice(first.length).replace(/^[\s,.!]+/, '');
    else s = s.replace(front, '').replace(/^\p{Lu}\p{Ll}+, (?=\p{Ll})/u, ''); // a name heard a little wrong: "Markus, scroll down"
    if (s === before) break;
  }
  return s.replace(/[\s,.!?]+$/, '').replace(new RegExp(`(?:[\\s,]+(?:please|for me|for us|now|thanks|thank you${me ? `|${me}` : ''}))+$`, 'i'), '');
}

/** Where the search ends and the next thing he wants begins: "lofi and play the first one". */
function query(raw) {
  const m = /^(.*?)(?:,|\s)\s*(?:and|then|and then)\s+(?:then )?(?:click|open|play|tell|read|show|pick|choose|find|summari[sz]e|give|put|scroll|see|watch|go|let|save|compare|write|send|make)\b/i.exec(raw);
  const q = (m ? m[1] : raw).replace(/^(?:for |up |me |us |some |a video (?:of|about) |videos? (?:of|about) )+/i, '').replace(/^["']|["',.]+$/g, '').trim();
  if (!q || q.split(' ').length > 12 || /^(it|that|this|these|those|them|him|her|my|your|something|anything|one|the (one|same|first|second|next))\b/i.test(q)) return null;
  return { q, then: m ? raw.slice(m[1].length).replace(/^[\s,]*(?:(?:and|then)\s+)+/i, '') : '' };
}

/**
 * page: { open, url } of the browser now; channel: his YouTube @handle; me / others: agent names.
 * Gives { tool, args, only, then } or null. only: that was the whole order, so there is nothing left to do but say so.
 * then: what he wants after the search ("play the first one").
 */
export function quickStep(text, { page = {}, channel = '', me = '', others = [] } = {}) {
  if (changedMind(text)) return null;
  const low = (n) => String(n || '').toLowerCase().trim();
  let s = order(text, low(me), others.map(low).filter(Boolean));
  if (!s || /^(don'?t|do not|never|did|have|why|how|when|if|what|who|where|is|are|was)\b/i.test(s)) return null;
  // one thing at the end that asks nothing: "close the browser and I'll talk to you later"
  const bare = s.replace(/(?:,|\.| and)+ (?:i'll|we'll|i will|thanks|thank you|talk|see you|good ?(?:night|bye)|bye|that's (?:it|all))\b.*$/i, '');
  const open = (url, only = false) => ({ tool: 'browser_open', args: { url }, only });

  if (page.open) {
    let m = /^(?:scroll|move|go)(?: the page| it)?(?: (?:a (?:bit|little)|further|more|some more))* (down|up)(?: the page)?(?: (?:a (?:bit|little)(?: (?:more|further))?|more|further|again|some more))?$/i.exec(bare);
    if (m) return { tool: 'browser_scroll', args: { direction: m[1].toLowerCase() }, only: true };
    m = /^(?:scroll|go)(?: back)?(?: all the way)?(?: up| down)? to the (?:very )?(top|bottom|end)(?: of (?:the|this) page)?$/i.exec(bare);
    if (m) return { tool: 'browser_scroll', args: { direction: /top/i.test(m[1]) ? 'top' : 'bottom' }, only: true };
    if (/^go back(?: (?:a|one) page| to the (?:previous|last) page)?$/i.test(bare)) return { tool: 'browser_back', args: {}, only: true };
    if (/^(?:close|shut|exit|quit)(?: down)? (?:(?:the|your|my|that) )?(?:(?:whole|entire) )?(?:browser|edge)(?: window)?$/i.test(bare)) return { tool: 'browser_close', args: {}, only: true };
    if (/^close (?:this|the|that|the current) tab$/i.test(bare)) return { tool: 'browser_close_tab', args: {}, only: true };
  }

  // "open the browser and …": the rest is the order
  const opened = /^(?:open|start|launch|use|get|bring up)(?: up)? (?:the|your|my|a) browser(?: window)?(?:,| and| to)+ (.+)$/i.exec(s);
  if (opened) s = opened[1].replace(/^(?:then|please) /i, '');

  if (channel) {
    const m = /^(?:open(?: up)?|go (?:back )?to|show me|show us|take me to|bring up|pull up|visit) my (?:you ?tube )?(channel|videos)(?: on you ?tube)?\b(.*)$/i.exec(s);
    if (m && !/\b(discord|tiktok|instagram|twitch|facebook)\b/i.test(m[2])) return open(`https://www.youtube.com/${channel}${/videos/i.test(m[1]) ? '/videos' : ''}`, false);
  }

  let site = '', raw = '';
  const is = (...forms) => forms.some(([re, si, qi]) => { const m = new RegExp(`^${re}$`, 'i').exec(s); if (m) { site = si ? m[si] : 'google'; raw = m[qi]; } return !!m; });
  is([`(?:open(?: up)?|go (?:back )?(?:to|on|onto)|visit|get on) ${SITE}(?:,| and| then)+ (?:then )?${LOOK} (?:for |up )?(.+)`, 1, 2],
    [`${LOOK}(?: on| in)? ${SITE} (?:for|about) (.+)`, 1, 2],
    // the site can be in the middle: "find lofi on YouTube and play the first one"
    [`(?:${LOOK}|show me|show us|pull up)(?: for| up)? (.+?) (?:on|in|at) ${SITE}`, 2, 1],
    ['google (?!maps|images|drive|docs|calendar|account|chrome)(?:for )?(.+)', 0, 1],
    ['(?:search|look|check)(?: on)? (?:the web|the internet|online|(?:in|on) (?:the|your) browser)(?: for)? (.+)', 0, 1],
    ['(?:find|get|show)(?: me| us)? (?:a |an |some |any )?(?:good |nice )?(?:web ?sites?|web ?pages?) (?:with|about|for|on) (.+)', 0, 1]);
  let then = '';
  if (!raw) {
    let m = new RegExp(`^(?:${LOOK}|show me)(?: for| up)? (.+?) on ${SITE}(?:,| and| then)+ (?:then )?(.+)$`, 'i').exec(s);
    if (m) then = m[3]; else { m = /^(?:play|watch|put on) (.+?) on (you ?tube)$/i.exec(s); if (m) then = 'play the first video'; }
    if (m) { raw = m[1]; site = m[2]; }
  }
  // "search for lofi" with the browser up: on the site that is open, if it is one of these; otherwise on Google
  if (!raw && (page.open || opened)) {
    const m = /^search (?:for |up )?(.+)$/i.exec(s);
    if (m && !/\b(on|in|at) (?:my|the|your|this|that|his|her)\b|\b(files?|folders?|e-?mails?|inbox|memory|discord|spotify|calendar)\b|\.[a-z]{2,}\b/i.test(m[1])) {
      let host = ''; try { host = new URL(page.url).hostname; } catch { /* no page */ }
      site = !opened && Object.keys(SEARCH).find((k) => !k.includes(' ') && new RegExp(`(^|\\.)${k}\\.`).test(host)) || 'google'; raw = m[1];
    }
  }
  const got = raw && query(raw);
  if (!got || /\b(on|in|at) (?:discord|spotify|my (?:pc|computer|e-?mail|inbox))\b/i.test(got.q)) return null;
  then ||= got.then;
  return { ...open(SEARCH[site.toLowerCase().replace('you tube', 'youtube')](got.q), !then), then };
}
