// What the 📋 Planner in the page uses: today, the calendar, the lists, attached documents and the agents' files.
import fs from 'node:fs';
import path from 'node:path';
import * as cal from './calendar.js';
import * as lists from './lists.js';
import * as store from './agents.js';
import * as rt from './routines.js';
import { gather, setPlace } from './briefing.js';
import { workspaceOf } from './tools/files.js';
import { DOC } from './tools/docs.js';

const TASK = 'Use the briefing tool and tell Chris about his day.', routine = () => rt.listRoutines('main').find((r) => r.task === TASK) || rt.listRoutines('main').find((r) => /briefing/i.test(r.title) && r.schedule.time);
const CAN = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm|txt|md|csv|json|log)$/i;
const KIND = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8' };

function raw(req, limit) {
  return new Promise((yes, no) => { const parts = []; let n = 0; req.on('data', (c) => { if ((n += c.length) > limit) { no(new Error('That file is too big (60 MB at most)')); req.pause(); return; } parts.push(c); }); req.on('end', () => yes(Buffer.concat(parts))); req.on('error', no); });
}
const listsView = () => lists.allLists().map((l) => ({ id: l.id, name: l.name, items: l.items }));

export async function plannerRoute(req, res, { method, pathname, sendJson, readBody }) {
  const site = req.headers['sec-fetch-site'], q = new URL(req.url, 'http://x').searchParams; let m;
  // only this app's own page: another website open in the browser must not read or change any of this
  if ((site && site !== 'same-origin' && site !== 'none') || (method !== 'GET' && !(pathname === '/api/upload' ? req.headers['x-app'] === 'marcus' : /^application\/json/i.test(req.headers['content-type'] || '')))) return sendJson(res, 403, { error: 'Only this app\'s own page can use this' });
  try {
    // ---------- an agent's files, to open from the page ----------
    if (method === 'GET' && (m = /^\/api\/files\/([a-z0-9-]+)\/(.+)$/.exec(pathname))) {
      if (!store.getAgent(m[1])) return sendJson(res, 404, { error: 'Not found' }); const dir = workspaceOf(m[1]), full = path.resolve(dir, decodeURIComponent(m[2]));
      if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile() || !fs.realpathSync(full).startsWith(fs.realpathSync(dir) + path.sep)) return sendJson(res, 404, { error: 'That file is not there any more' });
      const type = KIND[path.extname(full).toLowerCase()]; // anything that could run as a page is only downloaded
      res.writeHead(200, { 'Content-Type': type || 'application/octet-stream', 'Content-Length': fs.statSync(full).size, 'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }); return fs.createReadStream(full).pipe(res);
    }
    if (method === 'POST' && pathname === '/api/upload') {
      const agent = store.getAgent(q.get('agent') || 'main'); if (!agent) return sendJson(res, 404, { error: 'No such agent' });
      let name = path.basename(String(q.get('name') || '').replaceAll('\\', '/')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(-120); if (!CAN.test(name)) return sendJson(res, 415, { error: 'I can read PDF, Word, Excel, PowerPoint and text files, and pictures' });
      if (/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) name = `_${name}`;
      const data = await raw(req, 60 * 1024 * 1024); if (!data.length) return sendJson(res, 422, { error: 'That file is empty' }); if (DOC.test(name) && !(/\.pdf$/i.test(name) ? data.subarray(0, 1024).includes('%PDF') : data.subarray(0, 2).toString() === 'PK')) return sendJson(res, 415, { error: 'That file is damaged, or it isn\'t what its name says' });
      const dir = path.join(workspaceOf(agent.id), 'received'); fs.mkdirSync(dir, { recursive: true }); const e = path.extname(name), b = path.basename(name, e); let out = name; for (let i = 2; fs.existsSync(path.join(dir, out)); i++) out = `${b} (${i})${e}`;
      fs.writeFileSync(path.join(dir, out), data); return sendJson(res, 200, { name: out, path: `received/${out}` });
    }
    // ---------- the planner ----------
    if (method === 'GET' && pathname === '/api/planner/today') { const r = routine(); return sendJson(res, 200, { ...await gather({ fresh: q.has('fresh') }), routine: r ? { time: r.schedule.time, days: r.schedule.repeat, on: !r.paused } : null }); }
    if (method === 'GET' && pathname === '/api/planner/lists') return sendJson(res, 200, { lists: listsView(), agents: store.listAgents().map((a) => ({ id: a.id, name: a.name, icon: a.icon })) });
    if (method === 'GET' && pathname === '/api/planner/calendar') { const from = cal.dayNo(q.get('from')), to = cal.dayNo(q.get('to')); if (to < from || to - from > 62) throw new Error('Too many days at once'); return sendJson(res, 200, { events: await cal.between(from, to), today: cal.dayText(cal.today()), google: cal.feedState() }); }
    if (method !== 'POST') return sendJson(res, 404, { error: 'Not found' }); const b = await readBody(req, 50_000);
    if (pathname === '/api/planner/place') return sendJson(res, 200, { place: (await setPlace(b.name)).name });
    if (pathname === '/api/planner/morning') { // the briefing by itself every morning: an ordinary routine of the main assistant
      const r = routine(); if (!b.on) { if (r) rt.updateRoutine(r.id, { paused: true }); return sendJson(res, 200, { ok: true }); }
      const schedule = { repeat: b.days === 'weekdays' ? 'weekdays' : 'daily', time: b.time }; if (r) rt.updateRoutine(r.id, { schedule, paused: false }); else rt.addRoutine({ agentId: 'main', title: 'Morning briefing', task: TASK, schedule }); return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/planner/event') return sendJson(res, 200, b.id ? cal.changeEvent(b.id, b) : cal.addEvent(b));
    if (pathname === '/api/planner/event/delete') { cal.deleteEvent(b.id, b.day); return sendJson(res, 200, { ok: true }); }
    if (pathname === '/api/planner/list') return sendJson(res, 200, lists.makeList(b.name));
    if (pathname === '/api/planner/list/delete') { const l = lists.allLists().find((x) => x.id === b.id); if (l) lists.deleteList(l); return sendJson(res, 200, { ok: true }); }
    if (pathname === '/api/planner/item') {
      if (!b.id) { const l = lists.allLists().find((x) => x.id === b.list); if (!l) throw new Error('That list is not there any more'); lists.addItems(l, b.text); return sendJson(res, 200, { ok: true }); }
      const f = lists.itemById(b.id); if (!f) throw new Error('That is not on the list any more'); if (b.remove) lists.removeItems(f.list, [f.item]); else { if (b.who && !store.getAgent(b.who)) throw new Error('No such agent'); lists.changeItems([f.item], { done: b.done, text: b.text, who: b.who, due: b.due }); } return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found' });
  } catch (e) { return sendJson(res, 422, { error: e instanceof SyntaxError ? 'That could not be read' : e.message }); }
}
