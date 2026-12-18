// The HUD wallpaper: when the assistant starts, the desktop shows a holographic "online" screen (an original design:
// glowing rings, the main agent's name, panels with the PC's readings and the agents, and a glowing frame behind each
// desktop icon). It is redrawn every few minutes with fresh readings. Chris's own wallpaper comes back when the
// assistant stops, however it stops: a small watcher waits for the server to end and puts it back.
// WALLPAPER=off turns it off; WALLPAPER_COLOUR=#rrggbb picks the colour; WALLPAPER_EVERY_MIN (default 5, 0: drawn once).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'wallpaper.ps1');
let DIR = '', STATE = '', started = '', timer = null, getInfo = null, flip = 0;
const run = (args, ms = 60000) => new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], { windowsHide: true, timeout: ms }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n')[0].slice(0, 300))) : resolve(String(out).trim())));
});
const wanted = () => process.platform === 'win32' && !/^(off|false|0|no)$/i.test(process.env.WALLPAPER || '');

/** info(): { title, agents: [{ name, status }], pc: { cpu, gpuC, gpuLoad, memPct, drive, driveFreeGB, driveFreePct } } */
export async function startWallpaper(dataDir, info, timezone) {
  if (!wanted()) return false;
  DIR = path.join(dataDir, 'wallpaper');
  fs.mkdirSync(DIR, { recursive: true });
  STATE = path.join(DIR, 'own-wallpaper.json');
  getInfo = info;
  started = new Date().toLocaleString('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', ' ·');
  await draw(timezone);
  // the watcher: puts Chris's own wallpaper back when this server ends (also when it is closed by force)
  const w = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, 'watch', String(process.pid), STATE], { detached: true, stdio: 'ignore', windowsHide: true });
  w.on('error', () => {}); w.unref();
  const every = Number(process.env.WALLPAPER_EVERY_MIN ?? 5);
  if (every > 0) timer = setInterval(() => draw(timezone).catch(() => {}), every * 60000);
  return true;
}

async function draw(timezone) {
  const i = await getInfo();
  const now = new Date().toLocaleString('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' });
  const pc = i.pc || {};
  const left = [];
  if (pc.cpu != null) left.push(`Processor|${pc.cpu}%|${pc.cpu}`);
  if (pc.gpuC != null || pc.gpuLoad != null) left.push(`Graphics card|${[pc.gpuC != null ? `${pc.gpuC}°C` : '', pc.gpuLoad != null ? `${pc.gpuLoad}%` : ''].filter(Boolean).join(' · ')}|${pc.gpuLoad ?? ''}`);
  if (pc.memPct != null) left.push(`Memory|${pc.memPct}% used|${pc.memPct}`);
  if (pc.drive) left.push(`Drive ${pc.drive}|${pc.driveFreeGB} GB free|${100 - pc.driveFreePct}`);
  const body = {
    title: i.title, subtitle: `Systems online  ·  since ${started}`, accent: process.env.WALLPAPER_COLOUR || '#00d8ff', seed: Date.now() % 100000,
    left: { title: 'System', rows: left },
    right: { title: 'Agents', rows: i.agents.slice(0, 8).map((a) => `${a.name}|${a.status}`) },
    footer: `Updated ${now}`,
  };
  const infoFile = path.join(DIR, 'info.json');
  fs.writeFileSync(infoFile, JSON.stringify(body));
  // two picture files in turn, so Windows sees a new one each time
  const out = path.join(DIR, `hud-wallpaper-${flip++ % 2}.png`);
  try { await run(['apply', infoFile, STATE, out]); } catch (e) { console.warn('[wallpaper]', e.message); }
}

/** Puts Chris's own wallpaper back now (the watcher would do it when the server ends anyway). */
export async function stopWallpaper() {
  clearInterval(timer); timer = null;
  if (STATE && fs.existsSync(STATE)) await run(['restore', STATE]).catch((e) => console.warn('[wallpaper]', e.message));
}
