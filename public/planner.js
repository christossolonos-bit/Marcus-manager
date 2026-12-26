// 📋 Planner: today, the calendar and the lists. Everything is put in with textContent, so a title can never be code.
const h = (tag, props = {}, ...kids) => { const e = document.createElement(tag), { data, ...p } = props; Object.assign(e, p); if (data) Object.assign(e.dataset, data); e.append(...kids.flat().filter((k) => k != null && k !== false && k !== '' && k !== 0)); return e; };
const day = (s) => new Date(`${s}T00:00:00Z`), iso = (d) => d.toISOString().slice(0, 10), move = (s, n) => { const d = day(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const say = (s, o) => day(s).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o }), long = (s) => say(s, { weekday: 'long', day: 'numeric', month: 'long' });
const REPEAT = { '': 'Does not repeat', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };
const REMIND = [['', 'No reminder'], [0, 'When it starts'], [10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before'], [10080, '1 week before']];

/** ask(agentId, text): sends a message to that agent in the chat. */
export function initPlanner({ button, box, ask }) {
  let tab = 'today', month = '', picked = '', now = '', editing = null, open = null, drawing = 0, stale = false;
  const body = h('div', { className: 'pl-body' }), msg = h('p', { className: 'pl-msg', role: 'status' }), tabs = {};
  const close = () => { box.hidden = true; editing = open = null; button.focus(); };
  const bar = h('div', { className: 'pl-tabs' }, [['today', '🌅 Today'], ['calendar', '📅 Calendar'], ['lists', '📋 Lists']].map(([k, t]) => tabs[k] = h('button', { type: 'button', className: 'ghost', textContent: t, onclick: () => { tab = k; editing = open = null; msg.textContent = ''; draw(); } })));
  box.append(h('div', { className: 'pl-panel' }, h('div', { className: 'pl-head' }, bar, h('button', { type: 'button', className: 'ghost', textContent: '✕', title: 'Close', onclick: close })), msg, body));
  box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
  document.addEventListener('keydown', (e) => { if (!box.hidden && e.key === 'Escape') close(); });
  button.onclick = () => { box.hidden = false; draw(); };

  const get = async (url) => { const r = await fetch(url), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'That did not work'); return d; };
  /** Changes something, then shows how it is now. True when it worked. */
  async function post(url, data) {
    try { const r = await fetch(`/api/planner/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'That did not work'); msg.textContent = ''; return true; } catch (e) { msg.textContent = /fetch/i.test(e.message) ? 'The assistant can\'t be reached right now.' : e.message; return false; }
  }
  const btn = (text, onclick, props = {}) => h('button', { type: 'button', className: 'ghost', textContent: text, onclick, ...props });

  async function draw(fresh = false) {
    const me = ++drawing; stale = false; for (const [k, b] of Object.entries(tabs)) { b.classList.toggle('on', k === tab); b.setAttribute('aria-pressed', k === tab); }
    if (!body.childElementCount || body.dataset.tab !== tab) body.replaceChildren(h('p', { className: 'dim', textContent: tab === 'today' ? 'Gathering your day…' : 'One moment…' }));
    let parts; try { parts = await { today: drawToday, calendar: drawCalendar, lists: drawLists }[tab](fresh); } catch (e) { parts = [h('p', { className: 'dim', textContent: /fetch/i.test(e.message) ? 'The assistant can\'t be reached right now.' : e.message })]; }
    if (me !== drawing) return; const top = body.dataset.tab === tab ? body.scrollTop : 0; body.dataset.tab = tab; body.replaceChildren(...parts); body.scrollTop = top;
  }

  // ---------- today ----------
  const card = (title, kids, cls = '') => h('section', { className: `pl-card ${cls}` }, h('h3', { textContent: title }), kids.length ? kids : h('p', { className: 'dim', textContent: 'Nothing.' }));
  const row = (left, text, right) => h('div', { className: 'pl-row' }, left && h('span', { className: 'pl-when', textContent: left }), h('span', { className: 'grow', textContent: text }), right && h('span', { className: 'dim small', textContent: right }));
  const when = (e) => e.all ? 'All day' : e.time;
  async function drawToday(fresh) {
    const b = await get(`/api/planner/today${fresh ? '?fresh=1' : ''}`), w = b.weather, time = h('input', { type: 'time', value: b.routine?.time || '08:00', 'ariaLabel': 'Time of the briefing' }), days = h('select', { ariaLabel: 'Days' }, h('option', { value: 'daily', textContent: 'every day' }), h('option', { value: 'weekdays', textContent: 'on weekdays' })); days.value = b.routine?.days === 'weekdays' ? 'weekdays' : 'daily';
    const morning = async (on) => { if (await post('morning', { on, time: time.value, days: days.value })) draw(); };
    const place = () => { const name = prompt('Weather for which town or city?', w?.place || ''); if (name?.trim()) post('place', { name }).then((ok) => ok && draw(true)); };
    return [h('div', { className: 'pl-top' }, h('h2', { textContent: b.date }), btn('▶ Tell me about my day', () => { close(); ask('main', 'Give me my briefing for today.'); }, { className: 'on' }), btn('↻', () => draw(true), { title: 'Refresh' })),
      b.missing.length && h('p', { className: 'pl-warn', textContent: `Could not be read just now: ${b.missing.join(', ')}.` }),
      h('div', { className: 'pl-cards' },
        w && h('section', { className: 'pl-card pl-weather' }, h('h3', {}, `Weather in ${w.place} `, btn('Change', place, { className: 'pl-link' })), h('div', { className: 'pl-now' }, h('span', { className: 'pl-icon', textContent: w.today.icon }), h('b', { textContent: `${w.now}°` }), h('span', { textContent: `${w.today.sky}, ${w.today.low}° to ${w.today.high}°` })), h('p', { className: 'dim small', textContent: `Rain ${w.today.rain}%, wind up to ${w.today.wind} km/h. Tomorrow: ${w.tomorrow.sky}, ${w.tomorrow.low}° to ${w.tomorrow.high}°.` })),
        card('Today', b.today.map((e) => row(when(e), e.title, e.where))), card('Tomorrow', b.tomorrow.map((e) => row(when(e), e.title, e.where))),
        card('Due', b.jobs.map((j) => row('', j.text, `${j.list}${j.due < b.day ? ' · late' : ''}`))), b.reminders.length > 0 && card('Reminders', b.reminders.map((r) => row('', r.text, r.when))),
        b.mail && card('Unread e-mail', b.mail.map((m) => h('div', { className: 'pl-row' }, h('span', { className: 'grow' }, h('b', { textContent: m.from }), h('br'), m.subject)))),
        b.news && card('Headlines', b.news.map((n) => h('div', { className: 'pl-row' }, n.link ? h('a', { className: 'grow', href: n.link, target: '_blank', rel: 'noopener noreferrer', textContent: n.title }) : h('span', { className: 'grow', textContent: n.title }), h('span', { className: 'dim small', textContent: n.from }))), 'wide')),
      h('div', { className: 'pl-morning' }, h('span', { textContent: b.routine?.on ? 'You get this briefing by itself at' : 'Get this briefing by itself at' }), time, days, btn(b.routine?.on ? 'Save' : 'Switch on', () => morning(true)), b.routine?.on && btn('Switch off', () => morning(false)))].filter(Boolean);
  }

  // ---------- calendar ----------
  const google = (e) => { const two = (x) => new Date(x).toISOString().replace(/[-:]|\.\d+/g, ''), q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: e.all ? `${e.day.replaceAll('-', '')}/${move(e.endDay, 1).replaceAll('-', '')}` : `${two(e.start)}/${two(e.end)}`, location: e.where, details: e.notes }); return `https://calendar.google.com/calendar/render?${q}`; };
  async function drawCalendar() {
    month ||= (now || iso(new Date())).slice(0, 7); const first = `${month}-01`, from = move(first, -((day(first).getUTCDay() + 6) % 7)), last = move(iso(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1))), -1), to = move(last, (7 - day(last).getUTCDay()) % 7);
    const c = await get(`/api/planner/calendar?from=${from}&to=${to}`); now = c.today; if (!picked) picked = now.startsWith(month) ? now : first;
    const on = (d) => c.events.filter((e) => e.day <= d && (e.endDay > d || (e.endDay === d && (e.all || e.endTime !== '00:00' || e.day === d)))), go = (n) => { month = iso(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + n, 1))).slice(0, 7); picked = now.startsWith(month) ? now : `${month}-01`; editing = null; draw(); };
    const cells = []; for (let d = from; d <= to; d = move(d, 1)) { const l = on(d), at = d; cells.push(h('button', { type: 'button', className: `pl-day${d.startsWith(month) ? '' : ' out'}${d === now ? ' now' : ''}${d === picked ? ' on' : ''}`, ariaLabel: `${long(d)}, ${l.length} ${l.length === 1 ? 'event' : 'events'}`, onclick: () => { picked = at; if (!editing?.id) editing = null; draw(); } }, h('span', { className: 'n', textContent: +d.slice(8) }), l.slice(0, 3).map((e) => h('span', { className: `ev${e.own ? '' : ' g'}`, textContent: `${e.all ? '' : `${e.time} `}${e.title}` })), l.length > 3 && h('span', { className: 'more', textContent: `+${l.length - 3}` }))); }
    const events = on(picked).map((e) => h('div', { className: 'pl-row' }, h('span', { className: 'pl-when', textContent: e.all ? 'All day' : `${e.time}–${e.endTime}` }), h('span', { className: 'grow' }, h('b', { textContent: e.title }), (e.where || e.notes || e.endDay > e.day && e.all) && h('span', { className: 'dim small block', textContent: [e.all && e.endDay > e.day ? `until ${long(e.endDay)}` : '', e.where, e.notes].filter(Boolean).join(' · ') })),
      e.own ? h('span', { className: 'pl-acts' }, h('a', { className: 'small', href: google(e), target: '_blank', rel: 'noopener noreferrer', textContent: '+ Google', title: 'Copy it to your Google calendar' }), btn('Edit', () => { editing = e; draw(); }), btn('✕', async () => {
        if (e.repeat && confirm(`"${e.title}" repeats. Take away only ${long(e.on)}?\n\nOK: only that day. Cancel: more choices.`)) { if (await post('event/delete', { id: e.id, day: e.on })) draw(); return; }
        if (confirm(`Delete "${e.title}"${e.repeat ? ' on all days' : ''}? This can't be undone.`) && await post('event/delete', { id: e.id })) draw();
      }, { title: 'Delete' })) : h('span', { className: 'dim small', textContent: 'Google' })));
    return [h('div', { className: 'pl-top' }, h('h2', { textContent: say(first, { month: 'long', year: 'numeric' }) }), btn('‹', () => go(-1), { title: 'Month before' }), btn('›', () => go(1), { title: 'Next month' }), btn('Today', () => { month = now.slice(0, 7); picked = now; editing = null; draw(); })),
      c.google.error && h('p', { className: 'pl-warn', textContent: c.google.error }),
      h('div', { className: 'pl-cal' }, h('div', { className: 'pl-month' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', { className: 'wd', textContent: d })), cells),
        h('div', { className: 'pl-side' }, h('h3', { textContent: `${picked === now ? 'Today, ' : ''}${long(picked)}` }), events.length ? events : h('p', { className: 'dim', textContent: 'Nothing is on.' }), editing ? eventForm(editing) : btn('+ Add something', () => { editing = {}; draw(); }), !c.google.on && h('p', { className: 'dim small', textContent: 'To see your Google calendar here too, see "Planner" in the README.' })))].filter(Boolean);
  }
  function eventForm(e) {
    const f = {}, field = (name, label, el) => h('label', {}, label, f[name] = el), pick = (list, value) => { const s = h('select', {}, list.map(([v, t]) => h('option', { value: String(v), textContent: t }))); if (!list.some(([v]) => String(v) === value)) s.append(h('option', { value, textContent: `${value} minutes before` })); s.value = value; return s; };
    const form = h('form', { className: 'pl-form' }, h('b', { textContent: e.id ? 'Change it' : 'Something new' }), field('title', 'What', h('input', { value: e.title || '', required: true, maxLength: 150 })), field('date', e.repeat ? 'First day' : 'Day', h('input', { type: 'date', value: e.first || picked, required: true })),
      h('div', { className: 'pl-two' }, field('time', 'From (empty: all day)', h('input', { type: 'time', value: e.time || '' })), field('end_time', 'Until', h('input', { type: 'time', value: e.endTime || '' })), field('days', 'How many days', h('input', { type: 'number', min: 1, max: 365, value: e.days || 1 }))),
      field('where', 'Where', h('input', { value: e.where || '', maxLength: 300 })), field('notes', 'Notes', h('textarea', { value: e.notes || '', rows: 2, maxLength: 500 })), h('div', { className: 'pl-two' }, field('repeat', 'Repeats', pick(Object.entries(REPEAT), e.repeat || '')), field('remind_minutes', 'Reminder', pick(REMIND, e.id ? String(e.remind ?? '') : '30'))),
      h('div', { className: 'pl-btns' }, h('button', { type: 'submit', className: 'on', textContent: 'Save' }), btn('Cancel', () => { editing = null; draw(); })));
    const shape = () => { f.end_time.parentNode.hidden = !f.time.value; f.days.parentNode.hidden = !!f.time.value; }; f.time.oninput = shape; shape();
    form.onsubmit = async (ev) => { ev.preventDefault(); const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value])); v.repeat ||= 'none'; if (v.time) delete v.days; else v.end_time = ''; if (await post('event', { ...v, id: e.id })) { editing = null; if (!v.date.startsWith(month)) month = v.date.slice(0, 7); picked = v.date; draw(); } };
    if (!e.id) setTimeout(() => f.title.focus(), 50); return form;
  }

  // ---------- lists ----------
  async function drawLists() {
    const { lists, agents } = await get('/api/planner/lists'), today = new Date().toLocaleDateString('en-CA'), name = (id) => agents.find((a) => a.id === id), change = async (data, url = 'item') => { if (await post(url, data)) { open = null; draw(); } };
    const adder = (label, hint, fn) => { const i = h('input', { placeholder: hint, ariaLabel: hint, maxLength: 300 }), f = h('form', { className: 'pl-add' }, i, h('button', { type: 'submit', textContent: label })); f.onsubmit = async (e) => { e.preventDefault(); const t = i.value.trim(); if (t && await fn(t)) { i.value = ''; await draw(); [...body.querySelectorAll('.pl-add input')].find((x) => x.placeholder === hint)?.focus({ preventScroll: true }); } }; return f; };
    const line = (i) => {
      const who = name(i.who), tick = h('input', { type: 'checkbox', checked: !!i.done, ariaLabel: i.text, onchange: () => change({ id: i.id, done: !i.done }) });
      const li = h('div', { className: `pl-item${i.done ? ' done' : ''}` }, tick, h('button', { type: 'button', className: 'pl-text', title: 'Change it', onclick: () => { open = open === i.id ? null : i.id; draw(); } }, i.text, i.due && h('span', { className: `pl-tag${!i.done && i.due < today ? ' late' : ''}`, textContent: say(i.due, { day: 'numeric', month: 'short' }) }), who && h('span', { className: 'pl-tag', textContent: `${who.icon} ${who.name}` })), who && !i.done && btn('▶', () => { close(); ask(who.id, `Please do this job from the board now: "${i.text}". Tick it off when it is really done.`); }, { title: `Ask ${who.name} to do it now` }));
      if (open !== i.id) return li; const t = h('input', { value: i.text, maxLength: 300, ariaLabel: 'Text' }), d = h('input', { type: 'date', value: i.due || '', ariaLabel: 'Due' }), w = h('select', { ariaLabel: 'Who' }, h('option', { value: '', textContent: 'For me' }), agents.map((a) => h('option', { value: a.id, textContent: `${a.icon} ${a.name}` }))); w.value = who ? i.who : '';
      const f = h('form', { className: 'pl-form' }, t, h('div', { className: 'pl-two' }, d, w), h('div', { className: 'pl-btns' }, h('button', { type: 'submit', className: 'on', textContent: 'Save' }), btn('Remove', () => change({ id: i.id, remove: true })))); f.onsubmit = (e) => { e.preventDefault(); change({ id: i.id, text: t.value, due: d.value, who: w.value }); }; return [li, f];
    };
    return [h('div', { className: 'pl-lists' }, lists.map((l) => { const todo = l.items.filter((i) => !i.done), done = l.items.filter((i) => i.done); return h('section', { className: 'pl-card' }, h('h3', {}, h('span', { className: 'grow', textContent: l.name }), h('span', { className: 'dim small', textContent: todo.length || '' }), btn('✕', () => { if (confirm(`Delete the list "${l.name}"${l.items.length ? ` with ${l.items.length} things on it` : ''}? This can't be undone.`)) change({ id: l.id }, 'list/delete'); }, { title: 'Delete this list', className: 'pl-link' })), todo.flatMap(line), adder('+', `Add to ${l.name}`, (text) => post('item', { list: l.id, text })), done.length > 0 && h('details', { open: done.some((i) => i.id === open) }, h('summary', { className: 'dim small', textContent: `Done (${done.length})` }), done.slice().reverse().flatMap(line))); }),
      h('section', { className: 'pl-card pl-new' }, h('h3', { textContent: lists.length ? 'New list' : 'Your first list' }), adder('Make', 'Name, e.g. Shopping', (n) => post('list', { name: n })))) ];
  }
  // something changed elsewhere (an agent, another window): shown at once, but never while he is typing
  const typing = () => editing || open || (box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox' && document.activeElement.value);
  box.addEventListener('focusout', () => setTimeout(() => { if (stale && !box.hidden && !typing()) draw(); }, 200));
  return { refresh() { if (box.hidden) return; if (typing()) stale = true; else draw(); } };
}
