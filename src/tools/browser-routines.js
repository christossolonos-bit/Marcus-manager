// Browser routines: the steps Marcus took in his browser window, saved under a name and done again later,
// the same way app routines work (apps.js). "Save that as check my orders" keeps the last steps (from the last
// 15 minutes): the sites opened, the items clicked and the boxes typed into, by what they say rather than by
// their numbers, since the numbers change from visit to visit. "Do check my orders" runs them again.
// Passwords are never kept: the browser tools refuse to type into those boxes in the first place.
import fs from 'node:fs';
import path from 'node:path';
import * as br from './browser.js';

let DIR = '';
export function initBrowserRoutines(dataDir) { DIR = path.join(dataDir, 'browser-routines'); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 60) || 'routine';
const fileOf = (name) => path.join(DIR, `${slug(name)}.json`);

// ---------- what was done lately ----------
let steps = [];
/** Called by the browser tools after each step that worked. */
export function rememberBrowserStep(step) {
  // pressing an ad's Skip button on YouTube is kept as the careful skip, not as a click on whatever is there then
  if (step.op === 'click' && /youtube\.com/.test(step.at || '') && /^button:\s*skip( ad| ads)?\b/i.test(step.label || '') && !/navigation/i.test(step.label)) step = { op: 'skip_ad' };
  if (steps.length && Date.now() - steps.at(-1).t > 15 * 60_000) steps = [];
  if (step.op === 'open' && !step.newTab && steps.at(-1)?.op === 'open') steps.pop(); // opened again straight away: only the last counts
  steps.push({ ...step, t: Date.now() });
  if (steps.length > 60) steps = steps.slice(-60);
}

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const shown = (label) => String(label || '').replace(/\s*\(hint: [^)]*\)/, '');
export function stepText(s) {
  switch (s.op) {
    case 'open': return `open ${host(s.url)}${s.newTab ? ' in a new tab' : ''}`;
    case 'click': return `click "${shown(s.label)}"`;
    case 'type': return `type "${s.text}" into "${shown(s.label)}"${s.enter ? ' and press Enter' : ''}`;
    case 'scroll': return `scroll ${s.direction}`;
    case 'back': return 'go back';
    case 'tab': return `switch to the "${s.tab}" tab`;
    case 'skip_ad': return 'skip the YouTube ad (waits for its Skip button to be ready)';
    default: return s.op;
  }
}

// ---------- saved routines ----------
export function browserRoutines() {
  if (!DIR || !fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; } }).filter(Boolean);
}
export const findBrowserRoutine = (name) => browserRoutines().find((r) => slug(r.name) === slug(name));

export function saveBrowserRoutine(name, n) {
  if (steps.length && Date.now() - steps.at(-1).t > 15 * 60_000) steps = [];
  let keep = steps.slice(-(Number(n) || steps.length)).map(({ t, ...s }) => s);
  // a routine that doesn't open a site first runs on whatever page is open then (e.g. "skip ad" on any video)
  keep = keep.map(({ at, ...s }) => s);
  if (!keep.length) return 'Nothing to save: nothing was opened, clicked or typed in the browser in the last 15 minutes.';
  const title = String(name || '').trim();
  if (!title) return 'Give the routine a name (ask Chris what to call it).';
  const replaced = fs.existsSync(fileOf(title));
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileOf(title), JSON.stringify({ name: title, steps: keep, made: new Date().toISOString() }, null, 2));
  steps = [];
  return `Saved browser routine "${title}"${replaced ? ' (it replaced the one with that name)' : ''}:\n${keep.map((s, i) => `${i + 1}. ${stepText(s)}`).join('\n')}`;
}

export function deleteBrowserRoutine(name) {
  const f = fileOf(name);
  if (!fs.existsSync(f)) return `No browser routine "${name}".`;
  fs.unlinkSync(f); return `Deleted the browser routine "${name}".`;
}

// ---------- doing one again ----------
/** The item on the page now that says what the saved one said (waits a little for a page that is still loading). */
async function findItem(label, ms = 15_000) {
  const want = norm(label);
  for (const until = Date.now() + ms; ;) {
    const page = await br.look();
    const labels = page.items.map((l) => norm(br.itemLabel(l)));
    let k = labels.findIndex((l) => l === want);
    if (k < 0 && want) {
      // close enough: one says the other with a little more ("Skip" then, "Skip Ad" now); the closest in length wins
      const near = labels.map((l, i) => [l, i]).filter(([l]) => (l.includes(want) || (l.length > 6 && want.includes(l))) && Math.abs(l.length - want.length) <= Math.max(4, want.length * 0.3))
        .sort((x, y) => Math.abs(x[0].length - want.length) - Math.abs(y[0].length - want.length));
      if (near.length === 1 || (near.length > 1 && Math.abs(near[0][0].length - want.length) < Math.abs(near[1][0].length - want.length))) k = near[0][1];
    }
    if (k >= 0) return k + 1;
    if (Date.now() > until) return 0;
    await sleep(700);
  }
}

/** Runs a saved routine. onStep(text) is told about each step as it is done. Returns the report and the page it ended on. */
export async function runBrowserRoutine(r, { signal, onStep } = {}) {
  const out = [];
  for (const [i, s] of r.steps.entries()) {
    if (signal?.aborted) { out.push(`(stopped by Chris before step ${i + 1})`); break; }
    try {
      if (s.op === 'open') { await br.checkUrl(s.url); s.newTab ? await br.openInNewTab(s.url) : await br.open(s.url); }
      else if (s.op === 'click' || s.op === 'type') {
        const n = await findItem(s.label);
        if (!n) throw new Error(`"${s.label}" isn't on the page now (waited 15 seconds)`);
        if (s.op === 'click') await br.click(n);
        else {
          const info = await br.info(n);
          if (info.type === 'password') throw new Error('that is a password box now, so Chris types it himself');
          await br.type(n, s.text, { submit: !!s.enter });
        }
      } else if (s.op === 'scroll') await br.scroll(s.direction);
      else if (s.op === 'back') await br.back();
      else if (s.op === 'skip_ad') { const r2 = await br.skipYoutubeAd({ signal }); if (!r2.ok) throw new Error(r2.text); }
      else if (s.op === 'tab') { const { page } = await br.switchTab(s.tab); if (!page) throw new Error(`no tab matches "${s.tab}"`); }
      out.push(`${i + 1}. ${stepText(s)}`);
      onStep?.(stepText(s));
      await sleep(500);
    } catch (e) {
      out.push(`${i + 1}. ${stepText(s)}: FAILED, ${e.message}`);
      return { text: `Browser routine "${r.name}" stopped at step ${i + 1}:\n${out.join('\n')}`, page: await br.look().catch(() => null), ok: false };
    }
  }
  return { text: `Browser routine "${r.name}" done:\n${out.join('\n')}`, page: await br.look().catch(() => null), ok: true };
}
