// Agents store: one JSON file per agent in data/agents/.
// The main assistant is the agent "main"; helpers are created by talking to it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let DIR, ARCHIVE;
const cache = new Map();

// Every open page and the desktop panel show the list of agents. When what they show changes (an agent made, renamed,
// changed or removed, from any chat, by voice or by a button), they are told, so nobody looks at an old list.
let listChanged = () => {};
export function onAgentsChange(fn) { listChanged = fn; }
const shown = (a) => a && JSON.stringify([a.name, a.icon, a.job, a.voice]);
const lastShown = new Map();

export function initAgents(dataDir, mainName) {
  DIR = path.join(dataDir, 'agents');
  ARCHIVE = path.join(DIR, 'archive');
  fs.mkdirSync(ARCHIVE, { recursive: true });
  for (const f of fs.readdirSync(DIR)) {
    if (!f.endsWith('.json')) continue;
    try { const a = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); a.allow ||= []; a.activity ||= []; cache.set(a.id, a); lastShown.set(a.id, shown(a)); } catch (e) { console.error('[agents] bad file', f, e.message); }
  }
  if (!cache.has('main')) {
    const main = blank({ id: 'main', name: mainName, icon: '✨', job: 'Chris\'s main assistant. Talks with him live and creates and coordinates his helper agents.' });
    main.main = true;
    // step 1 kept the main chat in data/history.json: bring it over once
    const old = path.join(dataDir, 'history.json');
    if (fs.existsSync(old)) {
      try {
        for (const m of JSON.parse(fs.readFileSync(old, 'utf8'))) {
          if (m.role === 'user') main.turns.push({ at: m.at, user: m.content, image: m.image, source: m.source, steps: [], reply: '' });
          else if (main.turns.length) main.turns[main.turns.length - 1].reply = m.content;
        }
        fs.renameSync(old, path.join(dataDir, 'history-step1.json'));
      } catch { /* start fresh */ }
    }
    save(main);
  }
  const main = cache.get('main');
  // ASSISTANT_NAME names the main assistant, unless Chris has since renamed it in chat.
  if (!main.renamed && main.name !== mainName) { main.name = mainName; save(main); }
}

function blank({ id, name, icon, job, sources = '', rules = [], voice = '', askFirst = false }) {
  return {
    id, name, icon: icon || '🤖', job, sources, rules, voice, ...(askFirst ? { askFirst: true } : {}),
    memory: [],          // { at, kind: fact|preference|log, text }
    allow: [],           // approval keys Chris chose "Always allow" for
    activity: [],        // { at, tool, text, status }
    turns: [],           // { at, user, from, image, source, steps: [openai messages], reply, interrupted }
    created: new Date().toISOString(),
  };
}

function save(agent) {
  agent.updated = new Date().toISOString();
  agent.turns = agent.turns.slice(-300);
  agent.memory = agent.memory.slice(-300);
  agent.activity = (agent.activity || []).slice(-200);
  cache.set(agent.id, agent);
  fs.writeFileSync(path.join(DIR, `${agent.id}.json`), JSON.stringify(agent, null, 1));
  if (lastShown.get(agent.id) !== shown(agent)) { lastShown.set(agent.id, shown(agent)); listChanged(); }
}

function slug(name) {
  const base = String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'agent';
  return cache.has(base) || base === 'main' || base === 'archive' ? `${base}-${crypto.randomBytes(2).toString('hex')}` : base;
}

const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const cleanRules = (r) => (Array.isArray(r) ? r : r ? [r] : []).map((x) => clip(x, 300)).filter(Boolean).slice(0, 30);

export function listAgents() {
  return [...cache.values()]
    .sort((a, b) => (a.main ? -1 : b.main ? 1 : a.created.localeCompare(b.created)))
    .map(({ id, name, icon, job, voice, main, turns, updated }) => ({ id, name, icon, job, voice, main: !!main, turns: turns.length, updated }));
}

export const getAgent = (id) => cache.get(id) || null;

/** Finds an agent by id, name or icon, forgiving about case. */
export function findAgent(ref) {
  if (!ref) return null;
  const r = String(ref).trim().toLowerCase();
  return cache.get(r) || [...cache.values()].find((a) => a.name.toLowerCase() === r || a.icon === ref)
    || [...cache.values()].find((a) => !a.main && a.name.toLowerCase().includes(r)) || null;
}

export function createAgent({ name, icon, job, sources, rules, voice, askFirst }) {
  name = clip(name, 40);
  if (!name || !clip(job, 1)) throw new Error('An agent needs a name and a job.');
  if (findAgent(name) && findAgent(name).name.toLowerCase() === name.toLowerCase()) throw new Error(`There is already an agent called ${name}, and it is in Chris's list. Nothing new was made; use update_agent to change it.`);
  if (listAgents().length > 40) throw new Error('That is the 40 agent limit. Archive one first.');
  const agent = blank({ id: slug(name), name, icon: clip(icon, 8), job: clip(job, 1500), sources: clip(sources, 800), rules: cleanRules(rules), voice: clip(voice, 30), askFirst: !!askFirst });
  save(agent);
  return agent;
}

