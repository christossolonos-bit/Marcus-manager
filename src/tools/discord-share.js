// Sharing Chris's screen in Discord, from start to finish: Share Your Screen -> Entire Screen -> Screen 1 / 2, and then
// a look at whether Discord really is streaming (it shows "Stop Streaming" only while it is). One step for the agent,
// so it can't stop half way and say it is live. Only Discord's own buttons are pressed (UI Automation).
import { listButtons, pressButton } from './apps.js';

const APP = () => process.env.DISCORD_APP_NAME || 'discord'; // testing: another window that plays Discord
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const named = (list, re, kind) => list.find((b) => re.test(b.name || '') && (!kind || b.kind === kind));
const STOP = /^stop streaming$/i, SHARE = /^share your screen$/i, ENTIRE = /^entire screen$/i, SCREEN = /^screen (\d+)\b/i, GO = /^go live$/i;

async function until(test, ms) {
  for (const end = Date.now() + ms; ;) {
    const list = await listButtons(APP());
    const hit = test(list);
    if (hit) return hit;
    if (Date.now() >= end) return null;
    await sleep(400);
  }
}

/** { action: 'start' | 'stop' | 'status', screen: 1, 2… } -> { live, text } (text: the plain truth, for the agent) */
export async function shareScreen({ action = 'start', screen } = {}) {
  const say = (live, text) => ({ live, text });
  let list = await listButtons(APP());
  const live = !!named(list, STOP);
  if (action === 'status') return say(live, live ? 'Discord IS sharing Chris\'s screen now.' : 'Discord is NOT sharing the screen now.');
  if (action === 'stop') {
    if (!live) return say(false, 'Discord was not sharing the screen, so there was nothing to stop.');
    await pressButton(named(list, STOP));
    return await until((l) => !named(l, STOP), 8000) ? say(false, 'DONE: the screen share has stopped (checked in Discord).')
      : say(true, 'NOT DONE: "Stop Streaming" was pressed but Discord is still sharing the screen. Tell Chris to stop it himself.');
  }
  const n = Number(screen) || 0;
  if (live && !n) return say(true, 'Discord is already sharing the screen. Nothing was changed. To change to another screen, its number is needed.');
  // changing screens: stop, then start again with the other one
  if (live) {
    await pressButton(named(list, STOP));
    if (!await until((l) => !named(l, STOP), 8000)) return say(true, 'NOT DONE: Discord would not stop the share it has now, so the screen was not changed.');
  }
  let entire = named(await listButtons(APP()), ENTIRE);
  if (!entire) {
    const share = await until((l) => named(l, SHARE), 3000);
    if (!share) return say(false, 'NOT DONE: Discord has no "Share Your Screen" button now, so nothing is shared. Chris has to be in a voice call in his Discord app, with the call open.');
    await pressButton(share);
    entire = await until((l) => named(l, ENTIRE), 8000);
    if (!entire) return say(false, 'NOT LIVE: "Share Your Screen" was pressed, but Discord\'s window for choosing a screen did not open. Nothing is shared.');
  }
  await pressButton(entire);
  const screens = await until((l) => { const s = l.filter((b) => SCREEN.test(b.name || '')); return s.length ? s : null; }, 8000);
  if (!screens) return say(false, 'NOT LIVE: Discord showed no screens to choose from. Nothing is shared.');
  const nums = [...new Set(screens.map((b) => Number(SCREEN.exec(b.name)[1])))].sort((a, b) => a - b);
  const want = n || (nums.length === 1 ? nums[0] : 0);
  if (!want) return say(false, `NOT LIVE YET: nothing is shared. Discord is waiting for a screen: ${nums.map((x) => `Screen ${x}`).join(' or ')}. Ask Chris which one, in one short question.`);
  // read again right before the press: the list redraws while the previews load
  const pick = (await listButtons(APP())).find((b) => Number(SCREEN.exec(b.name || '')?.[1]) === want);
  if (!pick) return say(false, `NOT LIVE: there is no Screen ${want} in Discord (it has ${nums.map((x) => `Screen ${x}`).join(', ')}). Nothing is shared. Ask Chris which one.`);
  await pressButton(pick);
  let went = false;
  const ok = await until((l) => {
    if (named(l, STOP)) return 'live';
    const go = !went && named(l, GO, 'button'); // some versions want one more press
    return go ? go : null;
  }, 10000);
  if (ok && ok !== 'live') { went = true; await pressButton(ok); }
  if (ok === 'live' || (went && await until((l) => named(l, STOP), 10000))) return say(true, `DONE: Discord is sharing Screen ${want} now (checked: it shows "Stop Streaming").`);
  return say(false, `NOT LIVE: Screen ${want} was chosen, but Discord is not streaming. Nothing is shared. Tell Chris so.`);
}

