// Routines: jobs an agent does by itself on a schedule ("every weekday at 7:30, tell me the weather").
// Saved in data/routines.json, checked every 20 s, run one at a time by the server's runner.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseLocal, localLabel } from './reminders.js';

let FILE, TZ, runner;
let list = [];
let busy = false;
const MIN_EVERY = 15; // minutes: protects the free NVIDIA, Tavily and Fish allowances
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function initRoutines(dataDir, timezone, runFn) {
  FILE = path.join(dataDir, 'routines.json');
  TZ = timezone; runner = runFn;
  try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = []; }
  for (const r of list) r.running = false;
  setInterval(tick, 20000).unref();
  setTimeout(tick, 5000).unref();
}

function save() { fs.writeFileSync(FILE, JSON.stringify(list, null, 1)); }

// ---------- local dates ----------
function localParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour, mm: +p.minute };
}
const localDay = (date) => { const p = localParts(date); return `${p.y}-${p.m}-${p.d}`; };
const pad = (n) => String(n).padStart(2, '0');

function cleanTime(t) {
  const m = String(t || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('Give the time as "HH:MM", 24-hour clock, e.g. "07:30".');
  return `${pad(m[1])}:${m[2]}`;
}

/** Checks and tidies a schedule given by the model. */
export function cleanSchedule(s = {}) {
  const repeat = String(s.repeat || '').toLowerCase();
  switch (repeat) {
    case 'daily': case 'weekdays': return { repeat, time: cleanTime(s.time) };
    case 'weekly': {
      const days = [].concat(s.days || []).map((x) => DAYS.findIndex((d) => d.startsWith(String(x).toLowerCase().slice(0, 3)))).filter((i) => i >= 0);
      if (!days.length) throw new Error('A weekly routine needs its days, e.g. ["friday"].');
      return { repeat, time: cleanTime(s.time), days: [...new Set(days)].sort() };
    }
    case 'monthly': {
      const day = Math.round(Number(s.day_of_month));
      if (!(day >= 1 && day <= 28)) throw new Error('A monthly routine needs day_of_month between 1 and 28.');
      return { repeat, time: cleanTime(s.time), day };
    }
    case 'every': {
      const minutes = Math.round(Number(s.every_minutes));
      if (!(minutes >= MIN_EVERY)) throw new Error(`Routines can run at most every ${MIN_EVERY} minutes.`);
      return { repeat, minutes };
    }
    case 'once': {
      const at = parseLocal(s.at);
      if (!at) throw new Error('A one-off routine needs "at" as "YYYY-MM-DD HH:MM".');
      if (at.getTime() < Date.now() - 60000) throw new Error('That time has already passed.');
      return { repeat, at: at.toISOString() };
    }
    default: throw new Error('repeat must be one of: daily, weekdays, weekly, monthly, every, once.');
  }
}

export function scheduleLabel(s) {
  const hm = s.time;
  switch (s.repeat) {
    case 'daily': return `every day at ${hm}`;
    case 'weekdays': return `every weekday at ${hm}`;
    case 'weekly': return `every ${s.days.map((i) => DAYS[i][0].toUpperCase() + DAYS[i].slice(1)).join(', ')} at ${hm}`;
    case 'monthly': return `on day ${s.day} of every month at ${hm}`;
    case 'every': return s.minutes % 60 === 0 ? `every ${s.minutes / 60 === 1 ? 'hour' : `${s.minutes / 60} hours`}` : `every ${s.minutes} minutes`;
    case 'once': return `once, ${localLabel(s.at)}`;
    default: return '?';
  }
}

/** The next time the schedule fires after `after` (a Date), or null. */
function nextRun(s, after, lastRun) {
  if (s.repeat === 'once') return new Date(s.at) > after || !lastRun ? new Date(s.at) : null;
  if (s.repeat === 'every') return new Date(Math.max(after.getTime(), (lastRun ? new Date(lastRun).getTime() : after.getTime())) + s.minutes * 60000);
  const today = localParts(after);
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const [y, m, d, wd] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), day.getUTCDay()];
    if (s.repeat === 'weekdays' && (wd === 0 || wd === 6)) continue;
    if (s.repeat === 'weekly' && !s.days.includes(wd)) continue;
    if (s.repeat === 'monthly' && d !== s.day) continue;
    const when = parseLocal(`${y}-${pad(m)}-${pad(d)} ${s.time}`);
    if (when > after) return when;
  }
  return null;
}

