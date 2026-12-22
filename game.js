/*
 * NEON HEAT — endless top-down arcade getaway.
 * Vanilla JS + HTML5 Canvas + Web Audio. No dependencies.
 */
'use strict';
(() => {

// =====================================================================
// Utilities
// =====================================================================
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const mod = (n, m) => ((n % m) + m) % m;
const rand = (a, b) => a + Math.random() * (b - a);
const hash2 = (i, j, s = 0) => {
  const h = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453;
  return h - Math.floor(h);
};
const angDiff = (a, b) => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* private mode */ } },
};
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

// =====================================================================
// DISTRICTS — modular city maps.
// To add a new map, append an object with the same shape. Grid sizes are
// in world units; palette colors drive every piece of city rendering.
// =====================================================================
const DISTRICTS = [
  {
    id: 'midtown',
    name: 'MIDTOWN',
    grid: {
      blockW: 360,      // building block width (x)
      blockH: 200,      // building block height (y)
      avenueW: 130,     // north–south avenues
      streetW: 100,     // east–west cross streets
      parkPeriod: 9,    // a park plaza every N blocks...
      parkSize: 3,      // ...spanning N x N blocks (one sits at the city center)
      padChance: 0.10,  // chance an intersection has a power-up pad
    },
    palette: {
      bg: '#04050b',
      road: '#0a0c17',
      lane: 'rgba(255,205,70,0.55)',
      laneSoft: 'rgba(130,140,255,0.20)',
      crosswalk: 'rgba(210,220,255,0.07)',
      sidewalk: '#0e1124',
      curb: '#3d4bff',
      building: '#07080f',
      wall: '#0c0e1d',
      neon: ['#ff2bd6', '#20e3ff', '#8a5bff', '#ff5d8f', '#3dffb0'],
      park: '#03100b',
      parkEdge: '#3dffb0',
      tree: '#1fd68a',
      fountain: '#20e3ff',
      pad: '#ffe14d',
    },
    traffic: { cabBody: '#f7c600', cabGlow: '#ffe36b', maxCabs: 14 },
  },
  {
    id: 'harbor',
    name: 'HARBOR',
    grid: { blockW: 300, blockH: 240, avenueW: 124, streetW: 108, parkPeriod: 7, parkSize: 2, padChance: 0.13 },
    palette: {
      bg: '#03070a',
      road: '#081016',
      lane: 'rgba(255,170,60,0.55)',
      laneSoft: 'rgba(60,220,200,0.18)',
      crosswalk: 'rgba(200,255,240,0.07)',
      sidewalk: '#0b1a1f',
      curb: '#13c8b0',
      building: '#060b0d',
      wall: '#0a1418',
      neon: ['#ffa53d', '#13e8c8', '#ff4f6e', '#5fb3ff', '#ffe14d'],
      park: '#041013',
      parkEdge: '#5fb3ff',
      tree: '#13e8c8',
      fountain: '#5fb3ff',
      pad: '#ff4fd8',
    },
    traffic: { cabBody: '#f2b400', cabGlow: '#ffd36b', maxCabs: 12 },
  },
];

// =====================================================================
// City map (infinite, deterministic grid)
// =====================================================================
class CityMap {
  constructor(d) {
    const g = d.grid;
    this.d = d;
    this.aw = g.avenueW; this.sw = g.streetW;
    this.bw = g.blockW; this.bh = g.blockH;
    this.PX = g.avenueW + g.blockW;
    this.PY = g.streetW + g.blockH;
    this.pp = g.parkPeriod; this.ps = g.parkSize;
    this.padChance = g.padChance;
    this.cache = new Map();
    // Start on the open avenue running along the west edge of the central plaza.
    const c = this.parkCenter(0, 0);
    const { i0 } = this.parkOrigin(0, 0);
    this.start = { x: i0 * this.PX + this.aw / 2 + this.aw / 4, y: c.y, a: -Math.PI / 2 };
  }
  cellI(x) { return Math.floor(x / this.PX); }
  cellJ(y) { return Math.floor(y / this.PY); }
  isPark(i, j) { return mod(i + 1, this.pp) < this.ps && mod(j + 1, this.pp) < this.ps; }
  blockRect(i, j) { return { x: i * this.PX + this.aw, y: j * this.PY + this.sw, w: this.bw, h: this.bh }; }
  parkOrigin(i, j) { return { i0: i - mod(i + 1, this.pp), j0: j - mod(j + 1, this.pp) }; }
  parkRect(i0, j0) {
    return {
      x: i0 * this.PX + this.aw, y: j0 * this.PY + this.sw,
      w: this.ps * this.PX - this.aw, h: this.ps * this.PY - this.sw,
    };
  }
  parkCenter(i, j) {
    const { i0, j0 } = this.parkOrigin(i, j);
    const r = this.parkRect(i0, j0);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: 46 };
  }
  inPark(x, y) { return this.isPark(this.cellI(x), this.cellJ(y)); }
  roadInfo(x, y) {
    const i = this.cellI(x), j = this.cellJ(y);
    const lx = x - i * this.PX, ly = y - j * this.PY;
    return {
      i, j, lx, ly,
      inV: lx < this.aw, inH: ly < this.sw,
      vx: i * this.PX + this.aw / 2, hy: j * this.PY + this.sw / 2,
      park: this.isPark(i, j),
    };
  }
  isPad(i, j) {
    if (this.isPark(i, j) || this.isPark(i - 1, j) || this.isPark(i, j - 1) || this.isPark(i - 1, j - 1)) return false;
    return hash2(i, j, 9) < this.padChance;
  }
  padPos(i, j) { return { x: i * this.PX + this.aw / 2, y: j * this.PY + this.sw / 2 }; }

  // Deterministic buildings inside a block (pure visuals; the block itself is solid).
  buildings(i, j) {
    const key = i + ',' + j;
    let b = this.cache.get(key);
    if (b) return b;
    if (this.cache.size > 3000) this.cache.clear();
    const r = this.blockRect(i, j);
    const inset = 12, gap = 6;
    const n = 1 + Math.floor(hash2(i, j, 1) * 3);
    const weights = [];
    let tot = 0;
    for (let k = 0; k < n; k++) { const w = 0.6 + hash2(i, j, 2 + k); weights.push(w); tot += w; }
    const innerW = r.w - inset * 2 - gap * (n - 1);
    let x = r.x + inset;
    b = [];
    const neon = this.d.palette.neon;
    for (let k = 0; k < n; k++) {
      const w = innerW * weights[k] / tot;
      const split = hash2(i, j, 20 + k) > 0.72 && w < innerW * 0.7;
      const rows = split ? 2 : 1;
      const hTot = r.h - inset * 2 - gap * (rows - 1);
      for (let q = 0; q < rows; q++) {
        const h = hTot / rows;
        const y = r.y + inset + q * (h + gap);
        const s = 30 + k * 7 + q * 3;
        b.push({
          x, y, w, h,
          color: neon[Math.floor(hash2(i, j, s) * neon.length)],
          height: 0.025 + hash2(i, j, s + 1) * 0.055,
          roof: Math.floor(hash2(i, j, s + 2) * 4),
        });
      }
      x += w + gap;
    }
    this.cache.set(key, b);
    return b;
  }

  // Circle vs. city solids. Returns deepest contact {nx, ny, depth} or null.
  collideCircle(x, y, r) {
    const ci = this.cellI(x), cj = this.cellJ(y);
    let best = null;
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        if (this.isPark(i, j)) continue;
        const b = this.blockRect(i, j);
        const px = clamp(x, b.x, b.x + b.w), py = clamp(y, b.y, b.y + b.h);
        const dx = x - px, dy = y - py;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        let nx, ny, depth;
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          nx = dx / d; ny = dy / d; depth = r - d;
        } else {
          const dl = x - b.x, dr = b.x + b.w - x, dt = y - b.y, db = b.y + b.h - y;
          const m = Math.min(dl, dr, dt, db);
          if (m === dl) { nx = -1; ny = 0; } else if (m === dr) { nx = 1; ny = 0; }
          else if (m === dt) { nx = 0; ny = -1; } else { nx = 0; ny = 1; }
          depth = m + r;
        }
        if (!best || depth > best.depth) best = { nx, ny, depth };
      }
    }
    if (this.isPark(ci, cj)) {
      const f = this.parkCenter(ci, cj);
      const dx = x - f.x, dy = y - f.y;
      const d = Math.hypot(dx, dy) || 0.001;
      if (d < f.r + r) {
        const depth = f.r + r - d;
        if (!best || depth > best.depth) best = { nx: dx / d, ny: dy / d, depth };
      }
    }
    return best;
  }
  solidAt(x, y) { return !!this.collideCircle(x, y, 1); }
}

// =====================================================================
// Tuning
// =====================================================================
const BASE_MAX = 252;   // ~30% slower cruising speed for city cornering
const NITRO_MAX = 440;
const ACCEL = 330;
const TURN = 4.7;        // rad/s at full steer: a clean 90° turn takes ~0.33s
const NITRO_TIME = 2.0;
const EMP_RADIUS = 400;
const EMP_STALL = 3.0;
const OIL_LIFE = 9;
const SKID_LIFE = 3.5;
const MAX_CHARGES = 3;
const MAX_ARMOR = 3;
const NEAR_MISS_GAP = 9;     // max space between bodies that counts as a near miss
const NEAR_MISS_SPEED = 150; // min closing speed (overtaking slow traffic doesn't count)
const NEAR_MISS_POINTS = { cab: 25, cop: 40 };
const ROADBLOCK_SWAY = 10;   // how far a roadblock slides toward its gap and back
const BLOCK_BOUNCE = 150;    // speed the player is thrown back at after hitting a roadblock nose-first
const BLOCK_BOUNCE_T = 0.35; // seconds of rolling back (engine off, full steering)
const ROADBLOCK_PERIOD = 3;  // seconds per sway cycle
const COMBO_WINDOW = 3.5;    // seconds to land the next scoring move and keep the combo alive
const COMBO_STEP = 0.5;      // each move in a chain adds ×0.5 ...
const COMBO_MAX = 3;         // ... up to ×3
const EMP_POINTS = 75;      // per moving cop stalled
const OIL_POINTS = 100;     // per cop spun out (a crash afterwards still pays the wreck bonus)
const REPAIR_FIRST = 15;    // seconds before the first armor repair can appear
const REPAIR_EVERY = [20, 30]; // runs 1.5x faster while down to the last armor bar // then a random gap in this range (only while armor is missing)
const CORNER_SPEED = 190;   // holding a turn eases off to this: ~40-unit turn radius
const ASSIST_ANGLE = 0.26;  // ~15°: with no input, the nose eases onto the nearest road axis
const COP_SEP = 90;         // cops steer apart inside this distance
const ROLE_CYCLE = ['chase', 'intercept', 'chase', 'flank', 'chase', 'intercept'];
const ORB_INTERVAL = [7, 6, 5, 4.5, 4]; // seconds between street orbs, per heat level

// Heat levels 1..5
const HEAT = [
  null,
  { at: 0,   maxCops: 3, copSpeed: 222, spawnEvery: 3.4, swat: 0,    roadblockEvery: 0 },
  { at: 20,  maxCops: 3, copSpeed: 228, spawnEvery: 3.2, swat: 0,    roadblockEvery: 20 },
  { at: 45,  maxCops: 5, copSpeed: 242, spawnEvery: 2.6, swat: 0.25, roadblockEvery: 15 },
  { at: 105, maxCops: 7, copSpeed: 256, spawnEvery: 2.0, swat: 0.35, roadblockEvery: 11 },
  { at: 160, maxCops: 9, copSpeed: 270, spawnEvery: 1.5, swat: 0.45, roadblockEvery: 8 },
];

