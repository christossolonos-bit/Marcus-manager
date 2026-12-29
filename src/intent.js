// What does Chris want done in the Discord call? A short question to a model, with only the last few lines of the
// conversation and what is going on in the call, answered as a list of steps. The app then does all the steps itself,
// before the agent replies. (With their full instructions the agents understand him well, but often only say
// "I'll join and play it" without doing it; asked just this one thing, they get it right.)
import { streamChat, tiers } from './llm.js';

const WAIT_MS = 5000;
// The 120B gets this right far more often than the small models, and still answers in under a second.
const FIRST = 'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b';
export const callModels = () => { const all = [...new Set([...tiers().big, ...tiers().vision])]; return [...all.filter((m) => m === FIRST), ...tiers().small.slice(0, 2)]; };
const RULES = `You decide what a voice assistant must DO in a Discord voice call, from a natural conversation. You never talk; you answer with JSON only.
Answer: {"do":[steps in order],"more":false}. Possible steps:
{"step":"join"} come into the voice call he is in
{"step":"leave"} leave the call
{"step":"play","what":"song and artist, or a good search for the mood"} play a song now (add "radio":true for a radio station, "queue":true to play it after the current one)
{"step":"stop"} the music is no longer wanted
{"step":"pause"} silence it for a moment ("shush the music a second"), {"step":"resume"} go on with it, {"step":"skip"} next song
{"step":"volume","to":1-100}
How to decide:
- Understand what he means, not only the words. One message can need several steps: "hop on and put some Adele on" = join, then play.
- Asking the assistant to come, hang out, join or talk in the call or on Discord = join (if it is not in the call yet).
- Wanting music on, also vaguely ("I'm bored, put something chill on"), or saying yes to an offer to play = play. Choose a fitting search yourself. "Not this one, something more upbeat" = play something different.
- "Enough music, let's talk" = stop, but stay in the call. Ending the conversation or sending the assistant away ("we're done, you can go") = leave.
- If he repeats or corrects a request that was not done, do it now.
- "Cut the music, what do you think of this band?" = only stop. Talking about a song or artist is not asking for it.
- Use volume only when he talks about how loud it is.
- Asking for something that has nothing to do with the call or music ("check my email", "what's the weather") = {"do":[],"more":true}: no join, no play.
- Just talking (about music too), asking a question, or anything for later, for somebody else, or not about the call = {"do":[]}. When in doubt: {"do":[]}.
- "more" is true only when the same message ALSO asks for something outside the call that has to be looked up or done ("join and check my email", "play Adele and tell me tomorrow's weather"). Talking, jokes, stories and opinions are not more: "come to the call and tell us a joke" = {"do":[{"step":"join"}],"more":false}.
- What was heard comes from speech-to-text, so a title may be slightly wrong: use the real title you know.`;
const LOUDNESS = /\b(volume|loud\w*|quiet\w*|soft\w*|low\w*|high\w*|turn|up|down|hear|blast\w*|crank|background|percent|\d+)\b|%/i;
const STEPS = new Set(['join', 'leave', 'play', 'stop', 'pause', 'resume', 'skip', 'volume']);

/**
 * now: { inCall, chrisInCall, playing, paused, volume, people }; chat: "Name: words" lines, oldest first.
 * Returns { calls, more }: the tool calls to make, in order ([] = nothing to do), and whether he also asked for
 * something else; or null when no clear answer came.
 */
export async function callSteps({ me, who = 'Chris', text, chat = '', now, musicOnly = false, signal, agentId, onUsage }) {
  const state = [now.inCall ? `${me} IS in the voice call${now.people ? ` with ${now.people}` : ''}.` : `${me} is NOT in the voice call.${now.chrisInCall ? ' Chris is in a voice channel.' : ' Chris is not in a voice channel.'}`,
    now.playing ? `Playing: "${now.playing}"${now.paused ? ' (paused)' : ''}, volume ${now.volume} of 100.` : 'No music is playing.'].join(' ');
  const ctl = new AbortController(), off = () => ctl.abort(), timer = setTimeout(off, WAIT_MS);
  signal?.addEventListener('abort', off, { once: true });
  try {
    const out = await streamChat([{ role: 'system', content: RULES },
      { role: 'user', content: `The assistant is called ${me}. ${state}\n${chat ? `The conversation so far:\n${chat}\n` : ''}\n${who} says now: "${text}"\n\nJSON:` }],
    { models: callModels(), maxTokens: 160, temperature: 0, signal: ctl.signal, agentId });
    onUsage?.(out);
    const list = readSteps(out.text);
    if (!list) { console.warn('[understand] unclear answer:', out.text.replace(/\s+/g, ' ').slice(0, 160)); return null; }
    return { calls: toCalls(LOUDNESS.test(text) ? list : list.filter((s) => s.step !== 'volume'), now, musicOnly), more: /"more"\s*:\s*true/.test(out.text) };
  } catch (e) {
    if (!signal?.aborted) console.warn('[understand]', ctl.signal.aborted ? 'no answer in time' : e.message.slice(0, 120));
    return null;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', off); }
}

/** The steps in the answer; also when the JSON around them is a little broken, each step on its own is still clear. */
export function readSteps(text) {
  const t = String(text || '');
  let list = null;
  try { const j = JSON.parse(/[[{][\s\S]*[\]}]/.exec(t)[0]); list = Array.isArray(j) ? j : j.do ?? (j.step ? [j] : null); } catch { /* read one by one below */ }
  if (!Array.isArray(list)) {
    list = (t.match(/\{[^{}]*"step"[^{}]*\}/g) || []).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
    if (!list.length && !/"do"\s*:\s*\[\s*\]/.test(t)) return null;
  }
  return list.map((s) => (typeof s === 'string' ? { step: s } : s)).filter((s) => STEPS.has(s?.step));
}

/** The steps as tool calls, without the ones that make no sense right now. */
export function toCalls(list, now, musicOnly = false) {
  const calls = [], has = (s) => list.some((x) => x.step === s);
  let here = now.inCall, on = !!now.playing, started = false;
  for (const s of list.slice(0, 4)) {
    if (s.step === 'join') { if (!here && !musicOnly && !has('leave')) { calls.push(['discord_call', { action: 'join' }]); here = true; } continue; }
    if (s.step === 'leave') { if (here && !musicOnly) calls.push(['discord_call', { action: 'leave' }]); continue; }
    if (s.step === 'play') {
      const what = String(s.what || '').trim().slice(0, 150);
      if (!what) continue;
      if (!here && !musicOnly) { calls.push(['discord_call', { action: 'join' }]); here = true; }
      calls.push(['play_music', { what, ...(s.radio ? { source: 'radio' } : {}), ...(s.queue && on ? { add_to_queue: true } : {}) }]); on = started = true; continue;
    }
    if (!on || (s.step !== 'volume' && (started || has('play')))) continue; // nothing to control; a new song replaces the old one anyway
    if (s.step === 'volume') { const v = Math.round(Number(s.to)); if (v >= 1 && v <= 100 && v !== now.volume) calls.push(['music_control', { action: 'volume', volume: v }]); continue; }
    calls.push(['music_control', { action: s.step }]);
  }
  return calls;
}
