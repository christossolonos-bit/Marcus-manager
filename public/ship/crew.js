// The people on board: how they walk, sit, look and find their way, and what the agents do when nobody needs them.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { ALONE, JOKES, chatOf, pick, wishes } from './cast.js';

const UP = new THREE.Vector3(0, 1, 0), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), m1 = new THREE.Matrix4();
const near = (a, b, k) => a + (b - a) * Math.min(1, k);
export const turnTo = (a, b, k) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * Math.min(1, k); };
/** The direction (0 = towards the window) from one spot to another. */
export const facing = (from, to) => Math.atan2(from.x - to.x, from.z - to.z);

// ---------- finding a way round the furniture ----------
export class Floor {
  constructor(solid, regions) {
    this.solid = solid; this.regions = regions; this.s = 0.25; const lo = (k) => Math.min(...regions.map((r) => r[k])), hi = (k) => Math.max(...regions.map((r) => r[k]));
    this.x0 = lo('x0'); this.z0 = lo('z0'); this.w = Math.round((hi('x1') - this.x0) / this.s); this.h = Math.round((hi('z1') - this.z0) / this.s);
    this.free = new Uint8Array(this.w * this.h);
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) { const p = this.at(i, j); this.free[j * this.w + i] = !this.region(p.x, p.z) || this.blocked(p.x, p.z, 0.3) ? 0 : 1; }
  }
  region(x, z) { return this.regions.find((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1); }
  at(i, j) { return { x: this.x0 + (i + 0.5) * this.s, z: this.z0 + (j + 0.5) * this.s }; }
  cell(p) { return [Math.max(0, Math.min(this.w - 1, Math.floor((p.x - this.x0) / this.s))), Math.max(0, Math.min(this.h - 1, Math.floor((p.z - this.z0) / this.s)))]; }
  blocked(x, z, r) { return this.solid.some((o) => o.r ? Math.hypot(x - o.x, z - o.z) < o.r + r : Math.hypot(Math.max(0, Math.abs(x - o.x) - o.hx), Math.max(0, Math.abs(z - o.z) - o.hz)) < r); }
  /** Pushes a walker out of anything it touches, so it slides along instead of stopping. */
  push(p, r) {
    for (let n = 0; n < 2; n++) for (const o of this.solid) {
      let dx, dz, d, far;
      if (o.r) { dx = p.x - o.x; dz = p.z - o.z; d = Math.hypot(dx, dz) || 1e-4; far = o.r + r; } else {
        const cx = Math.max(o.x - o.hx, Math.min(p.x, o.x + o.hx)), cz = Math.max(o.z - o.hz, Math.min(p.z, o.z + o.hz)); dx = p.x - cx; dz = p.z - cz; d = Math.hypot(dx, dz); far = r;
        if (d < 1e-5) { const l = o.hx - Math.abs(p.x - o.x), k = o.hz - Math.abs(p.z - o.z); if (l < k) p.x += Math.sign(p.x - o.x || 1) * (l + r); else p.z += Math.sign(p.z - o.z || 1) * (k + r); continue; }
      }
      if (d < far) { p.x += dx / d * (far - d); p.z += dz / d * (far - d); }
    }
  }
  open(p) { // the nearest free cell
    const [ci, cj] = this.cell(p); let best = null, bd = 1e9;
    for (let r = 0; r < 14; r++) { for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) { if (i < 0 || j < 0 || i >= this.w || j >= this.h || !this.free[j * this.w + i]) continue; const c = this.at(i, j), d = Math.hypot(c.x - p.x, c.z - p.z); if (d < bd) { bd = d; best = [i, j]; } } if (best) return best; }
    return [ci, cj];
  }
  clear(a, b) { const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.12); for (let i = 1; i <= n; i++) { const [x, y] = this.cell({ x: a.x + (b.x - a.x) * i / n, z: a.z + (b.z - a.z) * i / n }); if (!this.free[y * this.w + x]) return false; } return true; }
  path(from, to) {
    const [si, sj] = this.open(from), [ti, tj] = this.open(to), W = this.w, start = sj * W + si, goal = tj * W + ti;
    const g = new Float32Array(W * this.h).fill(1e9), came = new Int32Array(W * this.h).fill(-1), done = new Uint8Array(W * this.h), heap = [[0, start]]; g[start] = 0;
    const up = (e) => { let i = heap.push(e) - 1; while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { const q = (i - 1) >> 1; [heap[i], heap[q]] = [heap[q], heap[i]]; i = q; } };
    const least = () => { const t = heap[0], e = heap.pop(); if (heap.length) { heap[0] = e; for (let i = 0; ;) { let k = 2 * i + 1; if (k >= heap.length) break; if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++; if (heap[k][0] >= heap[i][0]) break; [heap[i], heap[k]] = [heap[k], heap[i]]; i = k; } } return t; };
    while (heap.length) {
      const c = least()[1]; if (c === goal) break; if (done[c]) continue; done[c] = 1;
      const ci = c % W, cj = (c / W) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { if (!di && !dj) continue; const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= W || j >= this.h) continue; const n = j * W + i; if (!this.free[n] || (di && dj && (!this.free[cj * W + i] || !this.free[j * W + ci]))) continue; const v = g[c] + (di && dj ? 1.414 : 1); if (v < g[n]) { g[n] = v; came[n] = c; up([v + Math.hypot(i - ti, j - tj), n]); } }
    }
    if (goal !== start && came[goal] < 0) return [];
    const cells = []; for (let c = goal; c !== -1 && c !== start; c = came[c]) cells.push(this.at(c % W, (c / W) | 0)); cells.reverse();
    const out = []; let a = from; // cut the corners that can be walked straight
    for (let i = 0; i < cells.length; i++) if (i === cells.length - 1 || !this.clear(a, cells[i + 1])) { out.push(cells[i]); a = cells[i]; }
    if (out.length && !this.blocked(to.x, to.z, 0.26)) out[out.length - 1] = { x: to.x, z: to.z };
    return out;
  }
}

