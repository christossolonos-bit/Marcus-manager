// The crew deck, through the doorway in the bridge's left wall: where the agents eat, sleep, train and pass the time.
// Added to the bridge while it is being built, with the same building parts.
import * as THREE from 'three';

export const DECK = { x0: -21.4, x1: -9.75, z0: -6, z1: 10, h: 3.7, door: [2.3, 4.3] };
export const LOUNGE_DOOR = [5.55, 7.25]; // in the far wall: the way to the Discord room
export const STAGE = { x: -19.7, z: -4.1, r: 1.5, h: 0.16 };

export function addQuarters({ M, box, round, tube, put, screen, base, chair, station, work, solid, seats, regions, places, spots, helm, S, group }) {
  const { x0, x1, z0, z1, h: H, door: [d0, d1] } = DECK, xm = (x0 + x1) / 2, w = x1 - x0, zm = (z0 + z1) / 2, len = z1 - z0;
  const glow = (c, p = 1.5) => new THREE.MeshStandardMaterial({ color: 0, emissive: c, emissiveIntensity: p });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.75 }), cloth = [0x2f5d8a, 0x7a3b8f, 0x2f7d5b, 0xa8642a, 0x6b2f9e, 0xa83232].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 })), leaf = new THREE.MeshStandardMaterial({ color: 0x3f8a4c, roughness: 0.8, side: THREE.DoubleSide }), violet = glow(0xb06bff);

  // ---------- the shell ----------
  box(w + 0.6, 0.2, len, M.floor, xm, -0.1, zm); box(w + 0.4, 0.2, len, M.dark, xm, H, zm);
  for (let z = z0 + 1.6; z < z1; z += 2.8) box(w, 0.24, 0.3, M.trim, xm, H - 0.18, z);
  for (const x of [xm - 3, xm + 3]) for (let z = z0 + 3; z < z1 - 0.5; z += 2.8) box(0.18, 0.05, 1.7, M.warm, x, H - 0.13, z);
  const [e0, e1] = LOUNGE_DOOR, blue = glow(0x6a78ff);
  for (const [a, b] of [[z0, e0], [e1, z1]]) { const m = (a + b) / 2; box(0.3, H, b - a, M.hull, x0 - 0.15, H / 2, m); box(0.1, 0.9, b - a, M.dark, x0 + 0.03, 0.45, m); box(0.05, 0.05, b - a - 0.1, M.warm, x0 + 0.05, 0.98, m); solid.push({ x: x0 - 0.35, z: m, hx: 0.38, hz: (b - a) / 2 }); }
  box(0.3, H - 2.5, e1 - e0, M.hull, x0 - 0.15, 2.5 + (H - 2.5) / 2, (e0 + e1) / 2); box(0.95, 0.14, e1 - e0 + 0.3, M.trim, x0 - 0.33, 2.52, (e0 + e1) / 2); box(0.8, 0.2, e1 - e0 + 0.4, M.floor, x0 - 0.35, -0.1, (e0 + e1) / 2); for (const z of [e0, e1]) { box(0.95, 2.5, 0.14, M.trim, x0 - 0.33, 1.25, z); box(0.04, 2.3, 0.05, blue, x0 + 0.1, 1.25, z + (z === e0 ? 0.09 : -0.09)); }
  box(w + 0.3, H, 0.3, M.hull, xm, H / 2, z1 + 0.15); solid.push({ x: xm, z: z1 + 0.2, hx: w / 2 + 0.3, hz: 0.25 });
  for (const [a, b] of [[z0, d0], [d1, z1]]) { box(0.25, H, b - a, M.hull, x1 + 0.1, H / 2, (a + b) / 2); box(0.08, 0.9, b - a, M.dark, x1 - 0.05, 0.45, (a + b) / 2); box(0.05, 0.05, b - a - 0.1, M.warm, x1 - 0.06, 0.98, (a + b) / 2); solid.push({ x: x1 + 0.2, z: (a + b) / 2, hx: 0.3, hz: (b - a) / 2 }); }
  box(0.25, H - 2.5, d1 - d0, M.hull, x1 + 0.1, 2.5 + (H - 2.5) / 2, (d0 + d1) / 2); box(1.15, 0.14, d1 - d0 + 0.3, M.trim, x1 + 0.42, 2.52, (d0 + d1) / 2); for (const z of [d0, d1]) { box(1.15, 2.5, 0.14, M.trim, x1 + 0.42, 1.25, z); for (const x of [x1 - 0.18, x1 + 1.02]) box(0.04, 2.3, 0.05, M.warm, x, 1.25, z + (z === d0 ? 0.09 : -0.09)); }
  regions.push({ name: 'Crew deck', x0, x1, z0, z1, h: H }, { name: '', x0: x1 - 1.0, x1: x1 + 2.0, z0: d0, z1: d1, h: 2.5, gate: true });
  const plate = (title, sw, x, y, z, ry, color = '#ffb46b') => { const s = screen(sw, sw * 0.2, x, y, z, ry, 0, (g, c) => { g.fillStyle = '#04121de8'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = color; g.lineWidth = 8; g.strokeRect(5, 5, c.width - 10, c.height - 10); g.fillStyle = '#eefaff'; g.font = '600 120px Bahnschrift, Segoe UI'; g.textAlign = 'center'; g.fillText(title, c.width / 2, c.height * 0.7); }, 1e6); return s; };
  plate('DISCORD', 1.2, x0 + 0.06, 2.85, (e0 + e1) / 2, Math.PI / 2, '#8b97ff'); plate('CREW DECK', 1.6, -8.62, 2.82, (d0 + d1) / 2, Math.PI / 2); plate('BRIDGE', 1.2, x1 - 0.06, 2.85, (d0 + d1) / 2, -Math.PI / 2);

  // ---------- the garden window ----------
  box(w, 0.6, 0.4, M.dark, xm, 0.3, z0); box(w, 0.6, 0.4, M.mid, xm, H - 0.3, z0); solid.push({ x: xm, z: z0 - 0.05, hx: w / 2 + 0.3, hz: 0.3 }); for (let i = 0; i <= 4; i++) box(0.16, H, 0.26, M.trim, x0 + i * w / 4, H / 2, z0);
  for (const [a, b] of [[-15.6, 2.6], [-12.3, 2.2]]) { round(b, 0.46, 0.55, 0.05, M.hull, a, 0.23, z0 + 0.62); box(b - 0.1, 0.02, 0.02, violet, a, 0.4, z0 + 0.91); box(b - 0.2, 0.03, 0.4, wood, a, 0.46, z0 + 0.62); solid.push({ x: a, z: z0 + 0.6, hx: b / 2, hz: 0.3 });
    for (let i = 0; i < b * 13; i++) { const g = new THREE.SphereGeometry(0.13, 7, 5); g.scale(0.55, 0.12, 1.5); g.translate(0, 0, 0.16); put(g, leaf, a - b / 2 + 0.2 + (i * 0.618 % 1) * (b - 0.4), 0.5 + (i % 5) * 0.07, z0 + 0.6 + ((i * 7) % 5 - 2) * 0.05, i * 2.4, -0.8 + (i % 4) * 0.2); } for (let i = 0; i < b * 3; i++) put(new THREE.SphereGeometry(0.05, 10, 8), i % 2 ? M.red : M.warm, a - b / 2 + 0.3 + i * 0.32, 0.72 + (i % 3) * 0.06, z0 + 0.72); }
  places.push({ name: 'garden', x: -15.6, z: z0 + 1.35, face: 0 }, { name: 'garden', x: -12.3, z: z0 + 1.35, face: 0 }, { name: 'window', x: -13.9, z: z0 + 0.95, face: 0 });

  // ---------- the table and the kitchen ----------
  const T = { x: -14.6, z: 3.2 }; round(1.15, 0.07, 3.3, 0.03, wood, T.x, 0.78, T.z); for (const s of [-1, 1]) round(0.7, 0.75, 0.12, 0.04, M.trim, T.x, 0.38, T.z + s * 1.1); solid.push({ x: T.x, z: T.z, hx: 0.56, hz: 1.65 });
  for (const s of [-1, 1]) for (const i of [-1, 0, 1]) { const x = T.x + s * 0.98, z = T.z + i * 1.02; tube(0.2, 0.2, 0.07, cloth[(i + 1 + (s > 0 ? 3 : 0)) % 6], x, 0.47, z, 24); tube(0.04, 0.04, 0.42, M.trim, x, 0.23, z, 12); tube(0.2, 0.22, 0.03, M.trim, x, 0.015, z, 24); solid.push({ x, z, r: 0.2 }); seats.push({ x, z, face: s * Math.PI / 2, y: 0.5, out: { x: x + s * 0.62, z }, table: true, soft: true }); tube(0.12, 0.09, 0.03, M.hull, T.x + s * 0.32, 0.83, z, 20); tube(0.04, 0.035, 0.09, i ? M.cool : M.warm, T.x + s * 0.2, 0.86, z + 0.22, 12); }
  round(0.7, 0.92, 3.4, 0.05, M.dark, x1 - 0.55, 0.46, 7.4); round(0.78, 0.06, 3.5, 0.03, M.hull, x1 - 0.55, 0.95, 7.4); round(0.5, 0.75, 0.7, 0.05, M.trim, x1 - 0.42, 1.36, 8.5); box(0.02, 0.4, 0.5, M.warm, x1 - 0.68, 1.4, 8.5); round(0.45, 0.55, 0.45, 0.05, M.mid, x1 - 0.45, 1.25, 7.2); box(0.02, 0.05, 0.3, M.cyan, x1 - 0.685, 1.4, 7.2); for (const z of [6.1, 6.35, 6.6]) tube(0.05, 0.04, 0.11, z > 6.3 ? M.cool : M.warm, x1 - 0.6, 1.035, z, 12); solid.push({ x: x1 - 0.5, z: 7.4, hx: 0.45, hz: 1.78 });
  places.push({ name: 'kitchen', x: x1 - 1.35, z: 8.4, face: -Math.PI / 2 }, { name: 'kitchen', x: x1 - 1.35, z: 6.6, face: -Math.PI / 2 }); plate('KITCHEN', 1.0, x1 - 0.07, 2.3, 7.4, -Math.PI / 2);

  // ---------- the bunks: one each, heads against the back wall ----------
  const bunks = [];
  for (let i = 0; i < 6; i++) { const x = x0 + 0.95 + i * 1.42; round(1.06, 0.42, 2.25, 0.05, M.dark, x, 0.21, z1 - 1.15); round(0.98, 0.16, 2.12, 0.07, M.hull, x, 0.48, z1 - 1.15); round(1.0, 0.1, 1.25, 0.05, cloth[i], x, 0.54, z1 - 1.55); round(0.62, 0.12, 0.34, 0.05, M.hull, x, 0.6, z1 - 0.32); box(0.9, 0.02, 0.02, M.warm, x, 0.32, z1 - 2.29); box(0.06, 1.7, 1.5, M.mid, x + 0.71, 0.85, z1 - 0.75); box(0.8, 0.04, 0.05, M.warm, x, 1.55, z1 - 0.04);
    solid.push({ x, z: z1 - 1.15, hx: 0.55, hz: 1.13 }); const s = { x, z: z1 - 2.05, face: 0, y: 0.62, lie: true, out: { x, z: z1 - 2.75 } }; seats.push(s); bunks.push(s); }
  plate('QUARTERS', 1.3, x0 + 4.4, 2.55, z1 - 0.05, Math.PI);

  // ---------- the training corner ----------
  const G = { x: -19.6, z: 2.4 }; round(3.0, 0.04, 3.0, 0.015, cloth[0], G.x, 0.02, G.z); box(0.06, 0.05, 1.0, M.trim, G.x - 0.55, H - 0.35, G.z); const bag = new THREE.Group(); bag.position.set(G.x - 0.55, H - 0.35, G.z); const leather = new THREE.MeshStandardMaterial({ color: 0x7a2f24, roughness: 0.6 }); const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.85, 6, 20), leather); body.position.y = -2.05; body.castShadow = true; const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.45, 6), M.trim); rope.position.y = -0.72; bag.add(body, rope); group.add(bag); solid.push({ x: G.x - 0.55, z: G.z, r: 0.22 });
  const gym = { name: 'gym', x: G.x + 0.28, z: G.z, face: Math.PI / 2 }; places.push(gym); round(0.5, 0.75, 1.2, 0.04, M.trim, x0 + 0.35, 0.38, 4.7); for (const y of [0.55, 0.78]) for (const z of [4.35, 4.7, 5.05]) { tube(0.09, 0.09, 0.12, M.mid, x0 + 0.42, y + 0.1, z, 14); } solid.push({ x: x0 + 0.35, z: 4.7, hx: 0.3, hz: 0.62 }); plate('TRAINING', 1.1, x0 + 0.06, 2.5, G.z, Math.PI / 2);

  // ---------- the stage ----------
  const P = STAGE; tube(1.5, 1.6, 0.16, M.mid, P.x, 0.08, P.z, 48); put(new THREE.TorusGeometry(1.5, 0.02, 8, 64), violet, P.x, 0.165, P.z, 0, Math.PI / 2); tube(0.015, 0.015, 1.35, M.trim, P.x + 0.42, 0.84, P.z + 0.42, 10); tube(0.14, 0.16, 0.03, M.trim, P.x + 0.42, 0.18, P.z + 0.42, 20); put(new THREE.SphereGeometry(0.045, 14, 10), M.hull, P.x + 0.42, 1.53, P.z + 0.42);
  const act = { name: 'stage', x: P.x, z: P.z, face: -Math.PI * 0.75, stand: true, out: { x: P.x, z: P.z } }; plate('OPEN MIC', 1.7, x0 + 0.06, 2.6, P.z, Math.PI / 2, '#b06bff'); solid.push({ x: P.x + 0.42, z: P.z + 0.42, r: 0.1 });
  const audience = [[-17.4, -3.2], [-18.6, -1.7], [-17.2, -1.9]].map(([x, z]) => ({ name: 'audience', x, z, face: Math.atan2(x - P.x, z - P.z) }));

  // ---------- the news desk ----------
  const news = station(x1 - 0.75, -2.6, -Math.PI / 2, 2.5, work('NEWS DESK', 'newsbot')); screen(2.6, 0.9, x1 - 0.06, 2.45, -2.6, -Math.PI / 2, 0, (g, c, t) => { base(g, c, 'SHIP NEWS'); g.font = '34px Segoe UI, Segoe UI Emoji'; const lines = S.news.length ? S.news : ['All quiet on board.']; g.fillStyle = '#eaf9ff'; const one = lines[Math.floor(t / 9) % lines.length]; let row = '', y = 146; for (const word of one.split(/\s+/)) { if (g.measureText(`${row} ${word}`).width > c.width - 90) { g.fillText(row, 40, y); row = word; y += 44; if (y > c.height - 30) { row = ''; break; } } else row = row ? `${row} ${word}` : word; } if (row) g.fillText(row, 40, y); }, 3);

  Object.assign(helm, { newsbot: news, joker: act });
  spots.push({ x: xm - 3, z: 6.6, color: new THREE.Color(0xffd9ae), power: 15 }, { x: xm + 2, z: 2.6, color: new THREE.Color(0xffe2c2), power: 18 }, { x: xm + 2, z: -3, color: new THREE.Color(0xd8e8ff), power: 15 }, { x: P.x + 0.6, z: P.z + 1.2, color: new THREE.Color(0xc79bff), power: 14 });
  let swing = 0, last = 0;
  return { bunks, gym, act, audience, tables: seats.filter((s) => s.table), update(t, dt, people) { // the bag swings when somebody hits it
    for (const p of people) if (p.once && /Punch|Kick/.test(p.once.name) && t - last > 0.45 && Math.hypot(p.pos.x - gym.x, p.pos.z - gym.z) < 0.8) { last = t; swing = 0.2; } swing *= Math.exp(-dt * 1.1); bag.rotation.z = -swing * Math.abs(Math.sin((t - last) * 4.2)); bag.rotation.x = swing * 0.3 * Math.sin((t - last) * 3.1); } };
}
