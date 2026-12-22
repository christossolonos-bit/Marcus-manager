// The app deck: a corridor behind the bridge with a room for each group of apps on the desktop, and a place in it for
// every app. The rooms are as wide as their apps need, so new shortcuts simply get a new place.
import * as THREE from 'three';
import { makeKit, ROOM } from './bridge.js';

const HALF = 3.4, DEEP = 9.6, START = ROOM.back + 1.3, H = 3.7, STEP = 1.7;
const LOOK = { Games: 0xff4d8d, Create: 0xffa53a, 'AI & Code': 0x9a7bff, 'Web & TV': 0x3aa0ff, Tools: 0x57e08a, Files: 0xffd76a, System: 0x7fd8ff, Apps: 0x35d6ff };
const css = (c) => `#${c.toString(16).padStart(6, '0')}`;

/** apps: [{ id, name, group, dir, icon }]. Returns { group, solid, regions, places, stands, update, running }. */
export function makeDeck(apps, bridge) {
  const group = new THREE.Group(), solid = [], regions = [], places = [], stands = [], screens = [], spots = [...bridge.spots];
  const { M, box, round, tube, put, finish } = makeKit(group, screens);
  const glow = (c, p = 1.5) => new THREE.MeshStandardMaterial({ color: 0, emissive: c, emissiveIntensity: p });

  // ---------- which rooms, and how wide ----------
  const by = new Map(); for (const a of apps) { if (!by.has(a.group)) by.set(a.group, []); by.get(a.group).push(a); }
  const rooms = []; for (const [name, list] of by) for (let i = 0; i < list.length; i += 14) rooms.push({ name: i ? `${name} ${i / 14 + 1}` : name, kind: name, list: list.slice(i, i + 14) });
  const order = ['Apps', 'Games', 'Create', 'AI & Code', 'Web & TV', 'Tools', 'Files', 'System']; rooms.sort((a, b) => (order.indexOf(a.kind) + 1 || 99) - (order.indexOf(b.kind) + 1 || 99));
  const end = { [-1]: START + 0.9, [1]: START + 0.9 };
  for (const r of rooms) { r.back = Math.max(3, r.list.length - 4); r.w = r.back * STEP + 1.0; r.side = end[-1] <= end[1] ? -1 : 1; r.z0 = end[r.side]; r.z1 = r.z0 + r.w; end[r.side] = r.z1 + 0.3; }
  const Z = Math.max(end[-1], end[1], START + 8) + 1.2, mid = (START + Z) / 2, len = Z - START;

  // ---------- the corridor ----------
  box(2 * HALF + 0.3, 0.2, len + 1.6, M.floor, 0, -0.1, mid - 0.6); box(2 * HALF + 0.3, 0.2, len, M.dark, 0, H, mid);
  box(1.3, 0.14, len - 0.6, M.mid, 0, H - 0.14, mid); for (const s of [-1, 1]) { box(0.06, 0.012, len - 0.6, M.cyan, s * 1.5, 0.004, mid); box(0.05, 0.04, len - 1, M.cool, s * 0.75, H - 0.2, mid); }
  for (let z = START + 1.5; z < Z - 1; z += 3.2) box(2 * HALF, 0.24, 0.3, M.trim, 0, H - 0.18, z);
  for (const s of [-1, 1]) { // beside the bridge's door
    box(HALF - 1.6, H, 0.3, M.hull, s * (1.6 + (HALF - 1.6) / 2), H / 2, START - 0.1); box(0.3, 2.9, 1.0, M.trim, s * 1.75, 1.45, ROOM.back + 0.75); box(0.05, 2.3, 0.05, M.warm, s * 1.58, 1.3, START - 0.2);
    solid.push({ x: s * 2.7, z: START - 0.3, hx: 1.08, hz: 0.6 });
    // the wall before the first room and after the last one
    const fill = (a, b) => { if (b - a < 0.05) return; box(0.3, H, b - a, M.hull, s * (HALF + 0.15), H / 2, (a + b) / 2); box(0.34, 0.9, b - a, M.dark, s * (HALF + 0.12), 0.45, (a + b) / 2); box(0.06, 0.04, b - a - 0.1, M.cool, s * (HALF - 0.06), 0.96, (a + b) / 2); solid.push({ x: s * (HALF + 0.3), z: (a + b) / 2, hx: 0.3, hz: (b - a) / 2 }); };
    fill(START, START + 0.9); fill(end[s] - 0.3, Z);
  }
  box(3.2, H - 2.7, 1.1, M.mid, 0, 2.7 + (H - 2.7) / 2, ROOM.back + 0.75);
  // a window at the far end
  box(2 * HALF, 0.7, 0.5, M.dark, 0, 0.35, Z); box(2 * HALF, 0.5, 0.5, M.mid, 0, H - 0.25, Z); box(2 * HALF - 0.6, 0.03, 0.04, M.cyan, 0, 0.72, Z - 0.26); for (const x of [-3.3, -1.1, 1.1, 3.3]) box(0.16, H, 0.3, M.trim, x, H / 2, Z);
  solid.push({ x: 0, z: Z, hx: HALF + 0.4, hz: 0.35 }); places.push({ name: 'window', x: 0.6, z: Z - 1.1, face: Math.PI }, { name: 'window', x: -1.2, z: Z - 1.1, face: Math.PI });
  regions.push({ name: 'App deck', x0: -HALF, x1: HALF, z0: START - 0.1, z1: Z, h: H });
  for (let z = START + 3; z < Z; z += 7) spots.push({ x: 0, z, color: new THREE.Color(0xd8ecff), power: 11 });

  // ---------- one place per app, in the style of its room ----------
  const picture = (app, w, h, color) => { // the app's own icon and name on its screen
    const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w); const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const img = app.icon ? Object.assign(new Image(), { src: app.icon }) : null; let open = false;
    const draw = () => {
      g.fillStyle = '#04121d'; g.fillRect(0, 0, c.width, c.height); const v = g.createRadialGradient(256, c.height * 0.4, 20, 256, c.height * 0.4, 320); v.addColorStop(0, `${css(color)}55`); v.addColorStop(1, `${css(color)}08`); g.fillStyle = v; g.fillRect(0, 0, c.width, c.height);
      g.strokeStyle = css(color); g.lineWidth = 6; g.strokeRect(5, 5, c.width - 10, c.height - 10); const s = Math.min(150, c.height * 0.46), y = c.height * 0.4;
      if (img?.naturalWidth) { g.imageSmoothingEnabled = img.naturalWidth > 40; g.imageSmoothingQuality = 'high'; g.drawImage(img, 256 - s / 2, y - s / 2, s, s); } else if (!app.icon) { g.fillStyle = css(color); g.beginPath(); g.roundRect(256 - s * 0.55, y - s * 0.3, s * 1.1, s * 0.75, 10); g.roundRect(256 - s * 0.55, y - s * 0.44, s * 0.5, s * 0.3, 8); g.fill(); }
      g.fillStyle = '#eefaff'; g.textAlign = 'center'; let f = 60; do g.font = `600 ${f}px Bahnschrift, Segoe UI`; while (g.measureText(app.name).width > 460 && (f -= 2) > 22); let n = app.name; while (g.measureText(n).width > 460) n = `${n.slice(0, -2).trimEnd()}…`; g.fillText(n, 256, c.height - 34);
      if (open) { g.fillStyle = '#46ff96'; g.beginPath(); g.arc(c.width - 34, 34, 11, 0, 7); g.fill(); } t.needsUpdate = true;
    };
    if (img) img.onload = draw; draw(); return { t, set(v) { if (v !== open) { open = v; draw(); } } };
  };
  const stand = (kind, app, x, z, face, color, lit) => {
    const cos = Math.cos(face), sin = Math.sin(face), at = (dx, dy, dz) => [x + dx * cos + dz * sin, dy, z - dx * sin + dz * cos]; // dz > 0: towards the person
    const b = (w, h, d, m, dx, dy, dz, rx) => box(w, h, d, m, ...at(dx, dy, dz), face, rx), r = (w, h, d, q, m, dx, dy, dz, rx) => round(w, h, d, q, m, ...at(dx, dy, dz), face, rx);
    let sw = 0.95, sh = 0.7, sy = 1.45, sz = 0.02, tilt = -0.1;
    if (kind === 'Games') { // an arcade cabinet
      r(0.98, 0.95, 0.7, 0.04, M.dark, 0, 0.47, 0.02); r(0.98, 1.2, 0.42, 0.04, M.dark, 0, 1.5, -0.16); b(1.0, 0.07, 0.42, M.trim, 0, 0.98, 0.18, 0.16); r(1.02, 0.24, 0.6, 0.04, lit, 0, 2.06, -0.04); for (const s of [-1, 1]) { b(0.04, 1.95, 0.6, M.trim, s * 0.5, 1.0, -0.02); b(0.03, 1.0, 0.02, lit, s * 0.5, 1.45, 0.07); b(0.03, 0.9, 0.02, lit, s * 0.5, 0.5, 0.375); }
      tube(0.018, 0.018, 0.14, M.trim, ...at(-0.26, 1.08, 0.24), 8); put(new THREE.SphereGeometry(0.042, 12, 8), M.red, ...at(-0.26, 1.16, 0.24)); for (const i of [0, 1, 2]) tube(0.03, 0.03, 0.03, i === 1 ? M.warm : lit, ...at(0.08 + i * 0.12, 1.03, 0.2 + (i % 2) * 0.05), 12); sw = 0.84; sh = 0.66; sy = 1.5; sz = 0.075; tilt = -0.12;
    } else if (kind === 'Web & TV') { r(1.5, 0.42, 0.45, 0.05, M.dark, 0, 0.21, -0.1); b(1.3, 0.02, 0.02, lit, 0, 0.36, 0.14); r(1.5, 0.96, 0.08, 0.03, M.trim, 0, 1.55, -0.24); sw = 1.4; sh = 0.86; sy = 1.55; sz = -0.19; tilt = 0; // a big television
    } else if (kind === 'Files') { r(1.05, 1.95, 0.6, 0.04, M.mid, 0, 0.97, -0.05); for (const i of [0, 1, 2]) { r(0.92, 0.3, 0.05, 0.02, M.hull, 0, 0.24 + i * 0.35, 0.26); b(0.3, 0.035, 0.04, M.trim, 0, 0.29 + i * 0.35, 0.3); } b(0.92, 0.02, 0.03, lit, 0, 1.12, 0.255); sw = 0.88; sh = 0.66; sy = 1.53; sz = 0.262; tilt = 0; // an archive cabinet
    } else if (kind === 'System') { r(1.0, 2.15, 0.65, 0.03, M.trim, 0, 1.07, -0.05); for (let i = 0; i < 5; i++) { b(0.84, 0.13, 0.03, M.dark, 0, 0.2 + i * 0.17, 0.28); for (let j = 0; j < 5; j++) b(0.03, 0.03, 0.02, (i * 3 + j) % 4 ? lit : M.warm, -0.34 + j * 0.08, 0.2 + i * 0.17, 0.3); } sw = 0.86; sh = 0.66; sy = 1.5; sz = 0.285; tilt = 0; // a server rack
    } else if (kind === 'AI & Code') { tube(0.42, 0.5, 0.85, M.dark, ...at(0, 0.42, 0), 8); tube(0.46, 0.46, 0.05, M.mid, ...at(0, 0.87, 0), 32); put(new THREE.TorusGeometry(0.4, 0.015, 8, 48), lit, ...at(0, 0.9, 0), 0, Math.PI / 2); for (const s of [-1, 1]) b(0.025, 0.62, 0.025, lit, s * 0.52, 1.5, 0); sw = 0.98; sh = 0.72; sy = 1.5; tilt = 0; // a hologram stand
    } else if (kind === 'Create') { b(1.45, 0.07, 0.75, M.hull, 0, 0.86, 0); for (const s of [-1, 1]) { b(0.07, 0.84, 0.66, M.trim, s * 0.64, 0.42, 0); tube(0.05, 0.045, 0.13, s > 0 ? M.warm : lit, ...at(s * 0.58, 0.96, 0.16), 12); } r(0.62, 0.02, 0.3, 0.008, M.trim, 0, 0.905, 0.17); tube(0.03, 0.03, 0.3, M.trim, ...at(0, 1.04, -0.2), 12); r(1.08, 0.78, 0.05, 0.02, M.trim, 0, 1.5, -0.2); sw = 1.0; sh = 0.7; sy = 1.5; sz = -0.17; tilt = 0; // a workbench
    } else if (kind === 'Tools') { r(1.1, 0.9, 0.6, 0.04, M.mid, 0, 0.45, 0); for (const i of [0, 1, 2]) { b(0.98, 0.24, 0.03, M.dark, 0, 0.18 + i * 0.27, 0.3); b(0.5, 0.03, 0.03, lit, 0, 0.25 + i * 0.27, 0.325); } r(1.16, 0.05, 0.66, 0.02, M.trim, 0, 0.93, 0); b(1.06, 1.0, 0.05, M.dark, 0, 1.45, -0.26); sw = 0.94; sh = 0.7; sy = 1.46; sz = -0.2; tilt = 0; // a tool chest
    } else { r(1.2, 0.07, 0.7, 0.03, M.hull, 0, 0.8, 0); r(1.1, 0.76, 0.2, 0.04, M.dark, 0, 0.4, -0.2); b(1.0, 0.02, 0.02, lit, 0, 0.7, -0.09); b(0.8, 0.02, 0.24, M.trim, 0, 0.845, 0.16); }
    const pic = picture(app, sw, sh, color), m = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: pic.t, toneMapped: false, side: THREE.DoubleSide, color: 0xd8d8d8 })); m.position.set(...at(0, sy, sz)); m.rotation.set(tilt, face, 0, 'YXZ'); group.add(m);
    const turned = Math.abs(cos) > 0.7, half = kind === 'Web & TV' ? 0.75 : 0.56; solid.push({ x, z, hx: turned ? half : 0.36, hz: turned ? 0.36 : half });
    const [px, , pz] = at(0, 0, 1.0); const st = { app, x, z, px, pz, face, pic, screen: m, room: kind }; stands.push(st); return st;
  };

  // ---------- the rooms ----------
  for (const r of rooms) {
    const { side: s, z0, z1, w } = r, zc = (z0 + z1) / 2, xc = s * (HALF + DEEP) / 2 + s * 0.05, xw = DEEP - HALF, color = LOOK[r.kind] ?? 0x35d6ff, lit = glow(color), face = -s * Math.PI / 2;
    box(xw + 0.1, 0.2, w + 0.3, M.floor, xc, -0.1, zc); box(xw + 0.1, 0.2, w + 0.3, M.dark, xc, H - 0.25, zc);
    box(0.3, H, w + 0.6, M.hull, s * (DEEP + 0.15), H / 2, zc); box(0.1, 0.8, w, M.dark, s * (DEEP - 0.03), 0.4, zc); box(0.05, 0.05, w - 0.2, lit, s * (DEEP - 0.04), 2.75, zc);
    for (const [z, d] of [[z0 - 0.15, 1], [z1 + 0.15, -1]]) { box(xw + 0.3, H, 0.3, M.hull, xc, H / 2, z); box(xw - 0.3, 0.8, 0.06, M.dark, xc + s * 0.1, 0.4, z + d * 0.17); box(xw - 0.4, 0.05, 0.04, lit, xc + s * 0.1, 2.75, z + d * 0.17); solid.push({ x: xc, z, hx: xw / 2 + 0.05, hz: 0.18 });
      box(0.4, H, 0.5, M.trim, s * HALF, H / 2, z + d * 0.2); box(0.05, 2.7, 0.05, lit, s * (HALF - 0.21), 1.45, z + d * 0.42); solid.push({ x: s * HALF, z: z + d * 0.2, hx: 0.22, hz: 0.28 }); }
    solid.push({ x: s * (DEEP + 0.2), z: zc, hx: 0.25, hz: w / 2 + 0.3 });
    box(0.4, 0.75, w, M.mid, s * HALF, H - 0.38, zc); box(0.44, 0.06, w - 0.8, lit, s * HALF, H - 0.78, zc); box(0.05, 0.012, w - 1.0, lit, s * (HALF + 0.35), 0.004, zc);
    for (let i = 0; i < r.back; i++) if (i % 2 === 0) box(xw - 1.4, 0.05, 0.16, M.cool, xc, H - 0.37, z0 + 0.5 + (i + 0.5) * STEP);
    // its name, on a sign that hangs into the corridor, readable from both sides, and on the beam
    const sign = (sw, sh, x, y, z, ry, both) => { const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * sh / sw); const g = c.getContext('2d'); g.fillStyle = '#04121de8'; g.fillRect(0, 0, 512, c.height); g.strokeStyle = css(color); g.lineWidth = 6; g.strokeRect(4, 4, 504, c.height - 8); g.fillStyle = '#eefaff'; g.textAlign = 'center'; g.textBaseline = 'middle'; let f = 76; do g.font = `600 ${f}px Bahnschrift, Segoe UI`; while (g.measureText(r.name.toUpperCase()).width > 460 && (f -= 3) > 20); g.fillText(r.name.toUpperCase(), 256, c.height / 2 + 4); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      for (const q of both ? [0, Math.PI] : [0]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, color: 0xd0d0d0 })); m.position.set(x + Math.sin(ry + q) * 0.02, y, z + Math.cos(ry + q) * 0.02); m.rotation.y = ry + q; group.add(m); } };
    sign(1.5, 0.42, s * (HALF - 1.0), 2.85, z0 + 0.35, 0, true); box(0.03, 0.55, 0.03, M.trim, s * (HALF - 1.0), H - 0.38, z0 + 0.35); sign(1.9, 0.5, s * (HALF - 0.215), H - 0.4, zc, -s * Math.PI / 2, false);
    // the apps: along the back wall from the middle out, then along the sides
    const slots = []; for (let i = 0; i < r.back; i++) slots.push([s * (DEEP - 0.5), z0 + 0.5 + (i + 0.5) * STEP, face]); slots.sort((a, b) => Math.abs(a[1] - zc) - Math.abs(b[1] - zc));
    for (const x of [5.4, 7.2]) slots.push([s * x, z0 + 0.45, 0], [s * x, z1 - 0.45, Math.PI]);
    r.list.forEach((a, i) => { const [x, z, f] = slots[i]; stand(r.kind, a, x, z, f, color, lit); });
    const one = stands.at(-r.list.length); places.push({ name: 'deck', x: one.px, z: one.pz, face: one.face });
    regions.push({ name: r.name, x0: Math.min(s * (HALF + 0.2), s * DEEP), x1: Math.max(s * (HALF + 0.2), s * DEEP), z0, z1, h: H - 0.3 }, { name: r.name, x0: Math.min(s * (HALF - 0.7), s * (HALF + 0.9)), x1: Math.max(s * (HALF - 0.7), s * (HALF + 0.9)), z0: z0 + 0.35, z1: z1 - 0.35, h: H - 0.8, gate: true });
    spots.push({ x: s * 6.4, z: zc, color: new THREE.Color(color).lerp(new THREE.Color(0xe8f4ff), 0.62), power: 15 + w * 0.7 });
  }
  finish();

  // ---------- light: a few lamps that are always lit where Chris is, so more rooms don't cost more ----------
  const lamps = [0, 1, 2, 3].map(() => { const l = new THREE.PointLight(0xffffff, 0, 12, 1.7); l.position.set(0, 2.9, START + 3); group.add(l); return { l, spot: null }; });
  return {
    group, solid, regions, places, stands, end: Z,
    running(ids) { const on = new Set(ids); for (const s of stands) { s.open = on.has(s.app.id); s.pic.set(s.open); } },
    light(dt, at) {
      const want = spots.map((s) => [Math.hypot(s.x - at.x, s.z - at.z), s]).sort((a, b) => a[0] - b[0]).slice(0, lamps.length).filter((x) => x[0] < 22).map((x) => x[1]);
      for (const p of lamps) {
        const keep = p.spot && want.includes(p.spot), goal = keep ? p.spot.power * bridge.level : 0; p.l.intensity += (goal - p.l.intensity) * Math.min(1, dt * 5);
        if (!keep && p.l.intensity < 0.15) { p.spot = want.find((s) => !lamps.some((o) => o.spot === s)) || null; if (p.spot) { p.l.position.set(p.spot.x, 2.8, p.spot.z); p.l.color.copy(p.spot.color); } }
      }
    },
  };
}
