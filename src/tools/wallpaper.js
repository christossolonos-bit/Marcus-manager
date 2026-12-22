// The HUD wallpaper: when the assistant starts, the desktop shows a holographic "online" screen (an original design:
// glowing rings, the main agent's name, panels with the PC's readings and the agents, and a glowing frame behind each
// desktop icon). It is redrawn every few minutes with fresh readings. Chris's own wallpaper comes back when the
// assistant stops, however it stops: a small watcher waits for the server to end and puts it back.
// On top of it runs the animated desktop theme (desktop-theme.ps1): the core, the shortcuts in rings, click to unfold.
// WALLPAPER=picture shows only the still picture; WALLPAPER=off turns both off; WALLPAPER_COLOUR=#rrggbb picks the
// colour; WALLPAPER_EVERY_MIN (default 5, 0: drawn once). data/desktop-groups.json moves shortcuts between groups:
// { "Blender 5.1": "Games", "AuthorHub": "Create" }. The theme's widgets (chat, live agents, System, thoughts) talk to
// this server; where Chris drags them is kept in data/desktop-widgets.json.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'wallpaper.ps1');
const THEME = path.join(path.dirname(fileURLToPath(import.meta.url)), 'desktop-theme.ps1');
let DIR = '', STATE = '', started = '', timer = null, fast = null, getInfo = null, flip = 0, lastPc = null, lastPcAt = 0, stopping = false;
const themeWanted = () => !/^(picture|still|image)$/i.test(process.env.WALLPAPER || '');
const run = (args, ms = 60000) => new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], { windowsHide: true, timeout: ms }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n')[0].slice(0, 300))) : resolve(String(out).trim())));
});
// Starts a helper that must outlive this server (the watcher, the theme). Node ends the processes it starts when it
// ends itself (they share a Windows job), so a short-lived PowerShell starts the helper with Start-Process, which
// puts it outside that job; the helper then watches the server and tidies up when it ends.
function launchApart(script, args, sta = false) {
  const lit = (a) => `'${String(a).replace(/'/g, "''")}'`;
  const quoted = [...(sta ? ['-STA'] : []), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args]
    .map((a) => (/[\s"]/.test(a) ? `"${a}"` : a));
  const cmd = `Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList @(${quoted.map(lit).join(',')})`;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')], { stdio: 'ignore', windowsHide: true });
  p.on('error', (e) => console.warn('[wallpaper] could not start a helper:', e.message));
}
const wanted = () => process.platform === 'win32' && !/^(off|false|0|no)$/i.test(process.env.WALLPAPER || '');

/** info(): { title, agents: [{ name, status }], pc: { cpu, gpuC, gpuLoad, memPct, drive, driveFreeGB, driveFreePct } } */
export async function startWallpaper(dataDir, info, timezone) {
  if (!wanted()) return false;
  DIR = path.join(dataDir, 'wallpaper');
  fs.mkdirSync(DIR, { recursive: true });
  STATE = path.join(DIR, 'own-wallpaper.json');
  getInfo = info;
  started = new Date().toLocaleString('en-GB', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', ' ·');
  await draw(timezone, true);
  if (themeWanted()) startTheme(dataDir);
  // the watcher: puts Chris's own wallpaper (and the desktop icons) back when this server ends, also when it is closed by force
  launchApart(SCRIPT, ['watch', String(process.pid), STATE]);
  const every = Number(process.env.WALLPAPER_EVERY_MIN ?? 5);
  if (every > 0) timer = setInterval(() => draw(timezone, true).catch(() => {}), every * 60000);
  // the theme's System widget reads it every few seconds (the agents are live from the server's events)
  if (themeWanted()) fast = setInterval(() => draw(timezone, false).catch(() => {}), 15000);
  return true;
}

function startTheme(dataDir) {
  // it closes by itself (and shows the desktop icons again) when this server ends
  launchApart(THEME, ['-ServerPid', String(process.pid), '-InfoFile', path.join(DIR, 'info.json'), '-GroupsFile', path.join(dataDir, 'desktop-groups.json'),
    '-Accent', process.env.WALLPAPER_COLOUR || '#00d8ff', '-ServerUrl', `http://127.0.0.1:${Number(process.env.PORT || 8790)}`,
    '-WidgetsFile', path.join(dataDir, 'desktop-widgets.json'), '-Centre', /reactor/i.test(process.env.WALLPAPER_CENTRE || '') ? 'reactor' : 'atom',
    '-Robot', /^(off|false|0|no)$/i.test(process.env.ROBOT || '') ? 'off' : 'on', '-MateEvery', String(Number(process.env.ROBOT_EVERY_MIN) || 6)], true);
}

async function draw(timezone, picture) {
  // fresh PC readings for the picture and once a minute for the theme's System widget
  if (picture || !lastPc || Date.now() - lastPcAt > 60000) { const i0 = await getInfo(true); lastPc = i0.pc; lastPcAt = Date.now(); }
  const i = { ...(await getInfo(false)), pc: lastPc };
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
  if (!picture) return;
  try { await run(['apply', infoFile, STATE, out]); } catch (e) { console.warn('[wallpaper]', e.message); }
}

/** Puts Chris's own wallpaper back now (the watcher would do it when the server ends anyway). */
export async function stopWallpaper() {
  stopping = true;
  clearInterval(timer); timer = null; clearInterval(fast); fast = null;

  if (STATE && fs.existsSync(STATE)) await run(['restore', STATE]).catch((e) => console.warn('[wallpaper]', e.message));
}
