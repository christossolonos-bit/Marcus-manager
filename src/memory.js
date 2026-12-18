// Better memory for the agents:
//  - Search by meaning: Chris's past conversations with an agent (including archived chats) and its saved memories
//    are turned into meaning vectors with bge-m3 on this PC (Ollama), so "what did we decide about the server?"
//    finds the talk even if it used other words. Without Ollama, the same search matches words.
//  - Fading: a saved fact that keeps being used stays; one that isn't fades (half-life 30 days) and is no longer put
//    in every prompt (it can still be found). Things Chris said in his own words, and preferences, never fade.
// Public (Discord) chats are never searched for Chris's chats, and the other way round.
// The idea comes from OpenSteward's memory (https://github.com/seed0001/jarvis-fast, MIT License).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const OLLAMA = () => (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = () => process.env.MEMORY_MODEL || 'bge-m3';
const HALF_LIFE_DAYS = 30;
let DIR = '', ARCHIVE = '', TZ = 'Europe/Nicosia';
const caches = new Map(); // agentId -> { file, vectors: { hash: base64 }, dirty }
let ollamaState = null; // null: not tried, true: working, false: not available (retry later)
let ollamaCheckedAt = 0;

export function initMemory(dataDir, timezone) {
  DIR = path.join(dataDir, 'embeddings');
  ARCHIVE = path.join(dataDir, 'agents', 'archive');
  if (timezone) TZ = timezone;
}

// ---------- the meaning model (bge-m3 on Ollama) ----------
function ollamaExe() {
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe');
  return fs.existsSync(local) ? local : 'ollama';
}
async function ping() {
  try { const r = await fetch(`${OLLAMA()}/api/tags`, { signal: AbortSignal.timeout(1500) }); return r.ok ? r.json() : null; } catch { return null; }
}
/** Makes sure Ollama answers (starting it, hidden, if it is installed but not running). True when meaning search works. */
async function ready() {
  if (process.env.MEMORY_SEARCH === 'words') return false;
  if (ollamaState === false && Date.now() - ollamaCheckedAt < 10 * 60000) return false;
  if (ollamaState === true) return true;
  ollamaCheckedAt = Date.now();
  let tags = await ping();
  if (!tags) {
    try {
      const child = spawn(ollamaExe(), ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      for (let i = 0; i < 20 && !tags; i++) { await new Promise((r) => setTimeout(r, 500)); tags = await ping(); }
    } catch { /* not installed */ }
  }
  const has = tags?.models?.some((m) => String(m.name).split(':')[0] === MODEL());
  ollamaState = !!has;
  if (tags && !has) console.warn(`[memory] Ollama is running but has no "${MODEL()}" model, so memory search matches words.`);
  if (!tags) console.warn('[memory] Ollama is not available, so memory search matches words.');
  return ollamaState;
}

/** Meaning vectors for texts (Float32Array each), or null when the model isn't available. */
async function embed(texts) {
  if (!texts.length) return [];
  if (!await ready()) return null;
  try {
    const out = [];
    for (let i = 0; i < texts.length; i += 32) {
      const r = await fetch(`${OLLAMA()}/api/embed`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL(), input: texts.slice(i, i + 32), keep_alive: '30m' }), signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`Ollama ${r.status}`);
      const j = await r.json();
      for (const v of j.embeddings || []) out.push(Float32Array.from(v));
    }
    return out.length === texts.length ? out : null;
  } catch (e) {
    console.warn('[memory] meaning search failed, using words:', e.message);
    ollamaState = false; ollamaCheckedAt = Date.now();
    return null;
  }
}

function cacheOf(agentId) {
  if (!caches.has(agentId)) {
    const file = path.join(DIR, `${agentId}.json`);
    let vectors = {};
    try { vectors = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
    caches.set(agentId, { file, vectors, dirty: false });
  }
  return caches.get(agentId);
}
const hash = (t) => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);
const toB64 = (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
const fromB64 = (s) => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / (Math.sqrt(na * nb) || 1);
}