const GADGETS = {
  nitro: { name: 'NITRO RAM', color: '#ff7a1a', glow: 'orange',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.6 1.8c.6 3.3 3.9 5.6 4.9 9 .9 3-.4 6.6-3.3 8a5.6 5.6 0 0 1-8-3.7c-.6-2.6.6-4.6 2.1-6.2.2 1.4.9 2.6 2 3.3-.5-3.7.6-7.3 2.3-10.4z"/></svg>' },
  oil: { name: 'OIL SLICK', color: '#b26bff', glow: 'purple',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.2C9.2 6.6 6 9.8 6 14.2a6 6 0 0 0 12 0C18 9.8 14.8 6.6 12 2.2z"/><ellipse cx="12" cy="21.6" rx="9" ry="1.6" opacity=".55"/></svg>' },
  emp: { name: 'EMP PULSE', color: '#20e3ff', glow: 'cyan',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="2.6" fill="currentColor"/><circle cx="12" cy="12" r="6.4"/><circle cx="12" cy="12" r="10.2" stroke-dasharray="3 2.4"/></svg>' },
};
const ORB_COLORS = { charge: '#7dffb0', nitro: '#ff7a1a', oil: '#b26bff', emp: '#20e3ff', repair: '#ff4d6d' };
const ORB_GLOW = { charge: 'green', nitro: 'orange', oil: 'purple', emp: 'cyan', repair: 'red' };
const ORB_LABEL = { charge: '+1 CHARGE', nitro: 'NITRO', oil: 'OIL SLICK', emp: 'EMP', repair: '+1 ARMOR' };
// Canvas icons drawn from the same 24x24 shapes as the HUD icons.
const ORB_ICON = {
  nitro: new Path2D('M12.6 1.8c.6 3.3 3.9 5.6 4.9 9 .9 3-.4 6.6-3.3 8a5.6 5.6 0 0 1-8-3.7c-.6-2.6.6-4.6 2.1-6.2.2 1.4.9 2.6 2 3.3-.5-3.7.6-7.3 2.3-10.4z'),
  oil: new Path2D('M12 2.2C9.2 6.6 6 9.8 6 14.2a6 6 0 0 0 12 0C18 9.8 14.8 6.6 12 2.2z'),
  repair: new Path2D('M12 21s-7.6-4.7-9.7-9.2C.8 8.5 3 4.8 6.7 4.8c2.1 0 3.6 1.2 5.3 3 1.7-1.8 3.2-3 5.3-3 3.7 0 5.9 3.7 4.4 7C19.6 16.3 12 21 12 21z'),
};
const STREET_ORB_MAX = 3;

const MUTE_ON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const MUTE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';

// =====================================================================
// Audio — fully procedural Web Audio
// =====================================================================
const Sound = {
  ctx: null, master: null, muted: store.get('neonheat.muted', '0') === '1', noise: null,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.75;
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(c.destination);

    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;

    // Engine: saw + sub through a lowpass.
    this.engOsc = c.createOscillator(); this.engOsc.type = 'sawtooth'; this.engOsc.frequency.value = 50;
    this.engSub = c.createOscillator(); this.engSub.type = 'square'; this.engSub.frequency.value = 25;
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 500;
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    const subG = c.createGain(); subG.gain.value = 0.5;
    this.engOsc.connect(this.engFilter); this.engSub.connect(subG); subG.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    this.engOsc.start(); this.engSub.start();

    // Siren hum: two detuned triangles.
    this.sirOsc = c.createOscillator(); this.sirOsc.type = 'triangle'; this.sirOsc.frequency.value = 700;
    this.sirOsc2 = c.createOscillator(); this.sirOsc2.type = 'triangle'; this.sirOsc2.frequency.value = 706;
    this.sirFilter = c.createBiquadFilter(); this.sirFilter.type = 'lowpass'; this.sirFilter.frequency.value = 2200;
    this.sirGain = c.createGain(); this.sirGain.gain.value = 0;
    this.sirOsc.connect(this.sirFilter); this.sirOsc2.connect(this.sirFilter);
    this.sirFilter.connect(this.sirGain); this.sirGain.connect(this.master);
    this.sirOsc.start(); this.sirOsc2.start();

    // Drift screech: looped band-passed noise.
    this.scr = c.createBufferSource(); this.scr.buffer = buf; this.scr.loop = true;
    this.scrFilter = c.createBiquadFilter(); this.scrFilter.type = 'bandpass'; this.scrFilter.frequency.value = 2000; this.scrFilter.Q.value = 7;
    this.scrGain = c.createGain(); this.scrGain.gain.value = 0;
    this.scr.connect(this.scrFilter); this.scrFilter.connect(this.scrGain); this.scrGain.connect(this.master);
    this.scr.start();

    // Music bus: its own gain under the master, so the mute button covers it too.
    this.musicGain = c.createGain(); this.musicGain.gain.value = 0;
    this.musicFilter = c.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 6000;
    this.musicGain.connect(this.musicFilter); this.musicFilter.connect(this.master);
  },

  // ---- Music: a looping synthwave groove in A minor (Am - F - C - G), 104 BPM.
  // Layers come in with the heat level: bass + pad, then kick, then hats/snare, then a lead arp.
  music: { on: false, step: 0, next: 0, timer: null, level: 1 },
  startMusic() {
    if (!this.ctx) return;
    const m = this.music;
    m.stopping = false;
    if (!m.on) {
      m.on = true; m.step = 0; m.next = this.ctx.currentTime + 0.1;
      m.timer = setInterval(() => this.scheduleMusic(), 50);
    }
    this.musicGain.gain.setTargetAtTime(0.8, this.ctx.currentTime, 0.4);
    this.musicFilter.frequency.setTargetAtTime(6000, this.ctx.currentTime, 0.3);
  },
  stopMusic(fade = 0.6) {
    const m = this.music;
    if (!this.ctx || !m.on) return;
    this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
    this.musicFilter.frequency.setTargetAtTime(500, this.ctx.currentTime, fade / 3);
    m.stopping = true;
    clearTimeout(m.stopT);
    m.stopT = setTimeout(() => { if (m.stopping) { clearInterval(m.timer); m.on = false; } }, fade * 1000 + 200);
  },
  scheduleMusic() {
    const c = this.ctx, m = this.music;
    if (!c || !m.on) return;
    const s16 = 60 / 104 / 4;
    if (m.next < c.currentTime - 0.2) m.next = c.currentTime + 0.05; // tab was asleep: skip ahead, don't burst
    while (m.next < c.currentTime + 0.25) { this.playStep(m.step, m.next); m.step = (m.step + 1) % 256; m.next += s16; }
  },
  playStep(step, t) {
    const L = this.music.level;
    const bar = Math.floor(step / 16) % 4, s = step % 16;
    const roots = [45, 41, 48, 43];               // A2 F2 C3 G2 (MIDI)
    const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
    const r = roots[bar];
    // Bass: driving eighths, octave jump on the off-beat (bright enough for phone/laptop speakers).
    if (s % 2 === 0) this.voice('sawtooth', hz(r + (s % 4 === 2 ? 12 : 0)), t, 0.17, 0.2, 1100);
    // Pad: one long chord per bar.
    if (s === 0) for (const n of chords[bar]) this.voice('sawtooth', hz(n), t, 2.2, 0.06, 2200, 0.2);
    // Lead hook: a short four-note figure on beats, every bar, from the start.
    const hook = [[69, 72, 76, 74], [69, 72, 77, 76], [67, 72, 76, 79], [67, 71, 74, 79]][bar];
    if (s % 4 === 0) this.voice('triangle', hz(hook[s / 4] + 12), t, 0.32, 0.09, 4000);
    if (L >= 2 && s % 4 === 0) this.kick(t);
    if (L >= 3) {
      if (s % 2 === 1) this.hat(t, s % 4 === 3 ? 0.05 : 0.025);
      if (s === 4 || s === 12) this.snare(t);
    }
    if (L >= 4 && s % 2 === 0) {
      const arp = [0, 7, 12, 15, 12, 7, 3, 7];
      const base = chords[bar][0] + 12;
      this.voice('square', hz(base + arp[(s / 2) % 8] - (arp[(s / 2) % 8] === 15 && bar % 2 ? 1 : 0)), t, 0.13, 0.06, 2600);
    }
  },
  voice(type, f, t, dur, vol, cutoff, attack = 0.005) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.value = f;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cutoff;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + dur + 0.05);
  },
  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
    g.gain.setValueAtTime(0.55, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g); g.connect(this.musicGain); o.start(t); o.stop(t + 0.3);
  },
  noiseHit(t, type, freq, dur, vol) {
    const c = this.ctx, n = c.createBufferSource(); n.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(f); f.connect(g); g.connect(this.musicGain);
    n.start(t, Math.random()); n.stop(t + dur + 0.02);
  },
  hat(t, vol) { this.noiseHit(t, 'highpass', 7500, 0.05, vol * 2); },
  snare(t) { this.noiseHit(t, 'bandpass', 1800, 0.18, 0.24); this.voice('triangle', 190, t, 0.1, 0.1, 2000); },
  setMuted(m) {
    this.muted = m;
    store.set('neonheat.muted', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.75, this.ctx.currentTime, 0.03);
  },
  update(o) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = 0.06;
    this.engOsc.frequency.setTargetAtTime(42 + o.speed * 0.2 + (o.nitro ? 45 : 0), t, k);
    this.engSub.frequency.setTargetAtTime(21 + o.speed * 0.1, t, k);
    this.engFilter.frequency.setTargetAtTime(300 + o.speed * 3 + (o.nitro ? 1200 : 0), t, k);
    this.engGain.gain.setTargetAtTime(o.active ? 0.05 + (o.nitro ? 0.04 : 0) : 0, t, 0.1);
    const rate = o.heat >= 4 ? 3.2 : 0.75;
    const wail = 720 + 260 * Math.sin(o.time * TAU * rate);
    this.sirOsc.frequency.setTargetAtTime(wail, t, 0.02);
    this.sirOsc2.frequency.setTargetAtTime(wail * 1.012, t, 0.02);
    this.sirGain.gain.setTargetAtTime(o.siren * 0.035, t, 0.15);
    this.scrGain.gain.setTargetAtTime(o.drift * 0.1, t, 0.04);
    this.scrFilter.frequency.setTargetAtTime(1700 + o.drift * 900, t, 0.05);
  },
  burst(dur, type, f0, f1, vol) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t, Math.random()); s.stop(t + dur + 0.05);
  },
  tone(type, f0, f1, dur, vol, delay = 0) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  },
  crash(big) {
    this.burst(big ? 1.0 : 0.5, 'lowpass', big ? 2600 : 3200, 90, big ? 0.9 : 0.55);
    this.tone('sine', big ? 120 : 170, 32, big ? 0.7 : 0.35, big ? 0.8 : 0.5);
    if (big) this.burst(0.25, 'highpass', 3000, 6000, 0.25);
  },
  scrape() { this.burst(0.14, 'bandpass', 3200, 1400, 0.16); },
  graze() { this.burst(0.2, 'bandpass', 2600, 700, 0.4); this.tone('square', 230, 80, 0.14, 0.12); },
  chime() {
    [880, 1175, 1568].forEach((f, i) => this.tone('sine', f, f, 0.28, 0.16, i * 0.07));
    this.tone('triangle', 2349, 2349, 0.4, 0.05, 0.21);
  },
  nitro() { this.burst(1.3, 'highpass', 250, 3400, 0.35); this.tone('sawtooth', 80, 260, 1.1, 0.1); },
  oil() { this.tone('sine', 320, 55, 0.4, 0.35); this.burst(0.35, 'lowpass', 900, 150, 0.3); },
  emp() {
    this.tone('sine', 1500, 50, 1.0, 0.4);
    this.tone('square', 70, 30, 0.7, 0.12);
    this.burst(0.8, 'bandpass', 5000, 200, 0.22);
  },
  heat() { this.tone('square', 440, 440, 0.12, 0.1); this.tone('square', 660, 660, 0.16, 0.1, 0.14); },
  denied() { this.tone('square', 160, 120, 0.12, 0.08); },
  whoosh() { this.burst(0.22, 'bandpass', 900, 3600, 0.22); this.tone('sine', 1320, 1760, 0.12, 0.05, 0.04); },
};

// =====================================================================
// Canvas & glow sprites
// =====================================================================
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1, SCALE = 1;
let vignette = null;

