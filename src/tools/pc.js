// Watching the PC: readings from Windows and the NVIDIA driver (pc-status.ps1), put in plain words, with a short
// history (every 5 minutes, the last 24 hours) so "has it been hot all evening?" has an answer.
// Only reads; nothing is changed and no administrator rights are needed.
// The idea comes from OpenSteward's system monitor (https://github.com/seed0001/jarvis-fast, MIT License).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pc-status.ps1');
const PARTS = ['gpu', 'cpu', 'memory', 'disks', 'processes', 'network', 'security', 'problems'];
let historyFile = '';
let history = []; // { at, gpuC, gpuLoad, gpuMemPct, cpuLoad, memPct }

export function initPc(dataDir) {
  historyFile = path.join(dataDir, 'pc-history.json');
  try { history = JSON.parse(fs.readFileSync(historyFile, 'utf8')); } catch { history = []; }
  if (process.platform !== 'win32' || process.env.PC_WATCH_MIN === '0') return;
  const every = Number(process.env.PC_WATCH_MIN || 5) * 60000;
  setTimeout(sample, 30000); setInterval(sample, every);
}

/** The raw readings for some parts ("gpu,cpu"), as an object. */
export function readings(parts = 'all') {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Parts', parts],
      { windowsHide: true, timeout: 45000, maxBuffer: 4 << 20 }, (err, stdout) => {
        if (err && !stdout) return reject(new Error(`The PC readings failed: ${err.message.split('\n')[0]}`));
        try { resolve(JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim())); } catch { reject(new Error('The PC readings came back unreadable.')); }
      });
  });
}

async function sample() {
  try {
    const r = await readings('gpu,cpu,memory');
    const g = r.gpu?.[0] || {};
    history.push({ at: r.at, gpuC: g.tempC ?? null, gpuLoad: g.loadPct ?? null, gpuMemPct: g.memTotalMB ? Math.round(100 * g.memUsedMB / g.memTotalMB) : null, cpuLoad: r.cpu?.loadPct ?? null, memPct: r.memory?.usedPct ?? null });
    const cut = Date.now() - 24 * 3600000;
    history = history.filter((h) => Date.parse(h.at) >= cut);
    fs.writeFileSync(historyFile, JSON.stringify(history));
  } catch { /* a missed sample is fine */ }
}

const time = (iso) => String(iso || '').slice(11, 16);
function stats(key) {
  const xs = history.filter((h) => h[key] != null);
  if (!xs.length) return null;
  const max = xs.reduce((a, b) => (b[key] > a[key] ? b : a));
  const avg = Math.round(xs.reduce((s, h) => s + h[key], 0) / xs.length);
  return { max: max[key], at: time(max.at), avg, from: time(xs[0].at), n: xs.length };
}

