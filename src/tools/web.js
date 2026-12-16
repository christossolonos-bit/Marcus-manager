// Web search and page reading through Tavily (with a plain fetch fallback for pages).
import { recordTavily } from '../usage.js';
const KEY = () => process.env.TAVILY_API_KEY;

async function tavily(endpoint, body, signal) {
  if (!KEY()) throw new Error('Web search is not set up (no TAVILY_API_KEY in .env).');
  recordTavily();
  const res = await fetch(`https://api.tavily.com/${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(45000)]),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Search service ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

/** Returns { results: [{ title, url, content }] } */
export async function webSearch(query, { news = false, signal } = {}) {
  const json = await tavily('search', {
    query: String(query).slice(0, 400), max_results: 6, search_depth: 'basic',
    topic: news ? 'news' : 'general', ...(news ? { days: 7 } : {}),
  }, signal);
  return {
    results: (json.results || []).map((r) => ({
      title: String(r.title || r.url).slice(0, 160), url: r.url,
      content: String(r.content || '').replace(/\s+/g, ' ').slice(0, 600),
      date: r.published_date || undefined,
    })),
  };
}

function pageText(html) {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

/** Returns { title, url, text } of a web page. */
export async function readPage(url, { signal } = {}) {
  let u;
  try { u = new URL(String(url).trim()); } catch { throw new Error(`"${url}" is not a web address.`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https pages can be read.');
  if (/^(localhost|127\.|10\.|192\.168\.|\[?::1)/i.test(u.hostname)) throw new Error('Local network pages cannot be read.');

  let title = '', text = '';
  if (KEY()) {
    try {
      const j = await tavily('extract', { urls: [u.href], extract_depth: 'basic', format: 'markdown' }, signal);
      text = String(j.results?.[0]?.raw_content || '').trim();
      title = String(j.results?.[0]?.title || '').trim();
    } catch { /* fall back to a plain fetch */ }
  }
  if (!text) {
    const r = await fetch(u, {
      redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AssistantReader/1.0)', Accept: 'text/html,text/plain' },
      signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(30000)]),
    });
    const html = (await r.text()).slice(0, 3_000_000);
    title = title || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    text = /<html|<body|<div|<p/i.test(html) ? pageText(html) : html.trim();
  }
  if (!text || text.length < 80) throw new Error(`${u.hostname} gave no readable text (it may need a login, block readers, or be mostly video).`);
  return { title: title || u.hostname, url: u.href, text };
}
