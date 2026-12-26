// Chris's calendar. His own events are in data/calendar.json; a Google (or other) calendar can be read next to them
// through its secret iCal address (GOOGLE_CALENDAR_ICS in .env). That one is only read, never changed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { addReminder } from './reminders.js';

let FILE, TZ, changed = () => {}, mine = { events: [], told: {} };
const DAY = 864e5, pad = (n) => String(n).padStart(2, '0');
export function initCalendar(dataDir, timezone, onChange) {
  FILE = path.join(dataDir, 'calendar.json'); TZ = timezone; changed = onChange || changed;
  try { mine = { told: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') { fs.copyFileSync(FILE, `${FILE}.damaged-${Date.now()}`); console.warn('[calendar] the file could not be read; a copy was kept'); } mine = { events: [], told: {} }; }
  setInterval(tell, 30_000).unref(); if (feedOn()) setTimeout(() => feed().catch(() => {}), 3000).unref();
}
function save() { fs.writeFileSync(`${FILE}.new`, JSON.stringify(mine, null, 1)); fs.renameSync(`${FILE}.new`, FILE); changed(); }

// ---------- days and time zones. A day is its number since 1970, a wall time is a day and minutes ----------
const zones = new Map();
function zone(tz) { if (!zones.has(tz)) { let f; try { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { f = zone(TZ); } zones.set(tz, f); } return zones.get(tz); }
/** An instant -> { day, min } on the wall clock there. */
function wall(ms, tz = TZ) { const p = Object.fromEntries(zone(tz).formatToParts(ms).map((x) => [x.type, +x.value])); return { day: Date.UTC(p.year, p.month - 1, p.day) / DAY, min: p.hour * 60 + p.minute }; }
/** A wall time there -> the instant. */
function instant(day, min, tz = TZ) { const want = day * DAY + min * 6e4; let ms = want; for (let i = 0; i < 3; i++) { const w = wall(ms, tz), off = w.day * DAY + w.min * 6e4 - want; if (!off) break; ms -= off; } return ms; }
export const dayNo = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(s || '').trim()), n = m && Date.UTC(+m[1], m[2] - 1, +m[3]); if (!m || new Date(n).toISOString().slice(0, 10) !== m[0]) throw new Error('Give the day as YYYY-MM-DD.'); return n / DAY; };
export const dayText = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const today = () => wall(Date.now()).day;
const minutes = (s) => { const m = /^(\d{1,2}):(\d\d)$/.exec(String(s || '').trim()); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('Give the time as HH:MM (24-hour clock).'); return +m[1] * 60 + +m[2]; };
const clock = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
export const dayLabel = (n) => { const d = n - today(); return `${d === 0 ? 'Today, ' : d === 1 ? 'Tomorrow, ' : ''}${new Date(n * DAY).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', ...(Math.abs(d) > 300 ? { year: 'numeric' } : {}) })}`; };

// ---------- repeating ----------
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'], wd = (d) => (((d + 4) % 7) + 7) % 7; // 1 Jan 1970 was a Thursday
// (last: his "monthly on the 31st" is the last day in a shorter month)
const MINE = { daily: { freq: 'DAILY' }, weekdays: { freq: 'WEEKLY', byday: [1, 2, 3, 4, 5].map((w) => ({ w })) }, weekly: { freq: 'WEEKLY' }, monthly: { freq: 'MONTHLY', last: true }, yearly: { freq: 'YEARLY', last: true } };
/** The days a rule falls on, from its first day to the day `to`. */
function* days(first, rule, to) {
  if (!rule) { yield first; return; }
  const every = Math.max(1, rule.interval || 1), f = new Date(first * DAY), Y = f.getUTCFullYear(), M = f.getUTCMonth(), D = f.getUTCDate(); let n = 0;
  const month = (y, m) => { // the days in one month that fit
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; const a = Date.UTC(y, m, 1) / DAY, len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), all = Array.from({ length: len }, (_, i) => a + i);
    if (rule.byday?.length) return all.filter((d) => rule.byday.some((b) => { if (wd(d) !== b.w) return false; if (!b.n) return true; const i = d - a; return b.n > 0 ? Math.floor(i / 7) + 1 === b.n : Math.floor((len - 1 - i) / 7) + 1 === -b.n; }) && (!rule.bymonthday || rule.bymonthday.includes(d - a + 1)));
    return (rule.bymonthday || [D]).map((x) => x < 0 ? len + x + 1 : rule.last ? Math.min(x, len) : x).filter((x) => x >= 1 && x <= len).sort((p, q) => p - q).map((x) => a + x - 1);
  };
  for (let i = 0; i < 40000; i++) {
    let set, start;
    if (rule.freq === 'DAILY') { start = first + i * every; set = (!rule.byday || rule.byday.some((b) => b.w === wd(start))) && (!rule.bymonth || rule.bymonth.includes(new Date(start * DAY).getUTCMonth() + 1)) ? [start] : []; }
    else if (rule.freq === 'WEEKLY') { start = first - (wd(first) + 6) % 7 + i * 7 * every; set = (rule.byday?.length ? rule.byday.map((b) => b.w) : [wd(first)]).map((w) => start + (w + 6) % 7).sort((p, q) => p - q); }
    else if (rule.freq === 'MONTHLY') { start = Date.UTC(Y, M + i * every, 1) / DAY; set = rule.bymonth && !rule.bymonth.includes(new Date(start * DAY).getUTCMonth() + 1) ? [] : month(Y, M + i * every); }
    else if (rule.freq === 'YEARLY') { start = Date.UTC(Y + i * every, 0, 1) / DAY; set = (rule.bymonth || [M + 1]).slice().sort((p, q) => p - q).flatMap((m) => month(Y + i * every, m - 1)); }
    else return;
    if (start > to) return; if (rule.setpos) set = rule.setpos.map((p) => p > 0 ? set[p - 1] : set[set.length + p]).filter((x) => x !== undefined);
    for (const d of set) { if (d < first) continue; if (rule.count && n >= rule.count) return; n++; if (d > to) return; yield d; }
  }
}

