'use strict';
/* Lantern Kart Racer — top-down 2D kart racing, one static page.
   Eight karts, three laps around a lantern-lit festival circuit.
   Whole circuit stays in frame: track, grid, item boxes, lap counter
   and the chequered finish are visible from the very first frame.
   Keyboard (WASD / arrows, SPACE item, SHIFT drift) + mouse steering.
   No network, no assets: everything below is drawn and simulated. */

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const TOTAL_LAPS = 3;
const ROAD_HALF = 58;               // half road width, px
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rng = mulberry(20261223);

/* ---- circuit: closed Catmull-Rom loop, sampled once ---- */
const CTRL = [
  [640, 585], [920, 585], [1090, 505], [1105, 345], [985, 235],
  [800, 285], [640, 190], [470, 265], [300, 200], [175, 300],
  [180, 475], [350, 575],
];
const SAMPLES = [];
(function buildTrack() {
  const n = CTRL.length, per = 36;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
    for (let j = 0; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      SAMPLES.push([
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
})();
const NS = SAMPLES.length;
function sampleAt(frac) { // frac in laps -> {x,y,angle,index}
  const f = ((frac % 1) + 1) % 1, pos = f * NS, i = Math.floor(pos) % NS, j = (i + 1) % NS, t = pos - Math.floor(pos);
  const a = SAMPLES[i], b = SAMPLES[j];
  return { x: lerp(a[0], b[0], t), y: lerp(a[1], b[1], t), angle: Math.atan2(b[1] - a[1], b[0] - a[0]), index: i };
}
function nearestSample(x, y, hint) {
  let best = hint || 0, bd = Infinity;
  const from = hint == null ? 0 : hint - 40, to = hint == null ? NS : hint + 40;
  for (let k = from; k < to; k++) {
    const i = ((k % NS) + NS) % NS, dx = SAMPLES[i][0] - x, dy = SAMPLES[i][1] - y, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bd) };
}
const START_FRAC = 0.0;             // start/finish at sample 0 (bottom straight)
const CHECKPOINTS = [0.25, 0.5, 0.75, 0.0]; // sector gates in order, last = finish line

/* ---- racers ---- */
const RACERS = [
  { name: 'YOU',   color: '#e8452c', dark: '#8f2313', skill: 1.0 },
  { name: 'MIO',   color: '#f2b134', dark: '#9a6a12', skill: 0.965 },
  { name: 'KENJI', color: '#3fa7d6', dark: '#1d5f7d', skill: 0.955 },
  { name: 'SORA',  color: '#7bc950', dark: '#3f7a24', skill: 0.945 },
  { name: 'PIP',   color: '#b388eb', dark: '#6b439e', skill: 0.935 },
  { name: 'NANA',  color: '#ef7aa5', dark: '#9c3f63', skill: 0.925 },
  { name: 'ROOK',  color: '#e8e3d5', dark: '#8d8672', skill: 0.915 },
  { name: 'JUN',   color: '#2ec4b6', dark: '#14746a', skill: 0.905 },
];
const ITEMS = [
  { id: 'turbo',  label: 'TURBO',  glyph: '»', color: '#ffcf3f' },
  { id: 'shield', label: 'SHIELD', glyph: '◉', color: '#6fd3ff' },
  { id: 'star',   label: 'STAR',   glyph: '★', color: '#ffe66d' },
];
let karts = [], boxes = [], particles = [], banners = [];
let state = 'grid';        // grid | countdown | race | done
let countT = 0, raceTime = 0, lastCount = 4, finishInfo = null, paused = false;
let bestLap = null, lapStart = 0, message = '', messageT = 0;

function gridSlot(i) { // two columns behind the finish line
  const row = Math.floor(i / 2), col = i % 2;
  const s = sampleAt(START_FRAC - 0.012 - row * 0.016);
  const nx = Math.cos(s.angle + Math.PI / 2), ny = Math.sin(s.angle + Math.PI / 2);
  const off = col === 0 ? -26 : 26;
  return { x: s.x + nx * off, y: s.y + ny * off, angle: s.angle };
}
function makeKart(i) {
  const g = gridSlot(i);
  return {
    i, name: RACERS[i].name, color: RACERS[i].color, dark: RACERS[i].dark, skill: RACERS[i].skill,
    x: g.x, y: g.y, angle: g.angle, vx: 0, vy: 0, speed: 0,
    lap: 1, nextGate: 0, progress: -0.012 - Math.floor(i / 2) * 0.016,
    near: nearestSample(g.x, g.y).index, offroad: false,
    item: null, boostT: 0, shieldT: 0, starT: 0, spinT: 0, drift: 0,
    _gateCooldown: 0, _lastFrac: null,
    lane: (i % 2 === 0 ? -24 : 24) + (rng() - 0.5) * 14,
    wobble: rng() * TAU, finished: false, finishTime: 0, place: i + 1,
  };
}
function makeBoxes() {
  boxes = [];
  for (const frac of [0.10, 0.34, 0.58, 0.84]) {
    for (const off of [-30, 0, 30]) {
      const s = sampleAt(frac);
      boxes.push({
        x: s.x + Math.cos(s.angle + Math.PI / 2) * off,
        y: s.y + Math.sin(s.angle + Math.PI / 2) * off,
        active: true, respawn: 0, phase: rng() * TAU,
      });
    }
  }
}
function resetRace() {
  karts = RACERS.map((_, i) => makeKart(i));
  makeBoxes(); particles = []; banners = [];
  state = 'grid'; countT = 0; raceTime = 0; lastCount = 4;
  finishInfo = null; paused = false; bestLap = null; lapStart = 0;
  message = ''; messageT = 0;
}
const player = () => karts[0];
function say(text, secs) { message = text; messageT = secs || 2.2; }

/* ---- scenery (deterministic, off-road only) ---- */
const scenery = [];
(function scatter() {
  const r = mulberry(7712);
  let tries = 0;
  while (scenery.length < 150 && tries++ < 4000) {
    const x = 24 + r() * (W - 48), y = 92 + r() * (H - 120);
    if (nearestSample(x, y).dist < ROAD_HALF + 26) continue;
    const px = (x - 640) / 150, py = (y - 392) / 84;   // keep the pond clear
    if (px * px + py * py < 1) continue;
    const kind = r();
    scenery.push({ x, y, s: 0.7 + r() * 0.8, kind: kind < 0.55 ? 'tree' : kind < 0.82 ? 'lantern' : 'tent', hue: r() });
  }
  // lantern posts hugging both road edges
  for (let i = 0; i < NS; i += 18) {
    const s = sampleAt(i / NS), side = (i / 18) % 2 === 0 ? 1 : -1;
    scenery.push({
      x: s.x + Math.cos(s.angle + Math.PI / 2) * (ROAD_HALF + 15) * side,
      y: s.y + Math.sin(s.angle + Math.PI / 2) * (ROAD_HALF + 15) * side,
      s: 1, kind: 'post', hue: (i / NS),
    });
  }
})();

/* ---- input ---- */
const keys = {};
let mouse = { x: W / 2, y: H / 2, down: false };
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  KartAudio.unlock();
  if (k === 'enter' && state === 'grid') startCountdown();
  else if (k === ' ' && state === 'race') useItem(player());
  else if (k === 'r' && (state === 'race' || state === 'done')) { resetRace(); startCountdown(); }
  else if (k === 'p' && state === 'race') paused = !paused;
  else if (k === 'm') say(KartAudio.setMuted(!KartAudio.isMuted()) ? 'Sound off' : 'Sound on', 1.2);
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * W / r.width;
  mouse.y = (e.clientY - r.top) * H / r.height;
});
canvas.addEventListener('pointerdown', (e) => {
  KartAudio.unlock(); mouse.down = true;
  canvas.dispatchEvent(new PointerEvent('pointermove', e));
  if (state === 'grid') startCountdown();
  else if (state === 'done') { resetRace(); startCountdown(); }
});
addEventListener('pointerup', () => { mouse.down = false; });
canvas.addEventListener('dblclick', () => { if (state === 'race') useItem(player()); });

