// Reminders: saved in data/reminders.json, checked every 15 s, delivered to open pages.
// A due reminder is spoken and shown; it repeats every 10 minutes, up to 3 times, until Chris answers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let FILE, TZ, deliver;
let list = [];
const REPEAT_MS = 10 * 60 * 1000;
const MAX_FIRES = 3;

export function initReminders(dataDir, timezone, deliverFn) {
  FILE = path.join(dataDir, 'reminders.json');
  TZ = timezone; deliver = deliverFn;
  try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = []; }
  setInterval(tick, 15000).unref();
}

function save() {
  // keep finished ones for a week, so "what did you remind me of" still works
  const weekAgo = Date.now() - 7 * 864e5;
  list = list.filter((r) => !r.done || new Date(r.due).getTime() > weekAgo);
  fs.writeFileSync(FILE, JSON.stringify(list, null, 1));
}

// ---------- time zone helpers ----------
function zoneOffsetMs(utcMs, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** "2026-12-15 18:00" (local time in TZ) -> Date */
export function parseLocal(text) {
  const m = String(text || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let utc = guess - zoneOffsetMs(guess, TZ);
  utc = guess - zoneOffsetMs(utc, TZ); // second pass handles daylight-saving edges
  return new Date(utc);
}

export function localLabel(date) {
  return new Date(date).toLocaleString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ---------- API ----------
export function addReminder({ agentId, text, at, inMinutes }) {
  text = String(text || '').trim().slice(0, 300);
  if (!text) throw new Error('A reminder needs something to remind about.');
  let due = null;
  if (inMinutes != null && Number(inMinutes) > 0) due = new Date(Date.now() + Number(inMinutes) * 60000);
  else if (at) due = parseLocal(at);
  if (!due || isNaN(due)) throw new Error('Give the time as "YYYY-MM-DD HH:MM" (local time) or as minutes from now.');
  if (due.getTime() < Date.now() - 60000) throw new Error(`That time (${localLabel(due)}) has already passed.`);
  const r = { id: crypto.randomBytes(4).toString('hex'), agentId, text, due: due.toISOString(), created: new Date().toISOString(), fires: 0, done: false };
  list.push(r); save();
  return r;
}

export function listReminders(agentId, { includeDone = false } = {}) {
  return list.filter((r) => (!agentId || r.agentId === agentId) && (includeDone || !r.done))
    .sort((a, b) => a.due.localeCompare(b.due));
}

export function findReminder(agentId, ref) {
  const open = listReminders(agentId);
  const q = String(ref || '').toLowerCase().trim();
  return open.find((r) => r.id === q) || open.find((r) => r.text.toLowerCase().includes(q)) || null;
}

export function cancelReminder(id) {
  const r = list.find((x) => x.id === id && !x.done);
  if (!r) return null;
  r.done = true; r.cancelled = true; save();
  return r;
}

export function moveReminder(id, { at, inMinutes }) {
  const r = list.find((x) => x.id === id && !x.done);
  if (!r) return null;
  const fresh = addReminder({ agentId: r.agentId, text: r.text, at, inMinutes });
  list = list.filter((x) => x.id !== fresh.id);
  Object.assign(r, { due: fresh.due, fires: 0, lastFired: undefined });
  save();
  return r;
}

/** Chris answered (clicked "Got it" or talked to that agent): stop repeating. */
export function acknowledge({ id, agentId } = {}) {
  let n = 0;
  for (const r of list) {
    if (!r.done && r.fires > 0 && (r.id === id || (!id && r.agentId === agentId))) { r.done = true; r.answered = new Date().toISOString(); n++; }
  }
  if (n) save();
  return n;
}

function tick() {
  const now = Date.now();
  let changed = false;
  for (const r of list) {
    if (r.done || new Date(r.due).getTime() > now) continue;
    if (r.fires > 0 && now - new Date(r.lastFired).getTime() < REPEAT_MS) continue;
    if (r.fires >= MAX_FIRES) { r.done = true; r.missed = true; changed = true; continue; }
    // only count a delivery when a page is open to hear it
    if (!deliver(r, { repeat: r.fires > 0, late: r.fires === 0 && now - new Date(r.due).getTime() > 5 * 60000 })) continue;
    r.fires++; r.lastFired = new Date().toISOString(); changed = true;
  }
  if (changed) save();
}
