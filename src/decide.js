// Laya, a decision model, as a second opinion on the agents' steps: "is this part of what Chris asked for?"
// It runs in its own Python folder (.laya, set up with: py -3.12 -m venv .laya && .laya\Scripts\pip install laya)
// through src/tools/laya_check.py, loaded once in the background when the server starts (about a minute).
// Until it is ready, or if it isn't installed, checks give null and everything works as before.
// Off unless .env has LAYA=on (Chris's choice, 27 December 2026: it kept holding ordinary browser steps, and he had said yes
// to nearly all of them). Steps that buy, send, post, delete or sign in have their own cards and don't need it. Laya: https://github.com/NandhaKishorM/laya (Apache-2.0, Convai Innovations).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PY = path.join(ROOT, '.laya', 'Scripts', 'python.exe');
const SCRIPT = path.join(ROOT, 'src', 'tools', 'laya_check.py');
let proc = null, ready = false, nextId = 1, failed = '';
const waiting = new Map(); // id -> resolve

/** Off-task: below this, the step is most likely not part of the request. Fits: above this. */
export const OFF_TASK = 0.3, FITS = 0.6;

export function startDecider() {
  if (!/^(on|true|1|yes)$/i.test(process.env.LAYA || '') || !fs.existsSync(PY)) return false;
  proc = spawn(PY, [SCRIPT], { cwd: ROOT, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1' } });
  proc.on('error', (e) => { failed = e.message; ready = false; });
  proc.on('exit', () => { ready = false; proc = null; for (const r of waiting.values()) r(null); waiting.clear(); });
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.ready) { ready = true; console.log('  decisions: Laya is checking the agents\' steps'); return; }
    if (m.error && m.id == null) { failed = m.error; console.warn('[laya]', m.error); return; }
    const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(typeof m.p === 'number' ? m.p : null); }
  });
  return true;
}
export const deciderReady = () => ready;

/**
 * How likely a step is part of what Chris asked: { p, verdict: 'fits' | 'off-task' | 'unsure', text } or null
 * (not ready, too slow, or nothing to compare with).
 */
export async function checkStep(request, step, ms = 3000) {
  request = String(request || '').replace(/^(\[[^\]]*\]\n)+/, '').trim();
  if (!ready || !proc || !request || !step) return null;
  const id = nextId++;
  const p = await new Promise((resolve) => {
    waiting.set(id, resolve);
    setTimeout(() => { if (waiting.delete(id)) resolve(null); }, ms);
    proc.stdin.write(JSON.stringify({ id, request, step }) + '\n');
  });
  if (p == null) return null;
  const verdict = p < OFF_TASK ? 'off-task' : p > FITS ? 'fits' : 'unsure';
  const pct = Math.round(p * 100);
  const text = verdict === 'off-task' ? `⚠️ Laya: this doesn't look like part of what you asked (${pct}% likely)`
    : verdict === 'fits' ? `✓ Laya: fits what you asked (${pct}% likely)` : `Laya isn't sure this is part of what you asked (${pct}% likely)`;
  return { p, verdict, text };
}

export function stopDecider() { try { proc?.kill(); } catch { /* already gone */ } }