/** Vectors for these texts, from the cache or made now (and cached). Null if meaning search isn't available. */
async function vectorsFor(agentId, texts) {
  const c = cacheOf(agentId);
  const keys = texts.map(hash);
  const missing = [...new Set(keys.filter((k) => !c.vectors[k]))];
  if (missing.length) {
    const byKey = new Map(keys.map((k, i) => [k, texts[i]]));
    const made = await embed(missing.map((k) => byKey.get(k)));
    if (!made) return null;
    missing.forEach((k, i) => { c.vectors[k] = toB64(made[i]); });
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(c.file, JSON.stringify(c.vectors));
  }
  return keys.map((k) => fromB64(c.vectors[k]));
}

// ---------- matching by words (when meaning search isn't there) ----------
const STOP = new Set('the a an and or but of to in on at for with is are was were be been it this that these those i you he she we they me my your his her our their do did does what which who when where how about from as by not no yes so if can could would should will just like get got have has had im its'.split(' '));
const words = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
function wordScore(query, text) {
  const q = [...new Set(words(query))];
  if (!q.length) return 0;
  const t = new Set(words(text));
  const hit = q.filter((w) => t.has(w) || [...t].some((x) => x.length >= 5 && w.length >= 5 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))).length;
  return hit / q.length;
}