// ---------- a person ----------
const loader = new GLTFLoader(), files = new Map(); // a character used twice is loaded once
export class Person {
  static async load(url, height, floor, bridge, paint = null) {
    if (!files.has(url)) files.set(url, loader.loadAsync(url)); const gltf = await files.get(url), p = new Person();
    p.floor = floor; p.bridge = bridge; p.root = new THREE.Group(); p.model = clone(gltf.scene); p.tilt = new THREE.Group(); p.tilt.add(p.model); p.root.add(p.tilt); p.pos = p.root.position; p.height = height;
    p.bones = {}; p.model.traverse((o) => { if (o.isBone) p.bones[o.name.replace(/[.\s_]/g, '')] = o; if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; if (paint) { o.material = o.material.clone(); if (paint[o.material.name] !== undefined) o.material.color.setHex(paint[o.material.name]); } o.material.roughness = 0.82; o.material.metalness = 0.05; } });
    p.root.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(p.model, true); const k = height / (box.max.y - box.min.y); p.model.scale.setScalar(k); p.model.rotation.y = Math.PI; // the models look the other way
    p.root.updateMatrixWorld(true);
    p.hipHeight = p.bones.UpperLegL.getWorldPosition(new THREE.Vector3()).y;
    p.foot = ['L', 'R'].map((s) => ({ foot: p.bones['Foot' + s], shin: p.bones['LowerLeg' + s], rel: p.bones['LowerLeg' + s].matrixWorld.clone().invert().multiply(p.bones['Foot' + s].matrixWorld) }));
    p.clean = ['UpperLegL', 'UpperLegR', 'LowerLegL', 'LowerLegR', 'FootL', 'FootR', 'UpperArmL', 'UpperArmR', 'LowerArmL', 'LowerArmR', 'Chest', 'Neck', 'Head'].map((n) => ({ bone: p.bones[n], q: p.bones[n].quaternion.clone(), p: p.bones[n].position.clone() }));
    p.mixer = new THREE.AnimationMixer(p.model); p.acts = {}; for (const c of gltf.animations) p.acts[c.name.split('|').pop()] = p.mixer.clipAction(c);
    p.play('Idle_Neutral', 0); return p;
  }
  constructor() { this.face = 0; this.speed = 0; this.path = []; this.sit = 0; this.lie = 0; this.seat = null; this.lookAt = null; this.look = { x: 0, y: 0 }; this.talk = 0; this.once = null; this.drill = null; this.rest = 0; this.t = Math.random() * 50; }
  play(name, fade = 0.25) { if (this.now === name) return; const a = this.acts[name]; if (!a) return; const old = this.acts[this.now]; this.now = name; a.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).fadeIn(fade).play(); if (old) old.fadeOut(fade); }
  /** One gesture, such as a wave. */
  gesture(name) { const a = this.acts[name]; if (!a || this.once || this.sit > 0.3 || this.lie) return; this.once = { name, until: this.t + a.getClip().duration * 0.95 }; }
  go(to, run = false) { this.stand(); this.path = this.floor.path(this.pos, to); this.running = run; this.arrived = false; if (!this.path.length) this.arrived = true; }
  halt() { this.path = []; this.arrived = true; }
  sitOn(seat) { if (this.seat === seat) return; this.stand(); seat.by = this; this.seat = seat; this.path = []; this.from = { x: this.pos.x, z: this.pos.z }; }
  stand() { if (!this.seat) return; const s = this.seat; s.by = null; this.seat = null; this.pos.x = s.out.x; this.pos.z = s.out.z; }
  bend(bone, axis, angle) { // turns a bone round an axis of the room, whatever its own axes are
    bone.parent.getWorldQuaternion(q1); q2.setFromAxisAngle(axis, angle); bone.quaternion.premultiply(q1.clone().invert().multiply(q2).multiply(q1)); bone.updateMatrixWorld(true);
  }
  update(dt, others) {
    this.t += dt; let want = 0;
    if (this.path.length) {
      const n = this.path[0], d = Math.hypot(n.x - this.pos.x, n.z - this.pos.z), last = this.path.length === 1; want = this.running ? (this.path.length > 3 ? 5.2 : 4.0) : 1.55; if (last) want = Math.min(want, 0.5 + d * 2.6);
      if (d < (last ? 0.07 : 0.22)) { this.path.shift(); if (!this.path.length) { this.arrived = true; want = 0; } } else { const f = facing(this.pos, n); this.face = turnTo(this.face, f, dt * 9); const step = Math.min(d, this.speed * dt); this.pos.x += (n.x - this.pos.x) / d * step; this.pos.z += (n.z - this.pos.z) / d * step; }
    } else if (this.move) { want = this.move.speed; if (want) { this.face = turnTo(this.face, this.move.face, dt * 11); this.pos.x -= Math.sin(this.move.face) * this.speed * dt; this.pos.z -= Math.cos(this.move.face) * this.speed * dt; } } else if (this.faceTo && !this.seat) this.face = turnTo(this.face, facing(this.pos, this.faceTo), dt * 5);
    else if (this.faceDir != null && !this.seat) this.face = turnTo(this.face, this.faceDir, dt * 5);
    this.speed = near(this.speed, want, dt * 10);
    if (!this.seat) {
      for (const o of others) if (o !== this && !o.seat) { const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z, d = Math.hypot(dx, dz) || 0.01; if (d < 0.62) { const k = (0.62 - d) * Math.min(1, dt * 8); this.pos.x += dx / d * k; this.pos.z += dz / d * k; } }
      this.floor.push(this.pos, 0.27);
    }
    // training: one move after another
    if (this.drill && !this.once && !this.path.length && this.speed < 0.2 && this.t > this.rest) { this.gesture(pick(this.drill)); this.rest = this.t + 1 + Math.random() * 1.6; }
    // which movement to show
    if (this.once && (this.t > this.once.until || this.speed > 0.4 || this.seat)) this.once = null;
    if (this.once) this.play(this.once.name, 0.2); else if (this.speed > 2.4) this.play('Run', 0.2); else if (this.speed > 0.15) this.play('Walk', 0.2); else this.play('Idle_Neutral', 0.3);
    if (this.now === 'Walk') this.acts.Walk.setEffectiveTimeScale(Math.max(0.5, this.speed / 1.5)); if (this.now === 'Run') this.acts.Run.setEffectiveTimeScale(Math.max(0.7, this.speed / 4.2));
    // the mixer only rewrites a bone when its animation moves it, so last frame's own bends are taken off first
    for (const c of this.clean) { c.bone.quaternion.copy(c.q); c.bone.position.copy(c.p); }
    this.mixer.update(dt);
    for (const c of this.clean) { c.q.copy(c.bone.quaternion); c.p.copy(c.bone.position); }
    // sitting down and standing up
    this.sit = near(this.sit, this.seat && !this.seat.lie ? 1 : 0, dt * 5.5); this.lie = near(this.lie, this.seat?.lie ? 1 : 0, dt * 3.5); if (this.lie < 0.004) this.lie = 0; if (this.sit < 0.004) this.sit = 0;
    if (this.seat) { const s = this.seat; this.pos.x = near(this.pos.x, s.x, dt * 5.5); this.pos.z = near(this.pos.z, s.z, dt * 5.5); this.face = turnTo(this.face, s.face, dt * 7); }
    const ground = this.bridge.floorY(this.pos.x, this.pos.z), seatY = this.seat?.y ?? this.seatY ?? ground; if (this.seat) this.seatY = this.seat.y;
    this.pos.y = near(this.pos.y, ground, dt * 12); this.tilt.position.y = this.sit * (seatY - this.hipHeight + 0.07 - this.pos.y) + this.lie * (seatY + 0.1 - this.pos.y); this.tilt.rotation.x = this.lie * Math.PI / 2; this.root.rotation.y = this.face; this.root.updateMatrixWorld(true);
    const right = v1.set(Math.cos(this.face), 0, -Math.sin(this.face)).clone(), b = this.bones;
    if (this.sit) {
      const s = this.sit * this.sit * (3 - 2 * this.sit);
      for (const k of ['L', 'R']) { this.bend(b['UpperLeg' + k], right, 1.45 * s); this.bend(b['LowerLeg' + k], right, -1.42 * s); this.bend(b['UpperArm' + k], right, (this.seat?.soft ? 0.5 : 0.75) * s); this.bend(b['LowerArm' + k], right, (0.55 + (this.typing && !this.seat?.soft ? Math.sin(this.t * 11 + (k === 'L' ? 0 : 2)) * 0.05 : 0)) * s); }
      if (s > 0.02) for (const f of this.foot) { m1.multiplyMatrices(f.shin.matrixWorld, f.rel); m1.premultiply(m1.clone().copy(f.foot.parent.matrixWorld).invert()); const p0 = f.foot.position.clone(), r0 = f.foot.quaternion.clone(), sc = new THREE.Vector3(); m1.decompose(v2, q2, sc); f.foot.position.copy(p0.lerp(v2, s)); f.foot.quaternion.copy(r0.slerp(q2, s)); f.foot.updateMatrixWorld(true); }
    }
    // breathing, looking at someone, and the small moves of talking
    this.bend(b.Chest, right, Math.sin(this.t * 1.7) * 0.012 - (this.talk ? Math.max(0, Math.sin(this.t * 2.3)) * 0.03 : 0));
    let ly = 0, lx = 0; if (this.lookAt && !this.lie) { ly = facing(this.pos, this.lookAt) - this.face; ly = Math.atan2(Math.sin(ly), Math.cos(ly)); if (Math.abs(ly) > 2.0) ly = 0; ly = Math.max(-1.05, Math.min(1.05, ly)); const d = Math.hypot(this.lookAt.x - this.pos.x, this.lookAt.z - this.pos.z); lx = Math.max(-0.5, Math.min(0.5, Math.atan2((this.lookAt.y ?? 0) - this.pos.y, Math.max(0.6, d)))); }
    this.look.y = near(this.look.y, ly, dt * 5); this.look.x = near(this.look.x, lx, dt * 5);
    this.bend(b.Head, UP, this.look.y * 0.7); this.bend(b.Neck, UP, this.look.y * 0.3); this.bend(b.Head, right, this.look.x + (this.talk ? Math.sin(this.t * 7.3) * 0.05 * this.talk + Math.sin(this.t * 3.1) * 0.04 : 0));
    if (this.talk && !this.once && this.speed < 0.2) { const a = this.talk; this.bend(b.UpperArmR, right, (0.35 + Math.sin(this.t * 2.1) * 0.2) * a * (1 - this.sit)); this.bend(b.LowerArmR, right, (0.95 + Math.sin(this.t * 3.4) * 0.3) * a * (1 - this.sit)); this.bend(b.LowerArmL, right, (0.45 + Math.sin(this.t * 2.6 + 1) * 0.25) * a * (1 - this.sit)); }
  }
  /** Where the top of the head is, for the name above it. */
  top(out) { return this.bones.Head.getWorldPosition(out).add(v2.set(0, 0.36, 0)); }
}