export function updateAgent(id, patch) {
  const a = cache.get(id);
  if (!a) throw new Error('No such agent');
  if (patch.name != null && !a.main) a.name = clip(patch.name, 40) || a.name;
  if (patch.icon != null) a.icon = clip(patch.icon, 8) || a.icon;
  if (patch.job != null && !a.main) a.job = clip(patch.job, 1500) || a.job;
  if (patch.sources != null) a.sources = clip(patch.sources, 800);
  if (patch.voice != null) a.voice = clip(patch.voice, 30);
  if (patch.model != null) a.model = ['big', 'small'].includes(patch.model) ? patch.model : undefined;
  if (patch.rules != null) a.rules = cleanRules(patch.rules);
  // ask Chris before every action (approval cards): see permit() in tools/index.js
  if (typeof patch.askFirst === 'boolean') { if (patch.askFirst) a.askFirst = true; else delete a.askFirst; }
  if (Array.isArray(patch.allow)) a.allow = patch.allow.filter((k) => typeof k === 'string').slice(0, 50);
  for (const r of cleanRules(patch.add_rules)) if (!a.rules.includes(r)) a.rules.push(r);
  if (patch.remove_rules) {
    const drop = cleanRules(patch.remove_rules).map((x) => x.toLowerCase());
    a.rules = a.rules.filter((r) => !drop.some((d) => r.toLowerCase().includes(d) || d.includes(r.toLowerCase())));
  }
  save(a);
  return a;
}

export function remember(id, kind, text, own = false) {
  const a = cache.get(id);
  text = clip(text, 500);
  if (!a || !text) return null;
  if (kind === 'rule') { if (!a.rules.includes(text)) a.rules.push(text); }
  else {
    kind = ['fact', 'preference', 'log'].includes(kind) ? kind : 'fact';
    const same = a.memory.find((m) => m.text.toLowerCase() === text.toLowerCase());
    if (same) { same.used = (same.used || 0) + 1; same.lastUsed = new Date().toISOString(); if (own) same.own = true; } // said again: held more strongly
    else a.memory.push({ at: new Date().toISOString(), kind, text, ...(own ? { own: true } : {}) });
  }
  save(a);
  return kind;
}

/** Saves an agent after its memories' use counts changed. */
export function saveAgent(id) { const a = cache.get(id); if (a) save(a); }

export function forget(id, text) {
  const a = cache.get(id);
  const t = clip(text, 300).toLowerCase();
  if (!a || !t) return 0;
  const before = a.memory.length + a.rules.length;
  a.memory = a.memory.filter((m) => !m.text.toLowerCase().includes(t));
  a.rules = a.rules.filter((r) => !r.toLowerCase().includes(t));
  save(a);
  return before - a.memory.length - a.rules.length;
}

export function removeMemory(id, index) {
  const a = cache.get(id);
  if (!a || !a.memory[index]) return false;
  a.memory.splice(index, 1); save(a); return true;
}

/** A helper's finished work, for the main assistant to know about (kept: the last 40). */
export function addTeamReport(report) {
  const main = cache.get('main');
  if (!main) return;
  main.teamReports = [...(main.teamReports || []), { at: new Date().toISOString(), ...report }].slice(-40);
  save(main);
}

/** An agent's own thoughts (notes it wrote beside a routine's message): shown in the page's Thoughts box, never sent. */
export function addThought(id, thought) {
  const a = cache.get(id);
  if (!a) return null;
  const t = { at: new Date().toISOString(), ...thought };
  a.thoughts = [...(a.thoughts || []), t].slice(-20); save(a);
  return t;
}

export function addTurn(id, turn) {
  const a = cache.get(id);
  if (!a) return;
  a.turns.push(turn); save(a);
}

/** Starts a fresh conversation; the old one is kept in data/agents/archive. Memory and rules stay. */
export function clearChat(id) {
  const a = cache.get(id);
  if (!a) return;
  if (a.turns.length) fs.writeFileSync(path.join(ARCHIVE, `${id}-chat-${Date.now()}.json`), JSON.stringify(a.turns, null, 1));
  a.turns = []; save(a);
}

/** Renames an agent (the main assistant too). Names must be unique. */
export function renameAgent(id, newName) {
  const a = cache.get(id);
  if (!a) throw new Error('No such agent');
  const name = clip(String(newName || '').replace(/[\r\n]/g, ' ').trim(), 40);
  if (!name) throw new Error('The new name is empty.');
  const taken = [...cache.values()].find((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase());
  if (taken) throw new Error(`Another agent is already called ${taken.name}.`);
  const old = a.name;
  a.name = name;
  if (a.main) a.renamed = true;
  save(a);
  return { old, agent: a };
}

/** Archives an agent (moved out of the list, never erased). */
export function archiveAgent(id) {
  const a = cache.get(id);
  if (!a || a.main) throw new Error('The main assistant cannot be archived');
  fs.renameSync(path.join(DIR, `${id}.json`), path.join(ARCHIVE, `${id}-${Date.now()}.json`));
  cache.delete(id); lastShown.delete(id); listChanged();
}

/** Deletes an agent for good: its file and its archived chats are erased (Chris presses Delete and confirms). */
export function deleteAgent(id) {
  const a = cache.get(id);
  if (!a) throw new Error('No such agent');
  if (a.main) throw new Error('The main assistant cannot be deleted');
  fs.rmSync(path.join(DIR, `${id}.json`), { force: true });
  const chats = new RegExp(`^${id.replace(/[^a-z0-9-]/g, '')}-chat-\\d+\\.json$`);
  for (const f of fs.readdirSync(ARCHIVE)) if (chats.test(f)) fs.rmSync(path.join(ARCHIVE, f), { force: true });
  cache.delete(id); lastShown.delete(id); listChanged();
  return a.name;
}

export function logActivity(id, tool, text, status = 'done') {
  const a = cache.get(id);
  if (!a) return;
  a.activity.push({ at: new Date().toISOString(), tool, text: clip(text, 300), status });
  save(a);
}

export function allowAlways(id, key) {
  const a = cache.get(id);
  if (!a || a.allow.includes(key)) return;
  a.allow.push(key); save(a);
}
