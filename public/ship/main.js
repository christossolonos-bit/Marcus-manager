// The ship: Chris walks around the bridge as his own avatar, with the crew living there.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeBridge, ROOM } from './bridge.js';
import { makeDeck } from './deck.js';
import { makeLounge } from './lounge.js';
import { Person, Life, Floor, turnTo } from './crew.js';
import { makeTalk } from './talk.js';
import { lookOf } from './cast.js';
import { makeWindows } from './windows.js';

const $ = (id) => document.getElementById(id), canvas = $('view');

// ---------- the picture ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false }); } catch (e) { $('load').textContent = 'The ship needs a browser with 3D graphics (WebGL), and this one has it turned off.'; throw e; }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0; renderer.shadowMap.autoUpdate = true;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x02050a);
const camera = new THREE.PerspectiveCamera(62, 1, 0.08, 1200);
const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.28; pm.dispose();
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera)); const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.34, 0.5, 0.86); composer.addPass(bloom); composer.addPass(new OutputPass());
let quality = 1;
function size() { const w = innerWidth, h = innerHeight; camera.aspect = w / h; camera.updateProjectionMatrix(); const px = Math.min(devicePixelRatio, 1440 / h) * quality; composer.setPixelRatio(px); composer.setSize(w, h); renderer.setPixelRatio(px); renderer.setSize(w, h, false); }
addEventListener('resize', size); size();

const bridge = makeBridge(); scene.add(bridge.group); let deck = null, lounge = null, floor = null; // the floor is laid when the app deck is known
const hour = new Date().getHours(); bridge.light(hour >= 22 || hour < 7 ? 0.55 : 1); // the ship dims its lights at night

// ---------- the crew ----------
let hero, crew = [], everyone = []; const lives = {}; const tags = new Map();
function tagFor(l) { const d = document.createElement('div'); d.className = 'tag'; const b = document.createElement('span'); b.className = 'bubble'; const n = document.createElement('b'); n.textContent = l.who.name; const s = document.createElement('i'); d.append(b, n, s); if (l.face) { const i = new Image(); i.alt = ''; i.onerror = () => i.remove(); i.src = l.face; d.insertBefore(i, n); } $('hud').prepend(d); tags.set(l, { d, b, s, n }); }

let boarded = false, hudTimer = null;
let say;
const talk = makeTalk({
  caption: say = function say(name, text) { clearTimeout(hudTimer); $('caption').hidden = !text; $('who').textContent = name; $('said').textContent = text; $('caption').scrollTop = 1e6; hudTimer = setTimeout(function hide() { if (talk.busy) hudTimer = setTimeout(hide, 2500); else $('caption').hidden = true; }, 9000); },
  note(text) { this.caption('', text); },
  card(ev) { $('card').hidden = !ev; if (ev) { $('cardText').textContent = `${ev.name} wants to: ${ev.summary}`; $('cardDetail').textContent = [ev.detail, ev.check?.text].filter(Boolean).join('\n'); } },
  mic(s) { const mine = s.on && s.by === 'ship', b = $('mic'); b.classList.toggle('on', mine && s.ready); b.classList.toggle('wait', mine && !s.ready); $('micText').textContent = s.error ? 'Mic problem' : !mine ? 'Mic off' : s.ready ? `Listening · ${talk.nameOf(talk.current)}` : 'Mic starting'; b.title = s.error || 'Microphone (M)'; lastMic = s; },
  hearing(v) { $('mic').classList.toggle('hear', v); },
  called(id) { for (const l of crew) if (l.who.id === id) l.call(); else l.dismiss(4); if (lastMic) this.mic(lastMic); wake(); },
  talked(id) { lives[id]?.dismiss(45); },
  bye(id) { lives[id]?.dismiss(0.3, true); },
  speaking(id, v) { for (const l of crew) if (l.mode === 'with') l.person.talk = v && l.who.id === id ? 1 : 0; if (!v) lives[id]?.dismiss(45); else if (lives[id]) lives[id].leaveAt = null; },
  thought(t) { lives[t.agentId]?.think(t.text); recall(); },
  web(s) { wins.news(s); },
  discord() { discordNow(); },
  discordSpeaking(user, on) { if (lounge?.speaking(user, on)) { const l = lives[lounge.map.agent]; if (l?.mode === 'post') l.person.talk = on ? 0.8 : 0; } },
  gather() { for (const l of crew) { l.call(); l.dismiss(60); } wake(); },
  live(id, st) { if (st) bridge.state.live[id] = st; else delete bridge.state.live[id]; if (lives[id]) lives[id].live = st; bridge.refresh(); wake(); },
});
let lastMic = null;

