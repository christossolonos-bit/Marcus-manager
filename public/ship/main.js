// The ship: Chris walks around the bridge as his own avatar, with the crew living there.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeBridge, ROOM } from './bridge.js';
import { Person, Life, Floor, turnTo } from './crew.js';
import { makeTalk } from './talk.js';

const $ = (id) => document.getElementById(id), canvas = $('view');
const CREW = { main: { model: 'marcus', height: 1.84 }, luna: { model: 'luna', height: 1.72 } };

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

const bridge = makeBridge(); scene.add(bridge.group); const floor = new Floor(bridge.solid);
const hour = new Date().getHours(); bridge.light(hour >= 22 || hour < 7 ? 0.55 : 1); // the ship dims its lights at night

// ---------- the crew ----------
let hero, crew = [], everyone = []; const lives = {}; const tags = new Map();
function tagFor(l) { const d = document.createElement('div'); d.className = 'tag'; const b = document.createElement('span'); b.className = 'bubble'; const n = document.createElement('b'); n.textContent = l.who.name; const s = document.createElement('i'); d.append(b, n, s); $('hud').append(d); tags.set(l, { d, b, s }); }

let boarded = false, hudTimer = null;
const talk = makeTalk({
  caption(name, text) { clearTimeout(hudTimer); $('caption').hidden = !text; $('who').textContent = name; $('said').textContent = text; $('caption').scrollTop = 1e6; hudTimer = setTimeout(function hide() { if (talk.busy) hudTimer = setTimeout(hide, 2500); else $('caption').hidden = true; }, 9000); },
  note(text) { this.caption('', text); },
  card(ev) { $('card').hidden = !ev; if (ev) { $('cardText').textContent = `${ev.name} wants to: ${ev.summary}`; $('cardDetail').textContent = [ev.detail, ev.check?.text].filter(Boolean).join('\n'); } },
  mic(s) { const mine = s.on && s.by === 'ship', b = $('mic'); b.classList.toggle('on', mine && s.ready); b.classList.toggle('wait', mine && !s.ready); $('micText').textContent = s.error ? 'Mic problem' : !mine ? 'Mic off' : s.ready ? `Listening · ${talk.nameOf(talk.current)}` : 'Mic starting'; b.title = s.error || 'Microphone (M)'; lastMic = s; },
  hearing(v) { $('mic').classList.toggle('hear', v); },
  called(id) { for (const l of crew) if (l.who.id === id) l.call(); else l.dismiss(4); if (lastMic) this.mic(lastMic); wake(); },
  talked(id) { lives[id]?.dismiss(45); },
  bye(id) { lives[id]?.dismiss(0.3, true); },
  speaking(id, v) { for (const l of crew) if (l.mode === 'with') l.person.talk = v && l.who.id === id ? 1 : 0; if (!v) lives[id]?.dismiss(45); else if (lives[id]) lives[id].leaveAt = null; },
  live(id, st) { if (st) bridge.state.live[id] = st; else delete bridge.state.live[id]; if (lives[id]) lives[id].live = st; bridge.refresh(); wake(); },
});
let lastMic = null;

// ---------- walking and looking ----------
const keys = new Set(); let yaw = 0, pitch = -0.12, first = false, dist = 3.1, locked = false, drag = false, sitting = null, spot = null;
const typing = () => !$('type').hidden;
function openType() { if (!boarded) return; const l = nearest(3); if (l && l.who.id !== talk.current) talk.pick(l.who.id); $('typeTo').textContent = `To ${talk.nameOf(talk.current)}`; $('type').hidden = false; $('line').value = ''; keys.clear(); $('line').focus(); }
function closeType() { $('type').hidden = true; canvas.focus(); }
$('type').onsubmit = (e) => { e.preventDefault(); const t = $('line').value.trim(); closeType(); if (t) talk.typed(t); };
addEventListener('keydown', (e) => {
  if (!boarded) return; if (typing()) { if (e.key === 'Escape') closeType(); return; } if (e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.code; if (/^(Key[WASD]|Arrow|Shift|Space)/.test(k)) { keys.add(k); e.preventDefault(); wake(); $('help').classList.add('gone'); return; } if (e.repeat) return;
  if (k === 'KeyT' || k === 'Enter') { e.preventDefault(); openType(); } else if (k === 'KeyE') use(); else if (k === 'KeyM') talk.toggleMic(); else if (k === 'KeyV') { first = !first; } else if (k === 'KeyF') full(); else if (k === 'KeyY' && talk.asking) talk.answer('once'); else if (k === 'KeyN' && talk.asking) talk.answer('deny'); else if (k === 'KeyH') $('help').classList.toggle('gone');
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
canvas.addEventListener('mousedown', () => { if (!boarded) return; drag = true; if (!locked) lock(); }); addEventListener('mouseup', () => { drag = false; });
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });
addEventListener('mousemove', (e) => { if (!boarded || typing() || !(locked || drag)) return; const mx = Math.max(-120, Math.min(120, e.movementX)), my = Math.max(-120, Math.min(120, e.movementY)); yaw -= mx * 0.0024; pitch = Math.max(-1.1, Math.min(0.85, pitch - my * 0.0021)); });
addEventListener('wheel', (e) => { if (boarded && !typing()) { dist = Math.max(1.4, Math.min(5.5, dist + Math.sign(e.deltaY) * 0.3)); } }, { passive: true });
function lock() { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* looking still works by dragging */ } }
function full() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); }
$('mic').onclick = () => talk.toggleMic(); $('yes').onclick = () => talk.answer('once'); $('no').onclick = () => talk.answer('deny');