// ---------- the calendar that is only read (iCal) ----------
const ADDRESS = () => String(process.env.GOOGLE_CALENDAR_ICS || '').trim().replace(/^webcal:/i, 'https:'), feedOn = () => /^https:\/\//i.test(ADDRESS());
let got = { at: 0, events: [], error: '' }, going = null;
/** Fetches it at most every 10 minutes; the last good copy stays when it can't be reached. The address is a secret, so it is never in an error. */
async function feed(now = false) {
  if (!feedOn()) return got; if (!now && Date.now() - got.at < 6e5) return got;
  return going ||= (async () => {
    try { const r = await fetch(ADDRESS(), { signal: AbortSignal.timeout(15000) }), t = await r.text(); if (!r.ok || !/BEGIN:VCALENDAR/.test(t)) throw new Error(r.ok ? 'it is not a calendar' : `error ${r.status}`); got = { at: Date.now(), events: readIcs(t), error: '' }; }
    catch (e) { got = { ...got, at: Date.now() - 48e4, error: `Your Google calendar could not be read (${/^(it is|error)/.test(e.message) ? e.message : 'no connection'}).` }; } finally { going = null; } return got;
  })();
}
export function readIcs(text) {
  const out = [], open = []; let ev = null;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = /^([A-Z-]+)((?:;[^:"]*(?:"[^"]*")?[^:"]*)*):(.*)$/i.exec(line); if (!m) continue; const k = m[1].toUpperCase(), v = m[3];
    if (k === 'BEGIN') { open.push(v); if (v === 'VEVENT') ev = { ex: [] }; continue; } if (k === 'END') { open.pop(); if (v === 'VEVENT' && ev) { if (ev.start && !ev.off) out.push(ev); ev = null; } continue; }
    if (!ev || open.at(-1) !== 'VEVENT') continue; const words = v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1'), tz = /TZID="?([^;":]+)/i.exec(m[2])?.[1];
    const time = (x) => { const t = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?/.exec(x); if (!t) return null; const day = Date.UTC(+t[1], t[2] - 1, +t[3]) / DAY; if (!t[4]) return { day, min: 0, all: true }; const min = +t[4] * 60 + +t[5]; return t[6] ? { ...wall(day * DAY + min * 6e4), tz: TZ, ms: day * DAY + min * 6e4 } : { day, min, tz: tz || TZ, ms: instant(day, min, tz || TZ) }; };
    if (k === 'DTSTART') ev.start = time(v); else if (k === 'DTEND') ev.end = time(v); else if (k === 'DURATION') { const d = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(v); if (d) ev.lasts = (+d[1] || 0) * 10080 + (+d[2] || 0) * 1440 + (+d[3] || 0) * 60 + (+d[4] || 0); }
    else if (k === 'SUMMARY') ev.title = words.trim(); else if (k === 'LOCATION') ev.where = words.replace(/\s+/g, ' ').trim(); else if (k === 'DESCRIPTION') ev.notes = words.trim().slice(0, 500); else if (k === 'UID') ev.uid = v; else if (k === 'STATUS' && v === 'CANCELLED') ev.off = true;
    else if (k === 'EXDATE') ev.ex.push(...v.split(',').map(time).filter(Boolean)); else if (k === 'RECURRENCE-ID') ev.instead = time(v);
    else if (k === 'RRULE') { const p = Object.fromEntries(v.split(';').map((x) => x.split('='))), nums = (x) => x?.split(',').map(Number), u = p.UNTIL && time(p.UNTIL); ev.rule = { freq: p.FREQ, interval: +p.INTERVAL || 1, count: +p.COUNT || 0, until: u ? (u.all ? instant(u.day, 1439) : u.ms) : 0, bymonth: nums(p.BYMONTH), bymonthday: nums(p.BYMONTHDAY), setpos: nums(p.BYSETPOS), byday: p.BYDAY?.split(',').map((x) => ({ n: parseInt(x, 10) || 0, w: WD.indexOf(x.slice(-2)) })) }; }
  }
  // one moved occurrence of a repeating event replaces the usual one (a cancelled one is in EXDATE or was moved too)
  for (const e of out) if (e.instead) for (const b of out) if (b.uid === e.uid && b.rule) b.ex.push(e.instead);
  return out;
}

// ---------- what happens when ----------
const same = (a, b) => a.all || b.all ? a.day === b.day : a.ms === b.ms;
/** Everything from one day to another (day numbers, both included), in order. */
export async function between(from, to) {
  const out = [], put = (e, d, startMin, lasts, all, tz, more) => {
    const ms = instant(d, startMin, tz), s = all ? { day: d, min: 0 } : wall(ms), end = all ? { day: d + Math.max(1, Math.round(lasts / 1440)) - 1, min: 1440 } : wall(ms + lasts * 6e4);
    if (end.day < from || s.day > to || (!all && end.day === from && end.min === 0 && s.day < from)) return; out.push({ title: e.title || '(no title)', where: e.where || '', notes: e.notes || '', all, start: ms, end: all ? instant(end.day + 1, 0) : ms + lasts * 6e4, day: dayText(s.day), time: all ? '' : clock(s.min), endDay: dayText(end.day), endTime: all ? '' : clock(end.min), ...more });
  };
  for (const e of mine.events) { const first = dayNo(e.day), all = !e.time, start = all ? 0 : minutes(e.time), lasts = all ? 1440 * (e.days || 1) : e.lasts || 60; for (const d of days(first, MINE[e.repeat], to)) if (d >= from - (e.days || 1) - 1 && !e.skip?.includes(dayText(d))) put(e, d, start, lasts, all, TZ, { id: e.id, own: true, on: dayText(d), first: e.day, days: e.days || 1, repeat: e.repeat || '', remind: e.remind ?? null }); }
  for (const e of (await feed()).events) {
    const all = !!e.start.all, lasts = e.lasts ?? (e.end ? all ? (e.end.day - e.start.day) * 1440 : Math.round((e.end.ms - e.start.ms) / 6e4) : all ? 1440 : 0);
    for (const d of days(e.start.day, e.rule, to)) { if (d < from - Math.ceil(lasts / 1440) - 1) continue; const ms = instant(d, e.start.min, e.start.tz); if (e.rule?.until && ms > e.rule.until) break; if (e.ex.some((x) => same(x, { day: d, ms, all }))) continue; put(e, d, e.start.min, lasts, all, e.start.tz, { own: false, repeat: e.rule ? 'yes' : '' }); }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || (a.all ? 0 : 1) - (b.all ? 0 : 1) || a.start - b.start);
}
export const feedState = () => ({ on: feedOn(), error: got.error });

// ---------- changing his own events ----------
export const REPEATS = ['none', ...Object.keys(MINE)];
function clean(a, old = {}) {
  const e = { ...old }; if (a.title !== undefined || !old.id) { e.title = String(a.title || '').trim().slice(0, 150); if (!e.title) throw new Error('An event needs a title.'); }
  if (a.date !== undefined || !old.id) { e.day = dayText(dayNo(a.date)); if (e.day !== old.day) delete e.skip; }
  if (a.time !== undefined) { if (a.time) { e.time = clock(minutes(a.time)); delete e.days; } else { delete e.time; delete e.lasts; } }
  if (a.end_time) { if (!e.time) throw new Error('An end time needs a start time too.'); let n = minutes(a.end_time) - minutes(e.time); if (n <= 0) n += 1440; e.lasts = n; } if (e.time) e.lasts ||= 60;
  if (a.days !== undefined && !e.time) { const n = Math.round(Number(a.days)) || 1; if (n < 1 || n > 365) throw new Error('An event can last 1 to 365 days.'); e.days = n; }
  for (const k of ['where', 'notes']) if (a[k] !== undefined) e[k] = String(a[k] || '').trim().slice(0, 500);
  if (a.repeat !== undefined) { if (a.repeat && !REPEATS.includes(a.repeat)) throw new Error(`repeat must be one of: ${REPEATS.join(', ')}.`); e.repeat = a.repeat === 'none' ? '' : a.repeat; }
  if (a.remind_minutes !== undefined) { const n = Number(a.remind_minutes); e.remind = a.remind_minutes === null || a.remind_minutes === '' || !(n >= 0) ? null : Math.min(20160, Math.round(n)); } else if (!old.id) e.remind = e.time ? 30 : null;
  return e;
}
export function checkEvent(a, old) { return clean(a, old); }
export function addEvent(a) { if (mine.events.length >= 3000) throw new Error('The calendar is full.'); const e = { id: crypto.randomBytes(4).toString('hex'), ...clean(a) }; mine.events.push(e); save(); return e; }
export function changeEvent(id, a) { const i = mine.events.findIndex((e) => e.id === id); if (i < 0) throw new Error('That event is not there any more.'); mine.events[i] = clean(a, mine.events[i]); for (const k of Object.keys(mine.told)) if (k.startsWith(id)) delete mine.told[k]; save(); return mine.events[i]; }
/** Deletes an event, or only one day of a repeating one. */
export function deleteEvent(id, onlyDay) { const e = mine.events.find((x) => x.id === id); if (!e) throw new Error('That event is not there any more.'); if (onlyDay && e.repeat) (e.skip ||= []).push(dayText(dayNo(onlyDay))); else mine.events = mine.events.filter((x) => x !== e); save(); return e; }
export const eventById = (id) => mine.events.find((e) => e.id === id) || null;
/** His own events that some words (and perhaps a day) stand for. */
export function findEvents(ref, date) { const q = String(ref || '').toLowerCase().trim(), words = q.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(the|my|a|an|at|in|on|id|appointment|event)$/.test(w));
  // the title, or every word of it somewhere in the title, the place or the id ("Dentist (Limassol)")
  const all = (e) => { const s = `${e.title} ${e.where || ''} ${e.id} ${e.time || ''}`.toLowerCase(); return words.length && words.every((w) => s.includes(w)); }; let hit = mine.events.filter((e) => e.id === q || (q && e.title.toLowerCase().includes(q))); if (!hit.length) hit = mine.events.filter(all);
  const t = dayText(today()); if (date) { const on = hit.filter((e) => [...days(dayNo(e.day), MINE[e.repeat], dayNo(date))].includes(dayNo(date))); if (on.length) return on; } const ahead = hit.filter((e) => e.repeat || e.day >= t); return ahead.length ? ahead : hit; }

/** Tells him about his own events a while before (Google tells him about its own). */
async function tell() {
  try {
    const now = Date.now(), t = today(); let dirty = false;
    for (const e of await between(t, t + 15)) { if (!e.own || e.remind === null) continue; const key = `${e.id}:${e.on}`, at = e.all ? instant(dayNo(e.on), 9 * 60) - e.remind * 6e4 : e.start - e.remind * 6e4; if (now < at || now > (e.all ? e.end : e.start) || mine.told[key]) continue; mine.told[key] = now; dirty = true;
      const left = Math.max(0, Math.round((e.start - now) / 6e4)), when = e.all ? dayLabel(dayNo(e.on)).toLowerCase().replace(/^(today|tomorrow).*/, '$1') : left < 2 ? 'now' : left < 100 ? `in ${left} minutes, at ${e.time}` : `${dayLabel(dayNo(e.day)).toLowerCase().startsWith('today') ? 'today' : dayLabel(dayNo(e.day))} at ${e.time}`; addReminder({ agentId: 'main', text: `${e.title}: ${when}${e.where ? `, ${e.where}` : ''}.`, inMinutes: 0.01 }); }
    for (const [k, v] of Object.entries(mine.told)) if (now - v > 40 * DAY) { delete mine.told[k]; dirty = true; } if (dirty) save();
  } catch (e) { console.warn('[calendar]', e.message); }
}
export const lineOf = (e) => `${e.all ? e.endDay > e.day ? `all day, until ${dayLabel(dayNo(e.endDay))}` : 'all day' : `${e.time}-${e.endTime}`} ${e.title}${e.where ? ` (${e.where})` : ''}${e.repeat ? ' [repeats]' : ''}${e.own ? ` [id ${e.id}]` : ' [Google]'}`;