// ---------- floating windows ----------
let inWindow = false;
const wins = makeWindows($('wins'), { note: (t) => say('', t), focus(v) { if (v !== inWindow) { inWindow = v; keys.clear(); drag = false; if (v) document.exitPointerLock?.(); } }, changed() { if (!wins.open) canvas.focus(); } });
async function openHere(s) { // in the ship itself
  if (performance.now() - opening < 700) return; opening = performance.now(); hero.face = s.face; hero.gesture('Interact');
  const r = await fetch(`/api/ship/view?id=${s.app.id}`).then((x) => x.json()).catch((e) => ({ error: e.message })); if (r.error) return say('', `${s.app.name} did not open: ${r.error}`);
  document.exitPointerLock?.(); if (r.kind === 'folder') wins.folder(r.path, r.name); else if (r.kind === 'web') wins.web(r.url, r.name); else wins.file(r.path, r.path.split('\\').pop());
}

// ---------- walking and looking ----------
const keys = new Set(); let yaw = 0, pitch = -0.12, first = false, dist = 3.1, locked = false, drag = false, sitting = null, spot = null, swing = null, backing = false, moused = 0;
const typing = () => !$('type').hidden;
function openType() { if (!boarded) return; const l = nearest(3); if (l && l.who.id !== talk.current) talk.pick(l.who.id); $('typeTo').textContent = `To ${talk.nameOf(talk.current)}`; $('type').hidden = false; $('line').value = ''; keys.clear(); $('line').focus(); }
function closeType() { $('type').hidden = true; canvas.focus(); }
$('type').onsubmit = (e) => { e.preventDefault(); const t = $('line').value.trim(); closeType(); if (t) talk.typed(t); };
addEventListener('keydown', (e) => {
  if (!boarded || inWindow) return; if (typing()) { if (e.key === 'Escape') closeType(); return; } if (e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.code; if (/^(Key[WASD]|Arrow|Shift|Space)/.test(k)) { keys.add(k); e.preventDefault(); wake(); if (k === 'Space' && !e.repeat && inCall()) getUp(); $('help').classList.add('gone'); return; } if (e.repeat) return;
  if (k === 'KeyT' || k === 'Enter') { e.preventDefault(); openType(); } else if (k === 'KeyE') use(); else if (k === 'KeyR') around()?.other?.(); else if (k === 'KeyM') talk.toggleMic(); else if (k === 'KeyV') { first = !first; } else if (k === 'KeyF') full(); else if (k === 'KeyY' && talk.asking) talk.answer('once'); else if (k === 'KeyN' && talk.asking) talk.answer('deny'); else if (k === 'KeyH') $('help').classList.toggle('gone');
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
canvas.addEventListener('mousedown', () => { if (!boarded) return; drag = true; if (!locked && !wins.open) lock(); }); // with a window open the pointer stays free; dragging still looks around addEventListener('mouseup', () => { drag = false; });
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });
addEventListener('mousemove', (e) => { if (!boarded || typing() || !(locked || drag)) return; const mx = Math.max(-120, Math.min(120, e.movementX)), my = Math.max(-120, Math.min(120, e.movementY)); moused = performance.now(); if (mx && swing != null) { if (backing) swing -= mx * 0.0024; else swing = null; } yaw -= mx * 0.0024; pitch = Math.max(-1.1, Math.min(0.85, pitch - my * 0.0021)); });
addEventListener('wheel', (e) => { if (boarded && !typing()) { dist = Math.max(1.4, Math.min(5.5, dist + Math.sign(e.deltaY) * 0.3)); } }, { passive: true });
function lock() { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* looking still works by dragging */ } }
function full() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); }
$('mic').onclick = () => talk.toggleMic(); $('yes').onclick = () => talk.answer('once'); $('no').onclick = () => talk.answer('deny');

