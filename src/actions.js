// The action log: every tool an agent uses is written down when it starts (what, by whom, for whom) and again when
// it ends (done, failed or not allowed, what came of it, how long it took), with Chris's answer if a card asked him.
// One JSON line each in data/actions.jsonl, kept on this PC. The agents can search it, so "did you do that?" has a
// true answer. The idea comes from OpenSteward's audit log (https://github.com/seed0001/jarvis-fast, MIT License).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let FILE = '';
const MAX_BYTES = 8 * 1024 * 1024; // beyond this, the older half is dropped
const open = new Map(); // id -> start line, for actions still running

export function initActions(dataDir) {
  FILE = path.join(dataDir, 'actions.jsonl');
}

function write(line) {
  if (!FILE) return;
  try {
    fs.appendFileSync(FILE, `${JSON.stringify(line)}\n`);
    if (fs.statSync(FILE).size > MAX_BYTES) {
      const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n');
      fs.writeFileSync(FILE, `${lines.slice(Math.floor(lines.length / 2)).join('\n')}\n`);
    }
  } catch (e) { console.warn('[actions]', e.message); }
}

// What the tool was asked to do, in a short line (long texts cut; nothing secret is ever passed to tools).
function what(tool, args) {
  const a = args || {};
  const pick = ['url', 'query', 'action', 'app', 'target', 'item', 'tab', 'what', 'agent', 'routine', 'title', 'name', 'path', 'file', 'to', 'subject', 'message', 'text', 'voice', 'part', 'kind', 'id']
    .filter((k) => a[k] != null && a[k] !== '').map((k) => `${k}: ${String(typeof a[k] === 'object' ? JSON.stringify(a[k]) : a[k]).replace(/\s+/g, ' ').slice(0, 140)}`);
  if (Array.isArray(a.steps)) pick.push(`steps: ${a.steps.length}`);
  return pick.join('; ').slice(0, 400) || '(no details)';
}

/** Writes the start of an action; returns its id. */
export function startAction({ agent, tool, args, who }) {
  const id = crypto.randomBytes(5).toString('hex');
  const line = { id, at: new Date().toISOString(), phase: 'start', agentId: agent.id, name: agent.name, tool, what: what(tool, args), who };
  open.set(id, line);
  write(line);
  return id;
}

/** Notes Chris's answer on a card for the running action ("allowed once", "denied", …). */
export function noteApproval(id, decision, summary) {
  const line = open.get(id);
  if (line) (line.approvals ||= []).push(`${decision}: ${summary}`.slice(0, 200));
}

/** Writes the end of an action: done, failed or not allowed, with a short result. */
export function endAction(id, { result, note, error }) {
  const start = open.get(id);
  open.delete(id);
  const text = String(error || result || '').replace(/\s+/g, ' ');
  const outcome = error || /^(Error|⚠️)/.test(text) ? 'failed'
    : /^NOT DONE|Chris (did not approve|isn't here to approve)|not allowed/i.test(text) ? 'not allowed' : 'done';
  write({ id, at: new Date().toISOString(), phase: 'end', outcome, ms: start ? Date.now() - Date.parse(start.at) : undefined,
    approvals: start?.approvals, note: note || undefined, result: text.slice(0, 300) });
}

/** The actions (start and end joined), newest first, within the last `hours`. */
function load(hours) {
  if (!FILE || !fs.existsSync(FILE)) return [];
  const since = Date.now() - hours * 3600000;
  const byId = new Map();
  for (const raw of fs.readFileSync(FILE, 'utf8').split('\n')) {
    if (!raw) continue;
    let l; try { l = JSON.parse(raw); } catch { continue; }
    if (l.phase === 'start') { if (Date.parse(l.at) >= since) byId.set(l.id, { ...l }); }
    else if (byId.has(l.id)) Object.assign(byId.get(l.id), { ended: l.at, outcome: l.outcome, ms: l.ms, approvals: l.approvals, note: l.note, result: l.result });
  }
  return [...byId.values()].reverse();
}

const when = (iso, tz) => new Date(iso).toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const status = (x) => x.outcome || (open.has(x.id) ? 'still running' : 'never finished (stopped or restarted)');
const lineOf = (x, tz) => `- ${when(x.at, tz)} · ${x.name} · ${x.tool} (${x.what}) · for ${x.who} · ${status(x)}${x.approvals?.length ? ` · card: ${x.approvals.join(', ')}` : ''}${x.note ? ` · ${x.note}` : ''}${x.result && x.outcome !== 'done' ? ` · ${x.result.slice(0, 160)}` : ''}`;

/** Searches the log: words (in the tool, what was asked, the result), an agent, the last N hours. */
export function searchActions({ query = '', agent = '', hours = 48, limit = 30, tz } = {}) {
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const who = String(agent).toLowerCase().trim();
  const all = load(Math.min(Math.max(Number(hours) || 48, 1), 24 * 60));
  const hits = all.filter((x) => (!who || x.name.toLowerCase() === who || x.agentId === who)
    && words.every((w) => `${x.tool} ${x.what} ${x.result || ''} ${x.note || ''} ${x.who}`.toLowerCase().includes(w)));
  const shown = hits.slice(0, Math.min(Number(limit) || 30, 80));
  return `[The action log: what the agents really did, newest first]\n${hits.length} action(s) in the last ${hours} hours${words.length ? ` matching "${query}"` : ''}${who ? ` by ${agent}` : ''}${hits.length > shown.length ? `; the newest ${shown.length}` : ''}:\n${shown.map((x) => lineOf(x, tz)).join('\n') || '(none)'}`;
}

/** An agent's own last few actions (for its prompt), or '' if none today. */
export function recentFor(agentId, tz, n = 6) {
  const mine = load(24).filter((x) => x.agentId === agentId).slice(0, n);
  return mine.length ? `Your last actions (from the action log; use action_log to search further back):\n${mine.map((x) => lineOf(x, tz)).join('\n')}` : '';
}
