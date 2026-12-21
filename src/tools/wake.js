// The wake word for the screens: after Chris has been away from the mouse and keyboard for a minute, wake-word.ps1
// listens (Windows' own offline recognizer, no audio leaves the PC) for "Marcus, wake up", "Hey Marcus" or
// "Marcus, I'm back", and turns the screens back on just as they were. While he uses the PC it doesn't listen.
// WAKE_WORD=off turns it off; WAKE_IDLE_SEC changes the minute; WAKE_CONFIDENCE (0..1) how sure a lone name must be.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'wake-word.ps1');
let proc = null, stopped = false, fails = 0;

export const wakeWordWanted = () => process.platform === 'win32' && !/^(off|false|0|no)$/i.test(process.env.WAKE_WORD || '');

/** names(): the main agent's name(s) to listen for; onWake(phrase): called each time the screens are woken. */
export function startWakeWord({ names, onWake }) {
  if (!wakeWordWanted() || proc) return false;
  stopped = false;
  const list = [...new Set(names().map((n) => String(n || '').replace(/[^\p{L}\p{N} '-]/gu, '').trim()).filter(Boolean))];
  if (!list.length) return false;
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT,
    '-Names', list.join('|'), '-ParentPid', String(process.pid)];
  const idle = Number(process.env.WAKE_IDLE_SEC); if (idle >= 5) args.push('-IdleSec', String(Math.round(idle)));
  const sure = Number(process.env.WAKE_CONFIDENCE); if (sure > 0 && sure < 1) args.push('-MinConfidence', String(sure));
  const p = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  proc = p;
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-800); });
  p.on('error', (e) => console.warn('[wake word] could not start:', e.message));
  createInterface({ input: p.stdout }).on('line', (line) => {
    const l = line.replace(/^\uFEFF/, '').trim();
    if (l === 'ready') { fails = 0; return console.log(`  wake word: say "Hey ${list[0]}" or "${list[0]}, wake up" to turn the screens back on`); }
    if (l.startsWith('error')) return console.warn('[wake word]', l.slice(6));
    const m = /^woke (\S+) (.+)$/.exec(l);
    if (m) { try { onWake?.(m[2], Number(m[1])); } catch { /* ignore */ } }
  });
  p.on('exit', () => {
    if (proc === p) proc = null;
    if (stopped) return;
    // no microphone yet, or it stopped: try again a few times, slower each time
    if (++fails > 5) return console.warn(`[wake word] stopped${err ? `: ${err.trim().slice(-200)}` : ''}`);
    setTimeout(() => startWakeWord({ names, onWake }), Math.min(10 * 60_000, 15_000 * 2 ** fails)).unref?.();
  });
  return true;
}

export function stopWakeWord() {
  stopped = true;
  try { proc?.kill(); } catch { /* gone */ }
  proc = null;
}
process.on('exit', stopWakeWord);