// ---------- an agent's own life ----------
export class Life {
  /** who: { id, name, icon }; hero(): Chris's person */
  constructor(who, person, bridge, hero) { Object.assign(this, { who, person, bridge, hero }); this.mode = 'idle'; this.until = 1 + Math.random() * 6; this.t = 0; this.live = null; this.bubble = ''; this.bubbleUntil = 0; this.lines = []; this.nextLine = 0; this.helm = bridge.helm[who.id] || null; }
  say(text, secs = 3.5) { this.bubble = text; this.bubbleUntil = this.t + secs; }
  /** A thought it really had (from the server), shown over its head. */
  think(text) { this.say(`💭 ${text.length > 120 ? `${text.slice(0, 118).trimEnd()}…` : text}`, 11); }
  drop() { // lets go of whatever it was doing
    const p = this.person; if (this.partner) { const m = this.partner; this.partner = null; m.partner = null; m.lines = []; m.until = 0; m.person.talk = 0; m.person.faceTo = null; }
    this.lines = []; this.then = null; this.act = ''; p.talk = 0; p.typing = false; p.drill = null; p.faceTo = null; p.faceDir = null;
  }
  /** Chris wants to talk: come to where he is. */
  call() {
    const p = this.person, h = this.hero(); this.calledAt = this.t; this.leaveAt = null; if (this.mode === 'with') return;
    this.drop(); this.bubble = ''; this.mode = 'with'; this.spot = null; const d = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z); if (d < 4 && !p.seat) p.gesture('Wave');
  }
  /** The talk is over: back to his own things after a while. */
  dismiss(secs = 0, wave = false) { if (this.mode !== 'with') return; this.leaveAt = this.t + secs; this.waveBye = wave; }
  get here() { const p = this.person, h = this.hero(); return Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z) < 2.6; }
  /** A free spot at this distance around a point, the one with the lowest cost. */
  around(c, dist, cost) { const f = this.person.floor; let best = null, bs = 1e9; for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, s = { x: c.x - Math.sin(a) * dist, z: c.z - Math.cos(a) * dist }; if (f.blocked(s.x, s.z, 0.3) || !f.clear(c, s)) continue; const v = cost(a, s); if (v < bs) { bs = v; best = s; } } return best; }
  spotBy(h, crew) { // about 1.5 m from him, where he can see it, and not on top of the others
    const f = h.viewFace ?? h.face, mates = crew.filter((c) => c !== this && c.mode === 'with').map((c) => c.spot || c.person.pos);
    const cost = (a, s) => Math.abs(Math.abs(Math.atan2(Math.sin(a - f), Math.cos(a - f))) - 0.45) * 1.6 + Math.hypot(s.x - this.person.pos.x, s.z - this.person.pos.z) * 0.12 + mates.filter((m) => Math.hypot(m.x - s.x, m.z - s.z) < 0.85).length * 5;
    return this.around(h.pos, mates.length > 3 ? 2.0 : 1.55, cost) || this.around(h.pos, 2.4, cost) || { x: h.pos.x, z: h.pos.z + 1.2 };
  }
  leave() { this.mode = 'idle'; this.until = 0; this.person.lookAt = null; this.person.faceTo = null; }
  sitDown(seat, secs, mood) { this.act = mood; this.person.go(seat.out); this.then = () => { if (seat.by) { this.until = 0; return; } this.person.sitOn(seat); this.until = this.t + secs; if (Math.random() < 0.45 || mood === 'bed') this.say(pick(ALONE[mood]), mood === 'bed' ? 6 : 3.5); }; this.until = 1e9; }
  update(dt, crew) {
    this.t += dt; const p = this.person, h = this.hero(); if (this.bubble && this.t > this.bubbleUntil) this.bubble = '';
    if (this.mode === 'with') {
      const d = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z); const eyes = { x: h.pos.x, y: h.pos.y, z: h.pos.z };
      const moved = !this.spot || Math.hypot(this.spot.hx - h.pos.x, this.spot.hz - h.pos.z) > 1.3;
      if (moved && (d > 2.3 || !this.spot) && !(this.spot && this.t - this.spot.at < 0.4)) { const s = this.spotBy(h, crew); this.spot = { ...s, hx: h.pos.x, hz: h.pos.z, at: this.t }; if (d > 2.0 || p.seat) p.go(s, d > 5); else p.halt(); }
      p.lookAt = eyes; p.faceTo = p.path.length ? null : eyes; p.faceDir = null;
      if (this.leaveAt != null && this.t > this.leaveAt) { if (this.waveBye) { this.waveBye = false; p.gesture('Wave'); this.leaveAt = this.t + 1.6; } else this.leave(); }
      return;
    }
    // in a Discord call: at that call's table
    if (this.post) { const seat = this.post; if (this.mode !== 'post' || this.postAt !== seat) { this.drop(); this.mode = 'post'; this.postAt = seat; p.lookAt = null; p.go(seat.out, true); } if (p.arrived && !p.seat && !seat.by) p.sitOn(seat); return; }
    if (this.mode === 'post') { this.mode = 'idle'; this.until = 0; p.talk = 0; }
    // work that didn't come from Chris in here: at his own place
    if (this.live) {
      const seat = this.helm || (this.helm = { stand: true, x: 0.9 + (this.who.name.length % 3) * 0.5, z: -5.0, face: Math.PI - 0.3, out: { x: 0.9 + (this.who.name.length % 3) * 0.5, z: -5.0 } });
      if (this.mode !== 'work') { this.drop(); this.mode = 'work'; p.lookAt = null; if (p.seat !== seat) p.go(seat.out, true); }
      if (p.arrived && !p.seat) { if (seat.stand) { p.faceDir = seat.face; if (this.t > (this.tap || 0)) { this.tap = this.t + 5; p.gesture('Interact'); } } else if (!seat.by || seat.by === p) p.sitOn(seat); } p.typing = true; return;
    }
    if (this.mode === 'work') { this.mode = 'idle'; p.typing = false; p.faceDir = null; this.until = this.t + 6; if (!p.seat) this.until = 0; }
    if (this.then && p.arrived) { const f = this.then; this.then = null; f(); }
    // Chris walks by: a look, sometimes a wave
    const d = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z); if (!this.partner) { p.lookAt = d < 3.2 ? h.pos : null; if (d < 2.6 && !(this.t < this.greeted) && !p.path.length && !this.act) { this.greeted = this.t + 90; p.gesture('Wave'); } }
    // the lines of a chat or an act, one after another
    if (this.lines.length && !p.path.length && this.t > this.nextLine) { const [who, text] = this.lines.shift(), secs = 2.2 + text.length * 0.055; who.say(text, secs); this.nextLine = this.t + secs + 0.5; this.speaker = who; }
    if (this.partner) { p.lookAt = this.partner.person.pos; p.faceTo = p.path.length || p.seat ? null : this.partner.person.pos; }
    if (this.partner || this.act === 'stage') p.talk = this.bubble && !p.path.length ? 0.8 : 0;
    if (this.t < this.until) return;
    this.drop(); this.next(crew);
  }
  /** What to do next: what fits the hour and what this one likes, as far as there is room for it. */
  next(crew) {
    const p = this.person, B = this.bridge, Q = B.quarters, id = this.who.id, want = wishes(id, new Date().getHours()), stay = (a, b) => a + Math.random() * b;
    const mates = crew.filter((c) => c !== this && c.mode === 'idle' && !c.partner && !c.live && !c.then && !c.act && !c.person.path.length && !(c.person.seat && !c.person.seat.soft)), others = crew.filter((c) => c !== this), taken = (s) => others.some((c) => c.place === s), spotsOf = (n) => B.places.filter((x) => x.name === n && !taken(x) && x !== this.place), last = this.did;
    const free = { chat: mates.length, station: this.helm && !this.helm.stand && !this.helm.by, sofa: B.sofa.some((s) => !s.by), table: Q.tables.some((s) => !s.by), bed: Q.bunks.some((s) => !s.by), gym: !taken(Q.gym), stage: !taken(Q.act) };
    const list = Object.entries(want).filter(([k, v]) => v > 0 && k !== last && (k in free ? free[k] : spotsOf(k).length)); let r = Math.random() * list.reduce((s, x) => s + x[1], 0), what = list[0]?.[0] || 'window'; for (const [k, v] of list) { r -= v; if (r <= 0) { what = k; break; } }
    this.did = what; this.place = null; this.until = 1e9;
    if (what === 'station') return this.sitDown(this.helm, stay(30, 60), 'station');
    if (what === 'sofa') return this.sitDown(B.sofa.find((s) => !s.by), stay(25, 45), 'sofa');
    if (what === 'table') { const at = Q.tables.filter((s) => !s.by); return this.sitDown(pick(at), stay(40, 50), 'table'); }
    if (what === 'bed') { const i = Math.max(0, crew.indexOf(this)), own = Q.bunks[i % Q.bunks.length]; return this.sitDown(own.by ? Q.bunks.find((s) => !s.by) : own, new Date().getHours() >= 23 || new Date().getHours() < 7 ? stay(300, 400) : stay(60, 60), 'bed'); }
    if (what === 'chat') {
      const m = pick(mates), s = this.around(m.person.pos, 1.3, (a, q) => Math.hypot(q.x - p.pos.x, q.z - p.pos.z)); if (!s) { this.until = this.t + 1; return; }
      this.partner = m; m.partner = this; m.until = 1e9; p.go(s); const lines = chatOf(id).map((t, i) => [i % 2 ? m : this, t]);
      this.then = () => { this.lines = lines; this.nextLine = this.t + 0.4; this.until = this.t + lines.reduce((x, [, t]) => x + 2.7 + t.length * 0.055, 2.5); }; return;
    }
    if (what === 'gym') { this.act = 'gym'; this.place = Q.gym; p.go(Q.gym); this.then = () => { p.faceDir = Q.gym.face; p.drill = ['Punch_Left', 'Punch_Right', 'Punch_Left', 'Kick_Right']; p.rest = 0; this.until = this.t + stay(18, 18); if (Math.random() < 0.6) this.say(pick(ALONE.gym)); }; return; }
    if (what === 'stage') { // a few jokes, and whoever has nothing to do comes to listen
      this.act = 'stage'; this.place = Q.act; p.go(Q.act); const set = [...JOKES].sort(() => Math.random() - 0.5).slice(0, 3).flat(); const seatsLeft = Q.audience.filter((s) => !taken(s));
      for (const m of mates.slice(0, 2)) { const s = seatsLeft.shift(); if (!s) break; m.drop(); m.act = 'audience'; m.place = s; m.person.go(s); m.until = 1e9; m.then = () => { m.person.faceDir = s.face; m.until = m.t + 34; if (Math.random() < 0.7) m.say(pick(ALONE.audience)); }; }
      this.then = () => { p.faceDir = Q.act.face; this.lines = set.map((t) => [this, t]); this.nextLine = this.t + 3; this.until = this.t + 5 + set.reduce((x, t) => x + 2.7 + t.length * 0.055, 0); }; return;
    }
    const s = pick(spotsOf(what)); this.place = s; if (!s) { this.until = this.t + 2; return; } p.go(s);
    this.then = () => { p.faceDir = s.face; this.until = this.t + stay(10, 18); if (['coffee', 'systems', 'deck', 'garden', 'kitchen'].includes(s.name)) p.gesture('Interact'); if (Math.random() < 0.5 && ALONE[s.name]) this.say(pick(ALONE[s.name])); };
  }
}
