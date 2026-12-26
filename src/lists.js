// Chris's lists and jobs (shopping, to-dos, projects), shared by all agents and shown on the board in the page.
// Saved in data/lists.json. A job can be given to an agent (who) and can have a day (due, "YYYY-MM-DD").
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let FILE, lists = [], changed = () => {};
const id = () => crypto.randomBytes(4).toString('hex'), low = (s) => String(s || '').toLowerCase().trim();
export function initLists(dataDir, onChange) {
  FILE = path.join(dataDir, 'lists.json'); changed = onChange || changed;
  try { lists = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { fs.copyFileSync(FILE, `${FILE}.damaged-${Date.now()}`); console.warn('[lists] the file could not be read; a copy was kept'); } lists = []; }
}
function save() {
  const old = Date.now() - 30 * 864e5; for (const l of lists) l.items = l.items.filter((i) => !i.done || Date.parse(i.done) > old); // done things go after a month
  fs.writeFileSync(`${FILE}.new`, JSON.stringify(lists, null, 1)); fs.renameSync(`${FILE}.new`, FILE); changed();
}
export const allLists = () => lists;
/** By id, by name, or by a clear part of the name ("the shopping list" -> Shopping). */
export function findList(ref) {
  const q = low(ref).replace(/^(the|my|our)\s+/, '').replace(/\s*\blist$/, ''); if (!q) return lists.length === 1 ? lists[0] : null;
  const part = lists.filter((l) => low(l.name).includes(q)); return lists.find((l) => l.id === q) || lists.find((l) => low(l.name).replace(/\s*\blist$/, '') === q) || (part.length === 1 ? part[0] : null);
}
export function makeList(name) {
  name = String(name || '').trim().slice(0, 60); if (!name) throw new Error('A list needs a name.'); const have = lists.find((l) => low(l.name) === low(name)); if (have) return have;
  if (lists.length >= 40) throw new Error('There are already 40 lists; delete one first.'); const l = { id: id(), name: name[0].toUpperCase() + name.slice(1), items: [] }; lists.push(l); save(); return l;
}
const day = (d) => { if (d === undefined) return undefined; if (!d) return ''; if (!/^\d{4}-\d\d-\d\d$/.test(d) || isNaN(Date.parse(d))) throw new Error('Give the day as YYYY-MM-DD.'); return d; };
export function addItems(list, texts, { who, due } = {}) {
  due = day(due); const added = [], had = [];
  for (const t of (Array.isArray(texts) ? texts : [texts]).slice(0, 100)) { const text = String(t || '').trim().slice(0, 300); if (!text) continue; const same = list.items.find((i) => !i.done && low(i.text) === low(text)); if (same) { had.push(same); continue; } if (list.items.length >= 500) throw new Error('This list is full (500).'); const i = { id: id(), text, added: new Date().toISOString(), ...(who ? { who } : {}), ...(due ? { due } : {}) }; list.items.push(i); added.push(i); }
  if (added.length) save(); return { added, had };
}
/** The items some words or ids stand for: { found, missing }. Exact first, then part of the words. */
export function findItems(list, refs, { done = false } = {}) {
  const from = list.items.filter((i) => !!i.done === done), found = [], missing = [];
  for (const r of Array.isArray(refs) ? refs : [refs]) { const q = low(r); if (!q) continue; const part = from.filter((i) => low(i.text).includes(q)), hit = from.find((i) => i.id === q) || from.find((i) => low(i.text) === q) || (part.length === 1 ? part[0] : null); if (hit) { if (!found.includes(hit)) found.push(hit); } else missing.push(part.length > 1 ? `"${r}" fits several: ${part.map((i) => i.text).join(', ')}` : `"${r}"`); }
  return { found, missing };
}
export function changeItems(items, { done, text, who, due } = {}) {
  due = day(due); for (const i of items) { if (done === true) i.done = new Date().toISOString(); if (done === false) delete i.done; if (text) i.text = String(text).trim().slice(0, 300); if (who !== undefined) { if (who) i.who = who; else delete i.who; } if (due !== undefined) { if (due) i.due = due; else delete i.due; } } save();
}
export function removeItems(list, items) { list.items = list.items.filter((i) => !items.includes(i)); save(); }
export function deleteList(list) { lists = lists.filter((l) => l !== list); save(); }
export const itemById = (key) => { for (const l of lists) { const i = l.items.find((x) => x.id === key); if (i) return { list: l, item: i }; } return null; };
/** Open jobs given to an agent, or due by a day. */
export const jobsOf = (who) => lists.flatMap((l) => l.items.filter((i) => !i.done && i.who === who).map((i) => ({ ...i, list: l.name })));
export const dueBy = (d) => lists.flatMap((l) => l.items.filter((i) => !i.done && i.due && i.due <= d).map((i) => ({ ...i, list: l.name }))).sort((a, b) => a.due.localeCompare(b.due));
