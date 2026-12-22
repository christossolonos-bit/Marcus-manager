// The Discord room, behind the crew deck: a table for every voice channel, with the people who are in it right now.
// Sitting down at a table joins that channel (the server presses it in Chris's own Discord app).
import * as THREE from 'three';
import { makeKit } from './bridge.js';
import { DECK, LOUNGE_DOOR } from './quarters.js';
import { Person } from './crew.js';
import { lookOf } from './cast.js';

const X1 = DECK.x0 - 0.7, H = 3.9, BLURPLE = 0x6a78ff, COLS = 4, STEP = 3.9, SEATS = 6;
const MAX = 12, FIGURES = 24; // tables, and how many people get a body

export function makeLounge(data, bridge) {
  const group = new THREE.Group(), screens = [], solid = [], regions = [], seats = [], places = [], slots = [];
  const { M, box, round, tube, put, screen, finish } = makeKit(group, screens);
  const glow = (c, p = 1.4) => new THREE.MeshStandardMaterial({ color: 0, emissive: c, emissiveIntensity: p }), blue = glow(BLURPLE), pad = new THREE.MeshStandardMaterial({ color: 0x39427f, roughness: 0.85 });
  const count = Math.max(4, Math.min(MAX, data.guilds.reduce((n, g) => n + g.channels.length, 0))), cols = Math.max(2, Math.min(COLS, Math.ceil(count / 3)));
  const X0 = X1 - cols * STEP - 2.4, Z0 = -4.6, Z1 = 9.6, w = X1 - X0, len = Z1 - Z0, xm = (X0 + X1) / 2, zm = (Z0 + Z1) / 2, [d0, d1] = LOUNGE_DOOR;

  // ---------- the shell, with a long window on one side ----------
  box(w + 0.4, 0.2, len + 0.4, M.floor, xm, -0.1, zm); box(w + 0.4, 0.2, len + 0.4, M.dark, xm, H, zm);
  for (let x = X0 + 1.5; x < X1; x += 3.9) { box(0.3, 0.24, len, M.trim, x, H - 0.18, zm); for (const z of [zm - 4, zm, zm + 4]) box(1.9, 0.05, 0.16, z === zm ? M.cool : blue, x + 1.95, H - 0.13, z); }
  box(0.3, H, len, M.hull, X0 - 0.15, H / 2, zm); box(0.1, 0.9, len, M.dark, X0 + 0.03, 0.45, zm); box(0.05, 0.05, len - 0.2, blue, X0 + 0.05, 0.98, zm); solid.push({ x: X0 - 0.2, z: zm, hx: 0.25, hz: len / 2 });
  box(w, H, 0.3, M.hull, xm, H / 2, Z1 + 0.15); box(w, 0.9, 0.1, M.dark, xm, 0.45, Z1 - 0.03); box(w - 0.2, 0.05, 0.05, blue, xm, 0.98, Z1 - 0.05); solid.push({ x: xm, z: Z1 + 0.2, hx: w / 2, hz: 0.25 });
  box(w, 0.6, 0.4, M.dark, xm, 0.3, Z0); box(w, 0.6, 0.4, M.mid, xm, H - 0.3, Z0); box(w - 0.2, 0.03, 0.04, blue, xm, 0.63, Z0 + 0.2); solid.push({ x: xm, z: Z0 - 0.05, hx: w / 2, hz: 0.3 }); for (let i = 0; i <= cols; i++) box(0.16, H, 0.26, M.trim, X0 + i * w / cols, H / 2, Z0);
  for (const [a, b] of [[Z0, d0], [d1, Z1]]) { box(0.2, H, b - a, M.hull, X1 + 0.1, H / 2, (a + b) / 2); box(0.08, 0.9, b - a, M.dark, X1 - 0.03, 0.45, (a + b) / 2); box(0.05, 0.05, b - a - 0.1, blue, X1 - 0.05, 0.98, (a + b) / 2); solid.push({ x: X1 + 0.2, z: (a + b) / 2, hx: 0.25, hz: (b - a) / 2 }); }
  box(0.2, H - 2.5, d1 - d0, M.hull, X1 + 0.1, 2.5 + (H - 2.5) / 2, (d0 + d1) / 2);
  regions.push({ name: 'Discord', x0: X0, x1: X1, z0: Z0, z1: Z1, h: H }, { name: '', x0: X1 - 0.9, x1: DECK.x0 + 0.9, z0: d0, z1: d1, h: 2.5, gate: true });
  for (let x = X0 + 3; x < X1; x += 6) bridge.spots.push({ x, z: 0.2, color: new THREE.Color(0xd6dcff), power: 15 }, { x, z: 6, color: new THREE.Color(0xc9d0ff), power: 14 });
  places.push({ name: 'window', x: xm - 2, z: Z0 + 1.0, face: 0 }, { name: 'window', x: xm + 2, z: Z0 + 1.0, face: 0 });

  // ---------- the tables ----------
  for (let i = 0; i < count; i++) {
    const x = X1 - 3.7 - Math.floor(i / 3) * STEP, z = Z0 + 2.9 + (i % 3) * 4.3, ring = glow(BLURPLE, 0.25);
    tube(0.66, 0.62, 0.07, M.hull, x, 0.76, z, 40); tube(0.1, 0.3, 0.72, M.trim, x, 0.38, z, 20); put(new THREE.TorusGeometry(0.67, 0.018, 8, 56), ring, x, 0.77, z, 0, Math.PI / 2); put(new THREE.TorusGeometry(1.72, 0.014, 6, 72), ring, x, 0.012, z, 0, Math.PI / 2); solid.push({ x, z, r: 0.64 });
    const slot = { x, z, ring, channel: null, guild: '', seats: [], sign: sign() }; slot.sign.sprite.position.set(x, 2.42, z); group.add(slot.sign.sprite);
    for (let k = 0; k < SEATS; k++) { const a = (k + 0.5) / SEATS * 2 * Math.PI, sx = x + Math.sin(a) * 1.18, sz = z + Math.cos(a) * 1.18, back = 0.23;
      tube(0.23, 0.21, 0.08, pad, sx, 0.46, sz, 24); tube(0.04, 0.04, 0.42, M.trim, sx, 0.23, sz, 12); tube(0.2, 0.22, 0.03, M.trim, sx, 0.015, sz, 24); round(0.4, 0.42, 0.07, 0.03, pad, sx + Math.sin(a) * back, 0.75, sz + Math.cos(a) * back, a, 0.1); solid.push({ x: sx, z: sz, r: 0.24 });
      const seat = { x: sx, z: sz, face: a, y: 0.5, soft: true, slot, out: { x: x + Math.sin(a) * 1.78, z: z + Math.cos(a) * 1.78 } }; seats.push(seat); slot.seats.push(seat); }
    slots.push(slot);
  }
  // the list on the far wall: where people are
  let map = data; const wall = screen(4.6, 2.0, X0 + 0.08, 2.35, zm, Math.PI / 2, 0, (g, c) => {
    g.clearRect(0, 0, c.width, c.height); g.fillStyle = '#080b20e6'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#6a78ff'; g.lineWidth = 5; g.strokeRect(8, 8, c.width - 16, c.height - 16); g.textAlign = 'left'; g.fillStyle = '#b9c1ff'; g.font = '600 46px Bahnschrift, Segoe UI'; g.fillText('DISCORD', 36, 66); g.fillRect(36, 82, c.width - 72, 3);
    g.font = '30px Segoe UI, Segoe UI Emoji'; let y = 128; const rows = map.guilds.flatMap((s) => s.channels.filter((ch) => ch.people.length).map((ch) => [`${s.name} · ${ch.name}`, ch.people.length]));
    if (!map.connected || !rows.length) { g.fillStyle = '#dfe4ff'; g.fillText(map.connected ? 'Nobody is in a voice channel right now.' : 'The Discord bot is not connected.', 36, y); return; }
    for (const [name, n] of rows.slice(0, 7)) { g.fillStyle = '#eef0ff'; g.fillText(fit(g, name, c.width - 180), 36, y); g.textAlign = 'right'; g.fillStyle = '#7dffb0'; g.fillText(String(n), c.width - 40, y); g.textAlign = 'left'; y += 44; }
  }, 1e6); const paint = (s) => { s.draw(s.g, s.c, 0); s.tex.needsUpdate = true; };
  finish();

  function sign() { // the name of the channel, above its table
    const c = document.createElement('canvas'); c.width = 640; c.height = 200; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, toneMapped: false, transparent: true, color: 0xdddddd })); sprite.scale.set(1.92, 0.6, 1); let was = '';
    return { sprite, set(name, guild, line, lit) { const now = JSON.stringify([name, guild, line, lit]); if (now === was) return; was = now; const g = c.getContext('2d'); g.clearRect(0, 0, 640, 200); g.fillStyle = '#080b20dd'; g.beginPath(); g.roundRect(4, 4, 632, 192, 22); g.fill(); g.strokeStyle = lit ? '#8b97ff' : '#3b4480'; g.lineWidth = 6; g.stroke(); g.textAlign = 'center';
      g.fillStyle = '#ffffff'; let f = 58; do g.font = `600 ${f}px Bahnschrift, Segoe UI, Segoe UI Emoji`; while (g.measureText(name).width > 590 && (f -= 3) > 30); g.fillText(fit(g, name, 590), 320, 74); g.font = '30px Segoe UI, Segoe UI Emoji'; g.fillStyle = '#aab3f5'; g.fillText(fit(g, guild, 590), 320, 118); g.fillStyle = lit ? '#7dffb0' : '#8891c9'; g.fillText(line, 320, 164); t.needsUpdate = true; } };
  }

  // ---------- who sits where ----------
  const guests = new Map(); let crewSeat = null; // user id -> { id, slot, seat, person, who … } (the same shape the name tags use)
  let mine = null; // the channel Chris is in
  const channels = () => map.guilds.flatMap((g) => g.channels.map((c) => ({ ...c, guild: g.name })));
  function lay(sitting) { // which channel has which table: the ones with people first, and a table never changes under Chris
    const all = channels(), order = new Map(all.map((c, i) => [c.id, i + (c.people.length ? 0 : 1000)])); const want = [...all].sort((a, b) => order.get(a.id) - order.get(b.id)).slice(0, slots.length), ids = new Set(want.map((c) => c.id));
    const mineNow = sitting?.slot; for (const s of slots) if (s.channel && !ids.has(s.channel.id) && s !== mineNow) s.channel = null;
    const have = new Set(slots.map((s) => s.channel?.id).filter(Boolean)); const rest = all.filter((c) => ids.has(c.id) && !have.has(c.id));
    for (const s of slots) { if (!s.channel) s.channel = rest.shift() || null; else s.channel = all.find((c) => c.id === s.channel.id) || null; }
  }
  function show() {
    const wanted = new Map(); mine = null; let agentIn = null;
    for (const s of slots) {
      const c = s.channel, people = c?.people || []; if (people.some((p) => p.me)) mine = c.id; const others = people.filter((p) => !p.me); const shown = others.slice(0, SEATS - 1); if (others.some((p) => p.self)) agentIn = s;
      for (const p of shown) if (!(p.self && map.agent)) wanted.set(p.id, { p, slot: s });
      const n = people.length; s.sign.sprite.visible = !!c; s.ring.emissiveIntensity = n ? 1.5 : 0.25; if (c) s.sign.set(c.name, c.guild, `${people.some((p) => p.me) ? 'You are here · ' : ''}${n ? `${n} ${n === 1 ? 'person' : 'people'}` : 'Empty'}${c.limit ? ` of ${c.limit}` : ''}${others.length > shown.length ? ` (${others.length - shown.length} standing by)` : ''}`, !!n);
    }
    for (const c of channels()) if (c.people.some((p) => p.me)) mine = c.id;
    for (const [id, g] of guests) { const x = wanted.get(id); if (!x || x.slot !== g.slot) remove(g); }
    for (const [id, { p, slot }] of wanted) { const g = guests.get(id) || add(id, slot); if (g) { g.who.name = p.name; g.live = p.live ? { text: '🔴 Live' } : p.muted ? { text: '🔇 Muted' } : null; } }
    if (crewSeat && crewSeat.slot !== agentIn) { crewSeat.held = null; crewSeat = null; } if (agentIn && !crewSeat) { crewSeat = agentIn.seats.find((x) => !x.by && !x.held) || null; if (crewSeat) crewSeat.held = 'crew'; }
    paint(wall);
  }
  function add(id, slot) {
    if (guests.size >= FIGURES) return null; const seat = slot.seats.find((x) => !x.by && !x.held); if (!seat) return null; seat.held = id;
    const g = { id, slot, seat, who: { name: '' }, bubble: '', live: null, face: `/api/ship/face/${id}`, talking: false, person: null }; guests.set(id, g); const k = lookOf(`guest-${id}`);
    Person.load(`/ship/models/${k.model}.glb`, k.height, api.floor, bridge, k.paint).then((p) => { if (guests.get(id) !== g) return; g.person = p; p.pos.set(seat.x, 0, seat.z); p.face = seat.face; p.sitOn(seat); p.sit = 1; group.add(p.root); api.onGuest(g, true); }).catch(() => {}); return g;
  }
  function remove(g) { guests.delete(g.id); g.seat.held = null; if (g.seat.by === g.person) g.seat.by = null; if (g.person) { group.remove(g.person.root); g.person.root.traverse((o) => { if (o.isMesh) o.skeleton?.dispose(); }); } api.onGuest(g, false); }

  const api = {
    group, solid, regions, seats, places, slots, guests, floor: null, onGuest() {},
    get mine() { return mine; }, get crewSeat() { return crewSeat; }, get map() { return map; }, nameOf: (id) => channels().find((c) => c.id === id)?.name || 'the call',
    /** New facts from Discord. sitting: Chris's seat, whose table keeps its channel. */
    set(next, sitting = null) { map = next; lay(sitting); show(); },
    speaking(user, on) { const g = guests.get(user); if (g) g.talking = on; return !g && user === map.bot; },
    update(dt, hero, everyone) {
      group.visible = hero.pos.x < 0; const near = hero.pos.x < DECK.x1; if (!near) return;
      for (const g of guests.values()) { const p = g.person; if (!p) continue; p.talk = g.talking ? 0.8 : 0; const d = Math.hypot(hero.pos.x - p.pos.x, hero.pos.z - p.pos.z); p.lookAt = d < 3 && !g.talking ? hero.pos : g.slot.talker && g.slot.talker !== p ? g.slot.talker.pos : null; p.update(dt, everyone); }
      for (const s of slots) s.talker = [...guests.values()].find((g) => g.slot === s && g.talking)?.person || null;
    },
  };
  return api;
}
const fit = (g, t, w) => { if (g.measureText(t).width <= w) return t; let s = [...t]; while (s.length > 1 && g.measureText(`${s.join('')}…`).width > w) s = s.slice(0, -1); return `${s.join('').trimEnd()}…`; };