function nearest(max) { let b = null, bd = max; for (const l of crew) { const d = Math.hypot(l.person.pos.x - hero.pos.x, l.person.pos.z - hero.pos.z); if (d < bd) { bd = d; b = l; } } return b; }
function around() { // what E would do here
  if (sitting) return { text: 'E  Stand up', do() { hero.stand(); sitting = null; } };
  const l = nearest(2.1); const s = bridge.seats.filter((x) => !x.by).map((x) => [Math.hypot(x.x - hero.pos.x, x.z - hero.pos.z), x]).sort((a, b) => a[0] - b[0])[0]; const dl = l ? Math.hypot(l.person.pos.x - hero.pos.x, l.person.pos.z - hero.pos.z) : 9;
  if (l && l.mode === 'with' && l.who.id === talk.current && (talk.busy || (lastMic?.on && lastMic.by === 'ship'))) return null;
  if (l && (!s || dl < s[0] + 0.3)) return { text: `E  Talk to ${l.who.name}`, do() { talk.pick(l.who.id); if (!(lastMic?.on && lastMic.by === 'ship')) openType(); } };
  if (s && s[0] < 1.15) return { text: s[1] === bridge.captain ? 'E  Take the captain\'s chair' : 'E  Sit down', do() { sitting = s[1]; hero.move = null; hero.sitOn(s[1]); } };
  if (Math.hypot(hero.pos.x, hero.pos.z - ROOM.back) < 2.4) return { text: 'The app deck is still being built' }; return null;
}
function use() { around()?.do?.(); }

const eye = new THREE.Vector3(), aim = new THREE.Vector3(), dir = new THREE.Vector3(), tmp = new THREE.Vector3(), side = new THREE.Vector3(); let camD = 3;
function steer(dt) {
  if (keys.has('ArrowLeft')) yaw += dt * 2.1; if (keys.has('ArrowRight')) yaw -= dt * 2.1;
  const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0), r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if ((f || r) && sitting) { hero.stand(); sitting = null; }
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight'); hero.move = f || r ? { face: yaw + Math.atan2(-r, f), speed: run ? 4.6 : 2.0 } : null; hero.viewFace = yaw;
  if (first && !f && !r && !sitting) hero.face = turnTo(hero.face, yaw, dt * 8);
}
let fixed = null; // for tests: a camera that stays put
function look(dt) {
  if (fixed) { camera.position.set(...fixed.slice(0, 3)); camera.lookAt(...fixed.slice(3)); hero.root.visible = true; return; }
  dir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); side.set(Math.cos(yaw), 0, -Math.sin(yaw));
  hero.bones.Head.getWorldPosition(tmp); const headY = hero.pos.y + (sitting ? tmp.y - hero.pos.y : hero.height - 0.16);
  hero.root.visible = !first; if (first) { eye.set(tmp.x, headY + 0.06, tmp.z).addScaledVector(dir, 0.12); camera.position.copy(eye); } else {
    aim.set(hero.pos.x, headY - 0.02, hero.pos.z).addScaledVector(side, 0.42); let want = dist; // the camera stays inside the room
    for (let d = 0.3; d <= dist; d += 0.15) { const x = aim.x - dir.x * d, y = aim.y - dir.y * d, z = aim.z - dir.z * d, lim = ROOM.x - 0.45 - Math.max(0, y - 3.0) * 0.9; if (Math.abs(x) > lim || z > ROOM.back - 0.4 || z < ROOM.front + 0.5 || y < 0.25 || y > ROOM.h - 0.45) { want = d - 0.15; break; } }
    want = Math.max(0.35, want); camD = want < camD ? want : camD + (want - camD) * Math.min(1, dt * 5); camera.position.copy(aim).addScaledVector(dir, -camD); hero.root.visible = camD > 0.7;
  }
  camera.lookAt(tmp.copy(camera.position).add(dir));
}
function labels() {
  for (const [l, t] of tags) { l.person.top(tmp); const d = tmp.distanceTo(camera.position); tmp.project(camera); const see = tmp.z < 1 && Math.abs(tmp.x) < 1.05 && Math.abs(tmp.y) < 1.1 && d < 16; t.d.style.display = see ? '' : 'none'; if (!see) continue;
    t.d.style.transform = `translate(-50%,-100%) translate(${((tmp.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - tmp.y) / 2 * innerHeight).toFixed(1)}px)`; t.d.style.opacity = Math.min(1, (17 - d) / 6).toFixed(2);
    const b = d < 9 ? l.bubble : ''; if (t.b.textContent !== b) t.b.textContent = b; const s = l.live ? (l.live.text || 'Working') : ''; if (t.s.textContent !== s) t.s.textContent = s; }
}

