// The screen glow: a neon light around the edges of every screen while an agent is looking at Chris's screen (reading
// it as text, see apps.js lookAtScreen, or working an app's buttons), so he always knows. screen-glow.ps1 draws it
// (click-through, always on top, left out of screenshots and screen shares). SCREEN_GLOW=off turns the glow off;
// SCREEN_GLOW_COLOUR=#rrggbb picks its colour (default cyan).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screen-glow.ps1');
let proc = null, ready = null, lines = [], waiters = [];
function helper() {
  if (process.platform !== 'win32') return Promise.reject(new Error('Seeing the screen only works on Windows.'));
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    proc = p;
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    p.on('error', (e) => { ready = null; reject(e); });
    p.on('exit', () => { proc = null; ready = null; for (const w of waiters) w.reject(new Error(`the screen helper stopped${err ? `: ${err.trim().slice(-300)}` : ''}`)); waiters = []; reject(new Error(`the screen helper did not start${err ? `: ${err.trim().slice(-300)}` : ''}`)); });
    createInterface({ input: p.stdout }).on('line', (line) => {
      const l = line.replace(/^\uFEFF/, '').trim();
      if (l === 'ready') return resolve();
      const w = waiters.shift(); if (!w) return;
      clearTimeout(w.timer);
      if (l.startsWith('error')) w.reject(new Error(l.slice(6))); else w.resolve(l);
    });
  });
  return ready;
}
async function say(cmd, timeoutMs = 20000) {
  await helper();
  return new Promise((resolve, reject) => {
    const w = { resolve, reject, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`the screen helper took too long (${cmd.split(' ')[0]})`)); }, timeoutMs) };
    waiters.push(w);
    proc.stdin.write(cmd + '\n');
  });
}

// The glow stays on while anyone is looking (several looks can overlap), and for at least 2.5 s so it's seen.
let lookers = 0, offTimer = null, onSince = 0;
const glowWanted = () => !/^(off|false|0|no)$/i.test(process.env.SCREEN_GLOW || '');
export async function glowOn() {
  if (!glowWanted()) return;
  clearTimeout(offTimer);
  if (lookers++ === 0) { onSince = Date.now(); await say(`on ${process.env.SCREEN_GLOW_COLOUR || '#00e5ff'}`).catch((e) => console.warn('[screen] glow:', e.message)); }
}
export function glowOff() {
  if (!glowWanted() || lookers === 0) return;
  if (--lookers > 0) return;
  offTimer = setTimeout(() => { if (lookers === 0) say('off').catch(() => {}); }, Math.max(600, 2500 - (Date.now() - onSince)));
}
/** While fn runs, the screen glows. */
export async function whileLooking(fn) { await glowOn(); try { return await fn(); } finally { glowOff(); } }

// The button numbers on the screen itself, at each button (from the latest list), so Chris sees which is which.
// They go when a new list replaces them, or after SCREEN_NUMBERS_S seconds (default 120; 0 turns them off).
let labelTimer = null;
const numbersFor = () => Number(process.env.SCREEN_NUMBERS_S ?? 120);
export function showNumbers(buttons) {
  if (process.platform !== 'win32' || !numbersFor()) return;
  clearTimeout(labelTimer);
  const items = buttons.filter((b) => b.box?.length === 4 && b.box[2] > 0 && b.box[3] > 0).slice(0, 300)
    .map((b) => [b.num, ...b.box.map((v) => Math.round(v))].join(',')).join(';');
  say(items ? `labels ${items}` : 'labels clear').catch((e) => console.warn('[screen] numbers:', e.message));
  labelTimer = setTimeout(clearNumbers, numbersFor() * 1000);
}
export function clearNumbers() { clearTimeout(labelTimer); if (proc) say('labels clear').catch(() => {}); }

export function stopScreen() { try { proc?.stdin.write('quit\n'); proc?.stdin.end(); } catch {} setTimeout(() => { try { proc?.kill(); } catch {} }, 1500); }
