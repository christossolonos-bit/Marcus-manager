// Usage meter: counts every model request (and its tokens), Fish voice requests and Tavily searches.
// Saved in data/usage.json, kept for 62 days. Days are local (Nicosia); OpenRouter's free
// allowance resets at midnight UTC, so it is counted on its own UTC day as well.
import fs from 'node:fs';
import path from 'node:path';

let FILE, TZ = 'Europe/Nicosia';
let db = { days: {}, orDay: '', orUsed: 0 };
let dirty = false;

export function initUsage(dataDir, timezone) {
  FILE = path.join(dataDir, 'usage.json');
  TZ = timezone || TZ;
  try { db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* first run */ }
  setInterval(flush, 10000).unref();
  process.on('exit', flush);
}

function flush() {
  if (!dirty || !FILE) return;
  const keep = Object.keys(db.days).sort().slice(-62);
  db.days = Object.fromEntries(keep.map((k) => [k, db.days[k]]));
  fs.writeFileSync(FILE, JSON.stringify(db));
  dirty = false;
}

export const today = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const utcDay = () => new Date().toISOString().slice(0, 10);
function day(k = today()) {
  return (db.days[k] ||= { models: {}, agents: {}, fish: 0, tavily: 0 });
}

/** One model request. tokens: { prompt, completion, estimated } */
export function recordModel({ id, agentId, ok, tokens }) {
  const d = day();
  const m = (d.models[id] ||= { requests: 0, failed: 0, prompt: 0, completion: 0, estimated: false });
  m.requests++;
  if (!ok) m.failed++;
  if (tokens) { m.prompt += tokens.prompt || 0; m.completion += tokens.completion || 0; if (tokens.estimated) m.estimated = true; }
  if (agentId) {
    const a = (d.agents[agentId] ||= { requests: 0, tokens: 0 });
    a.requests++; a.tokens += (tokens?.prompt || 0) + (tokens?.completion || 0);
  }
  if (id.startsWith('openrouter:')) {
    if (db.orDay !== utcDay()) { db.orDay = utcDay(); db.orUsed = 0; }
    db.orUsed++;
  }
  dirty = true;
}
export function recordFish() { day().fish++; dirty = true; }
export function recordTavily(n = 1) { day().tavily += n; dirty = true; }

/** OpenRouter free requests used today (UTC day), as counted here. */
export function openRouterUsedToday() { return db.orDay === utcDay() ? db.orUsed : 0; }

export function summary() {
  const k = today();
  const month = k.slice(0, 7);
  const sumMonth = { models: {}, fish: 0, tavily: 0 };
  for (const [key, d] of Object.entries(db.days)) {
    if (!key.startsWith(month)) continue;
    sumMonth.fish += d.fish; sumMonth.tavily += d.tavily;
    for (const [id, m] of Object.entries(d.models)) {
      const s = (sumMonth.models[id] ||= { requests: 0, failed: 0, prompt: 0, completion: 0 });
      s.requests += m.requests; s.failed += m.failed; s.prompt += m.prompt; s.completion += m.completion;
    }
  }
  return { today: day(k), month: sumMonth, openRouterUsed: openRouterUsedToday() };
}