// ---------- the clock: full speed while he is here, slow when another window is in front, stopped after a minute of that ----------
let last = 0, time = 0, awayAt = 0, slow = 0, frames = 0, spent = 0, paused = false;
function wake() { awayAt = performance.now(); if (paused) { paused = false; $('place').textContent = 'Bridge'; last = 0; requestAnimationFrame(frame); } }
addEventListener('focus', wake); document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
const always = new URLSearchParams(location.search).has('always'); // for tests: keeps going without the focus
const PAUSE = (Number(new URLSearchParams(location.search).get('pause')) || 60) * 1000;
function frame(now) {
  if (paused) return; const here = always || document.hasFocus(); if (here) awayAt = now; const away = now - awayAt;
  if (!here && away > PAUSE && !talk.busy) { paused = true; $('place').textContent = 'Paused. Click to go on.'; return; }
  requestAnimationFrame(frame); const gap = here ? 1000 / 61 - 3 : 1000 / 12; if (now - last < gap) return;
  const real = last ? now - last : 16; last = now; step(Math.min(0.06, real / 1000)); composer.render(); if (here && boarded) judge(real);
}
function judge(ms) { // a slower graphics card gets a slightly smaller picture instead of a jerky one
  frames++; spent += Math.min(ms, 200); if (frames < 90) return; const avg = spent / frames; frames = spent = 0; if (avg > 23 && quality > 0.55) { if (++slow > 1) { quality -= 0.12; slow = 0; size(); } } else slow = 0;
}
function step(dt) {
  time += dt; if (boarded) { steer(dt); hero.update(dt, everyone); } else { yaw = Math.sin(time * 0.12) * 0.35; hero.update(dt, everyone); }
  for (const l of crew) { l.update(dt, crew); l.person.update(dt, everyone); }
  bridge.update(time, dt, everyone.some((p) => Math.hypot(p.pos.x, p.pos.z - ROOM.back) < 2.4)); look(dt); labels();
  const w = lives[talk.current]?.person; talk.place(w ? w.pos : { x: camera.position.x + dir.x, z: camera.position.z + dir.z }, camera.position, dir);
  if (boarded) { spot = typing() ? null : around(); $('prompt').hidden = !spot; if (spot && $('prompt').textContent !== spot.text) $('prompt').textContent = spot.text; }
}

// ---------- boarding ----------
async function systems() { try { const r = await (await fetch('/api/ship')).json(); bridge.state.pc = r.pc; } catch { /* the screen says so */ } }
async function begin() {
  const { name, agents } = await talk.start(); $('shipName').textContent = `${name}'s ship`; document.title = `${name}'s ship`; bridge.state.agents = agents;
  const aboard = agents.filter((a) => CREW[a.id]); let n = 0; const tick = (p) => { $('load').textContent = `Bringing the crew aboard, ${++n} of ${aboard.length + 1}`; return p; };
  const [me, ...rest] = await Promise.all([Person.load('/ship/models/astronaut.glb', 1.82, floor, bridge).then(tick), ...aboard.map((a) => Person.load(`/ship/models/${CREW[a.id].model}.glb`, CREW[a.id].height, floor, bridge).then(tick))]);
  hero = me; hero.pos.set(0, 0, 7.4); scene.add(hero.root); const at = [[1.9, -5.0], [-1.9, -4.6]];
  rest.forEach((p, i) => { p.pos.set(...[at[i][0], 0, at[i][1]]); p.face = Math.PI; scene.add(p.root); const l = new Life(aboard[i], p, bridge, () => hero); l.live = bridge.state.live[aboard[i].id] || null; crew.push(l); lives[aboard[i].id] = l; tagFor(l); });
  everyone = [hero, ...rest]; systems(); setInterval(() => { if (!paused) systems(); }, 10000);
  $('load').textContent = `${rest.length ? rest.map((_, i) => aboard[i].name).join(' and ') : 'Nobody'} on the bridge.`; $('go').hidden = false; requestAnimationFrame(frame); $('goMic').focus();
}
function board(mic) { boarded = true; yaw = 0; $('start').hidden = true; $('hud').hidden = false; canvas.tabIndex = 0; canvas.focus(); talk.sound(); if (!always) { full(); lock(); } if (mic) talk.setMic(true); setTimeout(() => $('help').classList.add('gone'), 25000); }
$('goMic').onclick = () => board(true); $('goQuiet').onclick = () => board(false);
begin().catch((e) => { console.error(e); $('load').textContent = `The ship could not start: ${e.message}`; });
if (always) Object.assign(window, { ship: { talk, camera, crew, lives, bridge, renderer, floor, get hero() { return hero; }, set yaw(v) { yaw = v; }, get yaw() { return yaw; }, set pitch(v) { pitch = v; }, set fixed(v) { fixed = v; }, get quality() { return quality; }, step, render: () => composer.render(), keys } });
