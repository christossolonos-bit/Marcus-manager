// The ship's Discord room: which voice channels there are, who sits in them, and Chris joining or leaving one.
// He joins with his own Discord app: the channel is opened there and its own button is pressed (UI Automation, never
// the mouse or keyboard). Whether it worked is read from Discord itself, through the bot, not from the button.
import { windows, listButtons, pressButton, showWindow, startLink } from './apps.js';
import { voiceMap, ownerVoice, faceUrl } from '../discord.js';

const APP = () => process.env.DISCORD_APP_NAME || 'discord'; // testing: another window that plays Discord
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms, step = 250) => { for (const end = Date.now() + ms; ;) { const hit = await test(); if (hit) return hit; if (Date.now() >= end) return null; await sleep(step); } };
const plain = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const channelName = (b) => /^(.*?) \((?:voice|stage) channel\)/i.exec(b.name || '')?.[1];
let busy = false;
async function one(work) { if (busy) throw new Error('Discord is still busy with the last request'); busy = true; try { return await work(); } finally { busy = false; } }
/** Discord may have come to the front: the ship goes back there. */
async function backToShip() { const w = (await windows().catch(() => [])).find((x) => /'s ship\b/i.test(x.title || '')); if (w) await showWindow(w).catch(() => {}); }

export function shipJoin(channelId) {
  return one(async () => {
    const map = voiceMap(), guild = map.guilds.find((g) => g.channels.some((c) => c.id === channelId)), ch = guild?.channels.find((c) => c.id === channelId);
    if (!ch) throw new Error('that channel is not there any more');
    const there = () => ownerVoice()?.channel === ch.id, done = { channel: ch.id, name: ch.name, guild: guild.name };
    if (there()) return { ...done, how: 'already there' };
    if (ch.limit && ch.people.length >= ch.limit) throw new Error('it is full');
    try {
      if (!process.env.DISCORD_APP_NAME) await startLink(`discord://-/channels/${guild.id}/${ch.id}`); // the right server first: many have a "General"
      const own = new Set(guild.channels.map((c) => plain(c.name))); await sleep(1000);
      let seenAt = 0; // Discord may still have to start; once its window shows channels, a missing one won't come
      const button = await until(async () => {
        if (there()) return 'there'; if (seenAt && Date.now() - seenAt > 8000) return 'none';
        const l = await listButtons(APP()).catch(() => []); if (l.some(channelName)) seenAt ||= Date.now();
        const shown = [...new Set(l.map(channelName).filter(Boolean).map(plain))], ours = shown.filter((n) => own.has(n)).length; if (shown.length && ours <= shown.length - ours) return null; // still another server's list
        const same = l.filter((b) => plain(channelName(b)) === plain(ch.name));
        return same.find((b) => b.kind === 'button') || same[0] || l.find((b) => /^join voice$/i.test(b.name || ''));
      }, 25_000, 500);
      if (!button || button === 'none') throw new Error('your Discord app does not show it. Is Discord open and signed in?');
      if (button !== 'there') { await pressButton(button); if (!await until(there, 9000)) throw new Error('Discord did not connect you. It may be asking you something in its own window'); }
      return { ...done, how: 'joined' };
    } finally { await backToShip(); }
  });
}
export function shipLeave() {
  return one(async () => {
    if (!ownerVoice()) return { how: 'not in a call' };
    try {
      const b = (await listButtons(APP()).catch(() => [])).find((x) => /^disconnect$/i.test(x.name || '') && x.kind === 'button');
      if (!b) throw new Error('your Discord app shows no Disconnect button');
      await pressButton(b); if (!await until(() => !ownerVoice(), 8000)) throw new Error('Discord still has you in the call');
      return { how: 'left' };
    } finally { await backToShip(); }
  });
}
// profile pictures, only of people the bot sees in a voice channel; kept in memory, never on disk
const faces = new Map();
export async function shipFace(user) {
  const url = faceUrl(user); if (!url) return null; const have = faces.get(url); if (have) return have;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) }); if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
  const pic = { type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) }; if (faces.size > 150) faces.delete(faces.keys().next().value); faces.set(url, pic); return pic;
}
