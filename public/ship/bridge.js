// The bridge: room, window on space, consoles, seats and living screens. Everything here is made in code.
// 1 unit = 1 metre. The window looks towards -z; the door is at +z.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { addQuarters, DECK, STAGE } from './quarters.js';

export const ROOM = { x: 9, front: -11, back: 11, h: 4.8 };
const CYAN = 0x35d6ff, WARM = 0xffb46b;

// ---------- materials ----------
function panelTexture(seed, lines) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i++) { const v = 130 + rnd() * 50 | 0; g.fillStyle = `rgba(${v},${v},${v},.25)`; g.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 34, 1); }
  g.strokeStyle = '#2a2a2a'; g.lineWidth = 4;
  const cut = (x, y, w, h, n) => {
    if (!n || (n < lines - 1 && rnd() < 0.25)) { const v = 145 + rnd() * 30 | 0; g.fillStyle = `rgba(${v},${v},${v},.5)`; g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h);
      g.fillStyle = '#444'; for (const [bx, by] of [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]]) { g.beginPath(); g.arc(bx, by, 2.4, 0, 7); g.fill(); } return; }
    const k = 0.3 + rnd() * 0.4; if (w > h) { cut(x, y, w * k, h, n - 1); cut(x + w * k, y, w * (1 - k), h, n - 1); } else { cut(x, y, w, h * k, n - 1); cut(x, y + h * k, w, h * (1 - k), n - 1); }
  };
  cut(0, 0, 512, 512, lines);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
const metal = (color, rough, metalness, tex, rep = 1) => {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness });
  if (tex) { const t = tex.clone(); t.repeat.set(rep, rep); t.needsUpdate = true; m.bumpMap = t; m.bumpScale = 1.4; m.roughnessMap = t; }
  return m;
};
const light = (color, power = 2.4) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: power });