/** Scores items ({ text }) against a query: by meaning when possible, else by words. Returns [{ item, score }], best first. */
export async function rank(agentId, query, items, { useMeaning = true } = {}) {
  if (!items.length || !String(query).trim()) return { how: 'words', ranked: [] };
  const vecs = useMeaning ? await vectorsFor(agentId, [String(query).slice(0, 2000), ...items.map((x) => x.text.slice(0, 2000))]) : null;
  if (vecs) {
    const [q, ...rest] = vecs;
    return { how: 'meaning', ranked: items.map((item, i) => ({ item, score: cosine(q, rest[i]) })).sort((a, b) => b.score - a.score) };
  }
  return { how: 'words', ranked: items.map((item) => ({ item, score: wordScore(query, item.text) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score) };
}

// ---------- fading ----------
/** How strongly a saved memory is still held (1 = fresh; own words and preferences never fade). */
export function strength(m, now = Date.now()) {
  if (m.own || m.kind === 'preference') return 1;
  const days = (now - Date.parse(m.lastUsed || m.at)) / 86400000;
  return Math.min(1, 0.5 ** (days / HALF_LIFE_DAYS) * (1 + 0.25 * Math.log1p(m.used || 0)));
}
export const FADED = 0.2; // below this a memory isn't put in every prompt (about 70 days unused)

// ---------- past conversations ----------
const day = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const clean = (t) => String(t || '').replace(/^(\[[^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim();

/** Chris's past exchanges with an agent (this chat and archived ones), as searchable pieces. Public chats are left out. */
function exchanges(agent, { skipLast = 0 } = {}) {
  const out = [];
  const add = (turns, archived) => {
    for (const t of turns) {
      if (t.publicChannel || t.hidden || !t.reply) continue;
      const user = clean(t.user);
      const head = t.kind === 'routine' ? `(routine "${t.title}")` : t.kind === 'reminder' ? '(a reminder you gave)' : !user || t.kind === 'speakup' ? `(${agent.name} spoke up on its own)` : `Chris: ${user.slice(0, 700)}`;
      out.push({ at: t.at, archived, text: `${head}\n${agent.name}: ${clean(t.reply).slice(0, 900)}` });
    }
  };
  try {
    for (const f of fs.readdirSync(ARCHIVE).filter((x) => x.startsWith(`${agent.id}-chat-`) && x.endsWith('.json'))) {
      try { add(JSON.parse(fs.readFileSync(path.join(ARCHIVE, f), 'utf8')), true); } catch { /* skip */ }
    }
  } catch { /* no archive */ }
  const mine = agent.turns.filter((t) => !t.publicChannel); // the chat history sent with each message counts these
  add(skipLast ? mine.slice(0, -skipLast) : mine, false);
  return out;
}

/** The recall tool: the past exchanges and saved memories that best match, with dates. */
export async function recall(agent, query, { days } = {}) {
  const since = days ? Date.now() - Number(days) * 86400000 : 0;
  const past = exchanges(agent).filter((x) => Date.parse(x.at) >= since);
  const mem = (agent.memory || []).map((m) => ({ at: m.at, text: `(saved memory, ${m.kind}) ${m.text}`, memory: m }));
  const { how, ranked } = await rank(agent.id, query, [...past, ...mem]);
  const good = ranked.filter((x) => (how === 'meaning' ? x.score >= 0.45 : x.score >= 0.3)).slice(0, 6);
  if (!good.length) return { text: `Nothing in your past conversations or memory matches "${query}"${days ? ` in the last ${days} days` : ''} (searched ${past.length} exchanges by ${how}).`, how };
  for (const g of good) if (g.item.memory) touch(g.item.memory);
  return {
    how,
    text: `[Your past conversations with Chris and your memory, best matches first (searched by ${how}). This is what was said then; things may have changed since.]\n` +
      good.map((g) => `--- ${day(g.item.at)}${g.item.archived ? ' (an older chat)' : ''}:\n${g.item.text}`).join('\n'),
  };
}

// Words that point back to an earlier conversation.
const BACK = /\b(remind me|remember|what did (we|i|you)|what was|did (we|i|you)|you said|i said|we said|we talked|we discussed|we decided|last (time|week|month|night)|earlier|before|the other day|yesterday|again|back then|that (thing|idea|plan|fact|video|site))\b/i;

/** A memory was used (matched what Chris said, or was recalled): it is held more strongly. */
function touch(m) { m.used = (m.used || 0) + 1; m.lastUsed = new Date().toISOString(); }

/**
 * Picks the saved memories for a prompt: all rules (elsewhere), memories in Chris's own words and preferences, the ones
 * that match the current message, then the strongest of the rest. Faded ones are left out (but still searchable).
 * Also returns up to 2 older exchanges (beyond the chat history sent) that closely match, by meaning only.
 */
export async function pickForPrompt(agent, userText, historyTurns) {
  const mem = agent.memory || [];
  const now = Date.now();
  let relevant = new Set();
  let related = [];
  try {
    if (mem.length > 12 && userText) {
      const { how, ranked } = await rank(agent.id, userText, mem.map((m) => ({ text: m.text, m })));
      for (const x of ranked.filter((r) => (how === 'meaning' ? r.score >= 0.5 : r.score >= 0.5)).slice(0, 10)) relevant.add(x.item.m);
    }
    // older talk that is clearly about the same thing (only when the meaning model is there; words alone guess too much)
    const older = exchanges(agent, { skipLast: historyTurns });
    // only when Chris points back in time: on its own, small talk ("how are you") matches old small talk just as well
    if (older.length && userText && BACK.test(userText) && clean(userText).split(' ').length >= 3) {
      const { how, ranked } = await rank(agent.id, userText, older);
      if (how === 'meaning') related = ranked.filter((r) => r.score >= 0.55).slice(0, 2).map((r) => r.item);
    }
  } catch (e) { console.warn('[memory]', e.message); }
  for (const m of relevant) touch(m);
  const keep = mem.filter((m) => relevant.has(m) || m.own || m.kind === 'preference' || strength(m, now) >= FADED);
  const rest = keep.filter((m) => !relevant.has(m)).sort((a, b) => strength(b, now) - strength(a, now));
  const chosen = [...relevant, ...rest].slice(0, 50).sort((a, b) => a.at.localeCompare(b.at));
  return { memories: chosen, faded: mem.length - keep.length, related, touched: relevant.size > 0 };
}

/** Makes meaning vectors for an agent's past talk in the background, so the first search is quick. */
export async function warmUp(agent) {
  try {
    const items = exchanges(agent).map((x) => x.text.slice(0, 2000));
    if (items.length) await vectorsFor(agent.id, items);
  } catch { /* later */ }
}
export const meaningAvailable = () => ready();
