// Model router: free models from NVIDIA and OpenRouter, grouped by size.
//   big    - talking with Chris, planning, research, coordinating agents
//   small  - quick jobs, simple routines, "only tell me if" checks
//   vision - camera, photos, browser screenshots
// Each list is tried in order; a model that fails rests for 3 minutes. On OpenRouter only
// free models (names ending in ":free") are ever called, so nothing can cost money.
import { recordModel, openRouterUsedToday } from './usage.js';

const PROVIDERS = {
  nvidia: {
    base: () => (process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/$/, ''),
    key: () => process.env.NVIDIA_API_KEY,
    label: 'NVIDIA',
    extra: () => ({ chat_template_kwargs: { enable_thinking: false } }),
  },
  openrouter: {
    base: () => 'https://openrouter.ai/api/v1',
    key: () => process.env.OPENROUTER_API_KEY,
    label: 'OpenRouter',
    headers: { 'HTTP-Referer': 'http://localhost', 'X-Title': 'Assistant' },
    // Hidden "thinking" is switched off for speed, except on models that refuse to answer without it.
    extra: (model) => (/glm/i.test(model) ? { reasoning: { exclude: true } } : { reasoning: { enabled: false } }),
  },
};

const DEFAULT_TIERS = {
  // Ultra first; when NVIDIA can't run it, the Super 120B (the vision model, which also uses tools well), then Lightning.
  // The OpenRouter copies come after, for when NVIDIA itself is down.
  big: [
    'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
    'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia:nvidia/nemotron-3.5-lightning-30b-a3b',
    'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter:z-ai/glm-5.3:free',
    'openrouter:nvidia/nemotron-3.5-lightning:free',
    'nvidia:qwen/qwen4-35b-a3b',
  ],
  small: [
    'nvidia:nvidia/nemotron-3.5-lightning-30b-a3b',
    'openrouter:nvidia/nemotron-3.5-lightning:free',
    'nvidia:qwen/qwen4-35b-a3b',
    'nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    'nvidia:nvidia/nemotron-3-ultra-550b-a55b',
  ],
  // Gemma runs on different servers from NVIDIA's, so it is second: when NVIDIA's vision is down,
  // the OpenRouter copies of the Nemotron vision models usually are too.
  vision: [
    'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
    'openrouter:google/gemma-4-31b-it:free',
    'openrouter:nvidia/nemotron-3.5-super-vl:free',
    'openrouter:google/gemma-4-26b-a4b-it:free',
    'nvidia:nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  ],
};

const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const OR_DAILY = () => Number(process.env.OPENROUTER_DAILY_LIMIT || 1000);

/** The model lists, from .env (MODELS_BIG / MODELS_SMALL / MODELS_VISION) or the defaults. */
export function tiers() {
  const out = {};
  for (const t of Object.keys(DEFAULT_TIERS)) {
    const ids = list(process.env[`MODELS_${t.toUpperCase()}`]).length ? list(process.env[`MODELS_${t.toUpperCase()}`]) : DEFAULT_TIERS[t];
    out[t] = ids.filter((id) => usable(id));
  }
  return out;
}

function split(id) {
  const i = id.indexOf(':');
  return { provider: id.slice(0, i), model: id.slice(i + 1) };
}

/** A model can be used if its provider has a key, and (OpenRouter) it is a free model. */
function usable(id) {
  const { provider, model } = split(id);
  const p = PROVIDERS[provider];
  if (!p || !p.key()) return false;
  if (provider === 'openrouter' && !model.endsWith(':free')) {
    console.warn(`[models] ${id} skipped: only free OpenRouter models (":free") are allowed`);
    return false;
  }
  return true;
}

/** "nvidia:nvidia/nemotron-3-ultra-550b-a55b" -> "Nemotron Ultra 550B"; OpenRouter ones get "(OpenRouter)". */
export function shortName(id) {
  const { provider, model } = split(id);
  const name = model.split('/').pop().replace(/:free$/, '').replace(/^nemotron-[\d.]+-/, 'nemotron-').replace(/-it$/, '').replace(/-a\d+b(-reasoning)?$/, '')
    .split('-').map((w) => /^\d+b$/.test(w) ? w.toUpperCase() : /^vl$/.test(w) ? 'VL' : /^glm$/.test(w) ? 'GLM' : w[0].toUpperCase() + w.slice(1)).join(' ');
  return provider === 'openrouter' ? `${name} (OpenRouter)` : name;
}

/**
 * Sends one request. Two timers protect against a stuck model without cutting off long replies:
 *  - firstMs: the model must start answering within this time (then a backup model is tried);
 *  - idleMs: once it is answering, it may not go silent for longer than this.
 * There is no limit on how long a reply may take in total, as long as it keeps coming.
 * Returns { res, alive, stop, timedOut }: call alive() whenever data arrives, stop() when done.
 */
async function post(id, body, signal, firstMs = 0, idleMs = 0) {
  const { provider, model } = split(id);
  const p = PROVIDERS[provider];
  if (provider === 'openrouter') {
    if (!model.endsWith(':free')) throw new Error('Only free OpenRouter models are allowed.');
    if (openRouterUsedToday() >= OR_DAILY() - 10) throw new Error("OpenRouter's free allowance for today is used up");
  }
  const ctl = new AbortController();
  let why = '', timer = null;
  const kill = (reason) => { why = reason; ctl.abort(); };
  const arm = (ms, reason) => { clearTimeout(timer); timer = ms ? setTimeout(() => kill(reason), ms) : null; };
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const stop = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
  const timedOut = () => why === 'first' ? `${p.label} did not start answering within ${Math.round(firstMs / 1000)} s`
    : why === 'idle' ? `${p.label} went silent for ${Math.round(idleMs / 1000)} s in the middle of a reply` : null;
  arm(firstMs, 'first');
  let res;
  try {
    res = await fetch(`${p.base()}/chat/completions`, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${p.key()}`, 'Content-Type': 'application/json', ...(p.headers || {}) },
      // a page's text cut in the middle of an emoji leaves half a character, and every provider refuses the whole message
      body: JSON.stringify({ ...body, model, ...p.extra(model) }, (k, v) => (typeof v === 'string' ? v.toWellFormed() : v)),
    });
  } catch (e) {
    stop();
    if (signal?.aborted) throw e;
    throw new Error(timedOut() || `${p.label} unreachable: ${e.message}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    stop();
    throw new Error(`${p.label} ${res.status}: ${text.slice(0, 300)}`);
  }
  return { res, stop, timedOut, alive: () => arm(idleMs, 'idle') };
}

// ---------- backups ----------
const resting = new Map(); // model id -> time it may be tried again
const REST_MS = 3 * 60 * 1000;

/**
 * Tries the models in order. When one fails, the next takes over the same reply: it gets the same messages,
 * a note with Chris's request (so it knows what it is doing), and, when the first had already said part of
 * the reply, those words to carry on from.
 */
async function withBackups(models, attempt, { signal, onFallback, agentId }) {
  let late = false; // a model has already been too slow for this reply
  if (!models.length) throw new Error('No model is available (check the API keys in .env).');
  const now = Date.now();
  const ready = models.filter((m) => (resting.get(m) || 0) <= now);
  const order = ready.length ? [...ready, ...models.filter((m) => !ready.includes(m))] : models;
  let lastErr, said = '';
  const tried = [];
  for (const m of order) {
    try {
      const out = await attempt(m, tried.length ? { from: tried.at(-1), said } : null, !late && m !== order.at(-1));
      resting.delete(m);
      recordModel({ id: m, agentId, ok: true, tokens: out.tokens });
      if (m !== models[0]) onFallback?.(models[0], m, lastErr);
      return { ...out, text: said + out.text, model: m, failedAttempts: tried.length };
    } catch (e) {
      recordModel({ id: m, agentId, ok: false, tokens: e.tokens });
      if (signal?.aborted) { e.attempts = tried.length + 1; throw e; }
      if (e.said) said += e.said; // part of the reply is already on screen: the next model carries on from it
      lastErr = e; tried.push(m);
      if (/did not start answering/.test(e.message)) late = true;
      // 404: the provider has taken the model away for now, so don't knock again every few minutes
      resting.set(m, Date.now() + (/ 404: /.test(e.message) ? 30 * 60 * 1000 : REST_MS));
      console.warn(`[models] ${m} failed (${e.message.slice(0, 120)}); trying the next one`);
    }
  }
  lastErr.attempts = tried.length;
  throw lastErr;
}

// Strips any <think>…</think> block that slips through, even when split across chunks.
function thinkFilter() {
  let inThink = false, buf = '';
  return (chunk) => {
    buf += chunk;
    let out = '';
    for (;;) {
      if (inThink) {
        const end = buf.indexOf('</think>');
        if (end < 0) { buf = buf.slice(-8); return out; }
        buf = buf.slice(end + 8); inThink = false;
      } else {
        const start = buf.indexOf('<think>');
        if (start < 0) {
          const keep = buf.lastIndexOf('<');
          if (keep >= 0 && keep > buf.length - 7) { out += buf.slice(0, keep); buf = buf.slice(keep); }
          else { out += buf; buf = ''; }
          return out;
        }
        out += buf.slice(0, start); buf = buf.slice(start + 7); inThink = true;
      }
    }
  };
}

const FAKE_ERROR = /^\s*\[?\s*(error|exception)\b[^\n]{0,120}\]?\s*$/i;
const estimate = (s) => Math.ceil(String(s || '').length / 4);

/**
 * Streams a chat reply from the first working model of a tier (or an explicit list).
 * Resolves with { text, toolCalls, model, tokens }.
 */
export async function streamChat(messages, { tier = 'big', models, maxTokens = 700, signal, onDelta, tools, mustUseTool, onFallback, agentId, temperature }) {
  const ids = models?.length ? models : tiers()[tier] || tiers().big;
  return withBackups(ids, (m, handover, hurry) => streamOne(m, handover ? withHandover(messages, handover) : messages, { maxTokens, signal, onDelta, tools, mustUseTool, hurry, temperature }), { signal, onFallback, agentId });
}

/** The messages for a model taking over a reply from one that stopped: Chris's request, and what was already said. */
function withHandover(messages, { from, said }) {
  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p.type === 'text').map((p) => p.text).join(' ') : '');
  // Chris's request: his last message in this conversation (labels like "[On Discord…]" left out)
  const lastUser = [...messages].reverse().find((m) => m.role === 'user' && !/^\[(That was only|Nothing has happened|That is not true|The request limit|Chris, while you were working)/.test(text(m.content)));
  const request = text(lastUser?.content).replace(/^(\[[^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const done = messages.slice(messages.indexOf(lastUser) + 1).filter((m) => m.role === 'tool').length;
  const note = `[Handover: ${shortName(from)} was answering this and stopped, so you are taking over the same reply. ` +
    `Chris's request: "${request || '(see his last message above)'}". ` +
    (done ? `${done} tool step(s) for it are already done above; carry on from there, don't redo them. ` : '') +
    (said ? `Your reply so far (already shown to him): "${said.slice(-1500)}". Continue straight on from the last word, without repeating any of it.` : 'Answer it now.') + ']';
  return [...messages, { role: 'user', content: note }];
}

async function streamOne(id, messages, { maxTokens, signal, onDelta, tools, mustUseTool, hurry, temperature = 0.7 }) {
  const body = { messages, stream: true, max_tokens: maxTokens, temperature, stream_options: { include_usage: true } };
  if (tools?.length) { body.tools = tools; body.tool_choice = mustUseTool ? 'required' : 'auto'; }
  // 25 s to start answering (they normally take 1 to 4 s, so the first one tried gets 7 s before a backup steps in, unless
  // there is very much to read); after that, as long as it takes, unless it goes quiet for 60 s
  const { res, alive, stop, timedOut } = await post(id, body, signal, hurry && JSON.stringify(messages).length < 200000 ? 7000 : 25000, 60000);

  const filter = thinkFilter();
  const decoder = new TextDecoder();
  const calls = [];
  let pending = '', full = '', usage = null;
  const tokens = () => usage
    ? { prompt: usage.prompt_tokens || 0, completion: usage.completion_tokens || 0 }
    : { prompt: estimate(JSON.stringify(messages)), completion: estimate(full + JSON.stringify(calls)), estimated: true };
  const finish = () => ({ text: full, tokens: tokens(), toolCalls: calls.filter(Boolean).filter((c) => c.function.name) });
  try {
    for await (const bytes of res.body) {
      alive();
      pending += decoder.decode(bytes, { stream: true });
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return finish();
        let json;
        try { json = JSON.parse(data); } catch { continue; }
        if (json.usage) usage = json.usage;
        if (json.error) throw new Error(`Model error: ${json.error.message || JSON.stringify(json.error).slice(0, 200)}`);
        const delta = json.choices?.[0]?.delta || {};
        for (const tc of delta.tool_calls || []) {
          const i = tc.index ?? calls.length;
          calls[i] ||= { id: tc.id || `call_${i}_${Date.now()}`, type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) calls[i].id = tc.id;
          if (tc.function?.name) calls[i].function.name += tc.function.name;
          if (tc.function?.arguments) calls[i].function.arguments += tc.function.arguments;
        }
        const clean = filter(delta.content || '');
        if (clean) { full += clean; onDelta?.(clean); }
      }
    }
    const out = finish();
    if (!out.text && !out.toolCalls.length) throw new Error('The model sent an empty reply');
    // Small models sometimes write a made-up error ("[Error: Max turns (10) exceeded]") instead of
    // answering. When nobody has seen it yet (a helper's or routine's reply), try the next model.
    if (!onDelta && !out.toolCalls.length && FAKE_ERROR.test(out.text)) throw new Error(`The model wrote an error message instead of an answer: "${out.text.slice(0, 80)}"`);
    return out;
  } catch (e) {
    const late = timedOut();
    const err = late && !signal?.aborted ? new Error(late) : e;
    err.tokens = tokens();
    if (full && onDelta && !calls.length) err.said = full; // part of the reply is on screen: the next model continues it
    throw err;
  } finally { stop(); }
}

/** Asks a vision model what an image shows, focused on the user's words. Returns the description. */
export async function see(imageDataUrl, question, { signal, onFallback, agentId, onUsed, page = false } = {}) {
  try {
    const out = await withBackups(tiers().vision, (m) => seeOne(m, imageDataUrl, question, signal, page), { signal, onFallback, agentId });
    onUsed?.({ requests: 1 + out.failedAttempts, tokens: (out.tokens?.prompt || 0) + (out.tokens?.completion || 0), model: shortName(out.model) });
    return out.text;
  } catch (e) {
    onUsed?.({ requests: e.attempts || 1, tokens: 0, model: null });
    throw e;
  }
}

/** page: a scanned page has to be written out whole, so the question is the only instruction and there is room for it. */
async function seeOne(id, imageDataUrl, question, signal, page) {
  const prompt = page ? question :
    'You are the eyes of a voice assistant. Describe what this image shows, in plain sentences, ' +
    'concentrating on what helps answer the user. Read any visible text exactly. ' +
    'Be factual and specific; no guesses about identity. Use correct grammar and complete sentences. At most 120 words.\n\n' +
    `The user said: "${question || '(nothing, just look)'}"`;
  const { res, stop, timedOut } = await post(id, {
    max_tokens: page ? 3000 : 300, temperature: page ? 0 : 0.2,
    messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: imageDataUrl } },
    ] }],
  }, signal, page ? 60000 : 20000);
  let json;
  try { json = await res.json(); } catch (e) { throw signal?.aborted ? e : new Error(timedOut() || e.message); } finally { stop(); }
  const cut = page && json.choices?.[0]?.finish_reason === 'length' ? '\n[The rest of this page could not be read: it is too full.]' : '';
  const text = (json.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim() + cut;
  if (!text) throw new Error(`${shortName(id)} gave an empty description`);
  const u = json.usage;
  return { text, tokens: u ? { prompt: u.prompt_tokens || 0, completion: u.completion_tokens || 0 } : { prompt: 1000, completion: estimate(text), estimated: true } };
}
