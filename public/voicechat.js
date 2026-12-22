// What Chris says by voice about the conversation itself: a goodbye ("good night, Marcus") or a hand-over
// ("let me talk to Luna", "Jarvis, check my email"). Used by the page's microphone and by Discord calls
// (src/discordVoice.js), so both understand the same things. No model is asked: these are quick, plain checks,
// and the agents can still end or hand over the chat themselves for anything said another way.

const norm = (s) => String(s ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// what speech-to-text often hears instead of the agents' names
const SOUNDS_LIKE = {
  luna: ['lunar', 'loona', 'lona', 'luma', 'looner', 'lunah', 'lunna', 'moona'],
  marcus: ['markus', 'marcos', 'marcas', 'marky'],
  jarvis: ['jervis', 'jarvas', 'javis', 'travis'],
  patrick: ['patric', 'patty'],
  emma: ['ema', 'emmy'],
  newsbot: ['news bot', 'news bots', 'newsbots'],
};
/** The words that mean this agent, spoken: its name, its first name, and what it often sounds like. */
export function spokenNames(agent) {
  const name = norm(agent?.name), first = name.split(' ')[0];
  return [...new Set([name, first, norm(agent?.id), ...(SOUNDS_LIKE[first] || [])].filter((x) => x && x.length > 1))];
}

const GOODBYES = [
  'have a good night', 'talk to you tomorrow', 'talk to you later', 'talk to you soon', 'lets talk later', 'lets talk tomorrow',
  'well talk later', 'well talk tomorrow', 'see you tomorrow', 'see you later', 'see you soon', 'catch you later', 'thats all for now',
  'thats it for now', 'thats all for today', 'im going to bed', 'im off to bed', 'im going to sleep', 'going to sleep', 'time for bed',
  'call it a night', 'calling it a night', 'heading to bed', 'going to bed', 'done for today', 'done for tonight', 'were done', 'im heading out',
  'i gotta go', 'i have to go', 'gotta go', 'turn off the microphone', 'turn off the mic', 'stop listening', 'end the call', 'hang up', 'sweet dreams', 'sleep well',
  'good night', 'goodnight', 'night night', 'nighty night', 'good bye', 'goodbye', 'bye bye', 'see you', 'see ya', 'talk later',
  'talk tomorrow', 'talk soon', 'mic off', 'thats all', 'bye', 'later', 'night',
];
// words that may come with a goodbye without changing it ("okay Marcus, thanks, good night for now")
const FILLER = new Set(('ok okay alright all right well so then thanks thank you cheers hey hi um uh and for now tonight buddy mate man guys ' +
  'everyone dear my friend again the then yeah yes yep oh anyway really').split(' '));
const NOT = /\b(dont|do not|not|never|wait|before|after|said|say|says|tell|told)\b/;

/** A goodbye: the sentence is (nearly) only a goodbye, so "I said goodnight to my mom earlier" isn't one. */
export function isGoodbye(text, agents = []) {
  let t = ` ${norm(text)} `;
  if (!t.trim() || t.trim().split(' ').length > 12 || NOT.test(t)) return false;
  for (const a of agents) for (const n of spokenNames(a)) t = t.replaceAll(` ${n} `, ' ');
  let found = false;
  for (const g of GOODBYES) { while (t.includes(` ${g} `)) { t = t.replace(` ${g} `, ' '); found = true; } }
  if (!found) return false;
  const left = t.trim().split(' ').filter((w) => w && !FILLER.has(w));
  return left.length <= 1;
}

/**
 * The agent's own reply says goodbye ("Get some rest, Chris. Goodnight."): short, ends the talk, asks nothing.
 * Used as a safety net when the agent said goodbye but didn't end the voice chat itself.
 */
export function replyIsGoodbye(reply, heard = '') {
  // a question ("how do you say goodbye in Greek?") is answered, not a goodbye
  if (/\?\s*$/.test(String(heard)) || /^\W*(how|what|why|when|where|who|which|can|could|would|will|do|does|did|is|are|translate|say|tell|spell|write)\b/i.test(String(heard))) return false;
  const t = String(reply || '').trim();
  if (!t || t.split(/\s+/).length > 22 || /\?\s*$/.test(t)) return false;
  return /\b(good ?night|goodbye|bye|sleep well|sweet dreams|night night|talk (to you )?(later|tomorrow|soon)|see you (later|tomorrow|soon|then))\b/i.test(t);
}

const ASK_FOR = '(?:let me|can i|could i|i want to|i wanna|id like to|i would like to|im going to|im gonna|i am going to|gonna|i need to|lets|i will|ill)\\s+(?:talk|speak|chat|go)\\s+(?:to|with)';
const MOVE_TO = '(?:switch|swap|change|go|pass|hand|put|move|transfer)\\s+(?:me\\s+|it\\s+|the mic(?:rophone)?\\s+|this\\s+)?(?:back\\s+|over\\s+)*(?:to|through to)';
const GIVE = '(?:give|pass|hand)\\s+(?:the mic(?:rophone)?|it|me|this)\\s+(?:over\\s+|back\\s+)*to';
const GET = '(?:get me|put me through to|i want|bring)';

/**
 * A hand-over to another agent: { agentId, name, rest } or null. rest is what to say to that agent straight away
 * ("Jarvis, check my email" -> "check my email"). current: the agent being talked to now (no hand-over to it).
 * byName: also "Jarvis, …" (a sentence that starts with another agent's name) counts.
 * called (Discord calls): also the name alone ("Marcus?") and at the end ("what do you think, Marcus?").
 */
export function handOver(text, agents = [], current = '', { byName = true, called = false } = {}) {
  const t = norm(text);
  if (!t) return null;
  const words = t.split(' ');
  for (const a of agents) {
    if (a.id === current) continue;
    for (const n of spokenNames(a)) {
      const nm = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const asked = new RegExp(`(?:^|\\s)(?:${ASK_FOR}|${MOVE_TO}|${GIVE}|${GET})\\s+(?:${'the agent |agent '})?${nm}(?:\\s+(?:please|now|instead|for a bit|for a while|for a minute))*(?:\\s|$)(.*)$`).exec(t);
      const take = new RegExp(`(?:^|\\s)(?:can |could |let )?${nm}\\s+(?:take over|take it from here|you take it|your turn)(?:\\s|$)(.*)$`).exec(t);
      const m = asked || take;
      if (m) {
        let rest = (m[1] || '').replace(/^(and|so|then|to|please|ok|okay)\s+/, '').trim();
        if (rest.split(' ').length < 2) rest = '';
        return { agentId: a.id, name: a.name, rest: rest ? restOf(text, rest) : '' };
      }
      if (called) {
        if (new RegExp(`^(?:(?:hey|hi|hello|ok|okay|yo|so|um|uh)\\s+){0,2}${nm}(?:\\s+(?:you there|are you there))?$`).test(t)) return { agentId: a.id, name: a.name, rest: '' };
        const now = agents.find((x) => x.id === current);
        const toNow = now && spokenNames(now).some((x) => new RegExp(`^(?:(?:hey|hi|ok|okay|so)\\s+)?${x}\\b`).test(t));
        if (!toNow && calledLast(text, a)) return { agentId: a.id, name: a.name, rest: String(text).trim() };
      }
      if (byName && words.length >= 2) {
        // "Jarvis, …" / "hey Jarvis …": a sentence that starts with another agent's name
        const lead = new RegExp(`^(?:(?:hey|hi|hello|ok|okay|yo|so|um|uh)\\s+){0,2}${nm}\\s+(.+)$`).exec(t);
        // "Marcus is cool" is about him; "Marcus, is it late?" and "Marcus can you…" are to him
        const spoken = new RegExp(`^\\W*(?:(?:hey|hi|hello|ok|okay|yo|so|um|uh)\\W+){0,2}${nm.replace(/ /g, '\\W+')}\\s*[,?!:]`, 'i').test(String(text));
        const toHim = !/^(and|or)\b/.test(lead?.[1] || '') && (spoken || /^(can|could|will|would|did|do|are|have|were|had) (you|u|we|i)\b/.test(lead?.[1] || ''));
        if (lead && (toHim || !/^(is|was|said|says|thinks|will|would|can|could|did|does|has|had|and|or)\b/.test(lead[1]))) {
          return { agentId: a.id, name: a.name, rest: restOf(text, lead[1]) };
        }
      }
    }
  }
  return null;
}

/** The sentence ends by calling this agent: "what do you think, Marcus?" */
export function calledLast(text, agent) {
  return spokenNames(agent).some((n) => {
    const nm = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\W+');
    return new RegExp(`\\S\\s*,\\s*${nm}\\s*[.?!]*$`, 'i').test(String(text).trim()) || new RegExp(`\\b(?:do you think|do you say|about you|are you there|you agree)\\s+${nm}\\s*[.?!]*$`, 'i').test(String(text).trim());
  });
}

// the same words as in the original sentence (with its capitals and punctuation), from where `tail` starts
function restOf(original, tail) {
  const firstWord = tail.split(' ')[0];
  const at = String(original).toLowerCase().search(new RegExp(`\\b${firstWord}\\b`));
  if (at < 0) return tail;
  const cut = String(original).slice(at);
  return cut.replace(/^[\s,.;:!-]+/, '').trim() || tail;
}

/** A yes or no to an approval card, said out loud or typed. */
export function approvalWord(text) {
  const t = text.trim().toLowerCase().replace(/[.!,]+$/, '');
  if (/^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|allow( it)?|approved?|fine|yes please|go for it)\b/.test(t)) return 'once';
  if (/^(always|always allow)\b/.test(t)) return 'always';
  if (/^(no|nope|nah|don'?t|do not|deny|stop|cancel|no thanks)\b/.test(t)) return 'deny';
  return null;
}