function nearest(max) { let b = null, bd = max; for (const l of crew) { const d = Math.hypot(l.person.pos.x - hero.pos.x, l.person.pos.z - hero.pos.z); if (d < bd) { bd = d; b = l; } } return b; }
function around() { // what E would do here
  if (sitting?.slot && joining) return { text: joining, do() {} };
  if (inCall()) return { text: 'E  Leave the call · Space  Get up and stay in it', do: leaveCall };
  if (sitting) return { text: 'E  Stand up', do() { hero.stand(); sitting = null; } };
  const l = nearest(2.1); const s = bridge.seats.filter((x) => !x.by && !x.lie && !x.held).map((x) => [Math.hypot(x.x - hero.pos.x, x.z - hero.pos.z), x]).sort((a, b) => a[0] - b[0])[0]; const dl = l ? Math.hypot(l.person.pos.x - hero.pos.x, l.person.pos.z - hero.pos.z) : 9;
  if (l && l.mode === 'with' && l.who.id === talk.current && (talk.busy || (lastMic?.on && lastMic.by === 'ship'))) return null;
  if (l && (!s || dl < s[0] + 0.3)) return { text: `E  Talk to ${l.who.name}`, do() { talk.pick(l.who.id); if (!(lastMic?.on && lastMic.by === 'ship')) openType(); } };
  if (s && s[0] < 1.15 && s[1].slot?.channel) { const c = s[1].slot.channel; return { text: c.id === lounge.mine ? 'E  Sit down (you are in this call)' : `E  Sit down and join ${c.name}`, do() { joinCall(s[1], c); } }; }
  if (s && s[0] < 1.15) return { text: s[1] === bridge.captain ? 'E  Take the captain\'s chair' : 'E  Sit down', do() { sitting = s[1]; hero.move = null; hero.sitOn(s[1]); } };
  const a = deck.stands.map((x) => [Math.hypot(x.px - hero.pos.x, x.pz - hero.pos.z), x]).sort((p, q) => p[0] - q[0])[0];
  if (a && a[0] < 1.05 && a[1].app.view) return { text: `E  Open ${a[1].app.name} here · R  ${a[1].open ? 'Go to its own window' : 'In its own window'}`, do() { openHere(a[1]); }, other() { openApp(a[1]); } };
  if (a && a[0] < 1.05) return { text: `E  ${a[1].open ? 'Go to' : 'Open'} ${a[1].app.name}`, do() { openApp(a[1]); } };
  return null;
}
// ---------- the Discord room: sitting down joins, E leaves ----------
let joining = '', micWas = false;
const inCall = () => !!(sitting?.slot?.channel && lounge.mine === sitting.slot.channel.id && !joining);
const ask = (what, body = {}) => fetch(`/api/ship/discord/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json()).catch((e) => ({ error: e.message }));
function getUp() { hero.stand(); sitting = null; }
async function joinCall(seat, c) {
  if (joining) return; sitting = seat; hero.move = null; hero.sitOn(seat); if (c.id === lounge.mine) return;
  joining = `Joining ${c.name}…`; const r = await ask('join', { channel: c.id }); joining = ''; if (r.error) return say('', `You are not in ${c.name}: ${r.error}.`);
  if (lastMic?.on && lastMic.by === 'ship') { micWas = true; talk.setMic(false); } // Discord has his microphone now
  await discordNow(); say('', `You are in ${c.name}.`);
}
async function leaveCall() {
  if (joining) return; joining = 'Leaving the call…'; const r = await ask('leave'); joining = ''; if (r.error) return say('', `You are still in the call: ${r.error}.`);
  await discordNow(); if (sitting) getUp(); if (micWas) { micWas = false; talk.setMic(true); }
}
let asked = 0;
async function discordNow() { // the newest answer counts
  if (!lounge) return; const n = ++asked, d = await fetch('/api/ship/discord').then((x) => x.json()).catch(() => null); if (!d?.guilds || n !== asked) return; lounge.set(d, sitting);
  const l = lives[d.agent]; if (l) l.post = lounge.crewSeat; $('call').hidden = !lounge.mine; $('call').textContent = lounge.mine ? `In call · ${lounge.nameOf(lounge.mine)}` : '';
}
let opening = -1e9;
async function openApp(s) {
  if (performance.now() - opening < 2500) return; opening = performance.now(); // one press, one start
  hero.face = s.face; hero.gesture('Interact'); say('', `${s.open ? 'Going to' : 'Opening'} ${s.app.name}…`);
  const r = await fetch('/api/ship/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.app.id }) }).then((x) => x.json()).catch((e) => ({ error: e.message }));
  if (r.error) return say('', `${s.app.name} did not open: ${r.error}`);
  document.exitPointerLock?.(); restSoon = s.room === 'Games'; setTimeout(running, 4000); // a game gets the graphics card to itself at once
}
async function running() { try { deck.running((await (await fetch('/api/ship/running')).json()).ids); } catch { /* the lamps stay as they are */ } }
let restSoon = false;
function use() { around()?.do?.(); }

const eye = new THREE.Vector3(), aim = new THREE.Vector3(), dir = new THREE.Vector3(), tmp = new THREE.Vector3(), side = new THREE.Vector3(); let camD = 3;
function steer(dt) {
  if (keys.has('ArrowLeft')) yaw += dt * 2.1; if (keys.has('ArrowRight')) yaw -= dt * 2.1;
  const held = sitting?.slot && (joining || inCall()); // walking keys don't hang up
  const f = held ? 0 : (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0), r = held ? 0 : (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if ((f || r) && sitting) { hero.stand(); sitting = null; }
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 4.6 : 2.0; hero.viewFace = yaw;
  if (first) { hero.move = f || r ? { face: yaw + Math.atan2(-r, f), speed } : null; swing = null; } else {
    // the camera stays behind him: A and D steer, and S turns him round (the camera comes round with him)
    const turn = -r * dt * (f > 0 ? 1.5 : 2.1);
    if (f < 0) { if (!backing) swing = yaw + Math.PI; else if (swing == null) swing = hero.move?.face ?? yaw; swing += turn; } else if (f || r) swing = null;
    backing = f < 0;
    if (swing != null) { yaw = turnTo(yaw, swing, dt * 4.5); if (!backing && Math.abs(Math.sin((yaw - swing) / 2)) < 0.01) swing = null; } else yaw += turn;
    hero.move = f || r ? { face: (backing ? swing : yaw) - r * (f > 0 ? 0.3 : 0.5), speed } : null;
    if (hero.move && performance.now() - moused > 1500) pitch += (-0.12 - pitch) * Math.min(1, dt * 1.2); // back to eye level after looking up or down
  }
  // standing still, his head turns to what you look at
  hero.lookAt = hero.move ? null : { x: hero.pos.x - Math.sin(yaw) * 5, y: hero.pos.y + pitch * 4, z: hero.pos.z - Math.cos(yaw) * 5 };
  if (first && !f && !r && !sitting) hero.face = turnTo(hero.face, yaw, dt * 8);
}
function roomFor(x, y, z) { // is this spot inside a room, with a little space to its walls?
  if (y < 0.25) return false;
  return floor.regions.some((r) => { const e = r.gate || !r.name ? 0.25 : 0.4, ends = r.gate || !r.name ? 0 : e; if (y > r.h - 0.35) return false; if (r.name === 'Bridge') return Math.abs(x) < r.x1 - 0.45 - Math.max(0, y - 3.0) * 0.9 && z > r.z0 + 0.5 && z < r.z1 - 0.4; return r.gate ? x > r.x0 && x < r.x1 && z > r.z0 + e && z < r.z1 - e : x > r.x0 + e && x < r.x1 - e && z > r.z0 + ends && z < r.z1 - ends; });
}
let fixed = null; // for tests: a camera that stays put
function look(dt) {
  if (fixed) { camera.position.set(...fixed.slice(0, 3)); camera.lookAt(...fixed.slice(3)); hero.root.visible = true; return; }
  dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); side.set(Math.cos(yaw), 0, -Math.sin(yaw));
  hero.bones.Head.getWorldPosition(tmp); const headY = hero.pos.y + (sitting ? tmp.y - hero.pos.y : hero.height - 0.16);
  hero.root.visible = !first; if (first) { eye.set(tmp.x, headY + 0.06, tmp.z).addScaledVector(dir, 0.12); camera.position.copy(eye); } else {
    aim.set(hero.pos.x, headY + 0.12, hero.pos.z).addScaledVector(side, 0.55); let want = dist; // the camera stays inside the room
    for (let d = 0.3; d <= dist; d += 0.15) { if (!roomFor(aim.x - dir.x * d, aim.y - dir.y * d, aim.z - dir.z * d)) { want = d - 0.15; break; } }
    want = Math.max(0.35, want); camD = want < camD ? want : camD + (want - camD) * Math.min(1, dt * 5); camera.position.copy(aim).addScaledVector(dir, -camD); hero.root.visible = camD > 0.7;
  }
  camera.lookAt(tmp.copy(camera.position).add(dir));
}
function labels() {
  const inLounge = [camera.position, hero.pos].some((p) => floor.region(p.x, p.z)?.name === 'Discord'); // not through the walls
  for (const [l, t] of tags) { if (l.face) { if (t.n.textContent !== l.who.name) t.n.textContent = l.who.name; t.d.classList.toggle('talking', l.talking); } l.person.top(tmp); const d = tmp.distanceTo(camera.position); tmp.project(camera); const see = tmp.z < 1 && Math.abs(tmp.x) < 1.05 && Math.abs(tmp.y) < 1.1 && d < 16 && (!l.face || inLounge); t.d.style.display = see ? '' : 'none'; if (!see) continue;
    t.d.style.transform = `translate(-50%,-100%) translate(${((tmp.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - tmp.y) / 2 * innerHeight).toFixed(1)}px)`; t.d.style.opacity = Math.min(1, (17 - d) / 6).toFixed(2);
    const b = d < 9 ? l.bubble : ''; if (t.b.textContent !== b) t.b.textContent = b; const s = l.live ? (l.live.text || 'Working') : ''; if (t.s.textContent !== s) t.s.textContent = s; }
}

// ---------- the clock: full speed while he is here, slow when another window is in front, stopped after a minute of that ----------
let last = 0, time = 0, awayAt = 0, slow = 0, frames = 0, spent = 0, paused = false;
function wake() { awayAt = performance.now(); if (paused) { paused = false; last = 0; requestAnimationFrame(frame); } }
addEventListener('focus', wake); document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
const always = new URLSearchParams(location.search).has('always'); // for tests: keeps going without the focus
const PAUSE = (Number(new URLSearchParams(location.search).get('pause')) || 60) * 1000;
function frame(now) {
  if (paused) return; const here = always || document.hasFocus(); if (here) { awayAt = now; if (now - opening > 9000) restSoon = false; } const away = now - awayAt;
  if (!here && away > (restSoon ? Math.min(PAUSE, 6000) : PAUSE) && !talk.busy) { paused = true; $('place').textContent = 'Paused. Click to go on.'; return; }
  requestAnimationFrame(frame); const gap = here ? (inWindow ? 1000 / 31 : 1000 / 61) - 3 : 1000 / 12; if (now - last < gap) return;
  const real = last ? now - last : 16; last = now; step(Math.min(0.06, real / 1000)); composer.render(); if (here && boarded && !inWindow) judge(real);
}
function judge(ms) { // a slower graphics card gets a slightly smaller picture instead of a jerky one
  frames++; spent += Math.min(ms, 200); if (frames < 90) return; const avg = spent / frames; frames = spent = 0; if (avg > 23 && quality > 0.55) { if (++slow > 1) { quality -= 0.12; slow = 0; size(); } } else slow = 0;
}
// the lamp that makes the shadows: over the bridge, or following him on the app deck
const over = { on: true, p: bridge.key.position.clone(), t: bridge.key.target.position.clone(), full: bridge.key.userData.power };
function follow(dt) {
  const k = bridge.key, home = hero.pos.z < ROOM.back + 1 && hero.pos.x > -ROOM.x - 0.4; const full = (home ? over.full : 26) * bridge.level;
  if (home !== over.on) { k.intensity -= k.intensity * Math.min(1, dt * 9); if (k.intensity < 1) { over.on = home; if (home) { k.position.copy(over.p); k.target.position.copy(over.t); } } } else k.intensity += (full - k.intensity) * Math.min(1, dt * 5);
  if (!over.on) { k.position.set(hero.pos.x * 0.85, 3.35, hero.pos.z + 1.6); k.target.position.set(hero.pos.x, 0, hero.pos.z - 0.3); }
}
function step(dt) {
  time += dt; if (boarded) { steer(dt); hero.update(dt, everyone); } else { yaw = Math.sin(time * 0.12) * 0.35; hero.update(dt, everyone); }
  for (const l of crew) { l.update(dt, crew); l.person.update(dt, everyone); }
  bridge.update(time, dt, everyone.some((p) => Math.abs(p.pos.x) < 2.4 && Math.abs(p.pos.z - ROOM.back) < 2.7)); deck.light(dt, hero.pos); bridge.quarters.update(time, dt, everyone); lounge.update(dt, hero, everyone); follow(dt); look(dt); labels();
  const here = floor.region(hero.pos.x, hero.pos.z)?.name; if (here && $('place').textContent !== here) $('place').textContent = here;
  const w = lives[talk.current]?.person; talk.place(w ? w.pos : { x: camera.position.x + dir.x, z: camera.position.z + dir.z }, camera.position, dir);
  if (boarded) { spot = typing() ? null : around(); $('prompt').hidden = !spot; if (spot && $('prompt').textContent !== spot.text) $('prompt').textContent = spot.text; }
}

// ---------- boarding ----------
const rank = (a) => a.id === 'main' ? 0 : a.id === 'luna' ? 1 : 2; // these two start on the bridge
const names = (n) => n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
// what the agents really thought lately: on the news screen, and now and then over their own heads
let past = [];
async function recall() { try { past = (await (await fetch('/api/thoughts')).json()).thoughts || []; } catch { past = []; } bridge.state.news = past.slice(0, 8).map((t) => `${t.icon || ''} ${t.name}: ${t.text}`); }
setInterval(() => { if (paused || !past.length) return; const t = past[Math.random() * past.length | 0], l = lives[t.agentId]; if (l && l.mode === 'idle' && !l.partner && !l.bubble && !l.act) l.think(t.text); }, 25000);
async function systems() { try { const r = await (await fetch('/api/ship')).json(); bridge.state.pc = r.pc; } catch { /* the screen says so */ } }
async function begin() {
  const { name, agents } = await talk.start(); $('shipName').textContent = `${name}'s ship`; document.title = `${name}'s ship`; bridge.state.agents = agents;
  $('load').textContent = 'Reading your desktop…'; const apps = await fetch('/api/ship/apps').then((r) => r.json()).then((r) => r.apps || []).catch(() => []);
  lounge = makeLounge(await fetch('/api/ship/discord').then((r) => r.json()).then((d) => d.guilds ? d : Promise.reject()).catch(() => ({ connected: false, guilds: [] })), bridge); scene.add(lounge.group); bridge.solid.push(...lounge.solid); bridge.regions.push(...lounge.regions); bridge.seats.push(...lounge.seats);
  lounge.onGuest = (g, on) => { if (on) tagFor(g); else { tags.get(g)?.d.remove(); tags.delete(g); } };
  deck = makeDeck(apps, bridge); scene.add(deck.group); bridge.solid.push(...deck.solid); bridge.regions.push(...deck.regions); bridge.places.push(...deck.places); floor = lounge.floor = new Floor(bridge.solid, bridge.regions);
  const aboard = [...agents].sort((a, b) => rank(a) - rank(b)).slice(0, 10); let n = 0; const tick = (p) => { $('load').textContent = `Bringing the crew aboard, ${++n} of ${aboard.length + 1}`; return p; };
  const [me, ...rest] = await Promise.all([Person.load('/ship/models/astronaut.glb', 1.82, floor, bridge).then(tick), ...aboard.map((a) => { const k = lookOf(a.id); return Person.load(`/ship/models/${k.model}.glb`, k.height, floor, bridge, k.paint).then(tick); })]);
  hero = me; hero.pos.set(0, 0, 7.4); scene.add(hero.root); bridge.places.push(...lounge.places); const at = [[1.9, -5.0], [-1.9, -4.6]], home = bridge.places.filter((s) => s.x < -9 && s.x > -21); // the first two on the bridge, the others where they live
  rest.forEach((p, i) => { const s = at[i] || [home[i % home.length].x, home[i % home.length].z]; p.pos.set(s[0], 0, s[1]); p.face = i < 2 ? Math.PI : home[i % home.length].face; scene.add(p.root); const l = new Life(aboard[i], p, bridge, () => hero); l.live = bridge.state.live[aboard[i].id] || null; crew.push(l); lives[aboard[i].id] = l; tagFor(l); });
  everyone = [hero, ...rest]; discordNow(); setInterval(() => { if (!paused) discordNow(); }, 30000); systems(); recall(); setInterval(() => { if (!paused) { systems(); if (hero.pos.z > ROOM.back) running(); } }, 10000); running();
  $('load').textContent = `${rest.length ? names(aboard.map((a) => a.name)) : 'Nobody'} on board.`; $('go').hidden = false; requestAnimationFrame(frame); $('goMic').focus();
}
function board(mic) { boarded = true; yaw = 0; $('start').hidden = true; $('hud').hidden = false; canvas.tabIndex = 0; canvas.focus(); talk.sound(); if (!always) { full(); lock(); } if (mic) talk.setMic(true); setTimeout(() => $('help').classList.add('gone'), 25000); }
$('goMic').onclick = () => board(true); $('goQuiet').onclick = () => board(false);
begin().then(() => window.shipReady?.()).catch((e) => { console.error(e); $('load').textContent = `The ship could not start: ${e.message}`; });
if (always) window.shipReady = () => Object.assign(window, { ship: { talk, camera, crew, lives, bridge, renderer, wins, deck, lounge, discordNow, floor, running, say, roomFor, get prompt() { return $('prompt').hidden ? '' : $('prompt').textContent; }, use, get hero() { return hero; }, set yaw(v) { yaw = v; }, get yaw() { return yaw; }, set pitch(v) { pitch = v; }, set fixed(v) { fixed = v; }, get quality() { return quality; }, step, render: () => composer.render(), keys } });