function makeGlow(r, g, b) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
  gr.addColorStop(0.25, `rgba(${r},${g},${b},0.45)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  return c;
}
const GLOW = {
  red: makeGlow(255, 30, 60), blue: makeGlow(40, 110, 255), white: makeGlow(255, 245, 225),
  orange: makeGlow(255, 130, 30), cyan: makeGlow(32, 227, 255), green: makeGlow(90, 255, 170),
  purple: makeGlow(178, 107, 255), yellow: makeGlow(255, 225, 77), pink: makeGlow(255, 43, 214),
};
function glow(name, x, y, rad, alpha) {
  ctx.globalAlpha = alpha;
  ctx.drawImage(GLOW[name], x - rad, y - rad, rad * 2, rad * 2);
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  SCALE = clamp(Math.sqrt(W * H) / 900, 0.55, 1.25);
  vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.6);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.7)');
}
window.addEventListener('resize', resize);
resize();

function rr(x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// =====================================================================
// State
// =====================================================================
let districtIdx = clamp(parseInt(store.get('neonheat.district', '0'), 10) || 0, 0, DISTRICTS.length - 1);
let D = DISTRICTS[districtIdx];
let PAL = D.palette;
let map = new CityMap(D);

const G = {
  state: 'start', paused: false, time: 0, clock: 0,
  score: 0, wrecked: 0, wreckScore: 0, driftBonus: 0, driftChain: 0, driftIdle: 0,
  heat: 1, gadget: 'nitro', charges: 2, powerCD: 0, nitroT: 0,
  copSpawnT: 1.5, roadblockT: 6, cabSpawnT: 0, streetOrbT: 1, copCount: 0, repairT: REPAIR_FIRST, combo: 0, comboT: 0,
  shake: 0, overT: 0, overShown: false, reason: '',
  best: parseInt(store.get('neonheat.best', '0'), 10) || 0,
};
const cam = { x: map.start.x, y: map.start.y };
let player = null;
let cops = [], cabs = [], orbs = [], puddles = [], emps = [], skids = [], particles = [], popups = [];
let pads = new Map();

function makePlayer() {
  const s = map.start;
  return {
    x: s.x, y: s.y, a: s.a, vx: Math.cos(s.a) * 150, vy: Math.sin(s.a) * 150,
    r: 11, len: 32, wid: 17, steer: 0, steerHold: 0, slip: 0, drifting: false,
    armor: 3, invuln: 0, alive: true, wheels: null,
  };
}

function makeCop(x, y, a, type) {
  const swat = type === 'swat', block = type === 'block';
  const h = HEAT[G.heat];
  return {
    kind: 'cop', type, x, y, a, vx: 0, vy: 0,
    r: swat ? 17 : block ? 14 : 12, len: swat ? 44 : 32, wid: swat ? 22 : 17,
    mass: block ? 1e9 : swat ? 2.4 : 1,
    maxSpeed: h.copSpeed * (swat ? 0.9 : 1) * rand(0.95, 1.05),
    static: block, stall: 0, spin: 0, spinDir: 1, oilImmune: 0,
    wrecked: false, wreckT: 0, light: Math.random() * 2,
    stuckT: 0, reverseT: 0, navKey: '', navDir: null, hitCD: 0, age: 0,
    role: 'chase', side: Math.random() < 0.5 ? -1 : 1, tDist: Infinity,
  };
}

function makeCab(x, y, a) {
  const sp = rand(120, 190);
  return {
    kind: 'cab', x, y, a, speed: sp, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
    r: 11, len: 30, wid: 16, mass: 1.2, knocked: false, knockT: 0, spinV: 0,
  };
}

function resetRun() {
  player = makePlayer();
  cops = []; cabs = []; orbs = []; puddles = []; emps = []; skids = []; particles = []; popups = [];
  pads = new Map();
  Object.assign(G, {
    time: 0, clock: 0, score: 0, wrecked: 0, wreckScore: 0, driftBonus: 0, driftChain: 0, driftIdle: 0,
    heat: 1, gadget: 'nitro', charges: 2, powerCD: 0, nitroT: 0,
    copSpawnT: 1.5, roadblockT: 6, cabSpawnT: 0, streetOrbT: 1, copCount: 0, repairT: REPAIR_FIRST, combo: 0, comboT: 0, shake: 0, overT: 0, overShown: false, reason: '',
  });
  cam.x = player.x; cam.y = player.y;
  for (let k = 0; k < 8; k++) spawnCab(player.x, player.y, true);
}

// =====================================================================
// Input
// =====================================================================
const keys = { left: false, right: false };
const touchSides = new Map(); // pointerId -> -1 | 1
const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

window.addEventListener('keydown', (e) => {
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') { keys.left = true; e.preventDefault(); }
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.right = true; e.preventDefault(); }
  else if (k === ' ' || k === 'Spacebar') {
    e.preventDefault();
    if (G.state === 'play' && !e.repeat) usePower();
  } else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 'Enter' || k === 'r' || k === 'R') {
    if (G.state === 'start' && k === 'Enter') startGame();
    else if (G.state === 'over' && G.overShown) startGame();
  }
});
window.addEventListener('keyup', (e) => {
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
});
window.addEventListener('blur', () => { keys.left = keys.right = false; touchSides.clear(); });

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  touchSides.set(e.pointerId, e.clientX < W / 2 ? -1 : 1);
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  e.preventDefault();
});
canvas.addEventListener('pointermove', (e) => {
  if (touchSides.has(e.pointerId)) touchSides.set(e.pointerId, e.clientX < W / 2 ? -1 : 1);
});
const endPointer = (e) => touchSides.delete(e.pointerId);
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function steerInput() {
  let l = keys.left, r = keys.right;
  for (const s of touchSides.values()) { if (s < 0) l = true; else r = true; }
  return (r ? 1 : 0) - (l ? 1 : 0);
}

// =====================================================================
// UI wiring
// =====================================================================
const $ = (id) => document.getElementById(id);
const ui = {
  hud: $('hud'), score: $('score'), drift: $('drift'), combo: $('combo'), stars: $('stars'), armor: $('armor'),
  gadget: $('gadget'), mute: $('muteBtn'), power: $('powerBtn'), banner: $('banner'), flash: $('flash'),
  start: $('startScreen'), over: $('overScreen'), play: $('playBtn'), restart: $('restartBtn'),
  district: $('districtBtn'), districtName: $('districtName'), bestStart: $('bestStart'),
  finalScore: $('finalScore'), finalWrecked: $('finalWrecked'), finalBest: $('finalBest'),
  newBest: $('newBest'), reason: $('overReason'), hint: $('controlHint'), restartHint: $('restartHint'),
};
const hudCache = {};

if (isTouch) {
  ui.hint.textContent = 'Press and hold the left or right side of the screen to steer · tap the big button for your power-up';
  ui.restartHint.textContent = 'Tap RESTART to go again';
}
ui.bestStart.textContent = fmt(G.best);
ui.districtName.textContent = D.name;

function renderMute() {
  ui.mute.innerHTML = Sound.muted ? MUTE_OFF_SVG : MUTE_ON_SVG;
  ui.mute.classList.toggle('muted', Sound.muted);
  ui.mute.setAttribute('aria-label', Sound.muted ? 'Unmute sound' : 'Mute sound');
}
function toggleMute() { Sound.setMuted(!Sound.muted); renderMute(); }
renderMute();
ui.mute.addEventListener('click', (e) => { e.stopPropagation(); Sound.init(); toggleMute(); ui.mute.blur(); });

ui.play.addEventListener('click', () => startGame());
ui.restart.addEventListener('click', () => startGame());
ui.district.addEventListener('click', () => {
  districtIdx = (districtIdx + 1) % DISTRICTS.length;
  store.set('neonheat.district', districtIdx);
  setDistrict(districtIdx);
});
ui.power.addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation();
  ui.power.classList.add('pressed');
  if (G.state === 'play') usePower();
});
const unpress = () => ui.power.classList.remove('pressed');
ui.power.addEventListener('pointerup', unpress);
ui.power.addEventListener('pointercancel', unpress);
ui.power.addEventListener('pointerleave', unpress);

function setDistrict(idx) {
  D = DISTRICTS[idx]; PAL = D.palette; map = new CityMap(D);
  ui.districtName.textContent = D.name;
  cabs = []; cam.x = map.start.x; cam.y = map.start.y;
}

function startGame() {
  Sound.init();
  resetRun();
  Sound.music.level = 1;
  Sound.startMusic();
  G.state = 'play';
  ui.start.classList.add('hidden');
  ui.over.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.power.classList.toggle('hidden', !isTouch);
  for (const k in hudCache) delete hudCache[k];
  ui.play.blur(); ui.restart.blur();
  showBanner(D.name + ' · RUN!');
}

function showBanner(text) {
  ui.banner.textContent = text;
  ui.banner.classList.remove('show');
  void ui.banner.offsetWidth;
  ui.banner.classList.add('show');
}
function flash(kind) {
  ui.flash.className = 'flash';
  void ui.flash.offsetWidth;
  ui.flash.classList.add(kind);
}

function updateHud() {
  const score = Math.floor(G.score);
  if (hudCache.score !== score) { hudCache.score = score; ui.score.textContent = fmt(score); }

  if (hudCache.heat !== G.heat) {
    const up = hudCache.heat !== undefined && G.heat > hudCache.heat;
    hudCache.heat = G.heat;
    let s = '';
    for (let i = 1; i <= 5; i++) s += `<span class="star${i <= G.heat ? ' on' : ''}">★</span>`;
    ui.stars.innerHTML = s;
    if (up) { ui.stars.classList.remove('heatup'); void ui.stars.offsetWidth; ui.stars.classList.add('heatup'); }
  }

  if (hudCache.armor !== player.armor) {
    hudCache.armor = player.armor;
    [...ui.armor.children].forEach((el, i) => el.classList.toggle('off', i >= player.armor));
    ui.armor.classList.toggle('low', player.armor === 1);
  }

  const gk = G.gadget + ':' + G.charges;
  if (hudCache.gadget !== gk) {
    hudCache.gadget = gk;
    const g = GADGETS[G.gadget];
    ui.gadget.style.setProperty('--gc', g.color);
    ui.gadget.querySelector('.gadget-icon').innerHTML = g.svg;
    ui.gadget.querySelector('.gadget-name').textContent = g.name;
    let p = '';
    for (let i = 0; i < MAX_CHARGES; i++) p += `<i class="${i < G.charges ? '' : 'off'}"></i>`;
    ui.gadget.querySelector('.gadget-pips').innerHTML = p;
    ui.gadget.classList.toggle('empty', G.charges === 0);
    ui.power.style.setProperty('--gc', g.color);
    ui.power.querySelector('.power-icon').innerHTML = g.svg;
    ui.power.querySelector('.power-count').textContent = '×' + G.charges;
    ui.power.classList.toggle('empty', G.charges === 0);
  }

  const mult = G.combo >= 2 ? Math.min(COMBO_MAX, 1 + COMBO_STEP * (G.combo - 1)) : 0;
  if (hudCache.combo !== mult) {
    const up = mult > (hudCache.combo || 0);
    hudCache.combo = mult;
    ui.combo.querySelector('.combo-text').textContent = mult ? 'COMBO ×' + mult : '';
    ui.combo.classList.toggle('on', !!mult);
    if (up && mult) { ui.combo.classList.remove('pop'); void ui.combo.offsetWidth; ui.combo.classList.add('pop'); }
  }
  if (mult) ui.combo.style.setProperty('--left', (G.comboT / COMBO_WINDOW).toFixed(3));

  const chain = Math.floor(G.driftChain);
  if (chain > 0 && hudCache.drift !== chain) {
    hudCache.drift = chain;
    ui.drift.classList.remove('pop');
    ui.drift.textContent = 'DRIFT ' + fmt(chain);
  }
}
function bankDriftHud(pts) {
  hudCache.drift = -1;
  ui.drift.textContent = '+' + fmt(pts) + ' DRIFT';
  ui.drift.classList.remove('pop'); void ui.drift.offsetWidth; ui.drift.classList.add('pop');
  clearTimeout(bankDriftHud.t);
  bankDriftHud.t = setTimeout(() => { if (G.driftChain <= 0) ui.drift.textContent = ''; }, 1300);
}

// =====================================================================
// Effects
// =====================================================================
function addParticle(p) { if (particles.length < 700) particles.push(p); }
function sparks(x, y, n, color = '#ffd27a', speed = 260) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), s = rand(0.3, 1) * speed;
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.25, 0.6), max: 0.6, size: rand(1.2, 2.6), color, glow: true, drag: 3 });
  }
}
function explosion(x, y, big = true) {
  const n = big ? 46 : 20;
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), s = rand(40, big ? 380 : 220);
    const c = Math.random() < 0.5 ? '#ffb347' : Math.random() < 0.5 ? '#ff4d2e' : '#fff1a8';
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.4, 1.1), max: 1.1, size: rand(2, 5), color: c, glow: true, drag: 2.5 });
  }
  for (let i = 0; i < (big ? 14 : 6); i++) {
    const a = rand(0, TAU), s = rand(20, 90);
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(1, 2), max: 2, size: rand(8, 16), color: 'rgba(40,40,55,0.55)', glow: false, drag: 1.2, grow: 14 });
  }
  addParticle({ x, y, vx: 0, vy: 0, life: 0.45, max: 0.45, size: 6, color: '#ffcf70', glow: true, ring: true, drag: 0, grow: 260 });
}
// Score popups float above the player (so you see the result even when it happened off-screen),
// stacking upward when several land at once.
function popup(x, y, text, color = '#fff') {
  popups.push({ dy: -30, text, color, life: 1.3, max: 1.3 });
  // Newest sits lowest; push each older one up so every line keeps at least 18 units of space.
  let ceil = Infinity;
  for (let i = popups.length - 1; i >= 0; i--) {
    const q = popups[i];
    if (q.dy > ceil - 18) q.dy = ceil - 18;
    ceil = q.dy;
  }
}
// Score a move. Moves landed within COMBO_WINDOW of each other chain into a multiplier
// (×1, ×1.5, ×2, ×2.5, ×3). Survival time is never multiplied.
function award(pts, label, color, bucket) {
  let mult = 1;
  if (G.state === 'play') {
    G.combo = G.comboT > 0 ? G.combo + 1 : 1;
    G.comboT = COMBO_WINDOW;
    mult = Math.min(COMBO_MAX, 1 + COMBO_STEP * (G.combo - 1));
  }
  const total = Math.round(pts * mult);
  if (bucket === 'bonus') G.driftBonus += total; else G.wreckScore += total;
  popup(0, 0, label + ' +' + total + (mult > 1 ? '  ×' + mult : ''), color);
  return total;
}
function shake(v) { G.shake = Math.max(G.shake, v); }
function vibrate(ms) {
  // Touch devices only, and only once the page has had a real tap (Chrome logs an error otherwise).
  const ua = navigator.userActivation;
  if (!isTouch || !navigator.vibrate || (ua && !ua.hasBeenActive)) return;
  try { navigator.vibrate(ms); } catch (e) { /* ignore */ }
}

// =====================================================================
// Gameplay actions
// =====================================================================
function damage(reason) {
  const p = player;
  if (!p.alive || p.invuln > 0 || G.nitroT > 0) return;
  p.armor -= 1;
  p.invuln = 1.3;
  G.driftChain = 0;
  shake(10); flash('hit'); vibrate(60);
  Sound.graze();
  sparks(p.x, p.y, 18);
  if (p.armor <= 0) gameOver(reason || 'ARMOR DESTROYED');
}

function gameOver(reason) {
  const p = player;
  if (!p.alive) return;
  p.alive = false;
  p.armor = Math.max(0, p.armor);
  G.reason = reason;
  G.state = 'over';
  G.overT = 1.1;
  G.nitroT = 0;
  bankDrift();
  explosion(p.x, p.y, true);
  shake(24); flash('hit'); vibrate([80, 40, 120]);
  Sound.crash(true);
  G.score = Math.floor(G.time * 10) + G.wreckScore + G.driftBonus;
  Sound.stopMusic(1.2);
  updateHud();
}

function showGameOver() {
  G.overShown = true;
  const score = Math.floor(G.score);
  const isBest = score > G.best;
  if (isBest) { G.best = score; store.set('neonheat.best', score); }
  ui.finalScore.textContent = fmt(score);
  ui.finalWrecked.textContent = fmt(G.wrecked);
  ui.finalBest.textContent = fmt(G.best);
  ui.bestStart.textContent = fmt(G.best);
  ui.newBest.classList.toggle('hidden', !isBest);
  ui.reason.textContent = G.reason;
  ui.over.classList.remove('hidden');
  ui.power.classList.add('hidden');
  if (!isTouch) ui.restart.focus({ preventScroll: true });
}

function usePower() {
  if (!player.alive || G.powerCD > 0) return;
  if (G.charges <= 0) { Sound.denied(); return; }
  G.charges -= 1;
  G.powerCD = 0.35;
  const p = player;
  const fx = Math.cos(p.a), fy = Math.sin(p.a);
  if (G.gadget === 'nitro') {
    G.nitroT = NITRO_TIME;
    Sound.nitro(); flash('nitro'); shake(5);
    const sp = Math.hypot(p.vx, p.vy);
    if (sp < BASE_MAX) { p.vx += fx * 160; p.vy += fy * 160; }
  } else if (G.gadget === 'oil') {
    puddles.push({ x: p.x - fx * 30, y: p.y - fy * 30, r: 46, life: OIL_LIFE, seed: Math.random() * 10, scored: new Set() });
    Sound.oil();
  } else if (G.gadget === 'emp') {
    emps.push({ x: p.x, y: p.y, t: 0 });
    Sound.emp(); shake(8);
    let n = 0;
    for (const c of cops) {
      if (c.wrecked || Math.hypot(c.x - p.x, c.y - p.y) > EMP_RADIUS) continue;
      c.stall = EMP_STALL;
      sparks(c.x, c.y, 8, '#9ff4ff', 160);
      if (!c.static) n++; // parked roadblock cars stall but don't score
    }
    if (n) award(n * EMP_POINTS, n + ' STALLED', '#20e3ff'); // one blast = one combo step
  }
}

function applyOrb(type) {
  Sound.chime();
  if (type === 'repair') {
    // Applies instantly; never exceeds MAX_ARMOR (a full tank pays a small bonus instead).
    if (player.armor < MAX_ARMOR) {
      player.armor = Math.min(MAX_ARMOR, player.armor + 1);
      popup(player.x, player.y - 26, '+1 ARMOR', ORB_COLORS.repair);
    } else {
      G.wreckScore += 100;
      popup(player.x, player.y - 26, 'ARMOR FULL +100', ORB_COLORS.repair);
    }
    return;
  }
  if (type === 'charge') {
    G.charges = Math.min(MAX_CHARGES, G.charges + 1);
    popup(player.x, player.y - 26, '+1 CHARGE', ORB_COLORS.charge);
  } else if (type === G.gadget) {
    G.charges = Math.min(MAX_CHARGES, G.charges + 1);
    popup(player.x, player.y - 26, '+1 ' + GADGETS[type].name, ORB_COLORS[type]);
  } else {
    G.gadget = type;
    G.charges = Math.max(G.charges, 1);
    popup(player.x, player.y - 26, GADGETS[type].name, ORB_COLORS[type]);
  }
}
// Gadget orbs come from a shuffled bag so all three power-ups show up regularly.
let gadgetBag = [];
function randomOrbType() {
  if (Math.random() < 0.35) return 'charge';
  if (!gadgetBag.length) {
    gadgetBag = ['nitro', 'oil', 'emp'];
    for (let i = gadgetBag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [gadgetBag[i], gadgetBag[j]] = [gadgetBag[j], gadgetBag[i]]; }
  }
  return gadgetBag.pop();
}

// Drop a glowing pickup orb on a street intersection near (mostly ahead of) the player.
function placeStreetOrb(i, j, type) {
  const p = player;
  if (map.isPad(i, j)) return false;
  const pos = map.padPos(i, j);
  if (Math.hypot(pos.x - p.x, pos.y - p.y) < 250) return false;
  if (orbs.some((o) => Math.hypot(o.x - pos.x, o.y - pos.y) < 60)) return false;
  type = type || randomOrbType();
  orbs.push({ x: pos.x, y: pos.y, type, life: 30, t: 0, street: true, repair: type === 'repair' });
  sparks(pos.x, pos.y, 10, '#ffffff', 120);
  return true;
}

function spawnStreetOrb(type) {
  const p = player;
  const heading = Math.atan2(p.vy, p.vx);
  // Prefer an intersection 2-3 blocks ahead on the road the player is driving.
  const sp = Math.hypot(p.vx, p.vy);
  if (sp > 60) {
    const hx = p.vx / sp, hy = p.vy / sp;
    if (Math.abs(hx) > 0.85 || Math.abs(hy) > 0.85) {
      const horiz = Math.abs(hx) > Math.abs(hy);
      const ahead = (horiz ? 1 : 2) + Math.floor(Math.random() * 2); // avenue blocks are longer
      let i, j;
      if (horiz) {
        j = Math.round((p.y - map.sw / 2) / map.PY);
        const fi = (p.x - map.aw / 2) / map.PX;
        i = hx > 0 ? Math.floor(fi) + ahead : Math.ceil(fi) - ahead;
      } else {
        i = Math.round((p.x - map.aw / 2) / map.PX);
        const fj = (p.y - map.sw / 2) / map.PY;
        j = hy > 0 ? Math.floor(fj) + ahead : Math.ceil(fj) - ahead;
      }
      // Half the time, put it one block over on a parallel road so collecting it takes a couple of turns.
      if (type !== 'repair' && Math.random() < 0.5) {
        const side = Math.random() < 0.5 ? -1 : 1;
        if (placeStreetOrb(horiz ? i : i + side, horiz ? j + side : j, type)) return true;
      }
      if (placeStreetOrb(i, j, type)) return true;
    }
  }
  for (let t = 0; t < 14; t++) {
    const ang = Math.random() < 0.7 ? heading + rand(-1.1, 1.1) : rand(0, TAU);
    const d = rand(320, 760);
    const px = p.x + Math.cos(ang) * d, py = p.y + Math.sin(ang) * d;
    const i = Math.round((px - map.aw / 2) / map.PX), j = Math.round((py - map.sw / 2) / map.PY);
    if (placeStreetOrb(i, j, type)) return true;
  }
  return false;
}

function wreckCop(c, why) {
  if (c.wrecked) return;
  c.wrecked = true;
  c.wreckT = 6;
  c.stall = 0; c.spin = 0;
  G.wrecked += 1;
  const pts = c.type === 'swat' ? 500 : c.type === 'block' ? 150 : 250;
  G.clock += 3; // wrecking cops raises the heat a little faster
  explosion(c.x, c.y, true);
  award(pts, why || 'WRECK', '#ffcf70');
  shake(onScreen(c.x, c.y, 0) ? 12 : 4);
  Sound.crash(true);
  const chance = c.type === 'swat' ? 1 : c.type === 'block' ? 0.4 : 0.75;
  if (Math.random() < chance) orbs.push({ x: c.x, y: c.y, type: randomOrbType(), life: 14, t: 0 });
}

function bankDrift() {
  const pts = Math.floor(G.driftChain);
  G.driftChain = 0; G.driftIdle = 0;
  if (pts >= 15) { G.driftBonus += pts; bankDriftHud(pts); }
  else if (!ui.drift.classList.contains('pop')) ui.drift.textContent = '';
}

function onScreen(x, y, m) {
  return Math.abs(x - cam.x) < W / 2 / SCALE + m && Math.abs(y - cam.y) < H / 2 / SCALE + m;
}

// =====================================================================
// Spawning
// =====================================================================
function spawnCop(type) {
  const heading = Math.atan2(player.vy, player.vx);
  for (let t = 0; t < 20; t++) {
    // Some cops arrive ahead of or beside the player instead of behind (most of them from heat 3).
    const biased = t < 12 && Math.random() < (G.heat >= 3 ? 0.65 : 0.4);
    const ang = biased ? heading + rand(-1.2, 1.2) : rand(0, TAU), d = rand(620, 1000);
    const px = player.x + Math.cos(ang) * d, py = player.y + Math.sin(ang) * d;
    const i = map.cellI(px), j = map.cellJ(py);
    const x = i * map.PX + map.aw / 2, y = j * map.PY + map.sw / 2;
    if (onScreen(x, y, 60)) continue;
    const a = Math.atan2(player.y - y, player.x - x);
    const c = makeCop(x, y, a, type);
    c.role = ROLE_CYCLE[G.copCount++ % ROLE_CYCLE.length];
    c.vx = Math.cos(a) * 120; c.vy = Math.sin(a) * 120;
    cops.push(c);
    return true;
  }
  return false;
}

function spawnRoadblock() {
  const p = player;
  if (Math.hypot(p.vx, p.vy) < 120) return false;
  const r = map.roadInfo(p.x, p.y);
  let vertical;
  if (r.inV && !r.inH) vertical = true;
  else if (r.inH && !r.inV) vertical = false;
  else return false;
  if (r.park) return false;
  for (let ahead = 2; ahead <= 4; ahead++) {
    let cx, cy, i = r.i, j = r.j;
    if (vertical) {
      const dir = Math.sign(p.vy) || 1;
      j = r.j + dir * ahead;
      cx = r.vx; cy = j * map.PY + map.sw + map.bh / 2;
      if (map.isPark(i, j) || map.isPark(i - 1, j)) return false;
    } else {
      const dir = Math.sign(p.vx) || 1;
      i = r.i + dir * Math.max(1, ahead - 1);
      cy = r.hy; cx = i * map.PX + map.aw + map.bw / 2;
      if (map.isPark(i, j) || map.isPark(i, j - 1)) return false;
    }
    if (onScreen(cx, cy, 40)) continue;
    const roadW = vertical ? map.aw : map.sw;
    const half = roadW / 2;
    const side = Math.random() < 0.5 ? -1 : 1;
    const n = Math.max(2, Math.round((roadW * 0.6) / 29));
    const phase = rand(0, TAU);
    for (let k = 0; k < n; k++) {
      const off = side * (half - 15 - k * 29);
      const x = vertical ? cx + off : cx;
      const y = vertical ? cy : cy + off;
      const c = makeCop(x, y, vertical ? (k % 2 ? 0 : Math.PI) : (k % 2 ? Math.PI / 2 : -Math.PI / 2), 'block');
      // The whole line slides into its gap and back, so the gap moves (but never closes).
      c.sway = { bx: x, by: y, ax: vertical ? -side : 0, ay: vertical ? 0 : -side, t: phase };
      cops.push(c);
    }
    return true;
  }
  return false;
}

function spawnCab(fx, fy, anywhere) {
  for (let t = 0; t < 12; t++) {
    const ang = rand(0, TAU), d = anywhere ? rand(150, 1000) : rand(650, 1100);
    const px = fx + Math.cos(ang) * d, py = fy + Math.sin(ang) * d;
    const i = map.cellI(px), j = map.cellJ(py);
    if (map.isPark(i, j)) continue;
    let x, y, a;
    if (Math.random() < 0.5) {
      const north = Math.random() < 0.5;
      x = i * map.PX + map.aw / 2 + (north ? 1 : -1) * map.aw / 4;
      y = j * map.PY + map.sw + rand(0.1, 0.9) * map.bh;
      a = north ? -Math.PI / 2 : Math.PI / 2;
    } else {
      const east = Math.random() < 0.5;
      y = j * map.PY + map.sw / 2 + (east ? 1 : -1) * map.sw / 4;
      x = i * map.PX + map.aw + rand(0.1, 0.9) * map.bw;
      a = east ? 0 : Math.PI;
    }
    if (!anywhere && onScreen(x, y, 50)) continue;
    if (player && player.alive && Math.hypot(x - player.x, y - player.y) < 160) continue;
    cabs.push(makeCab(x, y, a));
    return true;
  }
  return false;
}

// =====================================================================
// Physics helpers
// =====================================================================
function resolvePair(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const min = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min) return null;
  const d = Math.sqrt(d2) || 0.001;
  const nx = dx / d, ny = dy / d, ov = min - d;
  const ma = a.mass || 1, mb = b.mass || 1;
  const ia = mb / (ma + mb), ib = ma / (ma + mb);
  a.x -= nx * ov * ia; a.y -= ny * ov * ia;
  b.x += nx * ov * ib; b.y += ny * ov * ib;
  const rv = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (rv > 0) {
    const j = 1.35 * rv;
    a.vx -= nx * j * ia; a.vy -= ny * j * ia;
    if (!b.static) { b.vx += nx * j * ib; b.vy += ny * j * ib; }
  }
  return { nx, ny, rv };
}

// Wall collision shared by all moving cars. Returns impact info or null.
function collideWalls(o, restitution) {
  const hit = map.collideCircle(o.x, o.y, o.r);
  if (!hit) return null;
  o.x += hit.nx * hit.depth; o.y += hit.ny * hit.depth;
  const vn = o.vx * hit.nx + o.vy * hit.ny;
  if (vn >= 0) return { impact: 0, ratio: 0, nx: hit.nx, ny: hit.ny };
  const speed = Math.hypot(o.vx, o.vy) || 1;
  const impact = -vn;
  o.vx -= (1 + restitution) * vn * hit.nx;
  o.vy -= (1 + restitution) * vn * hit.ny;
  o.vx *= 0.9; o.vy *= 0.9;
  return { impact, ratio: impact / speed, nx: hit.nx, ny: hit.ny };
}

// Player vs. buildings: never damages. Cancels only the velocity pushing into
// the wall, keeps (or restores) speed along it and turns the nose parallel so
// the car glances off and can steer away instead of sticking.
function slideAlongWalls(p, dt) {
  p.scrapeCD = Math.max(0, (p.scrapeCD || 0) - dt);
  for (let iter = 0; iter < 2; iter++) {
    const hit = map.collideCircle(p.x, p.y, p.r);
    if (!hit) return;
    p.x += hit.nx * (hit.depth + 0.25); p.y += hit.ny * (hit.depth + 0.25);
    const vn = p.vx * hit.nx + p.vy * hit.ny;
    if (vn >= 0) continue;
    const speed = Math.hypot(p.vx, p.vy);
    const tx = -hit.ny, ty = hit.nx;
    const vt = p.vx * tx + p.vy * ty;
    // Which way to glance off: keep going the same way while on the same wall; on a fairly
    // square hit follow the player's steering; otherwise carry on in the direction of travel.
    const w = p.wall, input = steerInput();
    let sign;
    if (w && w.t > 0 && w.nx * hit.nx + w.ny * hit.ny > 0.9) sign = w.sign;
    else if (input && Math.abs(vt) < speed * 0.64) sign = -input;
    else sign = Math.sign(vt) || Math.sign(Math.cos(p.a) * tx + Math.sin(p.a) * ty) || 1;
    const along = sign * Math.max(vt * sign, speed * 0.65, 100);
    p.vx = tx * along; p.vy = ty * along;
    // updatePlayer swings the nose round to this angle over the next moments.
    p.wall = { t: 0.1, sign, nx: hit.nx, ny: hit.ny, angle: Math.atan2(ty * sign, tx * sign) };
    if (-vn > 60 && p.scrapeCD <= 0) {
      sparks(p.x - hit.nx * p.r, p.y - hit.ny * p.r, 6, '#ffd27a', 160);
      Sound.scrape();
      shake(2);
      p.scrapeCD = 0.25;
    }
  }
}

// =====================================================================
// Player update
// =====================================================================
function updatePlayer(dt) {
  const p = player;
  p.invuln = Math.max(0, p.invuln - dt);
  if (!p.alive) {
    p.vx *= Math.exp(-2.5 * dt); p.vy *= Math.exp(-2.5 * dt);
    p.x += p.vx * dt; p.y += p.vy * dt;
    collideWalls(p, 0.2);
    if (Math.random() < 0.5) addParticle({ x: p.x + rand(-6, 6), y: p.y + rand(-6, 6), vx: rand(-15, 15), vy: rand(-40, -10), life: 1.5, max: 1.5, size: rand(5, 10), color: 'rgba(50,50,65,0.5)', glow: false, drag: 0.5, grow: 12 });
    return;
  }
  const input = steerInput();
  p.steer += (input - p.steer) * Math.min(1, dt * 14);
  p.bumpT = Math.max(0, (p.bumpT || 0) - dt);
  p.blockGrace = Math.max(0, (p.blockGrace || 0) - dt);
  if (p.wall) p.wall.t -= dt;
  // Nose still pointing into a wall we just touched: the wall turns the car, not the steering
  // (otherwise the two can cancel out and pin the car facing the building).
  const onWall = p.wall && p.wall.t > 0 && -(Math.cos(p.a) * p.wall.nx + Math.sin(p.a) * p.wall.ny) > (input ? 0.3 : 0.03);

  const fx = Math.cos(p.a), fy = Math.sin(p.a);
  const rx = -fy, ry = fx;
  let vf = p.vx * fx + p.vy * fy;
  let vl = p.vx * rx + p.vy * ry;
  const speed = Math.hypot(p.vx, p.vy);
  const nitro = G.nitroT > 0;
  const max = nitro ? NITRO_MAX : BASE_MAX;

  // Corner assist: holding a turn eases off to CORNER_SPEED so the car fits the cross streets.
  const cornering = !nitro && Math.abs(input) > 0.5;
  const cap = cornering ? Math.min(max, CORNER_SPEED) : max;
  if (p.bumpT > 0) vf *= Math.exp(-5 * dt); // rolling back off a roadblock: engine off
  else if (vf < cap) vf += (nitro ? ACCEL * 2.4 : ACCEL) * dt;
  else vf += (cap - vf) * Math.min(1, dt * (cornering ? 9 : 2.5));

  if (Math.abs(input) > 0.5 && speed > 160) p.steerHold = Math.min(1, p.steerHold + dt * 1.2);
  else p.steerHold = Math.max(0, p.steerHold - dt * 3);

  // High grip keeps corners tight; holding a turn loosens it slightly for a controlled drift.
  const grip = p.bumpT > 0 || onWall ? 3 : lerp(26, 13, p.steerHold);
  vl *= Math.exp(-grip * dt);
  const slipF = clamp(Math.abs(vl) / 150, 0, 1);
  vf -= vf * 0.18 * slipF * dt;

  // Steering never dies completely at low speed, so a stopped car can always turn itself out.
  const turnF = p.bumpT > 0 ? 1 : clamp(Math.abs(vf) / 90, input ? 0.6 : 0, 1);
  if (onWall) p.a += clamp(angDiff(p.a, p.wall.angle), -8 * dt, 8 * dt);
  else p.a += p.steer * TURN * turnF * dt;

  // Straighten assist: with no steering input, ease onto the nearest road axis and away from curbs.
  if (input === 0 && Math.abs(p.steer) < 0.25) {
    const axis = Math.round(p.a / (Math.PI / 2)) * (Math.PI / 2);
    const off = angDiff(p.a, axis);
    if (Math.abs(off) < ASSIST_ANGLE) {
      p.a += off * Math.min(1, dt * 8);
      const rd = map.roadInfo(p.x, p.y);
      if (!rd.park && rd.inV !== rd.inH) {
        const margin = p.r + 8;
        const along = rd.inV ? rd.lx : rd.ly, width = rd.inV ? map.aw : map.sw;
        const push = along < margin ? margin - along : width - along < margin ? -(margin - (width - along)) : 0;
        if (push) { if (rd.inV) p.x += push * Math.min(1, dt * 4); else p.y += push * Math.min(1, dt * 4); }
      }
    }
  }

  p.vx = fx * vf + rx * vl; p.vy = fy * vf + ry * vl;
  p.x += p.vx * dt; p.y += p.vy * dt;

  p.slip = Math.atan2(Math.abs(vl), Math.max(Math.abs(vf), 1));
  p.drifting = p.slip > 0.3 && speed > 140;

  slideAlongWalls(p, dt);

  // Skid marks + smoke
  if (p.slip > 0.24 && speed > 130) {
    const bx = p.x - fx * p.len * 0.32, by = p.y - fy * p.len * 0.32;
    const w = p.wid * 0.42;
    const L = [bx - rx * w, by - ry * w], R = [bx + rx * w, by + ry * w];
    if (p.wheels) {
      skids.push({ x1: p.wheels[0][0], y1: p.wheels[0][1], x2: L[0], y2: L[1], life: SKID_LIFE });
      skids.push({ x1: p.wheels[1][0], y1: p.wheels[1][1], x2: R[0], y2: R[1], life: SKID_LIFE });
      if (skids.length > 1400) skids.splice(0, skids.length - 1400);
    }
    p.wheels = [L, R];
    if (Math.random() < 0.35) addParticle({ x: bx, y: by, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.8, max: 0.8, size: rand(4, 8), color: 'rgba(170,175,210,0.12)', glow: false, drag: 1, grow: 18 });
  } else p.wheels = null;

  // Nitro flames
  if (nitro) {
    for (let k = 0; k < 3; k++) {
      const bx = p.x - fx * p.len * 0.55, by = p.y - fy * p.len * 0.55;
      addParticle({ x: bx + rand(-4, 4), y: by + rand(-4, 4), vx: -fx * rand(150, 320) + rand(-30, 30), vy: -fy * rand(150, 320) + rand(-30, 30), life: rand(0.15, 0.35), max: 0.35, size: rand(3, 6), color: Math.random() < 0.5 ? '#ff7a1a' : '#ffd35a', glow: true, drag: 4 });
    }
  }
}

// =====================================================================
// Cop AI
// =====================================================================
// Where a cop is heading. Chasers aim just ahead of the player; interceptors race to the
// intersection the player will reach in ~1.5s; flankers run a parallel road one block over.
// Everyone switches to a direct chase once within 300 units.
function copTarget(c) {
  const p = player;
  const chase = { x: p.x + p.vx * 0.45, y: p.y + p.vy * 0.45 };
  if (c.role === 'chase' || !p.alive || Math.hypot(p.x - c.x, p.y - c.y) < 300) return chase;
  const sp = Math.hypot(p.vx, p.vy);
  if (sp < 40) return chase;
  const hx = p.vx / sp, hy = p.vy / sp;
  if (c.role === 'intercept') {
    if ((c.x - p.x) * hx + (c.y - p.y) * hy > 150) return { x: p.x, y: p.y }; // already ahead: drive at them
    const ax = p.x + p.vx * 1.5, ay = p.y + p.vy * 1.5;
    return map.padPos(Math.round((ax - map.aw / 2) / map.PX), Math.round((ay - map.sw / 2) / map.PY));
  }
  const off = (Math.abs(hx) > Math.abs(hy) ? map.PY : map.PX) * c.side;
  return { x: p.x + p.vx * 0.9 - hy * off, y: p.y + p.vy * 0.9 + hx * off };
}

// Bend a desired heading away from nearby cops so they spread out instead of stacking.
function separate(c, desired) {
  let sx = 0, sy = 0;
  for (const o of cops) {
    if (o === c || o.wrecked || o.static) continue;
    const dx = c.x - o.x, dy = c.y - o.y, d2 = dx * dx + dy * dy;
    if (d2 > COP_SEP * COP_SEP || d2 < 1) continue;
    const d = Math.sqrt(d2), w = (COP_SEP - d) / COP_SEP;
    sx += (dx / d) * w; sy += (dy / d) * w;
  }
  if (!sx && !sy) return desired;
  return Math.atan2(Math.sin(desired) + sy * 1.2, Math.cos(desired) + sx * 1.2);
}

function copDesiredAngle(c) {
  const t = copTarget(c);
  const tx = t.x, ty = t.y;
  const dx = tx - c.x, dy = ty - c.y;
  const dist = Math.hypot(dx, dy);
  c.tDist = dist;
  const r = map.roadInfo(c.x, c.y);
  if (dist < 260 || r.park || (!r.inV && !r.inH)) return Math.atan2(dy, dx);

  let dir = c.navDir;
  if (r.inV && r.inH) {
    const key = r.i + ',' + r.j;
    if (c.navKey !== key) {
      c.navKey = key;
      dir = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx) || 1, 0] : [0, Math.sign(dy) || 1];
    }
  } else if (r.inV) {
    if (!dir || dir[0] !== 0 || Math.abs(dy) > 60) dir = [0, Math.sign(dy) || (dir && dir[1]) || 1];
  } else {
    if (!dir || dir[1] !== 0 || Math.abs(dx) > 60) dir = [Math.sign(dx) || (dir && dir[0]) || 1, 0];
  }
  c.navDir = dir;
  let ax, ay;
  if (dir[0] === 0) { ax = r.vx - dir[1] * map.aw * 0.15; ay = c.y + dir[1] * 150; }
  else { ay = r.hy + dir[0] * map.sw * 0.15; ax = c.x + dir[0] * 150; }
  return Math.atan2(ay - c.y, ax - c.x);
}

function updateCop(c, dt) {
  c.light += dt;
  c.age += dt;
  c.hitCD = Math.max(0, c.hitCD - dt);
  c.oilImmune = Math.max(0, c.oilImmune - dt);
  if (c.static) {
    if (c.wrecked) { c.wreckT -= dt; c.vx = c.vy = 0; return; }
    if (c.stall > 0) { c.stall -= dt; c.vx = c.vy = 0; return; } // an EMP freezes the sway too
    if (c.sway) {
      const w = c.sway, om = TAU / ROADBLOCK_PERIOD;
      w.t += dt * om;
      const off = ROADBLOCK_SWAY * (0.5 - 0.5 * Math.cos(w.t));
      const v = ROADBLOCK_SWAY * 0.5 * Math.sin(w.t) * om;
      c.x = w.bx + w.ax * off; c.y = w.by + w.ay * off;
      c.vx = w.ax * v; c.vy = w.ay * v;
    }
    return;
  }
  if (c.wrecked) {
    c.wreckT -= dt;
    c.vx *= Math.exp(-2 * dt); c.vy *= Math.exp(-2 * dt);
    c.x += c.vx * dt; c.y += c.vy * dt;
    collideWalls(c, 0.2);
    if (Math.random() < 0.3 && onScreen(c.x, c.y, 50)) {
      addParticle({ x: c.x + rand(-5, 5), y: c.y + rand(-5, 5), vx: rand(-10, 10), vy: rand(-30, -5), life: 1.4, max: 1.4, size: rand(5, 9), color: 'rgba(45,45,60,0.5)', glow: false, drag: 0.4, grow: 10 });
      if (Math.random() < 0.4) addParticle({ x: c.x + rand(-4, 4), y: c.y + rand(-4, 4), vx: rand(-15, 15), vy: rand(-40, -10), life: 0.4, max: 0.4, size: rand(2, 4), color: '#ff8a2a', glow: true, drag: 1 });
    }
    return;
  }

  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  const rx = -fy, ry = fx;
  let vf = c.vx * fx + c.vy * fy;
  let vl = c.vx * rx + c.vy * ry;

  if (c.stall > 0) {
    c.stall -= dt;
    vf *= Math.exp(-2.5 * dt); vl *= Math.exp(-6 * dt);
    if (Math.random() < 0.12) sparks(c.x + rand(-8, 8), c.y + rand(-8, 8), 1, '#9ff4ff', 60);
  } else if (c.spin > 0) {
    c.spin -= dt;
    c.a += c.spinDir * 8.5 * dt;
    vf *= Math.exp(-0.5 * dt); vl *= Math.exp(-0.6 * dt);
  } else {
    let desired = copDesiredAngle(c);
    if (c.reverseT > 0) {
      c.reverseT -= dt;
      const diff = angDiff(c.a, desired);
      c.a -= clamp(diff * 3, -2, 2) * dt;
      vf += (-160 - vf) * Math.min(1, dt * 3);
    } else {
      desired = separate(c, desired);
      const diff = angDiff(c.a, desired);
      const turn = c.type === 'swat' ? 2.6 : 3.7;
      c.a += clamp(diff * 6, -turn, turn) * dt;
      const ad = Math.abs(diff);
      // Rubber band: from 300 units out a cop ramps up to 10% faster than the player's cruise
      // speed (reached at 500), so a straight line settles at a ~400 gap instead of escaping;
      // up close (and in turns) cops run at their normal speed, so weaving still shakes them.
      const pd = Math.hypot(player.x - c.x, player.y - c.y);
      const chaseSpeed = Math.max(c.maxSpeed, BASE_MAX * 1.1);
      const catchUp = lerp(1, chaseSpeed / c.maxSpeed, clamp((pd - 300) / 200, 0, 1));
      // Interceptors/flankers that reach their spot ease off and wait.
      const arrive = c.role !== 'chase' && c.tDist < 70 ? 0.3 : 1;
      const peel = c.hitCD > 0.8 ? 0.5 : 1;
      const target = c.maxSpeed * (ad > 1.2 ? 0.45 : ad > 0.6 ? 0.72 : 1) * catchUp * arrive * peel * (G.state === 'over' ? 0.5 : 1);
      if (vf < target) vf += (c.type === 'swat' ? 330 : 420) * dt;
      else vf -= 900 * dt;
      vf = Math.max(vf, -60);
    }
    vl *= Math.exp(-8 * dt);
  }
  c.vx = fx * vf + rx * vl; c.vy = fy * vf + ry * vl;
  c.x += c.vx * dt; c.y += c.vy * dt;

  const hit = collideWalls(c, 0.2);
  if (hit && hit.impact > 0) {
    if ((c.spin > 0 && hit.impact > 80) || (c.type !== 'swat' && hit.impact > 205 && hit.ratio > 0.85)) {
      wreckCop(c, c.spin > 0 ? 'SPUN OUT' : 'CRASHED');
      return;
    }
  }

  // Unstick
  const sp = Math.hypot(c.vx, c.vy);
  if (c.stall <= 0 && c.spin <= 0 && c.reverseT <= 0 && c.age > 1.5) {
    if (sp < 45) { c.stuckT += dt; if (c.stuckT > 1.1) { c.reverseT = 0.8; c.stuckT = 0; c.navKey = ''; } }
    else c.stuckT = Math.max(0, c.stuckT - dt);
  }

  if (c.spin > 0 && sp > 80 && Math.random() < 0.6) {
    skids.push({ x1: c.x, y1: c.y, x2: c.x - c.vx * dt, y2: c.y - c.vy * dt, life: SKID_LIFE * 0.7 });
  }
}

function updateCab(c, dt) {
  if (c.knocked) {
    c.knockT += dt;
    c.vx *= Math.exp(-1.6 * dt); c.vy *= Math.exp(-1.6 * dt);
    c.a += c.spinV * dt; c.spinV *= Math.exp(-2 * dt);
  } else {
    c.vx = Math.cos(c.a) * c.speed; c.vy = Math.sin(c.a) * c.speed;
  }
  c.x += c.vx * dt; c.y += c.vy * dt;
  const hit = collideWalls(c, 0.2);
  if (hit && !c.knocked) knockCab(c, 0);
}
function knockCab(c, spin) {
  c.knocked = true;
  c.spinV = spin || rand(-4, 4);
}

// =====================================================================
// Main update
// =====================================================================
function update(dt) {
  G.shake = Math.max(0, G.shake - dt * 40);

  if (G.state === 'start') {
    const t = performance.now() / 1000;
    cam.x += Math.cos(t * 0.05) * 50 * dt + 30 * dt;
    cam.y += Math.sin(t * 0.07) * 40 * dt - 18 * dt;
    for (const c of cabs) updateCab(c, dt);
    cabs = cabs.filter((c) => Math.hypot(c.x - cam.x, c.y - cam.y) < 1500 && c.knockT < 6);
    if (cabs.length < D.traffic.maxCabs) spawnCab(cam.x, cam.y, cabs.length < 5);
    updateParticles(dt);
    return;
  }

  const playing = G.state === 'play';
  if (playing) {
    G.time += dt;
    G.clock += dt;
    let h = 1;
    for (let i = 5; i >= 1; i--) if (G.clock >= HEAT[i].at) { h = i; break; }
    if (h > G.heat) {
      G.heat = h;
      showBanner('HEAT LEVEL ' + h);
      Sound.heat();
      Sound.music.level = h;
      if (HEAT[h].roadblockEvery && G.roadblockT > HEAT[h].roadblockEvery) G.roadblockT = HEAT[h].roadblockEvery * 0.5;
    }
    G.powerCD = Math.max(0, G.powerCD - dt);
    G.nitroT = Math.max(0, G.nitroT - dt);
    if (G.comboT > 0) { G.comboT -= dt; if (G.comboT <= 0) G.combo = 0; }
  } else {
    G.overT -= dt;
    if (G.overT <= 0 && !G.overShown) showGameOver();
  }

  updatePlayer(dt);
  for (const c of cops) updateCop(c, dt);
  for (const c of cabs) updateCab(c, dt);

  const p = player;
  const pfx = Math.cos(p.a), pfy = Math.sin(p.a);
  const nitro = G.nitroT > 0;

  // Player vs cops
  if (p.alive) {
    for (const c of cops) {
      if (c.wrecked) continue;
      const min = p.r + c.r;
      const dx = c.x - p.x, dy = c.y - p.y;
      if (dx * dx + dy * dy >= min * min) continue;
      if (nitro) {
        const d = Math.hypot(dx, dy) || 1;
        if (!c.static) { c.vx += (dx / d) * 380; c.vy += (dy / d) * 380; }
        wreckCop(c, 'RAMMED');
        shake(8);
        continue;
      }
      const res = resolvePair(p, c);
      if (!res) continue;
      if (c.static) {
        const toward = pfx * res.nx + pfy * res.ny;
        if (res.rv > 215 && toward > 0.85 && p.blockGrace <= 0) gameOver('HEAD-ON INTO A ROADBLOCK');
        else {
          if (res.rv > 40 && p.blockGrace <= 0) damage('BOXED IN BY THE ROADBLOCK');
          p.blockGrace = 1.5; // one hit per run-in, however many times the car bumps it
          if (p.alive && toward > 0.5) {
            // Nose-first: bounce back with room to steer away.
            const tv = (-p.vx * res.ny + p.vy * res.nx) * 0.5;
            p.vx = -res.nx * BLOCK_BOUNCE - res.ny * tv;
            p.vy = -res.ny * BLOCK_BOUNCE + res.nx * tv;
            p.bumpT = BLOCK_BOUNCE_T;
          }
        }
      } else if (c.hitCD <= 0 && res.rv > 30) {
        damage('RAMMED OFF THE ROAD');
        c.hitCD = 1.6; // ram, then peel off (see updateCop) instead of pinning the player
      }
      if (!p.alive) break;
    }
  }

  // Player vs cabs
  if (p.alive) {
    for (const c of cabs) {
      const min = p.r + c.r;
      const dx = c.x - p.x, dy = c.y - p.y;
      if (dx * dx + dy * dy >= min * min) continue;
      const cfx = Math.cos(c.a), cfy = Math.sin(c.a);
      const res = resolvePair(p, c);
      if (!res) continue;
      if (nitro) {
        c.vx += res.nx * 300; c.vy += res.ny * 300;
        knockCab(c, rand(-7, 7));
        sparks(c.x, c.y, 10); Sound.graze(); shake(5);
        continue;
      }
      const toward = pfx * res.nx + pfy * res.ny;
      const headOn = !c.knocked && pfx * cfx + pfy * cfy < -0.6 && res.rv > 250 && toward > 0.6;
      if (!c.knocked) knockCab(c);
      if (headOn) { gameOver('HEAD-ON WITH TRAFFIC'); break; }
      if (res.rv > 40) damage('CLIPPED BY TRAFFIC');
      if (!p.alive) break;
    }
  }

  // Cops vs cops
  for (let i = 0; i < cops.length; i++) {
    const a = cops[i];
    if (a.wrecked) continue;
    for (let j = i + 1; j < cops.length; j++) {
      const b = cops[j];
      if (b.wrecked || (a.static && b.static)) continue;
      const res = a.static ? resolvePair(b, a) : resolvePair(a, b);
      if (!res) continue;
      if (res.rv > 240) {
        if (a.static) wreckCop(b, 'PILE-UP');
        else if (b.static) wreckCop(a, 'PILE-UP');
        else { wreckCop(a, 'PILE-UP'); wreckCop(b, 'PILE-UP'); }
      }
    }
  }

  // Cops vs cabs
  for (const c of cops) {
    if (c.wrecked) continue;
    for (const k of cabs) {
      const res = resolvePair(c, k);
      if (res && !k.knocked && res.rv > 50) knockCab(k);
    }
  }

  // Near misses: a vehicle passes within a few units at real closing speed without touching.
  if (p.alive && G.state === 'play') {
    const ps = Math.hypot(p.vx, p.vy);
    const check = (c, kind) => {
      const gap = Math.hypot(c.x - p.x, c.y - p.y) - p.r - c.r;
      if (gap < NEAR_MISS_GAP && ps > 150) {
        if (!c.nm) c.nm = { touched: false, rel: 0 };
        if (gap < 2 || nitro) c.nm.touched = true; // ramming through isn't a miss
        c.nm.rel = Math.max(c.nm.rel, Math.hypot(p.vx - c.vx, p.vy - c.vy));
      } else if (c.nm && gap > NEAR_MISS_GAP + 14) {
        const nm = c.nm; c.nm = null;
        if (!nm.touched && nm.rel > NEAR_MISS_SPEED && !c.nmDone && !c.wrecked && !c.knocked) {
          c.nmDone = true; // each vehicle pays once
          award(NEAR_MISS_POINTS[kind], 'NEAR MISS', '#ffe14d', 'bonus');
          Sound.whoosh();
        }
      }
    };
    for (const c of cabs) check(c, 'cab');
    for (const c of cops) if (!c.wrecked) check(c, 'cop');
  }

  // Oil puddles
  for (const o of puddles) {
    o.life -= dt;
    for (const c of cops) {
      if (c.wrecked || c.static || c.spin > 0 || c.oilImmune > 0) continue;
      if (Math.hypot(c.x - o.x, c.y - o.y) < o.r + c.r * 0.5) {
        c.spin = c.type === 'swat' ? 1.2 : 1.7;
        c.spinDir = Math.random() < 0.5 ? -1 : 1;
        c.oilImmune = 3;
        if (!o.scored.has(c)) { // pay once per cop per puddle
          o.scored.add(c);
          award(OIL_POINTS, 'SPIN OUT', '#b26bff');
        } else popup(c.x, c.y - 18, 'SPIN OUT', '#b26bff');
        Sound.graze();
      }
    }
  }
  puddles = puddles.filter((o) => o.life > 0);

  for (const e of emps) e.t += dt;
  emps = emps.filter((e) => e.t < 0.7);

  // Orbs & pads
  for (const o of orbs) {
    o.life -= dt; o.t += dt;
    if (p.alive && Math.hypot(o.x - p.x, o.y - p.y) < 30) { applyOrb(o.type); o.life = 0; sparks(o.x, o.y, 14, ORB_COLORS[o.type], 180); }
  }
  orbs = orbs.filter((o) => o.life > 0 && (!o.street || Math.hypot(o.x - p.x, o.y - p.y) < 1500));
  if (playing) {
    G.streetOrbT -= dt;
    if (G.streetOrbT <= 0) {
      let n = 0;
      for (const o of orbs) if (o.street && !o.repair && o.life > 0) n++;
      if (n >= STREET_ORB_MAX) {
        // Retire an off-screen orb the player has already passed to make room ahead.
        const stale = orbs.find((o) => o.street && !o.repair && o.life > 0 && !onScreen(o.x, o.y, 40) && (o.x - p.x) * p.vx + (o.y - p.y) * p.vy < 0);
        if (stale) { stale.life = 0; n--; }
      }
      if (n < STREET_ORB_MAX) spawnStreetOrb();
      G.streetOrbT = n === 0 ? 2 : ORB_INTERVAL[G.heat - 1] * rand(0.85, 1.15);
    }
    // Rare armor repair: only while armor is missing, one at a time.
    G.repairT -= dt * (p.armor === 1 ? 1.5 : 1);
    if (G.repairT <= 0) {
      if (p.alive && p.armor < MAX_ARMOR && !orbs.some((o) => o.repair && o.life > 0) && spawnStreetOrb('repair')) {
        G.repairT = rand(REPAIR_EVERY[0], REPAIR_EVERY[1]);
      } else G.repairT = 2;
    }
  }
  if (p.alive) {
    const ii = Math.round((p.x - map.aw / 2) / map.PX), jj = Math.round((p.y - map.sw / 2) / map.PY);
    if (map.isPad(ii, jj)) {
      const pos = map.padPos(ii, jj);
      const st = padState(ii, jj);
      if (G.time >= st.next && Math.hypot(pos.x - p.x, pos.y - p.y) < 34) {
        const type = padType(ii, jj, st);
        applyOrb(type);
        sparks(pos.x, pos.y, 16, ORB_COLORS[type], 200);
        st.next = G.time + 18; st.cycle += 1;
      }
    }
  }

  // Spawning / despawning
  if (playing) {
    const h = HEAT[G.heat];
    G.copSpawnT -= dt;
    let active = 0;
    for (const c of cops) if (!c.wrecked && !c.static) active++;
    if (G.copSpawnT <= 0) {
      if (active < h.maxCops) spawnCop(Math.random() < h.swat ? 'swat' : 'cruiser');
      G.copSpawnT = h.spawnEvery * rand(0.7, 1.2);
    }
    if (h.roadblockEvery > 0) {
      G.roadblockT -= dt;
      if (G.roadblockT <= 0) G.roadblockT = spawnRoadblock() ? h.roadblockEvery * rand(0.8, 1.2) : 1.5;
    }
  }
  G.cabSpawnT -= dt;
  if (G.cabSpawnT <= 0 && cabs.length < D.traffic.maxCabs) { spawnCab(p.x, p.y, false); G.cabSpawnT = 0.35; }

  cops = cops.filter((c) => {
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (c.wrecked) return c.wreckT > 0;
    if (c.static) return d < 1600;
    return d < 2100;
  });
  cabs = cabs.filter((c) => Math.hypot(c.x - p.x, c.y - p.y) < 1600 && c.knockT < 7);

  // Drift scoring
  const speed = Math.hypot(p.vx, p.vy);
  if (playing && p.drifting) {
    G.driftChain += dt * speed * p.slip * 0.6;
    G.driftIdle = 0;
  } else if (G.driftChain > 0) {
    G.driftIdle += dt;
    if (G.driftIdle > 0.45) bankDrift();
  }

  for (const s of skids) s.life -= dt;
  if (skids.length && skids[0].life <= 0) skids = skids.filter((s) => s.life > 0);
  updateParticles(dt);

  if (playing) G.score = Math.floor(G.time * 10) + G.wreckScore + G.driftBonus;

  // Camera
  const look = 0.38;
  const tx = p.x + p.vx * look, ty = p.y + p.vy * look;
  const k = 1 - Math.exp(-5 * dt);
  cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;

  // Audio
  let nearest = Infinity;
  for (const c of cops) if (!c.wrecked) nearest = Math.min(nearest, Math.hypot(c.x - p.x, c.y - p.y));
  Sound.update({
    speed: p.alive ? speed : 0, nitro, active: p.alive, heat: G.heat, time: G.time,
    siren: clamp(1 - (nearest - 120) / 900, 0, 1) * (p.alive ? 1 : 0.4),
    drift: p.alive ? clamp((p.slip - 0.2) * 2.4, 0, 1) * clamp(speed / 220, 0, 1) : 0,
  });

  updateHud();
}

function padState(i, j) {
  const key = i + ',' + j;
  let s = pads.get(key);
  if (!s) { s = { next: 0, cycle: 0 }; pads.set(key, s); }
  return s;
}
function padType(i, j, st) {
  const types = ['charge', 'nitro', 'oil', 'emp'];
  return types[Math.floor(hash2(i, j, 50 + st.cycle) * 4)];
}

function updateParticles(dt) {
  for (const q of particles) {
    q.life -= dt;
    const dr = Math.exp(-(q.drag || 0) * dt);
    q.vx *= dr; q.vy *= dr;
    q.x += q.vx * dt; q.y += q.vy * dt;
    if (q.grow) q.size += q.grow * dt;
  }
  particles = particles.filter((q) => q.life > 0);
  for (const q of popups) { q.life -= dt; q.dy -= 30 * dt; }
  popups = popups.filter((q) => q.life > 0);
}

// =====================================================================
// Rendering
// =====================================================================
function viewRect() {
  const hw = W / 2 / SCALE + 60, hh = H / 2 / SCALE + 60;
  return { l: cam.x - hw, r: cam.x + hw, t: cam.y - hh, b: cam.y + hh };
}

function drawCity(v, time) {
  const { PX, PY, aw, sw } = map;
  ctx.fillStyle = PAL.road;
  ctx.fillRect(v.l, v.t, v.r - v.l, v.b - v.t);

  const i0 = Math.floor(v.l / PX) - 1, i1 = Math.floor(v.r / PX) + 1;
  const j0 = Math.floor(v.t / PY) - 1, j1 = Math.floor(v.b / PY) + 1;

  // Lane markings
  ctx.lineCap = 'butt';
  ctx.strokeStyle = PAL.lane; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    const x = i * PX + aw / 2;
    for (let j = j0; j <= j1; j++) {
      const ya = j * PY + sw, yb = (j + 1) * PY;
      ctx.moveTo(x - 3, ya); ctx.lineTo(x - 3, yb);
      ctx.moveTo(x + 3, ya); ctx.lineTo(x + 3, yb);
    }
  }
  ctx.stroke();
  ctx.setLineDash([24, 20]);
  ctx.beginPath();
  for (let j = j0; j <= j1; j++) {
    const y = j * PY + sw / 2;
    for (let i = i0; i <= i1; i++) { ctx.moveTo(i * PX + aw, y); ctx.lineTo((i + 1) * PX, y); }
  }
  ctx.stroke();
  ctx.strokeStyle = PAL.laneSoft; ctx.lineWidth = 1.5;
  ctx.setLineDash([14, 22]);
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const x = i * PX + aw / 2, ya = j * PY + sw, yb = (j + 1) * PY;
      ctx.moveTo(x - aw / 4 - 6, ya); ctx.lineTo(x - aw / 4 - 6, yb);
      ctx.moveTo(x + aw / 4 + 6, ya); ctx.lineTo(x + aw / 4 + 6, yb);
    }
  }
  ctx.stroke();
  // Crosswalks
  ctx.strokeStyle = PAL.crosswalk; ctx.lineWidth = 12; ctx.setLineDash([6, 7]);
  ctx.beginPath();
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const x0 = i * PX, y0 = j * PY;
      ctx.moveTo(x0 + 6, y0 - 8); ctx.lineTo(x0 + aw - 6, y0 - 8);
      ctx.moveTo(x0 + 6, y0 + sw + 8); ctx.lineTo(x0 + aw - 6, y0 + sw + 8);
      ctx.moveTo(x0 - 8, y0 + 6); ctx.lineTo(x0 - 8, y0 + sw - 6);
      ctx.moveTo(x0 + aw + 8, y0 + 6); ctx.lineTo(x0 + aw + 8, y0 + sw - 6);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Park plazas
  const pp = map.pp;
  const k0 = Math.floor((i0 + 1) / pp) - 1, k1 = Math.floor((i1 + 1) / pp) + 1;
  const m0 = Math.floor((j0 + 1) / pp) - 1, m1 = Math.floor((j1 + 1) / pp) + 1;
  for (let k = k0; k <= k1; k++) {
    for (let m = m0; m <= m1; m++) {
      const pi = k * pp - 1, pj = m * pp - 1;
      const r = map.parkRect(pi, pj);
      if (r.x > v.r || r.x + r.w < v.l || r.y > v.b || r.y + r.h < v.t) continue;
      drawPark(r, pi, pj, time);
    }
  }

  // Blocks & buildings (with a light parallax "height" effect)
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      if (map.isPark(i, j)) continue;
      const b = map.blockRect(i, j);
      ctx.fillStyle = PAL.sidewalk;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      for (const bd of map.buildings(i, j)) drawBuilding(bd);
      ctx.strokeStyle = PAL.curb;
      ctx.globalAlpha = 0.25; ctx.lineWidth = 5; ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = 1;
    }
  }

  // Power-up pads
  for (let i = i0; i <= i1 + 1; i++) {
    for (let j = j0; j <= j1 + 1; j++) {
      if (!map.isPad(i, j)) continue;
      const pos = map.padPos(i, j);
      const st = pads.get(i + ',' + j);
      const ready = G.state === 'start' || !st || G.time >= st.next;
      const pulse = 0.5 + 0.5 * Math.sin(time * 4 + i + j);
      ctx.strokeStyle = PAL.pad;
      ctx.globalAlpha = ready ? 0.35 + pulse * 0.3 : 0.15;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, 26, 0, TAU); ctx.stroke();
      ctx.setLineDash([5, 6]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, 34, time * 0.8, time * 0.8 + TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      if (ready) drawOrb(pos.x, pos.y, padType(i, j, st || { cycle: 0 }), time);
    }
  }
}

function drawPark(r, pi, pj, time) {
  ctx.fillStyle = PAL.park;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  // tile grid
  ctx.strokeStyle = PAL.parkEdge; ctx.globalAlpha = 0.05; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = r.x + 60; x < r.x + r.w; x += 60) { ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
  for (let y = r.y + 60; y < r.y + r.h; y += 60) { ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); }
  ctx.stroke();
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  // walkways
  ctx.globalAlpha = 0.14; ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + r.w, r.y + r.h);
  ctx.moveTo(r.x + r.w, r.y); ctx.lineTo(r.x, r.y + r.h);
  ctx.stroke();
  ctx.globalAlpha = 0.3; ctx.lineWidth = 2; ctx.setLineDash([10, 10]);
  ctx.beginPath(); ctx.ellipse(cx, cy, Math.min(r.w, r.h) * 0.3, Math.min(r.w, r.h) * 0.3, 0, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  // edge glow
  ctx.globalAlpha = 0.25; ctx.lineWidth = 7; ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.globalAlpha = 0.9; ctx.lineWidth = 1.5; ctx.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
  // trees along the border (decor)
  ctx.strokeStyle = PAL.tree; ctx.lineWidth = 1.5;
  const step = 66;
  ctx.beginPath();
  let n = 0;
  for (let x = r.x + 30; x < r.x + r.w - 20; x += step) {
    for (const y of [r.y + 26, r.y + r.h - 26]) {
      if (hash2(Math.round(x), Math.round(y), 3) < 0.25) continue;
      ctx.moveTo(x + 10, y); ctx.arc(x, y, 10, 0, TAU); n++;
    }
  }
  for (let y = r.y + 30 + step; y < r.y + r.h - 30 - step / 2; y += step) {
    for (const x of [r.x + 26, r.x + r.w - 26]) {
      if (hash2(Math.round(x), Math.round(y), 4) < 0.25) continue;
      ctx.moveTo(x + 10, y); ctx.arc(x, y, 10, 0, TAU); n++;
    }
  }
  ctx.globalAlpha = 0.75; ctx.stroke();
  ctx.globalAlpha = 1;
  // fountain
  const f = map.parkCenter(pi + 1, pj + 1);
  ctx.fillStyle = '#05121c';
  ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU); ctx.fill();
  ctx.strokeStyle = PAL.fountain;
  ctx.globalAlpha = 0.3; ctx.lineWidth = 8; ctx.stroke();
  ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.stroke();
  for (let k = 0; k < 3; k++) {
    const rad = ((time * 14 + k * 13) % 38) + 4;
    ctx.globalAlpha = 0.6 * (1 - rad / 42);
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(f.x, f.y, rad, 0, TAU); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawBuilding(bd) {
  const h = bd.height;
  const ox = (bd.x + bd.w / 2 - cam.x) * h;
  const oy = (bd.y + bd.h / 2 - cam.y) * h;
  const x0 = bd.x, y0 = bd.y, x1 = bd.x + bd.w, y1 = bd.y + bd.h;
  // walls (quads between base and offset roof)
  ctx.fillStyle = PAL.wall;
  ctx.beginPath();
  ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1 + ox, y0 + oy); ctx.lineTo(x0 + ox, y0 + oy); ctx.closePath();
  ctx.moveTo(x1, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 + ox, y1 + oy); ctx.lineTo(x1 + ox, y0 + oy); ctx.closePath();
  ctx.moveTo(x1, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0 + ox, y1 + oy); ctx.lineTo(x1 + ox, y1 + oy); ctx.closePath();
  ctx.moveTo(x0, y1); ctx.lineTo(x0, y0); ctx.lineTo(x0 + ox, y0 + oy); ctx.lineTo(x0 + ox, y1 + oy); ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = bd.color; ctx.globalAlpha = 0.25; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y0); ctx.lineTo(x0 + ox, y0 + oy);
  ctx.moveTo(x1, y0); ctx.lineTo(x1 + ox, y0 + oy);
  ctx.moveTo(x1, y1); ctx.lineTo(x1 + ox, y1 + oy);
  ctx.moveTo(x0, y1); ctx.lineTo(x0 + ox, y1 + oy);
  ctx.stroke();
  // roof
  const rx = x0 + ox, ry = y0 + oy;
  ctx.globalAlpha = 1;
  ctx.fillStyle = PAL.building;
  ctx.fillRect(rx, ry, bd.w, bd.h);
  ctx.globalAlpha = 0.2; ctx.lineWidth = 7; ctx.strokeRect(rx, ry, bd.w, bd.h);
  ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.strokeRect(rx, ry, bd.w, bd.h);
  ctx.globalAlpha = 0.28; ctx.lineWidth = 1;
  if (bd.w > 40 && bd.h > 40) ctx.strokeRect(rx + 10, ry + 10, bd.w - 20, bd.h - 20);
  // rooftop details
  ctx.globalAlpha = 0.45;
  const cx = rx + bd.w / 2, cy = ry + bd.h / 2;
  if (bd.roof === 0) { ctx.strokeRect(cx - 14, cy - 10, 28, 20); }
  else if (bd.roof === 1) { ctx.beginPath(); ctx.arc(cx, cy, Math.min(bd.w, bd.h) * 0.16, 0, TAU); ctx.stroke(); }
  else if (bd.roof === 2) {
    ctx.beginPath();
    ctx.moveTo(rx + 10, ry + 10); ctx.lineTo(rx + bd.w - 10, ry + bd.h - 10);
    ctx.moveTo(rx + bd.w - 10, ry + 10); ctx.lineTo(rx + 10, ry + bd.h - 10);
    ctx.stroke();
  } else {
    for (let k = 0; k < 3; k++) ctx.strokeRect(rx + 16 + k * 16, ry + 16, 10, 10);
  }
  ctx.globalAlpha = 1;
}

function drawOrb(x, y, type, time) {
  const col = ORB_COLORS[type];
  const cy = y + Math.sin(time * 5 + x * 0.01) * 2;
  const pulse = 0.5 + 0.5 * Math.sin(time * 6 + x);
  ctx.globalCompositeOperation = 'lighter';
  glow(ORB_GLOW[type], x, cy, 38 + pulse * 8, 0.65);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.5 + pulse * 0.4;
  ctx.strokeStyle = col; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x, cy, 19 + pulse * 3, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#05060d'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(x, cy, 14, 0, TAU); ctx.fill(); ctx.stroke();
  // icon
  ctx.save();
  ctx.translate(x, cy);
  ctx.fillStyle = col; ctx.strokeStyle = col;
  if (type === 'nitro' || type === 'oil' || type === 'repair') {
    ctx.scale(0.75, 0.75); ctx.translate(-12, -12.5); ctx.fill(ORB_ICON[type]);
  } else if (type === 'emp') {
    ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, TAU); ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(0, 0, 5.6, 0, TAU); ctx.stroke();
    ctx.setLineDash([2.5, 2]); ctx.beginPath(); ctx.arc(0, 0, 9, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
  } else {
    ctx.fillRect(-7, -2, 14, 4); ctx.fillRect(-2, -7, 4, 14);
  }
  ctx.restore();
  // name tag
  const label = ORB_LABEL[type];
  ctx.font = 'bold 10px "Avenir Next", "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(label).width + 10;
  ctx.fillStyle = 'rgba(5,6,13,0.85)';
  rr(x - tw / 2, cy + 19, tw, 14, 4); ctx.fill();
  ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.globalAlpha = 0.7; ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = col;
  ctx.fillText(label, x, cy + 26.5);
}

function drawCar(c, style) {
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(c.a);
  const L = c.len, Wd = c.wid;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  rr(-L / 2 + 3, -Wd / 2 + 4, L, Wd, 4); ctx.fill();
  ctx.globalAlpha = style.alpha == null ? 1 : style.alpha;
  ctx.fillStyle = style.body;
  rr(-L / 2, -Wd / 2, L, Wd, Wd * 0.3); ctx.fill();
  ctx.strokeStyle = style.glow;
  ctx.lineWidth = 4; ctx.globalAlpha *= 0.35; ctx.stroke();
  ctx.globalAlpha = style.alpha == null ? 1 : style.alpha;
  ctx.lineWidth = 1.4; ctx.stroke();
  if (style.stripe) {
    ctx.fillStyle = style.stripe;
    ctx.fillRect(-L / 2 + 2, -1.5, L - 4, 3);
  }
  // glass
  ctx.fillStyle = style.glass || 'rgba(20,30,60,0.95)';
  rr(L * 0.02, -Wd / 2 + 2.5, L * 0.2, Wd - 5, 2); ctx.fill();
  rr(-L * 0.36, -Wd / 2 + 3, L * 0.13, Wd - 6, 2); ctx.fill();
  // lights
  ctx.fillStyle = '#fffbe8';
  ctx.fillRect(L / 2 - 3, -Wd / 2 + 2, 3, 3.5); ctx.fillRect(L / 2 - 3, Wd / 2 - 5.5, 3, 3.5);
  ctx.fillStyle = '#ff2040';
  ctx.fillRect(-L / 2, -Wd / 2 + 2, 2.5, 3.5); ctx.fillRect(-L / 2, Wd / 2 - 5.5, 2.5, 3.5);
  if (style.extra) style.extra(L, Wd);
  ctx.restore();
  ctx.globalAlpha = 1;
}

const cabStyle = () => ({
  body: D.traffic.cabBody, glow: D.traffic.cabGlow, glass: 'rgba(30,25,10,0.9)',
  extra: (L, Wd) => { ctx.fillStyle = '#fff6c8'; ctx.fillRect(-L * 0.12, -Wd * 0.22, 5, Wd * 0.44); },
});

function copStyle(c, time) {
  if (c.wrecked) return { body: '#141418', glow: '#ff6a00', alpha: 0.85, glass: '#050505' };
  const swat = c.type === 'swat';
  const stalled = c.stall > 0;
  const on = Math.floor(c.light * 8) % 2 === 0;
  return {
    body: swat ? '#121821' : '#0c1230',
    glow: stalled ? (Math.random() < 0.5 ? '#20e3ff' : '#335') : swat ? '#a9bdd4' : '#5a9dff',
    stripe: swat ? null : 'rgba(230,236,255,0.55)',
    extra: (L, Wd) => {
      const bx = -L * 0.12;
      ctx.fillStyle = stalled ? '#222' : on ? '#ff2a4a' : '#5a1020';
      ctx.fillRect(bx, -Wd / 2 + 2, 4, Wd / 2 - 2);
      ctx.fillStyle = stalled ? '#222' : on ? '#10204a' : '#2a6cff';
      ctx.fillRect(bx, 0, 4, Wd / 2 - 2);
      if (swat) {
        ctx.strokeStyle = 'rgba(200,215,235,0.35)'; ctx.lineWidth = 1;
        ctx.strokeRect(-L / 2 + 5, -Wd / 2 + 4, L * 0.45, Wd - 8);
      }
    },
  };
}

function playerStyle(time) {
  const nitro = G.nitroT > 0;
  const blink = player.invuln > 0 && Math.floor(time * 16) % 2 === 0;
  return {
    body: '#1a0626', glow: nitro ? '#ff8a2a' : '#ff2bd6',
    stripe: nitro ? '#ffd35a' : '#20e3ff', glass: 'rgba(25,10,45,0.95)',
    alpha: blink ? 0.35 : 1,
  };
}

function headlight(x, y, a, len, spread, alpha) {
  const g = ctx.createRadialGradient(x, y, 2, x, y, len);
  g.addColorStop(0, `rgba(255,244,214,${alpha})`);
  g.addColorStop(1, 'rgba(255,244,214,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, len, a - spread, a + spread); ctx.closePath(); ctx.fill();
}

function render(time) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = PAL.bg;
  ctx.fillRect(0, 0, W, H);

  const sx = (Math.random() - 0.5) * G.shake, sy = (Math.random() - 0.5) * G.shake;
  ctx.save();
  ctx.translate(W / 2 + sx, H / 2 + sy);
  ctx.scale(SCALE, SCALE);
  ctx.translate(-cam.x, -cam.y);
  const v = viewRect();

  drawCity(v, time);

  // Skid marks
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3.2;
  for (let bucket = 1; bucket <= 4; bucket++) {
    const lo = (bucket - 1) / 4 * SKID_LIFE, hi = bucket / 4 * SKID_LIFE;
    ctx.globalAlpha = 0.18 * bucket;
    ctx.beginPath();
    for (const s of skids) {
      if (s.life <= lo || s.life > hi) continue;
      ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Oil puddles
  for (const o of puddles) {
    const a = Math.min(1, o.life / 1.5);
    ctx.globalAlpha = 0.85 * a;
    ctx.fillStyle = '#0d0618';
    ctx.beginPath();
    for (let k = 0; k <= 10; k++) {
      const ang = (k / 10) * TAU;
      const rad = o.r * (0.8 + 0.2 * Math.sin(ang * 3 + o.seed));
      const px = o.x + Math.cos(ang) * rad, py = o.y + Math.sin(ang) * rad;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#b26bff'; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.6 * a; ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Dropped orbs
  for (const o of orbs) {
    if (o.life < 3 && Math.floor(o.life * 8) % 2 === 0) continue;
    drawOrb(o.x, o.y, o.type, time);
  }

  // Cars
  const cs = cabStyle();
  for (const c of cabs) if (onScreen(c.x, c.y, 40)) drawCar(c, cs);
  for (const c of cops) if (onScreen(c.x, c.y, 40)) drawCar(c, copStyle(c, time));
  if (player && G.state !== 'start') {
    if (player.alive) drawCar(player, playerStyle(time));
    else drawCar(player, { body: '#140810', glow: '#ff4d2e', alpha: 0.8, glass: '#050505' });
  }

  // Light pass (additive)
  ctx.globalCompositeOperation = 'lighter';
  for (const q of particles) {
    if (!q.glow) continue;
    const a = clamp(q.life / q.max, 0, 1);
    ctx.globalAlpha = a;
    if (q.ring) {
      ctx.strokeStyle = q.color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, TAU); ctx.stroke();
    } else {
      ctx.fillStyle = q.color;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, TAU); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  if (player && G.state !== 'start' && player.alive) {
    const p = player, fx = Math.cos(p.a), fy = Math.sin(p.a);
    headlight(p.x + fx * p.len * 0.45, p.y + fy * p.len * 0.45, p.a, 240, 0.42, 0.26);
    glow('red', p.x - fx * p.len * 0.5, p.y - fy * p.len * 0.5, 16, 0.5);
    if (G.nitroT > 0) glow('orange', p.x - fx * p.len * 0.7, p.y - fy * p.len * 0.7, 46, 0.7);
    glow('pink', p.x, p.y, 44, 0.18);
  }
  ctx.globalAlpha = 1;
  for (const c of cabs) {
    if (!onScreen(c.x, c.y, 120)) continue;
    const fx = Math.cos(c.a), fy = Math.sin(c.a);
    headlight(c.x + fx * c.len * 0.45, c.y + fy * c.len * 0.45, c.a, 130, 0.38, c.knocked ? 0.06 : 0.14);
  }
  for (const c of cops) {
    if (!onScreen(c.x, c.y, 160)) continue;
    const fx = Math.cos(c.a), fy = Math.sin(c.a), rx = -fy, ry = fx;
    if (c.wrecked) { glow('orange', c.x, c.y, 40 + Math.random() * 10, 0.4); continue; }
    if (!c.static && c.stall <= 0) headlight(c.x + fx * c.len * 0.45, c.y + fy * c.len * 0.45, c.a, 150, 0.36, 0.13);
    if (c.stall > 0) { glow('cyan', c.x, c.y, 34, 0.25 + Math.random() * 0.2); continue; }
    const on = Math.floor(c.light * 8) % 2 === 0;
    const w = c.wid * 0.3;
    const bx = c.x - fx * c.len * 0.12, by = c.y - fy * c.len * 0.12;
    if (on) {
      glow('red', bx - rx * w, by - ry * w, 30, 0.85);
      glow('red', bx, by, 110, 0.16);
    } else {
      glow('blue', bx + rx * w, by + ry * w, 30, 0.9);
      glow('blue', bx, by, 110, 0.18);
    }
  }
  // EMP rings
  for (const e of emps) {
    const k = e.t / 0.7;
    const rad = EMP_RADIUS * Math.min(1, e.t / 0.45);
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = '#20e3ff';
    ctx.lineWidth = 10 * (1 - k) + 2;
    ctx.beginPath(); ctx.arc(e.x, e.y, rad, 0, TAU); ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(e.x, e.y, rad * 0.8, 0, TAU); ctx.stroke();
    glow('cyan', e.x, e.y, rad * 0.6, 0.25 * (1 - k));
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // Smoke (normal blend, above cars)
  for (const q of particles) {
    if (q.glow) continue;
    ctx.globalAlpha = clamp(q.life / q.max, 0, 1);
    ctx.fillStyle = q.color;
    ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Popups
  ctx.font = 'bold 15px "Avenir Next", "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const q of popups) {
    ctx.globalAlpha = clamp(q.life / q.max * 1.5, 0, 1);
    const qx = player.x, qy = player.y + q.dy;
    ctx.fillStyle = '#000';
    ctx.fillText(q.text, qx + 1.5, qy + 1.5);
    ctx.fillStyle = q.color;
    ctx.fillText(q.text, qx, qy);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Off-screen orb indicators
  if (G.state === 'play') {
    for (const o of orbs) {
      const sxp = (o.x - cam.x) * SCALE + W / 2, syp = (o.y - cam.y) * SCALE + H / 2;
      if (sxp > 0 && sxp < W && syp > 0 && syp < H) continue;
      if (Math.hypot(o.x - player.x, o.y - player.y) > 1000) continue;
      const ex = clamp(sxp, 16, W - 16), ey = clamp(syp, 66, H - 16);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#05060d'; ctx.strokeStyle = ORB_COLORS[o.type]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ex, ey, 6, 0, TAU); ctx.fill(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Off-screen cop indicators
  if (G.state === 'play') {
    const m = 22;
    for (const c of cops) {
      if (c.wrecked || c.static) continue;
      const sxp = (c.x - cam.x) * SCALE + W / 2, syp = (c.y - cam.y) * SCALE + H / 2;
      if (sxp > 0 && sxp < W && syp > 0 && syp < H) continue;
      const d = Math.hypot(c.x - player.x, c.y - player.y);
      if (d > 1500) continue;
      const ang = Math.atan2(syp - H / 2, sxp - W / 2);
      const ex = clamp(sxp, m, W - m), ey = clamp(syp, m + 50, H - m);
      ctx.save();
      ctx.translate(ex, ey); ctx.rotate(ang);
      ctx.globalAlpha = clamp(1.3 - d / 1500, 0.25, 1);
      ctx.fillStyle = Math.floor(c.light * 6) % 2 ? '#ff2a4a' : '#3a7dff';
      ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // Vignette
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
}

// =====================================================================
// Loop
// =====================================================================
let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0;
  dt = Math.min(dt, 1 / 20);
  if (!G.paused && dt > 0) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) update(h);
  }
  render(now / 1000);
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    G.paused = true;
    keys.left = keys.right = false; touchSides.clear();
    if (Sound.ctx) Sound.ctx.suspend();
  } else {
    G.paused = false;
    last = performance.now();
    if (Sound.ctx && G.state !== 'start') Sound.ctx.resume();
  }
});

// Attract mode: cabs cruising around the start screen.
player = makePlayer();
player.alive = false;
for (let k = 0; k < 10; k++) spawnCab(cam.x, cam.y, true);
requestAnimationFrame(frame);

// Small debug hook for automated checks (harmless in production).
window.__neonHeat = { G, get player() { return player; }, get cops() { return cops; }, get orbs() { return orbs; }, get cabs() { return cabs; }, get popups() { return popups; }, Sound, makeCab, spawnRoadblock, startGame, usePower, gameOver };
})();