function startCountdown() {
  if (state !== 'grid') return;
  state = 'countdown'; countT = 3.6; lastCount = 4;
}
function useItem(k) {
  if (!k.item || k.finished) return;
  const item = k.item; k.item = null;
  if (item.id === 'turbo') { k.boostT = 1.6; if (k.i === 0) { KartAudio.boost(); say('TURBO!', 1.1); } }
  if (item.id === 'shield') { k.shieldT = 6; if (k.i === 0) { KartAudio.shield(); say('Shield up — bumps bounce off', 1.6); } }
  if (item.id === 'star') { k.starT = 4; k.boostT = Math.max(k.boostT, 2.2); if (k.i === 0) { KartAudio.boost(); say('STAR POWER!', 1.4); } }
  burst(k.x, k.y, item.color, 16, 130);
}
function burst(x, y, color, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, v = (0.3 + rng() * 0.7) * (spd || 90);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + rng() * 0.5, color, r: 2 + rng() * 3 });
  }
}

/* ---- simulation ---- */
function gateFrac(k) { return CHECKPOINTS[k.nextGate]; }
function updateProgress(k) {
  const near = nearestSample(k.x, k.y, k.near);
  k.near = near.index; k.offroad = near.dist > ROAD_HALF - 6;
  let frac = near.index / NS;
  // unwrap near the start line so progress is monotonic within a lap
  let base = (k.lap - 1) + frac;
  if (k.nextGate === 0 && frac > 0.8) base -= 1; // still behind the line / backed over it
  if (base > k.progress - 0.2) k.progress = Math.max(k.progress, base);
  // sector gates: must pass 25% -> 50% -> 75% -> finish, in order
  const gate = gateFrac(k);
  let d = frac - gate; if (d < -0.5) d += 1; if (d > 0.5) d -= 1;
  const prevGateDist = Math.abs(((k._lastFrac ?? frac) - gate + 1.5) % 1 - 0.5);
  if (Math.abs(d) < 0.03 && near.dist < ROAD_HALF + 30 && k._gateCooldown <= 0 && prevGateDist >= Math.abs(d)) {
    k._gateCooldown = 2;
    if (gate === 0) { // crossed start/finish
      if (k.lap >= TOTAL_LAPS && state === 'race') finishKart(k);
      else if (state === 'race') {
        k.lap++; k.nextGate = 0;
        if (k.i === 0) {
          const lt = raceTime - lapStart; lapStart = raceTime;
          if (bestLap == null || lt < bestLap) bestLap = lt;
          KartAudio.lap();
          say(k.lap === TOTAL_LAPS ? 'FINAL LAP!' : `Lap ${k.lap} of ${TOTAL_LAPS}`, 2);
        }
      }
    } else {
      k.nextGate++;
    }
  }
  k._lastFrac = frac;
  if (k._gateCooldown > 0) k._gateCooldown -= 1 / 60;
}
function finishKart(k) {
  if (k.finished) return;
  k.finished = true; k.finishTime = raceTime;
  k.place = karts.filter((o) => o.finished).length;
  if (k.i === 0) {
    const place = k.place;
    const grade = place === 1 ? 'S' : place === 2 ? 'A' : place === 3 ? 'B' : place <= 5 ? 'C' : 'D';
    finishInfo = { place, grade, time: raceTime, bestLap };
    state = 'done';
    KartAudio.finish();
    for (let i = 0; i < 5; i++) burst(200 + rng() * 880, 140 + rng() * 300, ['#ffcf3f', '#ef7aa5', '#6fd3ff', '#7bc950'][i % 4], 26, 190);
  }
}
function driveKart(k, dt, throttle, steer, driftKey) {
  const maxSpeed = (k.offroad && k.starT <= 0 ? 150 : 285) * (k.i === 0 ? 1 : k.skill)
    + (k.boostT > 0 ? 150 : 0) + (k.starT > 0 ? 60 : 0);
  const accel = throttle > 0 ? 320 : throttle < 0 ? -260 : 0;
  k.speed += accel * dt;
  k.speed -= k.speed * (throttle === 0 ? 0.9 : 0.35) * dt;      // drag / coast
  if (k.offroad && k.starT <= 0) k.speed -= k.speed * 1.4 * dt;  // grass drag
  k.speed = clamp(k.speed, -110, maxSpeed);
  const grip = driftKey && Math.abs(k.speed) > 120 ? 0.55 : 1;
  const turn = 2.55 * grip * clamp(Math.abs(k.speed) / 130, 0, 1) * Math.sign(k.speed || 1);
  k.angle += steer * turn * dt;
  k.drift = lerp(k.drift, driftKey && Math.abs(steer) > 0.2 && Math.abs(k.speed) > 120 ? steer * 0.5 : 0, dt * 8);
  if (k.drift && Math.abs(k.speed) > 150) k.speed = Math.min(maxSpeed + 40, k.speed + 26 * dt); // drift charge
  if (k.i === 0 && Math.abs(k.drift) > 0.3 && Math.abs(k.speed) > 160 && rng() < dt * 3) KartAudio.drift();
  const va = k.angle + k.drift * 0.55;
  k.vx = Math.cos(va) * k.speed; k.vy = Math.sin(va) * k.speed;
  if (k.spinT > 0) { k.spinT -= dt; k.angle += 9 * dt; k.speed *= (1 - 2.2 * dt); k.vx *= 0.4; k.vy *= 0.4; }
  k.x = clamp(k.x + k.vx * dt, 26, W - 26);
  k.y = clamp(k.y + k.vy * dt, 96, H - 22);
  k.boostT = Math.max(0, k.boostT - dt);
  k.shieldT = Math.max(0, k.shieldT - dt);
  k.starT = Math.max(0, k.starT - dt);
  if ((k.boostT > 0 || k.starT > 0) && rng() < 0.75)
    particles.push({ x: k.x - Math.cos(k.angle) * 18, y: k.y - Math.sin(k.angle) * 18, vx: -k.vx * 0.25, vy: -k.vy * 0.25, life: 0.4, color: k.starT > 0 ? '#ffe66d' : '#ff9f43', r: 3 + rng() * 4 });
  updateProgress(k);
}
function aiControl(k, dt) {
  const ahead = 0.028 + Math.abs(k.speed) / 9000;
  const frac = k.near / NS + ahead;
  const t = sampleAt(frac);
  k.wobble += dt * 0.7;
  const lane = k.lane + Math.sin(k.wobble) * 12;
  const tx = t.x + Math.cos(t.angle + Math.PI / 2) * lane;
  const ty = t.y + Math.sin(t.angle + Math.PI / 2) * lane;
  const want = Math.atan2(ty - k.y, tx - k.x);
  const diff = angDiff(want, k.angle);
  const steer = clamp(diff * 2.4, -1, 1);
  const throttle = Math.abs(diff) > 1.15 ? 0.25 : 1;
  if (k.item && rng() < dt * 0.35) useItem(k);
  return { throttle, steer, drift: Math.abs(diff) > 0.75 && Math.abs(k.speed) > 170 };
}
function playerControl() {
  let throttle = 0, steer = 0;
  if (keys.w || keys.arrowup) throttle += 1;
  if (keys.s || keys.arrowdown) throttle -= 1;
  if (keys.a || keys.arrowleft) steer -= 1;
  if (keys.d || keys.arrowright) steer += 1;
  if (mouse.down && throttle === 0 && steer === 0) { // hold mouse: drive toward pointer
    const p = player(), want = Math.atan2(mouse.y - p.y, mouse.x - p.x);
    steer = clamp(angDiff(want, p.angle) * 2.2, -1, 1);
    throttle = 1;
  }
  return { throttle, steer, drift: !!(keys.shift) };
}
function collideKarts() {
  for (let a = 0; a < karts.length; a++) for (let b = a + 1; b < karts.length; b++) {
    const A = karts[a], B = karts[b];
    const dx = B.x - A.x, dy = B.y - A.y, d2 = dx * dx + dy * dy;
    if (d2 > 34 * 34 || d2 === 0) continue;
    const d = Math.sqrt(d2), push = (34 - d) / 2, ux = dx / d, uy = dy / d;
    A.x -= ux * push; A.y -= uy * push; B.x += ux * push; B.y += uy * push;
    const rel = Math.abs(A.speed - B.speed);
    if (rel > 60) {
      for (const [victim, other] of [[A, B], [B, A]]) {
        if (other.starT > 0 && victim.shieldT <= 0 && victim.spinT <= 0) {
          victim.spinT = 1.1; burst(victim.x, victim.y, '#ffe66d', 14, 120);
          if (victim.i === 0) say('Spun out by a star!', 1.6);
        }
      }
      if (A.i === 0 || B.i === 0) KartAudio.bump();
      A.speed *= 0.82; B.speed *= 0.82;
    }
  }
}
function updateBoxes(dt) {
  for (const box of boxes) {
    if (!box.active) { box.respawn -= dt; if (box.respawn <= 0) box.active = true; continue; }
    for (const k of karts) {
      if (k.item || k.finished) continue;
      const dx = k.x - box.x, dy = k.y - box.y;
      if (dx * dx + dy * dy < 30 * 30) {
        box.active = false; box.respawn = 7;
        // trailing racers draw stronger items — keeps the pack honest
        const place = k.place || 4;
        k.item = place >= 6 && rng() < 0.5 ? ITEMS[2] : ITEMS[Math.floor(rng() * 2)];
        burst(box.x, box.y, '#ffd76d', 12, 90);
        if (k.i === 0) { KartAudio.pickup(); say(`${k.item.glyph} ${k.item.label} — SPACE to use`, 1.8); }
        break;
      }
    }
  }
}
function rankKarts() {
  const order = [...karts].sort((a, b) =>
    (b.finished - a.finished) || (a.finished ? a.finishTime - b.finishTime : b.progress - a.progress));
  order.forEach((k, idx) => { if (!k.finished) k.place = idx + 1; });
  return order;
}
function step(dt) {
  if (paused) return;
  if (messageT > 0) messageT -= dt;
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  particles = particles.filter((p) => p.life > 0);
  if (state === 'countdown') {
    countT -= dt;
    const c = Math.ceil(countT - 0.6);
    if (c !== lastCount && c >= 0) { lastCount = c; KartAudio.count(c === 0); }
    if (countT <= 0.6) { state = 'race'; raceTime = 0; lapStart = 0; say('GO!', 1); }
    return;
  }
  if (state !== 'race' && state !== 'done') return;
  if (state === 'race') raceTime += dt;
  for (const k of karts) {
    if (state === 'done' && k.i === 0) { driveKart(k, dt, 0, 0, false); continue; }
    const c = k.i === 0 ? playerControl() : aiControl(k, dt);
    driveKart(k, dt, k.finished ? 0.55 : c.throttle, c.steer, c.drift);
  }
  collideKarts();
  updateBoxes(dt);
  rankKarts();
  const p = player();
  KartAudio.engine(p.speed / 300, state === 'race');
}

