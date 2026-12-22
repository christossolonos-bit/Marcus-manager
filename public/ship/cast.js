// Who looks like whom on board, what each of them likes to do, and what they say to each other when nobody needs them.
// (Their real work, answers and thoughts come from the server; these are only the small moments in between.)
const LOOKS = {
  main: { model: 'marcus', height: 1.84 },
  luna: { model: 'luna', height: 1.72 },
  'mail-pilot': { model: 'jarvis', height: 1.8, paint: { LightBrown: 0x24507a, Red_Dark: 0xd9dee3 } },
  curio: { model: 'patrick', height: 1.78 },
  joker: { model: 'marcus', height: 1.79, paint: { Suit: 0x5b2a86, Hair: 0x2f9e44, Eyebrows: 0x1f6e30, Tie: 0xff8c1a, White: 0xa6d95a, Black: 0x2a1440 } },
  newsbot: { model: 'astronaut', height: 1.74, paint: { SciFi_Light: 0xeef2f5, SciFi_Light_Accent: 0xc8202c, SciFi_Main: 0x30363d, SciFi_MainDark: 0x14181c, Grey: 0x0a2a36 } },
};
const EXTRA = ['jarvis', 'patrick', 'luna', 'marcus'], CLOTHES = { jarvis: 'LightBrown', patrick: 'Green', luna: 'Pink', marcus: 'Suit' };
/** The look of an agent. One Chris made himself later gets a character of its own colour, always the same one. */
export function lookOf(id) {
  if (LOOKS[id]) return LOOKS[id];
  let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h = (h ^ (h >>> 13)) >>> 0; // names that look alike still get different clothes
  const model = EXTRA[h % EXTRA.length], hue = (h >> 5) % 360, f = (n) => { const k = (n + hue / 30) % 12; return Math.round(255 * (0.42 - 0.26 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return { model, height: 1.74 + (h % 9) / 100, paint: { [CLOTHES[model]]: (f(0) << 16) | (f(8) << 8) | f(4) } };
}

// how much each of them likes each thing (1 when not named)
const TASTE = {
  main: { window: 2, holo: 2.5, station: 2, gym: 1.2, stage: 0 }, luna: { garden: 2.5, crew: 1.5, sofa: 1.6, stage: 0.4, chat: 1.5 }, 'mail-pilot': { station: 3, kitchen: 1.8, systems: 1.5, stage: 0 },
  curio: { station: 1.8, window: 2.2, garden: 1.8, deck: 2.2, stage: 0.3 }, joker: { station: 0.1, stage: 4, chat: 2.5, gym: 0.6, table: 1.5 }, newsbot: { station: 3, crew: 2, systems: 1.8, deck: 1.6, bed: 0.7, kitchen: 0.2, table: 0.5, stage: 0 },
};
/** What fits this hour: they eat at mealtimes, work by day, relax in the evening and mostly sleep at night. */
export function wishes(id, hour) {
  const night = hour >= 23 || hour < 7, meal = (hour >= 7 && hour < 9) || (hour >= 12 && hour < 14) || (hour >= 19 && hour < 21), evening = hour >= 18 && hour < 23, t = TASTE[id] || {};
  const w = { chat: night ? 0.7 : 3, station: night ? 0.5 : evening ? 1.2 : 3.2, sofa: evening ? 1.8 : 0.8, table: meal ? 4.5 : 0.9, bed: night ? 7 : 0.15, gym: night ? 0.3 : 1.1, stage: evening ? 1.5 : 0.6, window: 1, garden: 0.9, coffee: hour < 12 ? 1.4 : 0.6, kitchen: meal ? 2.2 : 0.6, holo: 0.7, systems: 0.6, crew: 0.5, deck: 1.6 };
  for (const k of Object.keys(w)) w[k] *= t[k] ?? 1; return w;
}

export const ALONE = {
  window: ['Look at that view.', 'Quiet out there.', 'The clouds are moving.'], coffee: ['One more coffee.', 'This machine is older than me.'], holo: ['All steady.', 'Good readings.'], systems: ['Systems look fine.'], crew: ['Everyone is on board.'],
  sofa: ['Just five minutes.', 'Comfortable, this one.'], station: ['Checking my station.'], deck: ['Everything is where it should be.', 'Chris has a lot of these.', 'Just looking around.'], garden: ['The tomatoes are doing well.', 'A little water for you.', 'Something green, at last.'], kitchen: ['What is for dinner?', 'Who finished the biscuits?'],
  table: ['Good company, good food.', 'Pass the salt, please.'], gym: ['Ten more.', 'Keep it moving.'], bed: ['Zzz…'], audience: ['This should be good.', 'Go on, then.'],
};
export const JOKES = [
  ['Why did the computer go to the doctor?', 'It had a virus.'], ['I told my suitcase there will be no holiday this year.', 'Now I have emotional baggage.'], ['What do you call a fish with no eyes?', 'A fsh.'], ['How does a scientist freshen her breath?', 'With experi-mints.'],
  ['Why did the scarecrow win a prize?', 'He was outstanding in his field.'], ['How do you organise a party in space?', 'You planet.'], ['I used to hate facial hair.', 'Then it grew on me.'], ['What is an astronaut\'s favourite key?', 'The space bar.'],
];
const FACTS = [['Did you know honey hardly ever spoils?', 'So that is why it is always at the back of the cupboard.'], ['An octopus has three hearts.', 'And I can barely keep one calm.'], ['A day on Venus is longer than its year.', 'Imagine the Mondays.'], ['Bananas are berries, but strawberries are not.', 'I need to sit down.'], ['Sharks are older than trees.', 'And still no manners.']];
const TALK = [
  ['How was your watch?', 'Quiet. Just how I like it.', 'Same here.'], ['Did you see the planet this morning?', 'I did. The clouds were beautiful.'], ['All good at your end?', 'All good. Yours?', 'Never better.'], ['Have you seen Chris?', 'He is on board somewhere.', 'I will keep an ear open.'],
  ['Coffee later?', 'You are buying.', 'It is free.', 'Then I am buying.'], ['The bag won again.', 'It always does.'], ['Who watered the plants?', 'I thought you did.', 'Ah.'],
];
const TO = {
  joker: () => pick(JOKES), curio: () => pick(FACTS), 'mail-pilot': () => pick([['Any post for me?', 'You are the one who reads the post.', 'Just checking.'], ['The inbox is under control.', 'For now.', 'For now.']]),
  newsbot: () => pick([['Good evening. In tonight\'s news: we are having this conversation.', 'Gripping.'], ['Breaking news: the coffee is ready.', 'Finally, something useful.']]), main: () => pick([['Everything ready for Chris?', 'Ready when he is.'], ...TALK]), luna: () => pick([['I found three sources that agree.', 'Is that good?', 'It is wonderful.'], ...TALK]),
};
export const pick = (a) => a[Math.random() * a.length | 0];
/** What two of them say to each other: the one who starts says the first line. */
export const chatOf = (id) => (TO[id] && Math.random() < 0.6 ? TO[id]() : pick(TALK));
