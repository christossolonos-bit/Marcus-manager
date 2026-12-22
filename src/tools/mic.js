// The PC microphone for hands-free talking: mic_listen.py listens to the Windows microphone itself, so Chris is
// heard whichever window is in front and while an agent is working (Edge's own speech recognition stops then).
// Each sentence comes back as text and goes to the open page, which handles it like anything it hears.
// Speech -> text: NVIDIA Nemotron ASR (free trial) when NVIDIA has it running, else faster-whisper on the GPU.
// PC_MIC=off turns it off (the page then uses Edge's recognition); MIC_PYTHON picks the Python to run it with.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mic_listen.py');
let proc = null, ready = false, wanted = false, device = '', engine = '', paused = false, fails = 0, lastError = '';
let by = ''; // who turned it on: 'page', or 'robot' (the desktop theme's)
let emit = () => {};

export const pcMicWanted = () => process.platform === 'win32' && !/^(off|false|0|no)$/i.test(process.env.PC_MIC || '');

/** send(event): passes { type: 'mic', … } events on (to the open pages). */
export function initMic(send) { emit = send; }

export function micState() {
  return { type: 'mic', available: pcMicWanted(), on: wanted, by, ready, device, engine, paused, error: lastError || undefined };
}
const tell = () => emit(micState());

function launch() {
  if (proc || !wanted) return;
  ready = false; lastError = '';
  const p = spawn(process.env.MIC_PYTHON || 'python', ['-u', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  proc = p;
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
  p.on('error', (e) => { lastError = `could not start Python: ${e.message}`; console.warn('[pc mic]', lastError); });
  createInterface({ input: p.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.ready) {
      ready = true; fails = 0; device = m.device || ''; engine = m.nemotron ? 'Nemotron ASR, GPU backup' : m.gpu ? 'GPU' : 'CPU';
      console.log(`  pc mic: listening on "${device}" (${engine})`);
      if (paused) p.stdin.write('pause\n');
      return tell();
    }
    if (m.error) { lastError = m.error; console.warn('[pc mic]', m.error); return tell(); }
    if (m.note) return console.log('  pc mic:', m.note);
    if (m.speaking !== undefined) return emit({ type: 'mic-speaking', on: !!m.speaking });
    if (m.text) {
      if (process.env.DEBUG_MIC) console.log(`  pc mic heard (${m.via}, ${m.ms} ms): ${m.text}`);
      emit({ type: 'heard', id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: m.text, via: m.via });
    }
  });
  p.on('exit', (code) => {
    if (proc === p) proc = null;
    ready = false;
    if (!wanted) return tell();
    if (!lastError && err.trim()) lastError = err.trim().split('\n').pop().slice(0, 200);
    tell();
    if (++fails > 4) return console.warn(`[pc mic] stopped (exit ${code})${lastError ? `: ${lastError}` : ''}`);
    setTimeout(launch, 3000 * 2 ** fails).unref?.();
  });
}

/** Turns listening on or off (the page's 🎙 button). */
export function setMic(on, who = 'page') {
  if (!pcMicWanted()) return micState();
  wanted = !!on; by = who;
  if (wanted) { fails = 0; launch(); }
  else { try { proc?.stdin.write('quit\n'); } catch { /* gone */ } setTimeout(() => { try { proc?.kill(); } catch { /* gone */ } }, 1500).unref?.(); }
  tell();
  return micState();
}

/** Stops listening for a moment (while Marcus plays a sound the page wants ignored); resume() goes on. */
export function pauseMic(p) {
  paused = !!p;
  try { proc?.stdin.write(paused ? 'pause\n' : 'resume\n'); } catch { /* not running */ }
}

process.on('exit', () => { try { proc?.kill(); } catch { /* gone */ } });