/* ---- rendering ---- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align, weight) {
  ctx.font = `${weight || 700} ${size}px Georgia, 'Times New Roman', serif`;
  ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}
function drawGround(now) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#274d33'); g.addColorStop(0.55, '#1f4229'); g.addColorStop(1, '#17331f');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // mown stripes
  ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = '#ffffff';
  for (let x = -H; x < W; x += 96) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 48, H); ctx.lineTo(x + 48 + H * 0.4, 0); ctx.lineTo(x + H * 0.4, 0); ctx.fill(); }
  ctx.restore();
  // infield pond + festival plaza
  ctx.fillStyle = '#2b5d7d'; ctx.beginPath(); ctx.ellipse(640, 392, 118, 52, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.ellipse(606, 376, 62, 20, -0.2, 0, TAU); ctx.fill();
  text('LANTERN FESTIVAL', 640, 392, 17, 'rgba(246,234,210,.85)', 'center');
  text('· est. 1874 ·', 640, 414, 13, 'rgba(246,234,210,.6)', 'center', 400);
  for (const s of scenery) {
    if (s.kind === 'tree') {
      ctx.fillStyle = '#12301c'; ctx.beginPath(); ctx.arc(s.x, s.y + 3, 13 * s.s, 0, TAU); ctx.fill();
      ctx.fillStyle = s.hue < 0.3 ? '#2f6b3a' : '#265c31';
      ctx.beginPath(); ctx.arc(s.x, s.y, 12 * s.s, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,214,120,.8)';
      ctx.beginPath(); ctx.arc(s.x - 4 * s.s, s.y - 3 * s.s, 1.8, 0, TAU); ctx.arc(s.x + 5 * s.s, s.y + 2 * s.s, 1.8, 0, TAU); ctx.fill();
    } else if (s.kind === 'tent') {
      ctx.fillStyle = ['#a63d40', '#31597f', '#b07d2b'][Math.floor(s.hue * 3) % 3];
      ctx.beginPath(); ctx.moveTo(s.x - 16 * s.s, s.y + 10 * s.s); ctx.lineTo(s.x, s.y - 14 * s.s); ctx.lineTo(s.x + 16 * s.s, s.y + 10 * s.s); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,225,160,.9)'; ctx.fillRect(s.x - 3, s.y, 6, 9 * s.s);
    } else { // lantern / post: warm glowing orb
      const flicker = 0.82 + 0.18 * Math.sin(now / 300 + s.x * 0.7 + s.y);
      const glow = ctx.createRadialGradient(s.x, s.y, 1, s.x, s.y, 26 * s.s);
      glow.addColorStop(0, `rgba(255,196,86,${0.5 * flicker})`); glow.addColorStop(1, 'rgba(255,196,86,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(s.x, s.y, 26 * s.s, 0, TAU); ctx.fill();
      ctx.fillStyle = '#5a3a1e'; ctx.fillRect(s.x - 1.5, s.y, 3, 12 * s.s);
      ctx.fillStyle = s.hue < 0.5 ? '#ffb84d' : '#ff8a5c';
      ctx.beginPath(); ctx.ellipse(s.x, s.y - 4, 5.5 * s.s, 7 * s.s, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,244,200,.95)'; ctx.beginPath(); ctx.ellipse(s.x, s.y - 4, 2.4 * s.s, 3.4 * s.s, 0, 0, TAU); ctx.fill();
    }
  }
}
function trackPath() {
  ctx.beginPath();
  ctx.moveTo(SAMPLES[0][0], SAMPLES[0][1]);
  for (let i = 1; i < NS; i++) ctx.lineTo(SAMPLES[i][0], SAMPLES[i][1]);
  ctx.closePath();
}
function drawTrack(now) {
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  trackPath(); ctx.strokeStyle = '#e8e0cc'; ctx.lineWidth = ROAD_HALF * 2 + 14; ctx.stroke();   // kerb base
  trackPath(); ctx.strokeStyle = '#c33d2e'; ctx.lineWidth = ROAD_HALF * 2 + 14;
  ctx.setLineDash([26, 26]); ctx.lineDashOffset = 13; ctx.stroke(); ctx.setLineDash([]);        // red/white kerbs
  trackPath(); ctx.strokeStyle = '#3c414d'; ctx.lineWidth = ROAD_HALF * 2; ctx.stroke();        // asphalt
  trackPath(); ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = ROAD_HALF * 2 - 18; ctx.stroke();
  trackPath(); ctx.strokeStyle = 'rgba(246,234,210,.75)'; ctx.lineWidth = 4;
  ctx.setLineDash([30, 34]); ctx.lineDashOffset = -(now / 40) % 64; ctx.stroke(); ctx.setLineDash([]); // centre dashes
  // grid slots
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 3;
  for (let i = 0; i < 8; i++) {
    const g = gridSlot(i);
    ctx.save(); ctx.translate(g.x, g.y); ctx.rotate(g.angle);
    ctx.strokeRect(-20, -14, 40, 28); ctx.restore();
  }
  // chequered start/finish line — the line to beat everyone across
  const s = sampleAt(START_FRAC);
  ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  const sq = 13;
  for (let r = 0; r < 2; r++) for (let c = 0; c < 9; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#14161c' : '#f6f1e2';
    ctx.fillRect(-sq + r * sq, -ROAD_HALF + c * sq + 1, sq, sq);
  }
  ctx.restore();
  text('FINISH', s.x, s.y + ROAD_HALF + 24, 15, '#f6ead2', 'center');
  // direction chevrons
  ctx.fillStyle = 'rgba(255,207,63,.8)';
  for (const frac of [0.16, 0.42, 0.66, 0.92]) {
    const p = sampleAt(frac);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle);
    ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-8, -13); ctx.lineTo(-2, 0); ctx.lineTo(-8, 13); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
function drawBoxes(now) {
  for (const box of boxes) {
    if (!box.active) continue;
    const bob = Math.sin(now / 280 + box.phase) * 3;
    const glow = ctx.createRadialGradient(box.x, box.y + bob, 2, box.x, box.y + bob, 34);
    glow.addColorStop(0, 'rgba(255,215,109,.55)'); glow.addColorStop(1, 'rgba(255,215,109,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(box.x, box.y + bob, 34, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(box.x, box.y + bob); ctx.rotate(Math.sin(now / 500 + box.phase) * 0.16);
    rr(-15, -15, 30, 30, 7); ctx.fillStyle = '#f7b731'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff3cf'; ctx.stroke();
    rr(-15, -15, 30, 12, 7); ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fill();
    text('?', 0, 1, 24, '#6b3d00', 'center');
    ctx.restore();
  }
}
function drawKart(k, now) {
  ctx.save(); ctx.translate(k.x, k.y);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(2, 5, 21, 13, k.angle, 0, TAU); ctx.fill();
  ctx.rotate(k.angle + k.drift * 0.4);
  // wheels
  ctx.fillStyle = '#171a20';
  for (const [wx, wy] of [[12, -13], [12, 13], [-13, -13], [-13, 13]]) { rr(wx - 6, wy - 4, 12, 8, 3); ctx.fill(); }
  // body
  rr(-19, -12, 38, 24, 9); ctx.fillStyle = k.color; ctx.fill();
  ctx.lineWidth = 2.5; ctx.strokeStyle = k.dark; ctx.stroke();
  rr(4, -12, 15, 24, 8); ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fill();       // nose shine
  rr(-16, -9, 15, 18, 5); ctx.fillStyle = k.dark; ctx.fill();                        // seat
  // driver: helmet + visor
  ctx.fillStyle = '#f2c79b'; ctx.beginPath(); ctx.arc(-6, 0, 7.5, 0, TAU); ctx.fill();
  ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(-6, 0, 7.5, Math.PI * 0.55, Math.PI * 1.95); ctx.fill();
  ctx.fillStyle = '#20242e'; rr(-3, -5, 6, 10, 3); ctx.fill();
  // rear wing + number
  ctx.fillStyle = k.dark; rr(-21, -14, 6, 28, 2); ctx.fill();
  text(String(k.i + 1), 10, 0, 13, '#ffffff', 'center');
  ctx.restore();
  if (k.shieldT > 0) {
    ctx.strokeStyle = 'rgba(111,211,255,.9)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(k.x, k.y, 27 + Math.sin(now / 120) * 2, 0, TAU); ctx.stroke();
  }
  if (k.starT > 0) {
    ctx.strokeStyle = 'rgba(255,230,109,.95)'; ctx.lineWidth = 3; ctx.setLineDash([8, 7]);
    ctx.lineDashOffset = -now / 30;
    ctx.beginPath(); ctx.arc(k.x, k.y, 29, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
  }
  // name plate (player gets a bouncing marker)
  if (k.i === 0) {
    const bob = Math.sin(now / 220) * 3;
    ctx.fillStyle = '#ffcf3f';
    ctx.beginPath(); ctx.moveTo(k.x, k.y - 30 + bob); ctx.lineTo(k.x - 8, k.y - 44 + bob); ctx.lineTo(k.x + 8, k.y - 44 + bob); ctx.closePath(); ctx.fill();
    text('YOU', k.x, k.y - 54 + bob, 14, '#ffcf3f', 'center');
  } else {
    text(k.name, k.x, k.y - 26, 11, 'rgba(246,234,210,.85)', 'center');
  }
}
function fmtTime(t) {
  if (t == null) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
function drawHUD(now) {
  const p = player(), order = rankKarts();
  // top banner
  ctx.fillStyle = 'rgba(16,20,36,.92)'; ctx.fillRect(0, 0, W, 74);
  ctx.fillStyle = '#ffcf3f'; ctx.fillRect(0, 74, W, 3);
  text('🏮 LANTERN KART RACER', 22, 26, 24, '#f6ead2', 'left');
  text('three laps · eight karts · item boxes win races', 22, 54, 14, 'rgba(246,234,210,.65)', 'left', 400);
  // lap counter — big, unmissable
  rr(470, 8, 340, 58, 12); ctx.fillStyle = '#f6ead2'; ctx.fill();
  text(`LAP ${Math.min(p.lap, TOTAL_LAPS)} / ${TOTAL_LAPS}`, 640, 30, 32, '#8f2313', 'center');
  text(state === 'grid' ? 'on the grid — ready when you are'
    : state === 'done' ? 'race finished'
    : `time ${fmtTime(raceTime)}   best lap ${fmtTime(bestLap)}`, 640, 56, 14, '#5a4a33', 'center', 400);
  // position + item
  rr(842, 8, 196, 58, 12); ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fill();
  text(`POS ${p.place} / 8`, 940, 30, 28, '#ffcf3f', 'center');
  text(p.finished ? 'finished!' : order[0].i === 0 ? 'leading the pack' : `leader: ${order[0].name}`, 940, 56, 13, 'rgba(246,234,210,.75)', 'center', 400);
  rr(1054, 8, 204, 58, 12); ctx.fillStyle = p.item ? 'rgba(255,207,63,.22)' : 'rgba(255,255,255,.10)'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = p.item ? '#ffcf3f' : 'rgba(255,255,255,.25)'; ctx.stroke();
  text(p.item ? `${p.item.glyph} ${p.item.label}` : 'ITEM —', 1156, 30, 24, p.item ? '#ffcf3f' : 'rgba(246,234,210,.55)', 'center');
  text(p.item ? 'SPACE to use' : 'drive through a ? box', 1156, 56, 13, 'rgba(246,234,210,.75)', 'center', 400);
  // standings strip (left, under banner)
  rr(14, 88, 150, 8 * 21 + 14, 10); ctx.fillStyle = 'rgba(16,20,36,.78)'; ctx.fill();
  order.forEach((k, idx) => {
    const y = 88 + 18 + idx * 21;
    ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(34, y, 6, 0, TAU); ctx.fill();
    text(`${idx + 1}. ${k.name}${k.finished ? ' 🏁' : ''}`, 48, y, 14, k.i === 0 ? '#ffcf3f' : '#f6ead2', 'left', k.i === 0 ? 700 : 400);
  });
  // speed + controls (bottom)
  const kmh = Math.round(Math.abs(p.speed) * 0.62);
  rr(14, H - 52, 210, 40, 10); ctx.fillStyle = 'rgba(16,20,36,.78)'; ctx.fill();
  text(`${kmh} km/h`, 30, H - 32, 22, '#f6ead2', 'left');
  if (p.boostT > 0 || p.starT > 0) text('BOOST!', 150, H - 32, 16, '#ff9f43', 'left');
  if (p.offroad && state === 'race') text('grass is slow!', 30, H - 68, 14, '#a8d08d', 'left');
  rr(W - 486, H - 52, 472, 40, 10); ctx.fillStyle = 'rgba(16,20,36,.78)'; ctx.fill();
  text('W/↑ drive · A D steer · SPACE item · SHIFT drift · R restart · P pause · M mute', W - 250, H - 32, 14.5, 'rgba(246,234,210,.9)', 'center', 400);
  if (messageT > 0 && message) {
    ctx.save(); ctx.globalAlpha = clamp(messageT, 0, 1);
    text(message, W / 2, 112, 30, '#ffcf3f', 'center');
    ctx.restore();
  }
  if (paused) {
    ctx.fillStyle = 'rgba(10,12,24,.55)'; ctx.fillRect(0, 77, W, H - 77);
    text('PAUSED — P to resume', W / 2, H / 2, 44, '#f6ead2', 'center');
  }
}
function drawOverlays(now) {
  if (state === 'grid') {
    rr(330, 118, 620, 128, 16); ctx.fillStyle = 'rgba(16,20,36,.88)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffcf3f'; ctx.stroke();
    text('Eight karts on the grid. Three laps. First across the', 640, 146, 20, '#f6ead2', 'center', 400);
    text('chequered FINISH line (bottom straight) takes the lantern.', 640, 172, 20, '#f6ead2', 'center', 400);
    const pulse = 0.75 + 0.25 * Math.sin(now / 260);
    ctx.save(); ctx.globalAlpha = pulse;
    text('▶  PRESS ENTER OR CLICK TO START  ◀', 640, 214, 26, '#ffcf3f', 'center');
    ctx.restore();
  }
  if (state === 'countdown') {
    const c = Math.ceil(countT - 0.6);
    ctx.fillStyle = 'rgba(10,12,24,.35)'; ctx.fillRect(0, 77, W, H - 77);
    text(c > 0 ? String(c) : 'GO!', W / 2, H / 2 - 40, 130, c > 0 ? '#f6ead2' : '#7bc950', 'center');
    text('W / ↑ to launch — grab a ? box on lap one', W / 2, H / 2 + 52, 20, '#f6ead2', 'center', 400);
  }
  if (state === 'done' && finishInfo) {
    const f = finishInfo, order = rankKarts();
    rr(360, 128, 560, 420, 18); ctx.fillStyle = 'rgba(16,20,36,.94)'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#ffcf3f'; ctx.stroke();
    text(f.place === 1 ? '🏮 YOU WIN THE LANTERN! 🏮' : `FINISHED ${f.place}${['st', 'nd', 'rd'][f.place - 1] || 'th'} OF 8`, 640, 172, 34, '#ffcf3f', 'center');
    // grade seal
    ctx.beginPath(); ctx.arc(640, 258, 44, 0, TAU); ctx.fillStyle = '#c33d2e'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#f6ead2'; ctx.stroke();
    text(f.grade, 640, 260, 52, '#f6ead2', 'center');
    text(`race time ${fmtTime(f.time)} · best lap ${fmtTime(f.bestLap)}`, 640, 330, 19, '#f6ead2', 'center', 400);
    order.slice(0, 8).forEach((k, idx) => {
      const x = 470 + (idx % 2) * 250, y = 368 + Math.floor(idx / 2) * 30;
      ctx.fillStyle = k.color; ctx.beginPath(); ctx.arc(x - 62, y, 7, 0, TAU); ctx.fill();
      text(`${idx + 1}. ${k.name}`, x - 46, y, 17, k.i === 0 ? '#ffcf3f' : '#f6ead2', 'left', k.i === 0 ? 700 : 400);
    });
    text('ENTER / click / R — race again', 640, 514, 18, 'rgba(246,234,210,.8)', 'center', 400);
  }
}
function draw(now) {
  drawGround(now);
  drawTrack(now);
  drawBoxes(now);
  for (const p of particles) {
    ctx.save(); ctx.globalAlpha = clamp(p.life * 1.6, 0, 1);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
    ctx.restore();
  }
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const k of sorted) drawKart(k, now);
  drawHUD(now);
  drawOverlays(now);
}

/* ---- screenshot staging + self-test (deterministic, no network) ---- */
function placeKart(k, frac, lane, lap) {
  const s = sampleAt(frac);
  k.x = s.x + Math.cos(s.angle + Math.PI / 2) * lane;
  k.y = s.y + Math.sin(s.angle + Math.PI / 2) * lane;
  k.angle = s.angle; k.speed = 210; k.lap = lap || 1;
  k.near = nearestSample(k.x, k.y).index;
  k.nextGate = frac < 0.25 ? 0 : frac < 0.5 ? 1 : frac < 0.75 ? 2 : 3;
  k.progress = (k.lap - 1) + frac;
  k._lastFrac = frac; k._gateCooldown = 0;
}
function stageShot(name) {
  resetRace();
  if (name === 'grid') { state = 'grid'; }
  if (name === 'race') {
    state = 'race'; raceTime = 74.3; lapStart = 38.1; bestLap = 36.2;
    const spots = [[0.30, -20, 2], [0.345, 14, 2], [0.265, 22, 2], [0.24, -24, 2], [0.215, 10, 2], [0.52, -14, 1], [0.78, 18, 1], [0.06, -10, 2]];
    karts.forEach((k, i) => placeKart(k, spots[i][0], spots[i][1], spots[i][2]));
    player().item = ITEMS[0]; player().boostT = 1.2; player().speed = 330;
    karts[1].shieldT = 4;
    say('LAP 2 — TURBO ready, SPACE to fire', 99);
    rankKarts();
  }
  if (name === 'item') {
    state = 'race'; raceTime = 118.6; lapStart = 82.4; bestLap = 35.8;
    const spots = [[0.555, -6, 3], [0.60, -22, 3], [0.52, 24, 3], [0.49, -8, 3], [0.34, 14, 2], [0.85, -18, 2], [0.12, 20, 3], [0.44, -24, 2]];
    karts.forEach((k, i) => placeKart(k, spots[i][0], spots[i][1], spots[i][2]));
    player().item = ITEMS[2]; player().starT = 3.4; player().boostT = 1.8; player().speed = 350;
    say('FINAL LAP — STAR POWER!', 99);
    rankKarts();
  }
  if (name === 'finish') {
    state = 'race'; raceTime = 149.7; lapStart = 113.9; bestLap = 35.8;
    const spots = [[0.004, -8, 3], [0.975, 18, 3], [0.955, -20, 3], [0.93, 10, 3], [0.90, -26, 3], [0.62, 16, 2], [0.40, -14, 2], [0.18, 22, 2]];
    karts.forEach((k, i) => placeKart(k, spots[i][0], spots[i][1], spots[i][2]));
    karts[1].finished = false;
    finishInfo = { place: 1, grade: 'S', time: 149.7, bestLap: 35.8 };
    player().finished = true; player().finishTime = 149.7; player().place = 1;
    state = 'done';
    for (let i = 0; i < 6; i++) burst(240 + i * 150, 150 + (i % 3) * 60, ['#ffcf3f', '#ef7aa5', '#6fd3ff'][i % 3], 22, 170);
    rankKarts();
  }
}
function runSelfTest() {
  const results = [];
  const check = (name, ok) => results.push({ name, ok: !!ok });
  resetRace();
  check('track sampled', NS === CTRL.length * 36);
  check('eight karts on grid', karts.length === 8 && karts.every((k) => k.lap === 1));
  check('twelve item boxes', boxes.length === 12 && boxes.every((b) => b.active));
  check('grid behind finish line', player().progress < 0);
  // drive physics: throttle accelerates, grass drags
  const p = player(); p.speed = 0; p.offroad = false;
  for (let i = 0; i < 120; i++) driveKart(p, 1 / 60, 1, 0, false);
  check('throttle accelerates', p.speed > 150);
  const roadSpeed = p.speed; p.offroad = true;
  for (let i = 0; i < 120; i++) driveKart(p, 1 / 60, 1, 0, false);
  check('grass slows kart', p.speed < roadSpeed);
  // steering turns the kart
  const a0 = p.angle; p.offroad = false; p.speed = 200;
  for (let i = 0; i < 30; i++) driveKart(p, 1 / 60, 1, 1, false);
  check('steering turns', Math.abs(angDiff(p.angle, a0)) > 0.3);
  // sector gates in order, then lap increments at the line
  resetRace(); state = 'race'; raceTime = 10; lapStart = 0;
  const q = player();
  for (const frac of [0.25, 0.5, 0.75, 0.001]) {
    placeKart(q, frac, 0, q.lap);
    q.nextGate = frac === 0.25 ? 0 : frac === 0.5 ? 1 : frac === 0.75 ? 2 : 3;
    q._gateCooldown = 0; updateProgress(q);
  }
  check('gates advance lap to 2', q.lap === 2 && q.nextGate === 0);
  // item pickup + use
  resetRace(); state = 'race';
  const r = player(); const box = boxes[0];
  r.x = box.x; r.y = box.y; r.item = null; updateBoxes(0.016);
  check('item box pickup', !!r.item && !box.active);
  r.item = ITEMS[0]; useItem(r);
  check('turbo item boosts', r.boostT > 0 && r.item === null);
  // ranking by progress
  placeKart(karts[0], 0.4, 0, 2); placeKart(karts[1], 0.6, 0, 2);
  const order = rankKarts();
  check('ranking by progress', order[0].i === 1 && player().place >= 2);
  // finish on lap 3 crossing the line
  resetRace(); state = 'race'; raceTime = 150;
  const f = player(); placeKart(f, 0.001, 0, 3); f.nextGate = 3; f._gateCooldown = 0;
  updateProgress(f);
  check('finish settles race', state === 'done' && finishInfo && finishInfo.place >= 1);
  // AI control points roughly along track
  resetRace(); state = 'race';
  const ai = aiControl(karts[1], 0.016);
  check('AI drives forward', ai.throttle > 0 && Math.abs(ai.steer) <= 1);
  const passed = results.filter((x) => x.ok).length;
  window.__selftest = { passed, total: results.length, results };
  document.title = `selftest ${passed}/${results.length}`;
  console.log('SELFTEST', passed + '/' + results.length, results.filter((x) => !x.ok).map((x) => x.name).join(',') || 'all pass');
  stageShot('race');
}

/* ---- boot + main loop ---- */
resetRace();
if (SHOT) stageShot(SHOT);
if (params.get('selftest') === '1') runSelfTest();
window.__kart = { get state() { return state; }, karts: () => karts, player, step, startCountdown, useItem };
let last = performance.now(), acc = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!SHOT) { acc += dt; while (acc >= 1 / 60) { step(1 / 60); acc -= 1 / 60; } }
  else { // staged stills: keep particles/banners alive, karts frozen in pose
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt * 0.4; }
    particles = particles.filter((p) => p.life > 0);
  }
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