let shared = null;
/** The building parts every room is made of: materials, boxes, round shapes, screens. */
export function makeKit(group, screens) {
  const texA = panelTexture(7, 5), texB = panelTexture(41, 5);
  const M = shared ||= {
    hull: metal(0x8995a0, 0.68, 0.3, texA, 0.42), mid: metal(0x5c6a77, 0.6, 0.5, texA, 0.6), dark: metal(0x1c242d, 0.55, 0.6, texB, 0.7),
    floor: metal(0x323c46, 0.62, 0.45, texB, 0.24), trim: metal(0x0f151b, 0.35, 0.8), seat: new THREE.MeshStandardMaterial({ color: 0x23303b, roughness: 0.85 }),
    cushion: new THREE.MeshStandardMaterial({ color: 0x7a3f2a, roughness: 0.8 }), cyan: light(CYAN, 1.5), cool: light(0xcfeaff, 1.5), warm: light(WARM, 1.6), red: light(0xff5040, 1.6),
  };
  // still parts are collected per material and joined, so the whole room is a few draws
  const parts = new Map();
  const put = (geo, mat, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!parts.has(mat)) parts.set(mat, []); parts.get(mat).push(g);
  };
  const boxUv = (g, w, h, d) => { // textures keep their size on every box, whatever its shape
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i)); if (ay >= ax && ay >= az) uv.setXY(i, p.getX(i), p.getZ(i)); else if (ax >= az) uv.setXY(i, p.getZ(i), p.getY(i)); else uv.setXY(i, p.getX(i), p.getY(i)); }
    return g;
  };
  const box = (w, h, d, mat, x, y, z, ry, rx, rz) => put(boxUv(new THREE.BoxGeometry(w, h, d).toNonIndexed(), w, h, d), mat, x, y, z, ry, rx, rz);
  const round = (w, h, d, r, mat, x, y, z, ry, rx, rz) => put(boxUv(new RoundedBoxGeometry(w, h, d, 3, r).toNonIndexed(), w, h, d), mat, x, y, z, ry, rx, rz);
  const tube = (r1, r2, h, mat, x, y, z, seg = 32) => put(new THREE.CylinderGeometry(r1, r2, h, seg), mat, x, y, z);
  const screen = (w, h, x, y, z, ry, rx, draw, every = 1, curve = 0) => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round(1024 * h / w);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const geo = new THREE.PlaneGeometry(w, h, curve ? 20 : 1, 1);
    if (curve) { const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getX(i) ** 2 * curve); }
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, side: THREE.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0, 'YXZ'); group.add(m);
    const s = { mesh: m, tex: t, c, g: c.getContext('2d'), draw, every, next: 0 }; screens.push(s); return s;
  };
  const finish = () => { for (const [mat, list] of parts) { const m = new THREE.Mesh(mergeGeometries(list), mat); m.receiveShadow = true; m.castShadow = !mat.emissiveIntensity || mat.emissive.getHex() === 0; group.add(m); } parts.clear(); };
  return { M, put, box, round, tube, screen, finish };
}
// the frame and title of a screen
export const base = (g, c, title) => { g.clearRect(0, 0, c.width, c.height); g.fillStyle = 'rgba(2,18,30,.82)'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#2fc6ee'; g.lineWidth = 4; g.strokeRect(8, 8, c.width - 16, c.height - 16); g.fillStyle = '#7fe9ff'; g.font = '600 46px Bahnschrift, Segoe UI'; g.textAlign = 'left'; g.fillText(title, 40, 72); g.fillRect(40, 90, c.width - 80, 3); };

export function makeBridge() {
  const group = new THREE.Group(), solid = [], seats = [], screens = [];
  const { M, put, box, round, tube, screen, finish } = makeKit(group, screens);
  const { x: X, front: F, back: B, h: H } = ROOM;

  // ---------- the shell ----------
  box(2 * X, 0.2, B - F, M.floor, 0, -0.1, 0);
  for (const s of [-1, 1]) { // light lines in the floor, from the door to the window
    box(0.07, 0.012, 16.5, M.cyan, s * 3.9, 0.004, 1.3); box(0.5, 0.014, 17, M.trim, s * 3.9, 0.0, 1.3);
    const len = 2.2;
    for (let i = 0; i < 10; i++) {
      const z = F + 1.1 + i * len;
      const gap = s < 0 && i === 6; // the doorway to the crew deck
      if (gap) box(0.2, 0.75, len - 0.08, M.hull, s * (X + 0.02), 2.88, z); else { box(0.35, 1.05, len - 0.08, M.dark, s * (X - 0.05), 0.52, z); box(0.2, 2.1, len - 0.08, M.hull, s * (X + 0.02), 2.2, z); }
      box(0.2, 1.75, len - 0.08, M.mid, s * (X - 0.55), 4.0, z, 0, 0, s * 0.72); // the upper wall leans in
      if (!gap) box(0.5, 0.05, len - 0.3, i % 3 === 1 ? M.warm : M.cool, s * (X - 0.12), 1.12, z);
      box(0.36, 3.5, 0.24, M.trim, s * (X - 0.06), 1.75, z - len / 2); box(0.3, 1.9, 0.24, M.trim, s * (X - 0.62), 4.02, z - len / 2, 0, 0, s * 0.72);
    }
    if (s > 0) solid.push({ x: 9.05, z: 0, hx: 0.4, hz: 11.5 }); else for (const [a, b] of [[F, DECK.door[0]], [DECK.door[1], B]]) solid.push({ x: -9.05, z: (a + b) / 2, hx: 0.4, hz: (b - a) / 2 });
  }
  box(2 * X - 2, 0.2, B - F, M.dark, 0, H, 0);
  for (let i = 0; i < 6; i++) { const z = F + 2.4 + i * 3.6; box(2 * X - 2.2, 0.34, 0.42, M.trim, 0, H - 0.2, z); for (const s of [-1, 1]) box(2.6, 0.05, 0.2, M.cool, s * 3.6, H - 0.13, z + 1.7); }
  box(1.5, 0.16, B - F - 2, M.mid, 0, H - 0.14, 0); box(0.12, 0.04, B - F - 3, M.cyan, 0, H - 0.24, 0);
  // the back wall, with the door
  for (const s of [-1, 1]) { box(7.4, H, 0.4, M.hull, s * 5.3, H / 2, B); box(7.2, 1.0, 0.1, M.dark, s * 5.3, 0.5, B - 0.24); box(6.8, 0.05, 0.08, M.cool, s * 5.3, 1.08, B - 0.24); }
  box(3.3, H - 2.7, 0.4, M.mid, 0, 2.7 + (H - 2.7) / 2, B); box(3.6, 0.2, 0.6, M.trim, 0, 2.75, B - 0.05);
  for (const s of [-1, 1]) { box(0.22, 2.75, 0.6, M.trim, s * 1.72, 1.37, B - 0.05); box(0.05, 2.4, 0.05, M.warm, s * 1.58, 1.3, B - 0.36); }
  for (const s of [-1, 1]) solid.push({ x: s * 5.8, z: B + 0.1, hx: 4.2, hz: 0.45 });
  const door = [-1, 1].map((s) => { const m = new THREE.Mesh(new RoundedBoxGeometry(1.6, 2.7, 0.16, 3, 0.04), M.mid); m.position.set(s * 0.8, 1.35, B); m.userData.side = s; const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.5, 0.18), M.warm); stripe.position.x = -s * 0.7; m.add(stripe); group.add(m); return m; });
  // the front: a wide window, five panes in a frame
  box(2 * X, 0.75, 0.9, M.dark, 0, 0.37, F + 0.1); box(2 * X, 0.08, 1.0, M.trim, 0, 0.78, F + 0.1); box(2 * X - 1, 0.03, 0.05, M.cyan, 0, 0.7, F + 0.56);
  box(2 * X, 0.7, 0.6, M.mid, 0, H - 0.25, F); box(2 * X, 0.1, 0.7, M.trim, 0, H - 0.62, F);
  for (const x of [-8.9, -5.4, -1.85, 1.85, 5.4, 8.9]) { box(0.2, 3.6, 0.34, M.trim, x, 2.5, F, 0, 0, x * -0.012); box(0.03, 3.3, 0.02, M.cyan, x, 2.5, F + 0.18, 0, 0, x * -0.012); }
  solid.push({ x: 0, z: F + 0.1, hx: 10, hz: 0.62 });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(2 * X, 3.5), new THREE.MeshPhysicalMaterial({ color: 0x88bbdd, transparent: true, opacity: 0.05, roughness: 0.05, metalness: 0 })); glass.position.set(0, 2.45, F + 0.02); group.add(glass);

  // ---------- screens ----------

  // ---------- a work place: console, screens, chair ----------
  // face: the way the person looks (0 = towards the window)
  const chair = (x, z, face, mat = M.seat, big = false) => {
    const k = big ? 1.18 : 1, fx = -Math.sin(face), fz = -Math.cos(face), gy = floorY(x, z);
    const at = (dx, dy, dz) => [x + dx * Math.cos(face) + dz * Math.sin(face), gy + dy, z - dx * Math.sin(face) + dz * Math.cos(face)];
    tube(0.3 * k, 0.34 * k, 0.06, M.trim, x, gy + 0.03, z); tube(0.06, 0.06, 0.36, M.trim, x, gy + 0.2, z);
    round(0.56 * k, 0.13, 0.54 * k, 0.05, mat, ...at(0, 0.43, 0), face); round(0.54 * k, 0.78 * k, 0.12, 0.05, mat, ...at(0, 0.86 + (big ? 0.06 : 0), 0.31 * k), face, 0.14);
    round(0.32, 0.2, 0.1, 0.04, mat, ...at(0, big ? 1.5 : 1.34, 0.38 * k), face, 0.14);
    for (const s of [-1, 1]) { round(0.09 * k, 0.05, 0.4 * k, 0.02, M.trim, ...at(s * 0.33 * k, 0.68, -0.02), face); box(0.05, 0.22, 0.05, M.trim, ...at(s * 0.33 * k, 0.56, 0.06), face); if (big) box(0.05, 0.012, 0.2, M.cyan, ...at(s * 0.39, 0.712, -0.06), face); }
    const seat = { x, z, face, y: gy + 0.49, out: { x: x + fx * 0.1 + Math.cos(face) * 0.85, z: z + fz * 0.1 - Math.sin(face) * 0.85 } };
    solid.push({ x, z, r: 0.36 }); seats.push(seat); return seat;
  };
  const station = (x, z, face, w, draw) => {
    const at = (dx, dy, dz) => [x + dx * Math.cos(face) + dz * Math.sin(face), dy, z - dx * Math.sin(face) + dz * Math.cos(face)];
    round(w, 0.72, 0.5, 0.06, M.dark, ...at(0, 0.36, -0.22), face); round(w + 0.1, 0.07, 0.78, 0.03, M.hull, ...at(0, 0.76, 0), face, 0.1); box(w - 0.2, 0.03, 0.02, M.cyan, ...at(0, 0.62, 0.04), face);
    box(w - 0.35, 0.015, 0.34, M.trim, ...at(0, 0.815, 0.12), face, 0.1);
    for (let i = 0; i < 11; i++) box(0.1, 0.02, 0.05, i % 4 === 0 ? M.warm : i % 3 ? M.cyan : M.cool, ...at(-w / 2 + 0.35 + i * (w - 0.7) / 10, 0.825, 0.12 + (i % 2) * 0.09), face, 0.1);
    const [sx, , sz] = at(0, 0, -0.34); screen(w * 0.82, 0.62, sx, 1.26, sz, face, -0.16, draw, 1.5, 0.08);
    const c = Math.abs(Math.cos(face)) > 0.7; const [cx, , cz] = at(0, 0, -0.1); solid.push({ x: cx, z: cz, hx: c ? w / 2 + 0.05 : 0.45, hz: c ? 0.45 : w / 2 + 0.05 });
    const [px, , pz] = at(0, 0, 0.82); return chair(px, pz, face);
  };

  // ---------- the captain's place ----------
  const D = { x: 0, z: 1.6, r: 2.5, h: 0.24 };
  function floorY(x, z) { const d = Math.hypot(x - D.x, z - D.z); return d < D.r ? D.h : d < D.r + 0.6 ? D.h * (1 - (d - D.r) / 0.6) : Math.hypot(x - STAGE.x, z - STAGE.z) < STAGE.r ? STAGE.h : 0; }
  tube(D.r, D.r + 0.6, D.h, M.mid, D.x, D.h / 2 - 0.001, D.z, 64); put(new THREE.TorusGeometry(D.r + 0.02, 0.02, 8, 90), M.cyan, D.x, D.h + 0.002, D.z, 0, Math.PI / 2);
  const captain = chair(0, 1.8, 0, M.cushion, true);

  // ---------- the hologram: rings turning round an atom ----------
  const T = { x: 0, z: -3.4 };
  tube(0.95, 0.7, 0.8, M.dark, T.x, 0.4, T.z, 8); tube(1.02, 1.02, 0.07, M.mid, T.x, 0.83, T.z, 48); put(new THREE.TorusGeometry(0.86, 0.02, 8, 64), M.cyan, T.x, 0.875, T.z, 0, Math.PI / 2); solid.push({ x: T.x, z: T.z, r: 1.02 });
  const holo = new THREE.Group(); holo.position.set(T.x, 1.62, T.z); group.add(holo);
  const holoMat = new THREE.MeshBasicMaterial({ color: 0x3fdcff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
  const rings = [0.62, 0.5, 0.38].map((r, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012 + 0.004 * i, 8, 80, Math.PI * (i === 1 ? 2 : 1.8)), holoMat); holo.add(m); return m; });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0.95 });
  for (let i = 0; i < 11; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), i % 2 ? coreMat : holoMat), a = i * 2.4, y = 1 - 2 * (i + 0.5) / 11, r = Math.sqrt(1 - y * y); m.position.set(Math.cos(a) * r, y, Math.sin(a) * r).multiplyScalar(0.085); holo.add(m); }
  const electrons = [0, 1, 2].map((i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); holo.add(m); m.userData = { a: i * 2.1, tip: i * 1.05 }; return m; });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.35, 1.3, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0x1899c8, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })); beam.position.y = -0.1; holo.add(beam);

  // ---------- stations, wall screens, lounge ----------
  const S = { live: {}, agents: [], pc: [], news: [] }; // what the screens show (main.js fills it in)
  const work = (title, id) => (g, c, t) => { // an agent's own screen: what it is really doing
    base(g, c, title); const l = S.live[id]; if (S.agents.length && !S.agents.some((a) => a.id === id)) return note(g, c); g.font = '34px Segoe UI'; g.fillStyle = l ? '#ffd27a' : '#6fe0a4'; g.fillText(l ? String(l.text || 'Working').slice(0, 46) : 'Ready', 40, 146);
    g.strokeStyle = l ? '#ffb050' : '#2fc6ee'; g.lineWidth = 5; g.beginPath(); for (let i = 0; i <= 90; i++) { const x = 40 + i * (c.width - 80) / 90, a = l ? 44 : 14; g.lineTo(x, c.height - 90 + Math.sin(i * 0.5 + t * 4) * a * Math.sin(i * 0.13 + t)); } g.stroke();
  };
  const helm = { main: station(2.7, -7.2, 0, 2.7, work('COMMAND', 'main')), luna: station(-2.7, -7.2, 0, 2.7, work('COMMUNICATIONS', 'luna')) };
  helm['mail-pilot'] = station(7.6, -4.2, -Math.PI / 2, 2.4, work('MAIL ROOM', 'mail-pilot')); helm.curio = station(7.6, -0.4, -Math.PI / 2, 2.4, work('LABORATORY', 'curio'));
  const note = (g, c) => { g.font = '34px Segoe UI'; g.fillStyle = '#8fb4c4'; g.fillText('Waiting for crew', 40, 150); };
  const wall = (x, z, ry, draw) => { screen(3.6, 1.7, x, 2.35, z, ry, 0, draw, 2); const s = Math.sign(x); box(0.1, 1.86, 3.76, M.trim, x + s * 0.06, 2.35, z); };
  wall(-8.72, -1.6, Math.PI / 2, (g, c) => { base(g, c, 'CREW'); let y = 150; for (const a of S.agents.slice(0, 6)) { const l = S.live[a.id]; g.font = '600 38px Segoe UI, Segoe UI Emoji'; g.fillStyle = '#eaf9ff'; g.fillText(`${a.icon || ''} ${a.name}`, 44, y); g.font = '30px Segoe UI'; g.fillStyle = l ? '#ffd27a' : '#6fe0a4'; g.fillText(l ? String(l.text || 'Working').slice(0, 28) : 'Ready', 470, y); y += 56; } });
  wall(8.72, 3.6, -Math.PI / 2, (g, c) => { base(g, c, 'SHIP SYSTEMS'); let y = 152; for (const r of S.pc.slice(0, 5)) { g.font = '32px Segoe UI'; g.fillStyle = '#eaf9ff'; g.fillText(r.name, 44, y); g.textAlign = 'right'; g.fillText(r.value, c.width - 44, y); g.textAlign = 'left'; g.fillStyle = '#12394a'; g.fillRect(44, y + 14, c.width - 88, 12); g.fillStyle = r.pct > 88 ? '#ff6a50' : '#2fc6ee'; g.fillRect(44, y + 14, (c.width - 88) * Math.min(1, r.pct / 100), 12); y += 74; } if (!S.pc.length) { g.font = '32px Segoe UI'; g.fillStyle = '#8fb4c4'; g.fillText('No readings at the moment', 44, y); } });
  screen(2.2, 0.62, 0, 3.35, B - 0.24, Math.PI, 0, (g, c) => { base(g, c, 'APP DECK'); g.font = '40px Segoe UI'; g.fillStyle = '#ffd27a'; g.fillText('Your apps, through this door', 40, 170); }, 60);
  // lounge: a corner sofa, a low table, a plant
  round(3.6, 0.34, 0.95, 0.1, M.cushion, -6.4, 0.3, 9.5); round(3.6, 0.62, 0.26, 0.1, M.cushion, -6.4, 0.7, 10.02); box(3.6, 0.14, 0.9, M.trim, -6.4, 0.07, 9.5); solid.push({ x: -6.4, z: 9.65, hx: 1.85, hz: 0.6 });
  const sofa = [-7.3, -5.5].map((x) => { const s = { x, z: 9.3, face: 0, y: 0.47, out: { x, z: 8.55 }, soft: true }; seats.push(s); return s; });
  round(1.5, 0.07, 0.7, 0.03, M.hull, -6.4, 0.42, 7.75); tube(0.12, 0.3, 0.4, M.trim, -6.4, 0.2, 7.75); solid.push({ x: -6.4, z: 7.75, hx: 0.75, hz: 0.36 });
  for (const x of [-6.7, -6.0]) tube(0.045, 0.038, 0.1, M.cool, x, 0.505, 7.72, 16);
  const leaf = new THREE.MeshStandardMaterial({ color: 0x3f8a4c, roughness: 0.8, side: THREE.DoubleSide });
  const plant = (x, z) => { tube(0.26, 0.2, 0.46, M.hull, x, 0.23, z, 24); for (let i = 0; i < 16; i++) { const a = i * 2.4, up = 0.35 + (i % 5) * 0.13; const g = new THREE.SphereGeometry(0.16, 8, 6); g.scale(0.5, 0.1, 1.7); g.translate(0, 0, 0.22); put(g, leaf, x, 0.5 + up * 0.7, z, a, -0.9 + (i % 4) * 0.22); } solid.push({ x, z, r: 0.32 }); };
  plant(-8.2, 7.2); plant(8.1, 9.9); plant(8.0, -9.4); plant(-8.0, -9.4);
  // the coffee corner
  round(2.4, 0.95, 0.7, 0.05, M.dark, 6.4, 0.47, 10.3); round(2.5, 0.06, 0.78, 0.03, M.hull, 6.4, 0.97, 10.28); round(0.5, 0.62, 0.45, 0.05, M.trim, 6.9, 1.3, 10.35); box(0.3, 0.04, 0.02, M.warm, 6.9, 1.42, 10.12); tube(0.05, 0.04, 0.1, M.cool, 6.9, 1.05, 10.16, 16); solid.push({ x: 6.4, z: 10.3, hx: 1.25, hz: 0.42 });

  const regions = [{ name: 'Bridge', x0: -X, x1: X, z0: F, z1: B, h: H }, { name: '', x0: -1.6, x1: 1.6, z0: B - 1.2, z1: B + 1.9, h: 2.7 }], places = [], spots = [];
  const quarters = addQuarters({ M, box, round, tube, put, screen, base, chair, station, work, solid, seats, regions, places, spots, helm, S, group });
  finish();

  // ---------- lights ----------
  const lamps = []; let level = 1;
  const lamp = (color, power, x, y, z, dist) => { const l = new THREE.PointLight(color, power, dist, 1.8); l.position.set(x, y, z); l.userData.power = power; group.add(l); lamps.push(l); return l; };
  lamp(0xd4ecff, 15, -3.6, 3.9, 4.6, 14); lamp(0xd4ecff, 15, 3.6, 3.9, 4.6, 14); lamp(0xbfe2ff, 17, 0, 3.9, -6.4, 14); lamp(WARM, 9, -6.4, 2.8, 8.6, 7); const glow = lamp(CYAN, 3, T.x, 2.3, T.z, 6);
  const key = new THREE.SpotLight(0xe8f4ff, 85, 26, 0.95, 0.7, 1.7); key.position.set(3.5, 4.6, 7.5); key.target.position.set(-0.5, 0, -1.5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.camera.near = 0.5; key.shadow.camera.far = 24; key.userData.power = 85; group.add(key, key.target); lamps.push(key);
  const sun = new THREE.DirectionalLight(0xffe2bd, 0.22); sun.position.set(14, 9, -30); sun.target.position.set(0, 0, 0); sun.userData.power = 0.22; group.add(sun, sun.target); lamps.push(sun);
  const sky = new THREE.HemisphereLight(0x9fc8e8, 0x2c343c, 0.85); sky.userData.power = 0.85; group.add(sky); lamps.push(sky);

  const space = makeSpace(); group.add(space.group);

  return {
    group, solid, seats, regions, spots, quarters, key, get level() { return level; }, state: S, captain, helm, sofa, floorY, door, space,
    places: [...places, // where the crew likes to stand, and which way they look there
      { name: 'window', x: 0.0, z: -9.3, face: 0 }, { name: 'window', x: -5.6, z: -9.1, face: 0.2 }, { name: 'window', x: 5.6, z: -9.1, face: -0.2 },
      { name: 'coffee', x: 6.8, z: 9.25, face: Math.PI }, { name: 'holo', x: 1.6, z: -3.0, face: 1.35 }, { name: 'holo', x: -1.6, z: -3.0, face: -1.35 },
      { name: 'systems', x: 7.4, z: 3.6, face: -Math.PI / 2 }, { name: 'crew', x: -7.4, z: -1.6, face: Math.PI / 2 },
    ],
    refresh() { for (const s of screens) s.next = 0; },
    /** level: 1 = day light, about 0.45 at night. */
    light(v) { level = v; for (const l of lamps) l.intensity = l.userData.power * (l === glow ? 1 : level); },
    update(t, dt, near) {
      const busy = Object.keys(S.live).length > 0, sp = busy ? 2.2 : 1;
      rings[0].rotation.set(t * 0.5 * sp, t * 0.3, 0); rings[1].rotation.set(0.6, t * 0.8 * sp, t * 0.4); rings[2].rotation.set(t * -0.9 * sp, 0.4, t * 0.6);
      for (const e of electrons) { const a = t * 3.2 * sp + e.userData.a; e.position.set(Math.cos(a) * 0.26, Math.sin(a) * 0.26, 0).applyEuler(new THREE.Euler(e.userData.tip, e.userData.tip * 2, 0)); }
      holo.position.y = 1.62 + Math.sin(t * 0.9) * 0.03; coreMat.color.setHex(busy ? 0xffe0a0 : 0xffb86a);
      const open = near ? 1 : 0; for (const d of door) d.position.x += (d.userData.side * (0.8 + open * 1.5) - d.position.x) * Math.min(1, dt * 6);
      for (const s of screens) if (t >= s.next) { s.next = t + s.every; s.draw(s.g, s.c, t); s.tex.needsUpdate = true; }
      space.update(t);
    },
  };
}