// ---------- what Chris asked, from his own words ----------
const START_WORDS = /\b(share|sharing)\b[^.?!]{0,25}\bscreens?\b|\bscreen ?shar(e|ing)\b|\bstream\b[^.?!]{0,15}\bscreens?\b|\bgo live\b|\bstart (the |a |my )?stream(ing)?\b/i;
const STOP_WORDS = /\b(stop|end|turn off|quit|cancel)\b[^.?!]{0,20}\b(shar(e|ing)|stream(ing)?|screen ?share|live)\b/i;
const NOT_ASKED = /\b(don'?t|do not|never|not|didn'?t|isn'?t|wasn'?t|did you|have you|(are|were|is|was) (you|i|we|she|he|it|my)|why|how (do|can|to)|when (i|you|we)|if (i|you|we)|i'?m|i am|you'?re|you are|you said|she said)\b/i;
const ELSEWHERE = /\b(tiktok|obs|twitch|youtube|facebook|instagram|zoom|teams|whatsapp)\b/i;
const NUMBER = { one: 1, two: 2, three: 3, four: 4, first: 1, second: 2, third: 3, 1: 1, 2: 2, 3: 3, 4: 4 };
function screenNumber(s) {
  const all = [...s.matchAll(/\bscreen (?:number )?(one|two|three|four|[1-4])\b|\b(first|second|third) screen\b/gi)];
  if (all.length) return NUMBER[(all.at(-1)[1] || all.at(-1)[2]).toLowerCase()]; // said twice: the last one counts
  // speech-to-text writes "change to screen two" as "…screen to"
  return /\b(choose|change|switch|pick|select)\b.*\bscreen too?[.!?]?$/i.test(s) ? 2 : 0;
}
/**
 * { action, screen } when this message asks for the screen to be shared; else null.
 * before: 'recent' (sharing was the subject in the last minutes, so "change to screen two" is about it) or
 * 'pending' (he asked just now and it isn't live yet, so "go ahead" is about it too).
 */
export function shareAsked(text, before = '') {
  const s = String(text || '').replace(/[\u2018\u2019]/g, "'").trim();
  if (ELSEWHERE.test(s)) return null;
  const stop = STOP_WORDS.exec(s);
  if (stop) return NOT_ASKED.test(s.slice(0, stop.index)) ? null : { action: 'stop' };
  const start = START_WORDS.exec(s), n = screenNumber(s);
  if (start) return NOT_ASKED.test(s.slice(0, start.index)) ? null : { action: 'start', ...(n ? { screen: n } : {}) };
  if (!before || NOT_ASKED.test(s)) return null;
  if (/\?\s*$/.test(s) || /^\W*(what|who|where|which|is|are)\b/i.test(s)) return null;
  if (n && (s.split(/\s+/).length <= 4 || /\b(chang|choos|chose|pick|select|switch|shar|use|press|click|show|put|go|open|try)\w*\b/i.test(s))) return { action: 'start', screen: n };
  if (before === 'pending' && (/\bentire screen\b/i.test(s) || /^\W*(\w+[, ]+)?(ok(ay)?[, ]+|yes[, ]+|yeah[, ]+)?(yes|yeah|yep|go ahead|go on|do it|try again|please do)([, ]+(please|now|then|luna|marcus))*\W*$/i.test(s))) return { action: 'start' };
  return null;
}