/** The readings in plain words, with what stands out first. */
export async function pcStatus(part = 'all') {
  const want = part === 'all' || !PARTS.includes(part) ? 'all' : part;
  const r = await readings(want === 'all' ? 'all' : want);
  const out = [], notes = [];
  for (const g of r.gpu || []) {
    if (g.tempC == null) { out.push(`Graphics card: ${g.name}.`); continue; }
    out.push(`Graphics card: ${g.name}, ${g.tempC}°C, ${g.loadPct}% busy, video memory ${(g.memUsedMB / 1024).toFixed(1)} of ${(g.memTotalMB / 1024).toFixed(0)} GB, fan ${g.fanPct}%, ${Math.round(g.powerW)} of ${Math.round(g.powerLimitW)} W.`);
    if (g.tempC >= 83) notes.push(`the graphics card is very hot (${g.tempC}°C)`); else if (g.tempC >= 75) notes.push(`the graphics card is warm (${g.tempC}°C; fine under a game, high when idle)`);
    if (g.memTotalMB && g.memUsedMB / g.memTotalMB > 0.9) notes.push('video memory is nearly full');
  }
  if (r.gpuApps?.length) out.push(`Using the graphics card: ${r.gpuApps.join(', ')}.`);
  if (r.cpu) {
    out.push(`Processor: ${r.cpu.name}, ${r.cpu.cores} cores / ${r.cpu.threads} threads, ${r.cpu.loadPct}% busy.${r.cpu.tempC != null ? ` ${r.cpu.tempC}°C.` : ' (Windows only gives the processor temperature to administrators, so it isn\'t known.)'}`);
    if (r.cpu.loadPct >= 85) notes.push(`the processor is very busy (${r.cpu.loadPct}%)`);
  }
  if (r.memory) {
    out.push(`Memory: ${(r.memory.totalGB - r.memory.freeGB).toFixed(1)} of ${r.memory.totalGB} GB used (${r.memory.usedPct}%). On since ${r.memory.upSince.replace('T', ' ').slice(0, 16)}.`);
    if (r.memory.usedPct >= 90) notes.push(`memory is nearly full (${r.memory.usedPct}%), which slows the PC down`);
  }
  if (r.drives) {
    out.push(`Drives: ${r.drives.map((d) => `${d.drive} ${d.freeGB} GB free of ${d.totalGB} (${d.freePct}%)`).join('; ')}.`);
    for (const d of r.drives) if (d.freePct < 10) notes.push(`${d.drive} is nearly full (${d.freeGB} GB free)`);
  }
  if (r.disks) {
    out.push(`Disks: ${r.disks.map((d) => `${d.name} (${d.type || 'disk'}): ${d.health}${d.tempC ? `, ${d.tempC}°C` : ''}${d.wearPct ? `, ${d.wearPct}% worn` : ''}`).join('; ')}.`);
    for (const d of r.disks) if (d.health && d.health !== 'Healthy') notes.push(`the disk ${d.name} reports "${d.health}"`);
  }
  if (r.topCpu) out.push(`Busiest programs now: ${r.topCpu.map((p) => `${p.name} ${p.cpuPct}%`).join(', ')}.`);
  if (r.topMemory) out.push(`Most memory: ${r.topMemory.map((p) => `${p.name} ${(p.memMB / 1024).toFixed(1)} GB${p.count > 1 ? ` (${p.count} processes)` : ''}`).join(', ')}.`);
  if (r.network) out.push(`Network: ${r.network.filter((n) => n.receivedGB || n.sentGB || /ethernet|wi-?fi/i.test(n.name)).map((n) => `${n.name} ${n.link}`).join(', ')}${r.networkNow ? `; right now ${r.networkNow.downKBps} KB/s down, ${r.networkNow.upKBps} KB/s up` : ''}.`);
  if (r.antivirus) {
    out.push(`Security: ${r.antivirus.map((a) => `${a.name} ${a.on ? 'on' : 'off'}${a.on && !a.upToDate ? ' (out of date)' : ''}`).join(', ')}; firewall ${r.firewall}.${r.updatesPendingRestart ? ' Windows updates are waiting for a restart.' : ''}`);
    if (!r.antivirus.some((a) => a.on)) notes.push('no antivirus is switched on');
    if (r.antivirus.some((a) => a.on && !a.upToDate)) notes.push('the antivirus is out of date');
  }
  if (r.problems) {
    out.push(r.problems.length
      ? `Windows errors in the last 24 hours: ${r.problems.map((p) => `${p.source} ×${p.count} (last ${time(p.last)}: ${p.message})`).join('; ')}.`
      : 'No Windows errors in the last 24 hours.');
    if (r.crashesToday) notes.push(`${r.crashesToday} crash or unexpected shutdown record(s) today`);
  }
  // the last 24 hours
  const g = stats('gpuC'), c = stats('cpuLoad'), m = stats('memPct');
  if (g || c || m) {
    out.push(`Since ${(g || c || m).from} (every 5 minutes): ${[
      g && `graphics card hottest ${g.max}°C at ${g.at}, average ${g.avg}°C`,
      c && `processor busiest ${c.max}% at ${c.at}, average ${c.avg}%`,
      m && `memory highest ${m.max}% at ${m.at}`,
    ].filter(Boolean).join('; ')}.`);
  }
  const head = notes.length ? `Worth knowing: ${notes.join('; ')}.\n` : 'Nothing stands out.\n';
  return { text: `[PC readings, ${r.at.replace('T', ' ')}]\n${head}${out.join('\n')}`, notes };
}