// ---------- what is outside ----------
function makeSpace() {
  const group = new THREE.Group();
  const noise = `
    float h(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float n(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
    float fbm(vec3 p){ float a = .5, s = 0.; for(int i=0;i<5;i++){ s += a*n(p); p = p*2.03 + 1.7; a *= .5; } return s; }`;
  const vert = 'varying vec3 vN, vP, vL; void main(){ vN = normalize(mat3(modelMatrix) * normal); vL = position; vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
  const sunDir = 'const vec3 SUN = vec3(.55, .32, .45);';
  const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: {}, vertexShader: vert,
    fragmentShader: `varying vec3 vL; ${noise} void main(){ vec3 d = normalize(vL); float a = fbm(d*2.3 + 4.), b = fbm(d*3.1 - 2.); float band = exp(-pow(d.y*1.5 + d.x*.5 - .12, 2.)*4.); vec3 c = vec3(.001,.002,.005) + band*(pow(a,3.2)*vec3(.05,.14,.24) + pow(b,4.2)*vec3(.24,.07,.17)); gl_FragColor = vec4(c, 1.); }` }));
  const stars = (count, size, seed) => { let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; const p = new Float32Array(count * 3), c = new Float32Array(count * 3); for (let i = 0; i < count; i++) { const y = r() * 2 - 1, a = r() * 6.283, q = Math.sqrt(1 - y * y); p.set([Math.cos(a) * q * 800, y * 800, Math.sin(a) * q * 800], i * 3); const b = 0.35 + r() ** 3 * 1.6, w = r(); c.set([b * (0.8 + w * 0.3), b * 0.92, b * (1.15 - w * 0.35)], i * 3); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, depthWrite: false })); };
  const sky = new THREE.Group(); sky.add(dome, stars(5200, 1.3, 11), stars(500, 2.6, 71)); group.add(sky);
  const planet = new THREE.Mesh(new THREE.SphereGeometry(92, 96, 64), new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, vertexShader: vert,
    fragmentShader: `varying vec3 vN, vP, vL; uniform float t; ${noise} ${sunDir} void main(){ vec3 p = normalize(vL)*2.2; float land = fbm(p + 3.1), fine = fbm(p*4.); float m = smoothstep(.55,.60, land + fine*.08); vec3 sea = mix(vec3(.003,.014,.05), vec3(.006,.05,.11), fine); vec3 soil = mix(vec3(.02,.05,.018), vec3(.13,.09,.045), smoothstep(.4,.7,fine)); vec3 c = mix(sea, soil, m); float ice = smoothstep(.80,.92, abs(normalize(vL).y) + fine*.08); c = mix(c, vec3(.75,.82,.88), ice);
      float cl = smoothstep(.60,.86, fbm(p*1.8 + vec3(t*.006, 0., t*.004) + fbm(p*3.))); c = mix(c, vec3(.55), cl*.85); vec3 s = normalize(SUN); float d = dot(normalize(vN), s); float day = smoothstep(-.12,.35,d); vec3 v = normalize(cameraPosition - vP); float rim = pow(1. - max(dot(normalize(vN), v), 0.), 3.); float spec = (1.-m)*(1.-cl)*pow(max(dot(reflect(-s, normalize(vN)), v),0.), 28.)*.5;
      vec3 city = vec3(1.,.65,.25)*step(.72, n(p*46.))*m*(1.-cl)*(1.-day)*.45; gl_FragColor = vec4(c*(day*1.15 + .015) + spec*day + city + rim*vec3(.07,.24,.55)*(day*.9+.05), 1.);
    }` }));
  planet.position.set(-70, -44, -230); planet.rotation.z = 0.35;
  const air = new THREE.Mesh(new THREE.SphereGeometry(96.5, 64, 48), new THREE.ShaderMaterial({ transparent: true, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false, vertexShader: vert, fragmentShader: `varying vec3 vN, vP; ${sunDir} void main(){ vec3 v = normalize(vP - cameraPosition); float a = pow(max(dot(normalize(vN), v), 0.) * 2.6, 2.2); float day = smoothstep(-.3,.5, dot(normalize(vN), normalize(SUN))); gl_FragColor = vec4(vec3(.25,.6,1.)*a*day, a*day); }` })); air.position.copy(planet.position);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(11, 48, 32), new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: `varying vec3 vN, vL; ${noise} ${sunDir} void main(){ vec3 p = normalize(vL)*3.; float a = fbm(p*2.), b = n(p*7.); vec3 c = mix(vec3(.16,.15,.15), vec3(.5,.47,.44), a) * (.75 + .4*b); gl_FragColor = vec4(c*(max(dot(normalize(vN), normalize(SUN)),0.)*1.5 + .01), 1.);
    }` })); moon.position.set(92, 34, -240);
  group.add(planet, air, moon);
  return { group, update(t) { sky.rotation.y = t * 0.0016; planet.rotation.y = t * 0.006; planet.material.uniforms.t.value = t; } };
}