// ---------- API ----------
export function addRoutine({ agentId, title, task, schedule, onlyIfNew, browser, discord }) {
  title = String(title || '').trim().slice(0, 80);
  task = String(task || '').trim().slice(0, 1500);
  if (!title || !task) throw new Error('A routine needs a short title and a task.');
  if (list.filter((r) => !r.deleted).length >= 30) throw new Error('There are already 30 routines; remove one first.');
  const s = cleanSchedule(schedule);
  const r = {
    id: crypto.randomBytes(4).toString('hex'), agentId, title, task, schedule: s,
    onlyIfNew: !!onlyIfNew, browser: !!browser, discord: !!discord, paused: false,
    created: new Date().toISOString(), runs: 0, lastRun: null, lastResult: null,
  };
  r.next = nextRun(s, new Date(), null)?.toISOString() || null;
  list.push(r); save();
  return r;
}

export function listRoutines(agentId) {
  return list.filter((r) => !r.deleted && (!agentId || r.agentId === agentId)).sort((a, b) => String(a.next).localeCompare(String(b.next)));
}

export function findRoutine(agentId, ref) {
  const all = listRoutines(agentId);
  const q = String(ref || '').toLowerCase().trim();
  return all.find((r) => r.id === q) || all.find((r) => r.title.toLowerCase().includes(q)) || all.find((r) => r.task.toLowerCase().includes(q)) || null;
}
export const getRoutine = (id) => list.find((r) => r.id === id && !r.deleted) || null;

export function updateRoutine(id, changes) {
  const r = getRoutine(id);
  if (!r) return null;
  if (changes.title) r.title = String(changes.title).trim().slice(0, 80);
  if (changes.task) r.task = String(changes.task).trim().slice(0, 1500);
  if (changes.onlyIfNew != null) r.onlyIfNew = !!changes.onlyIfNew;
  if (changes.browser != null) r.browser = !!changes.browser;
  if (changes.discord != null) r.discord = !!changes.discord;
  if (changes.schedule) r.schedule = cleanSchedule(changes.schedule);
  if (changes.paused != null) r.paused = !!changes.paused;
  r.next = nextRun(r.schedule, new Date(), r.lastRun)?.toISOString() || null;
  save();
  return r;
}

export function deleteRoutine(id) {
  const r = getRoutine(id);
  if (!r) return null;
  r.deleted = true; save();
  list = list.filter((x) => !x.deleted); save();
  return r;
}

/** Saves what a run produced and when it runs next. */
function finished(r, { text, quiet, error }) {
  r.running = false; r.runs++;
  r.lastRun = new Date().toISOString();
  if (error) r.lastError = error; else { r.lastError = undefined; if (!quiet) r.lastResult = String(text || '').slice(0, 600); }
  r.lastQuiet = !!quiet;
  r.next = nextRun(r.schedule, new Date(), r.lastRun)?.toISOString() || null;
  if (!r.next && r.schedule.repeat === 'once') r.done = true;
  save();
}

/** Runs a routine now (from the tick, or "Run now"). */
export async function runRoutine(id, { manual = false } = {}) {
  const r = getRoutine(id);
  if (!r || r.running) return null;
  r.running = true; save();
  try {
    const out = await runner(r, { manual });
    finished(r, out);
    return out;
  } catch (e) {
    console.error('[routine]', r.title, e.message);
    finished(r, { error: e.message });
    return { error: e.message };
  }
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    for (const r of listRoutines()) {
      if (r.paused || r.done || r.running || !r.next || new Date(r.next) > now) continue;
      // Missed while the PC or the assistant was off: run it only if it was due today.
      if (r.schedule.repeat !== 'every' && localDay(new Date(r.next)) !== localDay(now)) {
        r.missed = (r.missed || 0) + 1;
        r.next = nextRun(r.schedule, now, r.lastRun)?.toISOString() || null;
        if (!r.next && r.schedule.repeat === 'once') r.done = true;
        save();
        continue;
      }
      await runRoutine(r.id);
    }
  } finally { busy = false; }
}

/** For the Details panel. */
export function routineView(r) {
  return {
    id: r.id, title: r.title, task: r.task, when: scheduleLabel(r.schedule), paused: r.paused, done: !!r.done, running: !!r.running,
    next: r.next && !r.paused ? localLabel(r.next) : null, last: r.lastRun ? localLabel(r.lastRun) : null,
    lastResult: r.lastQuiet ? '(nothing new)' : r.lastResult, lastError: r.lastError, onlyIfNew: r.onlyIfNew, browser: r.browser, discord: !!r.discord, runs: r.runs,
  };
}
