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

// Poki's game events. Only the Poki build loads their SDK (see tools/build_poki.py); on any other
// site, or when the SDK is blocked, every call here does nothing.
const Poki = {
  sdk: window.PokiSDK || null, ready: null, playing: false, busy: false,
  send(name, ...args) { if (this.sdk) this.ready.then(() => this.sdk[name](...args)).catch(() => {}); },
  load() {
    if (!this.sdk) return;
    try { this.ready = Promise.resolve(this.sdk.init()).catch(() => {}); } catch (e) { this.ready = Promise.resolve(); }
    this.send('gameLoadingFinished');
    this.send('movePill', 0, 120); // phones: keep their button clear of the score
  },
  start() { if (!this.playing) { this.playing = true; this.send('gameplayStart'); } },
  stop() { if (this.playing) { this.playing = false; this.send('gameplayStop'); } },
  // A chance for an ad between runs. Sound and input stay off until it is over.
  between(next) {
    if (!this.sdk) { next(); return; }
    if (this.busy) return;
    this.busy = true;
    if (Sound.ctx) Sound.ctx.suspend();
    const done = () => { this.busy = false; next(); };
    this.ready.then(() => this.sdk.commercialBreak()).then(done, done);
  },
};
const fmt = (n) => Math.floor(n).toLocaleString('en-US');

// =====================================================================
// DISTRICTS — modular city maps.
// To add another street-grid map, append an object shaped like MIDTOWN. Grid
// sizes are in world units; palette colors drive every piece of city rendering.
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
    harbor: true, // hand-built layout instead of a street grid: see HarborMap
    palette: {
      bg: '#02090d',
      water: '#042029', ripple: '#2bd9e8',
      road: '#071319', pier: '#0a171b', deck: '#10181a',
      lane: 'rgba(255,176,64,0.5)',
      curb: '#1fd6e0', hazard: '#ffae2b', crane: '#ffb347',
      building: '#050d11', wall: '#0a1b21',
      neon: ['#ffa53d', '#19e3e8', '#ffcf5a', '#14b8a6', '#ff7a4d'],
      pad: '#ffcf5a',
    },
    traffic: { maxCabs: 12 },
  },
  {
    id: 'vice',
    name: 'VICE',
    vice: true, // city grid closed off by a bay and a beach: see ViceMap
    grid: { blockW: 340, blockH: 210, avenueW: 124, streetW: 104, parkPeriod: 9, parkSize: 1, padChance: 0.14 },
    palette: {
      bg: '#0a0412',
      road: '#120a1a', blvd: '#170b20',
      lane: 'rgba(255,170,90,0.5)', laneSoft: 'rgba(255,90,200,0.2)', crosswalk: 'rgba(255,215,235,0.08)',
      sidewalk: '#1d0f28', curb: '#ff3fb4',
      building: '#0e0716', wall: '#1a0d24',
      neon: ['#ff2fa8', '#22e6ff', '#ff8a3d', '#ff5f7a', '#b06bff'],
      sand: '#4a3512', sandLine: '#dca047', wetSand: '#2b2013', track: '#d9a65a', boardwalk: '#24121c',
      water: '#032733', wave: '#35ecff',
      palm: '#2ff5a8', trunk: '#8a5a3a', pad: '#ffd24a',
    },
    traffic: { cabBody: '#1c0a1e', cabGlow: '#ff8a3d', maxCabs: 14 },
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
// Harbor map (infinite, deterministic). Same collision interface as CityMap, but no street
// grid: bands of container yard separated by water, joined by piers and narrow bridges.
// One tile is TW x TH; everything below is in tile-local units.
//   y 0..900    container yard, cut by a canal at x 1860..2000 (two cargo ramps, one drawbridge)
//   y 900..1720 open water crossed by piers, tied together sideways by docks and short bridges
// Rule for every edit here: no dead ends. Each piece of dock must connect at two or more places.
// =====================================================================
const TW = 2000, TH = 1720, YARD_H = 900, CANAL_X = 1860;
const NAV = 40;                   // police navigation cell size (divides TW and TH exactly)
// Piers: centre line, drawbridge span (if any) and where a roadblock may stand.
const PIERS = [
  { x: 300,  top: YARD_H, bridge: [1230, 1390], blocks: [1040, 1600] },
  { x: 680,  top: YARD_H, bridge: [1390, 1500], blocks: [1010, 1620] },
  { x: 1060, top: YARD_H, bridge: [1010, 1150], blocks: [1600] },
  { x: 1470, top: YARD_H, bridge: [1110, 1230], blocks: [1010, 1610] },
  { x: 1780, top: 1240,   bridge: null,         blocks: [1620] }, // T-junction at the top
];
const LANE_X = [300, 1060];       // open north-south lanes through the yard
const QUAY_Y = [65, YARD_H - 65]; // centre lines of the two quay roads (truck routes)
const HARBOR_LAND = [
  { x: 0, y: 0, w: CANAL_X, h: YARD_H, kind: 'yard' },
  { x: CANAL_X, y: 15, w: 140, h: 100, kind: 'ramp' },
  { x: CANAL_X, y: 422, w: 140, h: 76, kind: 'bridge', dir: 'h' },
  { x: CANAL_X, y: 785, w: 140, h: 100, kind: 'ramp' },
  ...PIERS.flatMap(({ x, top, bridge }) => {
    const pier = (y0, y1) => ({ x: x - 70, y: y0, w: 140, h: y1 - y0, kind: 'pier' });
    if (!bridge) return [pier(top, TH)];
    return [pier(top, bridge[0]), { x: x - 38, y: bridge[0], w: 76, h: bridge[1] - bridge[0], kind: 'bridge', dir: 'v' }, pier(bridge[1], TH)];
  }),
  // Wide junction platforms
  { x: 560, y: 1110, w: 240, h: 280, kind: 'pier' },
  { x: 1350, y: 1230, w: 240, h: 250, kind: 'pier' },
  { x: 1690, y: 1240, w: 190, h: 260, kind: 'pier' },
  // Cross-links, deliberately uneven in height, length and width
  { x: 370, y: 1125, w: 190, h: 90, kind: 'ramp' },
  { x: 800, y: 1280, w: 190, h: 90, kind: 'ramp' },
  { x: 1130, y: 1395, w: 220, h: 76, kind: 'bridge', dir: 'h' },
  { x: 1590, y: 1250, w: 100, h: 80, kind: 'ramp' },
  { x: 1880, y: 1395, w: 120, h: 100, kind: 'pier' }, { x: 0, y: 1395, w: 230, h: 100, kind: 'pier' }, // spans the tile seam
];
const HARBOR_PADS = [{ x: 680, y: 1250 }, { x: 1470, y: 1355 }];
const HARBOR_SHIPS = [
  { x: 1600, y: 1010, w: 380, h: 84, color: '#ffa53d' },
  { x: 450, y: 912, w: 76, h: 190, color: '#13e8c8' },
  { x: 1220, y: 1500, w: 84, h: 200, color: '#ff4f6e' },
  { x: 440, y: 1400, w: 84, h: 260, color: '#ffcf5a' },
];
const HARBOR_CRANES = [{ x: 480, y: 790 }, { x: 900, y: 790 }, { x: 1330, y: 790 }, { x: 1680, y: 790 }];

class HarborMap {
  constructor(d) {
    this.harbor = true;
    this.d = d;
    this.cache = new Map();
    this.cells = new Map();
    this.start = { x: LANE_X[0], y: 820, a: -Math.PI / 2 };
    this.edges = this.findEdges();
  }
  landAt(x, y) {
    const u = mod(x, TW), v = mod(y, TH);
    for (const r of HARBOR_LAND) if (u >= r.x && u < r.x + r.w && v >= r.y && v < r.y + r.h) return r;
    return null;
  }
  waterAt(x, y) { return !this.landAt(x, y); }
  inPark() { return false; }

  // Solid obstacles of tile (i, j) in world units. The container field and the drift plaza
  // swap sides, and warehouses alternate with storage tanks, from tile to tile.
  solids(i, j) {
    const key = i + ',' + j;
    let out = this.cache.get(key);
    if (out) return out;
    if (this.cache.size > 400) this.cache.clear();
    out = [];
    const ox = i * TW, oy = j * TH, neon = this.d.palette.neon;
    const color = (s) => neon[Math.floor(hash2(i, j, s) * neon.length)];
    const box = (x, y, w, h, kind, s) => out.push({ kind, x: ox + x, y: oy + y, w, h, color: color(s), color2: color(s + 200), height: 0.03 + hash2(i, j, s + 400) * 0.05 });
    // West strip: warehouses or tanks, leaving the drawbridge exit clear.
    if (hash2(i, j, 1) < 0.5) { box(60, 170, 120, 190, 'shed', 2); box(60, 560, 120, 170, 'shed', 3); }
    else for (const [y, s] of [[220, 4], [320, 5], [610, 6], [700, 7]]) out.push({ kind: 'tank', cx: ox + 120, cy: oy + y, cr: 42, color: color(s), height: 0.05 });
    const field = (x0, x1, s) => {
      for (let k = 0; k < 4; k++) {
        const y = 175 + k * 166;
        const lo = x0 - (k % 2 ? 40 : 0), hi = Math.min(x1 + (k % 2 ? 0 : 40), CANAL_X - 90); // rows poke into the lanes in turn
        for (let x = lo + (k % 2 ? -85 : 0), n = 0; x < hi; x += 250, n++) {
          const a = Math.max(x, lo), b = Math.min(x + 150, hi);
          if (b - a >= 70) box(a, y, b - a, 50, 'container', s + k * 8 + n);
        }
      }
    };
    const plaza = (x0, x1, s) => {
      const cx = (x0 + x1) / 2;
      box(x0 + 10, 190, 120, 50, 'container', s); box(x1 - 130, 660, 120, 50, 'container', s + 1);
      if (hash2(i, j, s + 2) < 0.5) box(x0 + 10, 660, 110, 50, 'container', s + 3);
      if (hash2(i, j, s + 4) < 0.5) box(x1 - 120, 190, 110, 50, 'container', s + 5);
      // Islands around the drift circle: cover to loop around, with a way through on every side.
      const dx = hash2(i, j, s + 7) < 0.5 ? -25 : 25, dy = hash2(i, j, s + 8) < 0.5 ? -20 : 20;
      box(cx - 65 + dx, 225, 130, 50, 'container', s + 9); box(cx - 65 - dx, 625, 130, 50, 'container', s + 10);
      box(cx - 235, 390 + dy, 50, 120, 'container', s + 11); box(cx + 185, 390 - dy, 50, 120, 'container', s + 12);
      for (const fx of [cx - 170, cx + 150]) for (const fy of [270, 610]) box(fx, fy, 20, 20, 'foot', s + 6);
      out.plaza = { x: ox + cx, y: oy + 450, x0: ox + x0, x1: ox + x1 };
    };
    if (hash2(i, j, 8) < 0.5) { field(370, 990, 20); plaza(1130, CANAL_X, 70); }
    else { plaza(370, 990, 70); field(1130, CANAL_X, 20); }
    this.cache.set(key, out);
    return out;
  }

  collideCircle(x, y, r) {
    let best = null;
    const i0 = Math.floor((x - r) / TW), i1 = Math.floor((x + r) / TW);
    const j0 = Math.floor((y - r) / TH), j1 = Math.floor((y + r) / TH);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const b of this.solids(i, j)) {
      let nx, ny, depth;
      if (b.kind === 'tank') {
        const dx = x - b.cx, dy = y - b.cy, d = Math.hypot(dx, dy) || 0.001;
        if (d >= b.cr + r) continue;
        nx = dx / d; ny = dy / d; depth = b.cr + r - d;
      } else {
        const dx = x - clamp(x, b.x, b.x + b.w), dy = y - clamp(y, b.y, b.y + b.h), d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        if (d2 > 1e-6) { const d = Math.sqrt(d2); nx = dx / d; ny = dy / d; depth = r - d; }
        else {
          const dl = x - b.x, dr = b.x + b.w - x, dt = y - b.y, db = b.y + b.h - y, m = Math.min(dl, dr, dt, db);
          nx = m === dl ? -1 : m === dr ? 1 : 0; ny = nx ? 0 : m === dt ? -1 : 1; depth = m + r;
        }
      }
      if (!best || depth > best.depth) best = { nx, ny, depth, kind: b.kind };
    }
    // Dock edges are barriers: slide along them like any other wall.
    const wet = this.waterAt(x, y);
    let near = null;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const u = x - i * TW, v = y - j * TH;
      for (const e of this.edges) {
        const dx = u - clamp(u, e.x0, e.x1), dy = v - clamp(v, e.y0, e.y1), d2 = dx * dx + dy * dy;
        if (!near || d2 < near.d2) near = { d2, dx, dy, e };
      }
    }
    if (near && (wet || near.d2 < r * r)) {
      const d = Math.sqrt(near.d2), k = d < 1e-3 ? 0 : (wet ? -1 : 1) / d;
      const nx = k ? near.dx * k : -near.e.nx, ny = k ? near.dy * k : -near.e.ny, depth = wet ? r + d : r - d;
      if (!best || depth > best.depth) best = { nx, ny, depth, kind: 'rail' };
    }
    return best;
  }
  solidAt(x, y) { return !!this.collideCircle(x, y, 1); }

  // Power-up pads near a point (world position plus a stable id).
  padsIn(l, t, r, b) {
    const out = [];
    for (let i = Math.floor(l / TW); i <= Math.floor(r / TW); i++) for (let j = Math.floor(t / TH); j <= Math.floor(b / TH); j++) HARBOR_PADS.forEach((q, k) => {
      const x = i * TW + q.x, y = j * TH + q.y;
      if (x >= l && x <= r && y >= t && y <= b) out.push({ x, y, i: i * 2 + k, j });
    });
    return out;
  }

  // Sideways nudge that keeps a hands-off car on the deck. (dx, dy) is the axis it is driving
  // along; looking ahead lines the car up with a narrower bridge before it gets there.
  edgePush(x, y, dx, dy) {
    const sx = -dy, sy = dx, KEEP = 26, wet = (d, s) => this.waterAt(x + dx * d + sx * s, y + dy * d + sy * s);
    const gap = (d, dir) => { for (let s = 2; s < KEEP; s += 3) if (wet(d, s * dir)) return s; return KEEP; };
    for (let d = 0; d <= 210; d += 30) {
      if (wet(d, 0)) { // off to one side of what's ahead: head for the nearer deck, if any
        for (let s = 4; s <= 60; s += 4) for (const dir of [1, -1]) if (!wet(d, s * dir) && !wet(d, (s + KEEP) * dir)) return (s + KEEP) * dir;
        return 0;
      }
      const l = gap(d, -1), r = gap(d, 1);
      if (l < KEEP !== r < KEEP) return l < KEEP ? KEEP - l : r - KEEP;
    }
    return 0;
  }

  // ---- Navigation cells: open = a car fits here without touching a solid or the water.
  open(cx, cy) {
    const key = (cx + 1e5) * 1e6 + cy + 1e5;
    let v = this.cells.get(key);
    if (v !== undefined) return v;
    if (this.cells.size > 80000) this.cells.clear();
    const x = (cx + 0.5) * NAV, y = (cy + 0.5) * NAV;
    v = !this.waterAt(x, y) && !this.collideCircle(x, y, 16);
    for (let k = 0; v && k < 8; k++) if (this.waterAt(x + Math.cos(k * Math.PI / 4) * 16, y + Math.sin(k * Math.PI / 4) * 16)) v = false;
    this.cells.set(key, v);
    return v;
  }
  openAt(x, y) { return this.open(Math.floor(x / NAV), Math.floor(y / NAV)); }
  roomy(cx, cy) { // open with every neighbour open: safe to appear or place things here
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!this.open(cx + a, cy + b)) return false;
    return true;
  }
  clearLine(x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    for (let s = 30; s < d - 15; s += 20) if (!this.openAt(x0 + (x1 - x0) * s / d, y0 + (y1 - y0) * s / d)) return false;
    return true;
  }
  // Breadth-first distances to (x, y) over a window around it; cars follow them downhill.
  field(x, y) {
    const R = 38, n = R * 2 + 1;
    let gx = Math.floor(x / NAV), gy = Math.floor(y / NAV);
    if (!this.open(gx, gy)) {
      let best = null;
      for (let a = -8; a <= 8; a++) for (let b = -8; b <= 8; b++) if (this.open(gx + a, gy + b) && (!best || a * a + b * b < best[2])) best = [a, b, a * a + b * b];
      if (best) { gx += best[0]; gy += best[1]; }
    }
    const x0 = gx - R, y0 = gy - R, dist = new Int16Array(n * n).fill(-1), q = new Int32Array(n * n);
    let head = 0, tail = 0;
    dist[R * n + R] = 0; q[tail++] = R * n + R;
    while (head < tail) {
      const c = q[head++], cx = c % n, cy = (c - cx) / n;
      for (let k = 0; k < 4; k++) {
        const ax = cx + (k === 0) - (k === 1), ay = cy + (k === 2) - (k === 3);
        if (ax < 0 || ay < 0 || ax >= n || ay >= n) continue;
        const o = ay * n + ax;
        if (dist[o] >= 0 || !this.open(x0 + ax, y0 + ay)) continue;
        dist[o] = dist[c] + 1; q[tail++] = o;
      }
    }
    return { at: (cx, cy) => (cx < x0 || cy < y0 || cx >= x0 + n || cy >= y0 + n ? -1 : dist[(cy - y0) * n + cx - x0]) };
  }

  // Every stretch of land border that meets water: collision barriers and their markings.
  findEdges() {
    const out = [];
    for (const r of HARBOR_LAND) for (const [x, y, dx, dy, len, nx, ny] of [
      [r.x, r.y, 1, 0, r.w, 0, -1], [r.x, r.y + r.h, 1, 0, r.w, 0, 1], [r.x, r.y, 0, 1, r.h, -1, 0], [r.x + r.w, r.y, 0, 1, r.h, 1, 0],
    ]) {
      let from = -1;
      for (let s = 0; s <= len; s += 1) {
        const wet = s < len && this.waterAt(x + dx * (s + 0.5) + nx, y + dy * (s + 0.5) + ny);
        if (wet && from < 0) from = s;
        if (!wet && from >= 0) { out.push({ x0: x + dx * from, y0: y + dy * from, x1: x + dx * s, y1: y + dy * s, nx, ny, bridge: r.kind === 'bridge' }); from = -1; }
      }
    }
    return out;
  }
}
// =====================================================================
// Vice map: a barrier island. Endless north-south, but closed east-west: a bay wall on the
// west, a street grid over the western two-thirds, then Ocean Drive, open sand and the ocean.
// Reuses the CityMap grid for the city part.
// =====================================================================
const VICE_COLS = 5;          // city blocks across
const VICE_BLVD = 2;          // which avenue is the wide palm boulevard ...
const VICE_BLVD_EXTRA = 45;   // ... and how much wider it is on each side
const VICE_BEACH_W = 1200;
const SAND_CELL = 220;        // beach furniture is laid out one piece per cell
const SAND_SPEED = 0.85;      // top speed on sand, for the player and the police alike
const SAND_GRIP = 0.42;       // how much sideways grip is left on sand

class ViceMap extends CityMap {
  constructor(d) {
    super(d);
    this.vice = true;
    this.beachX = VICE_COLS * this.PX + this.aw;
    this.cells = new Map();
    this.start = { x: VICE_BLVD * this.PX + this.aw / 2 + 30, y: 700, a: -Math.PI / 2 };
  }
  isPark(i) { return i < 0 || i >= VICE_COLS; } // no blocks, pads or roadblocks outside the city
  blockRect(i, j) {
    const b = super.blockRect(i, j);
    if (i === VICE_BLVD - 1) b.w -= VICE_BLVD_EXTRA;
    if (i === VICE_BLVD) { b.x += VICE_BLVD_EXTRA; b.w -= VICE_BLVD_EXTRA; }
    return b;
  }
  roadWidth(i) { return i === VICE_BLVD ? this.aw + VICE_BLVD_EXTRA * 2 : this.aw; }
  roadInfo(x, y) {
    const r = super.roadInfo(x, y);
    r.park = x < 0 || x >= this.beachX;
    const bx = VICE_BLVD * this.PX;
    if (x > bx - VICE_BLVD_EXTRA && x < bx + this.aw + VICE_BLVD_EXTRA) { // the extra lanes count as boulevard
      r.i = VICE_BLVD; r.inV = true; r.vx = bx + this.aw / 2; r.lx = clamp(x - bx, 20, this.aw - 20);
    }
    return r;
  }
  shore(y) { return this.beachX + VICE_BEACH_W + 55 * Math.sin(y / 520) + 25 * Math.sin(y / 230 + 1); }
  shoreSlope(y) { return 55 / 520 * Math.cos(y / 520) + 25 / 230 * Math.cos(y / 230 + 1); }
  onSand(x) { return x > this.beachX; }

  // Beach furniture in one cell: solid cabanas and lifeguard towers, knock-over umbrellas.
  furniture(a, b) {
    const key = a + ',' + b;
    let out = this.cells.get(key);
    if (out) return out;
    if (this.cells.size > 2000) this.cells.clear();
    out = [];
    const cols = Math.floor((VICE_BEACH_W - 160) / SAND_CELL);
    if (a >= 0 && a < cols) {
      const neon = this.d.palette.neon, k = hash2(a, b, 61);
      const x = this.beachX + 90 + (a + 0.5) * SAND_CELL + (hash2(a, b, 62) - 0.5) * 70;
      const y = (b + 0.5) * SAND_CELL + (hash2(a, b, 63) - 0.5) * 70;
      const color = neon[Math.floor(hash2(a, b, 64) * neon.length)];
      if (k < 0.32) {
        const flat = hash2(a, b, 65) < 0.5, w = flat ? 96 : 42, h = flat ? 42 : 96;
        out.push({ kind: 'cabana', x: x - w / 2, y: y - h / 2, w, h, color, height: 0.05 });
      } else if (k < 0.48) out.push({ kind: 'tower', x: x - 20, y: y - 20, w: 40, h: 40, color, height: 0.09 });
      else if (k < 0.86) {
        const n = 1 + Math.floor(hash2(a, b, 66) * 3);
        for (let q = 0; q < n; q++) {
          const an = hash2(a, b, 67) * TAU + q * TAU / 3, d = n > 1 ? 38 : 0;
          out.push({ kind: 'umbrella', id: key + ':' + q, x: x + Math.cos(an) * d, y: y + Math.sin(an) * d, r: 15, color: neon[Math.floor(hash2(a, b, 70 + q) * neon.length)] });
        }
      }
    }
    this.cells.set(key, out);
    return out;
  }
  eachFurniture(x0, y0, x1, y1, fn) {
    const bx = this.beachX + 90;
    for (let a = Math.floor((x0 - bx) / SAND_CELL) - 1; a <= Math.floor((x1 - bx) / SAND_CELL) + 1; a++)
      for (let b = Math.floor(y0 / SAND_CELL) - 1; b <= Math.floor(y1 / SAND_CELL) + 1; b++) for (const f of this.furniture(a, b)) fn(f);
  }

  collideCircle(x, y, r) {
    let best = null;
    const add = (nx, ny, depth) => { if (depth > 0 && (!best || depth > best.depth)) best = { nx, ny, depth }; };
    const box = (b) => {
      const dx = x - clamp(x, b.x, b.x + b.w), dy = y - clamp(y, b.y, b.y + b.h), d2 = dx * dx + dy * dy;
      if (d2 >= r * r) return;
      if (d2 > 1e-6) { const d = Math.sqrt(d2); add(dx / d, dy / d, r - d); return; }
      const dl = x - b.x, dr = b.x + b.w - x, dt = y - b.y, db = b.y + b.h - y, m = Math.min(dl, dr, dt, db);
      if (m === dl) add(-1, 0, m + r); else if (m === dr) add(1, 0, m + r); else add(0, m === dt ? -1 : 1, m + r);
    };
    if (x < this.beachX) {
      const ci = this.cellI(x), cj = this.cellJ(y);
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) if (!this.isPark(i)) box(this.blockRect(i, j));
    } else {
      this.eachFurniture(x - r, y - r, x + r, y + r, (f) => { if (f.kind !== 'umbrella') box(f); });
      const m = this.shoreSlope(y), len = Math.hypot(1, m);
      add(-1 / len, m / len, r - (this.shore(y) - x) / len);
    }
    add(1, 0, r - x); // bay wall
    return best;
  }
}
const makeMap = (d) => (d.harbor ? new HarborMap(d) : d.vice ? new ViceMap(d) : new CityMap(d));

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

// =====================================================================
// Garage. The Interceptor is the baseline every map is tuned around; the others trade against it.
// Cars unlock with career points: the total of every score ever banked, on any map.
// =====================================================================
const CARS = [
  {
    id: 'interceptor', name: 'INTERCEPTOR', need: 0, glow: 'pink', color: '#ff2bd6', trim: '#20e3ff', body: '#1a0626',
    armor: 3, charges: 2, maxCharges: 3, speed: BASE_MAX, corner: CORNER_SPEED, accel: ACCEL, turn: TURN, response: 14, nitro: NITRO_TIME, nitroMax: NITRO_MAX,
    r: 11, len: 32, wid: 17, mass: 1,
    bars: [0.7, 0.9], perk: 'Balanced all-rounder',
  },
  {
    id: 'volt', name: 'VOLT', need: 5000, glow: 'lime', color: '#c8ff3a', trim: '#20e3ff', body: '#0d1a08',
    armor: 2, charges: 4, maxCharges: 4, speed: 270, corner: 196, accel: 390, turn: 4.85, response: 15, nitro: NITRO_TIME, nitroMax: NITRO_MAX,
    r: 11, len: 34, wid: 17, mass: 1, magnet: { range: 420, every: 7 },
    bars: [0.95, 0.95], perk: 'Magnet grabs a nearby power-up every 7s',
  },
  {
    id: 'enforcer', name: 'ENFORCER', need: 75000, glow: 'red', color: '#ff3b4e', trim: '#ffe9e0', body: '#1f070b',
    armor: 4, charges: 2, maxCharges: 2, speed: 242, corner: 182, accel: 290, turn: 4.4, response: 10, nitro: 2.5, nitroMax: 390, // rams for longer, but gains no more ground than the others
    r: 13, len: 38, wid: 22, mass: 1.6, smash: true,
    bars: [0.55, 0.65], perk: 'Smashes through traffic · Longer Nitro Ram',
  },
];

// Heat levels 1..5
const HEAT = [
  null,
  { at: 0,   maxCops: 3, copSpeed: 222, spawnEvery: 3.4, swat: 0,    roadblockEvery: 0 },
  { at: 20,  maxCops: 3, copSpeed: 228, spawnEvery: 3.2, swat: 0,    roadblockEvery: 20 },
  { at: 45,  maxCops: 5, copSpeed: 242, spawnEvery: 2.6, swat: 0.25, roadblockEvery: 15 },
  { at: 105, maxCops: 7, copSpeed: 256, spawnEvery: 2.0, swat: 0.35, roadblockEvery: 11 },
  { at: 160, maxCops: 9, copSpeed: 270, spawnEvery: 1.5, swat: 0.45, roadblockEvery: 8 },
];

// Until the first car is unlocked, a run opens with fewer police: none, then one, then two.
const ROOKIE_COPS = [{ until: 4, max: 0 }, { until: 18, max: 1 }, { until: 32, max: 2 }];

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
const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const MUTE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';

// =====================================================================
// Audio — fully procedural Web Audio
// =====================================================================
const Sound = {
  ctx: null, master: null, muted: store.get('neonheat.muted', '0') === '1', noise: null,
  init() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    let c;
    try { c = new AC(); } catch (e) { return; } // no audio allowed here: play silently
    this.ctx = c;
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

    // Vice only: tyres sliding on sand (soft hiss) and the surf. Silent everywhere else.
    const bed = (type, freq, q) => {
      const n = c.createBufferSource(); n.buffer = buf; n.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = 0;
      n.connect(f); f.connect(g); g.connect(this.master); n.start();
      return g;
    };
    this.sandGain = bed('bandpass', 850, 0.6);
    this.surfGain = bed('lowpass', 750, 0.3);

    // Music bus: its own gain under the master, so the mute button covers it too.
    this.musicGain = c.createGain(); this.musicGain.gain.value = 0;
    this.musicFilter = c.createBiquadFilter(); this.musicFilter.type = 'lowpass'; this.musicFilter.frequency.value = 6000;
    this.musicGain.connect(this.musicFilter); this.musicFilter.connect(this.master);
    // Dotted-eighth echo for the Harbor lead (in time with the beat).
    this.echo = c.createDelay(1); this.echo.delayTime.value = 60 / 104 / 4 * 3;
    const fb = c.createGain(); fb.gain.value = 0.38;
    const wet = c.createGain(); wet.gain.value = 0.45;
    this.echo.connect(fb); fb.connect(this.echo); this.echo.connect(wet); wet.connect(this.musicGain);
  },

  // ---- Music: a looping synthwave groove in A minor (Am - F - C - G), 104 BPM.
  // Both maps share bass, chords and drums; each has its own lead and texture (see lead()).
  // Heat adds layers: kick at 2, drums and a driving pulse at 3, an arp at 4, busier hats at 5.
  music: { on: false, step: 0, next: 0, timer: null, level: 1, map: 'midtown' },
  startMusic() {
    if (!this.ctx) return;
    const m = this.music;
    this.echo.delayTime.value = 60 / this.bpm() / 4 * 3;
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
  bpm() { return this.music.map === 'vice' ? 116 : 104; }, // Vice runs a little quicker
  scheduleMusic() {
    const c = this.ctx, m = this.music;
    if (!c || !m.on) return;
    const s16 = 60 / this.bpm() / 4;
    if (m.next < c.currentTime - 0.2) m.next = c.currentTime + 0.05; // tab was asleep: skip ahead, don't burst
    while (m.next < c.currentTime + 0.25) { this.playStep(m.step, m.next); m.step = (m.step + 1) % 256; m.next += s16; }
  },
  playStep(step, t) {
    const L = this.music.level, harbor = this.music.map === 'harbor';
    const bar = Math.floor(step / 16) % 4, s = step % 16;
    const roots = [45, 41, 48, 43];               // A2 F2 C3 G2 (MIDI)
    const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
    const r = roots[bar];
    // Bass: driving eighths, octave jump on the off-beat (bright enough for phone/laptop speakers).
    if (s % 2 === 0) this.voice('sawtooth', hz(r + (s % 4 === 2 ? 12 : 0)), t, 0.17, 0.2, 1100);
    // Pad: one long chord per bar.
    if (s === 0) for (const n of chords[bar]) this.voice('sawtooth', hz(n), t, 2.2, 0.06, harbor ? 1300 : 2200, 0.2);
    this.lead(harbor, Math.floor(step / 16) % 8, s, t, chords[bar], hz);
    if (L >= 2 && s % 4 === 0) this.kick(t);
    if (L >= 3) {
      if (s % 2 === 1) this.hat(t, s % 4 === 3 ? 0.1 : 0.05);
      if (s === 4 || s === 12) this.snare(t);
      if (s % 2 === 1) this.voice('sawtooth', hz(r + 12), t, 0.12, 0.26, 2400); // fills the bass out to driving sixteenths
    }
    if (L >= 4 && s % 2 === 0) {
      const arp = [0, 7, 12, 15, 12, 7, 3, 7];
      const base = chords[bar][0] + 12;
      this.voice(harbor ? 'sawtooth' : 'square', hz(base + arp[(s / 2) % 8] - (arp[(s / 2) % 8] === 15 && bar % 2 ? 1 : 0)), t, 0.13, 0.06, 2600);
    }
    if (L >= 5 && s % 2 === 0) this.hat(t, 0.02);
  },
  // The part that tells the maps apart. Eight-bar phrases over the shared four-chord loop.
  lead(harbor, bar, s, t, chord, hz) {
    if (this.music.map === 'vice') {
      // Sunny, syncopated 80s lead with an echo, bouncing chord plucks and off-beat hats throughout.
      const tune = [{ 0: 76, 3: 79, 6: 81, 10: 79, 12: 76 }, { 0: 77, 3: 76, 6: 72, 10: 69, 12: 72 }, { 0: 79, 3: 76, 6: 79, 10: 84, 12: 79 }, { 0: 79, 3: 74, 6: 71, 10: 74, 14: 76 },
        { 0: 81, 3: 79, 6: 76, 8: 72, 12: 76 }, { 0: 81, 3: 77, 6: 72, 12: 77 }, { 0: 76, 3: 79, 6: 84, 10: 83, 12: 79 }, { 0: 83, 6: 79, 8: 74, 12: 71 }][bar];
      if (tune[s]) { this.voice('sawtooth', hz(tune[s]), t, 0.34, 0.1, 3400, 0.008, this.echo); this.voice('square', hz(tune[s] + 12), t, 0.16, 0.018, 5000); }
      if (s % 4 === 2) { for (const n of chord) this.voice('triangle', hz(n + 12), t, 0.12, 0.045, 4200); this.hat(t, 0.04); }
      return;
    }
    if (harbor) {
      // Slow, lonely melody with an echo, plus a faint clink of metal on the off-beats.
      const tune = [[[0, 76, 8], [8, 72, 7]], [[0, 69, 11], [12, 72, 4]], [[0, 67, 6], [8, 76, 8]], [[0, 74, 14]],
        [[0, 81, 8], [8, 79, 7]], [[0, 77, 8], [8, 72, 7]], [[0, 76, 6], [6, 74, 4], [10, 72, 6]], [[0, 71, 15]]][bar];
      for (const [at, n, len] of tune) if (at === s) this.voice('sawtooth', hz(n), t, len * 0.15, 0.11, 1700, 0.05, this.echo);
      if (s === 6 || (s === 14 && bar % 2)) for (const [k, v] of [[1, 0.035], [2.76, 0.022], [5.4, 0.01]]) this.voice('sine', hz(chord[s === 6 ? 2 : 1] + 12) * k, t, 0.5 / Math.sqrt(k), v, 9000);
      return;
    }
    // Bright four-note hook on the beat, answered by a second half, with off-beat city stabs.
    const hook = [[69, 72, 76, 74], [69, 72, 77, 76], [67, 72, 76, 79], [67, 71, 74, 79],
      [76, 72, 69, 72], [77, 76, 72, 69], [79, 76, 72, 76], [74, 71, 74, 67]][bar];
    if (s % 4 === 0) this.voice('triangle', hz(hook[s / 4] + 12), t, 0.32, 0.09, 4000);
    if (bar % 2 && (s === 6 || s === 14)) for (const n of chord) this.voice('square', hz(n + 12), t, 0.09, 0.022, 3200);
  },
  voice(type, f, t, dur, vol, cutoff, attack = 0.005, send = null) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.value = f;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cutoff;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.musicGain);
    if (send) g.connect(send);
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
  snare(t) { this.noiseHit(t, 'bandpass', 1800, 0.18, 0.42); this.voice('triangle', 190, t, 0.1, 0.1, 2000); },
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
    this.scrGain.gain.setTargetAtTime(o.sand ? 0 : o.drift * 0.1, t, 0.04);
    this.sandGain.gain.setTargetAtTime(o.sand ? o.drift * 0.04 + o.speed * 0.00008 : 0, t, 0.08);
    this.surfGain.gain.setTargetAtTime((o.surf || 0) * (0.075 + 0.045 * Math.sin(o.time * 0.7)), t, 0.4);
    this.scrFilter.frequency.setTargetAtTime(1700 + o.drift * 900, t, 0.05);
  },
  hush: false, // on the game over screen, so the scene behind it stays silent
  burst(dur, type, f0, f1, vol) {
    const c = this.ctx; if (!c || this.hush) return;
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
    const c = this.ctx; if (!c || this.hush) return;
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
  // Wall contact, by what was hit: concrete, a hollow steel box, or a dock rail.
  scrape(kind) {
    if (kind === 'rail') {
      this.burst(0.12, 'bandpass', 4200, 2600, 0.2);
      for (const [f, v] of [[920, 0.11], [2540, 0.06]]) this.tone('sine', f, f * 0.985, 0.3, v);
    } else if (kind) {
      const k = rand(0.92, 1.08) * (kind === 'container' ? 1 : 0.8); // sheds, tanks and crane legs ring lower
      for (const [f, d, v] of [[196, 0.55, 0.22], [431, 0.45, 0.13], [742, 0.32, 0.08], [1187, 0.22, 0.05]]) this.tone('triangle', f * k, f * k * 0.97, d, v);
      this.burst(0.09, 'bandpass', 2400, 900, 0.22);
    } else {
      this.burst(0.16, 'highpass', 3800, 2200, 0.24); // grit
      this.burst(0.1, 'bandpass', 1500, 700, 0.36);   // body
    }
  },
  // Near-miss horns: a quick double beep from a cab, one deep air-horn blast from a truck.
  horn(truck) {
    const c = this.ctx; if (!c) return;
    if (c.currentTime < (this.hornT || 0)) return;
    this.hornT = c.currentTime + 0.5;
    if (truck) for (const f of [233, 277, 349]) this.tone('sawtooth', f, f * 0.98, 0.5, 0.05, 0.05);
    else for (const at of [0.05, 0.19]) for (const f of [494, 622]) this.tone('square', f, f, 0.1, 0.055, at);
  },
  umbrella() { this.burst(0.16, 'bandpass', 1300, 420, 0.5); },
  steam() { this.burst(1.5, 'highpass', 5200, 2600, 0.13); },
  foghorn() {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.value = 620;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.5);
    g.gain.setValueAtTime(0.05, t + 1.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    for (const hz of [110, 110.7, 165]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(hz, t); o.frequency.setTargetAtTime(hz * 0.94, t + 1.7, 0.6); o.connect(f); o.start(t); o.stop(t + 3.5); }
    f.connect(g); g.connect(this.master);
  },
  graze() { this.burst(0.2, 'bandpass', 2600, 700, 0.4); this.tone('square', 230, 80, 0.14, 0.12); },
  chime() {
    [880, 1175, 1568].forEach((f, i) => this.tone('sine', f, f, 0.28, 0.16, i * 0.07));
    this.tone('triangle', 2349, 2349, 0.4, 0.05, 0.21);
  },
  nitro() { this.burst(1.3, 'highpass', 250, 3400, 0.35); this.tone('sawtooth', 80, 260, 1.1, 0.1); },
  magnet() { this.tone('sine', 340, 1250, 0.22, 0.12); this.tone('triangle', 680, 2500, 0.2, 0.04); },
  smash() { this.burst(0.28, 'lowpass', 1500, 180, 0.6); this.tone('square', 130, 45, 0.2, 0.16); },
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
let ctx = canvas.getContext('2d'); // swapped briefly to draw the garage pictures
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
  purple: makeGlow(178, 107, 255), yellow: makeGlow(255, 225, 77), lime: makeGlow(200, 255, 58), pink: makeGlow(255, 43, 214),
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
let map = makeMap(D);

// Every car keeps its own high score on every map. Scores from before the garage belong to the
// Interceptor, and Midtown uses the original key, so older scores carry over.
const bestKey = (d, car) => 'neonheat.best' + (car.id === 'interceptor' ? (d.id === 'midtown' ? '' : '.' + d.id) : '.' + d.id + '.' + car.id);
const bests = {}; // in-memory copy, so scores last the session even if storage is blocked
const loadBest = (d, car) => (bests[bestKey(d, car)] ??= parseInt(store.get(bestKey(d, car), '0'), 10) || 0);
function saveBest(d, car, score) { bests[bestKey(d, car)] = score; store.set(bestKey(d, car), score); }

// ---- Garage and career ----
// Everything also lives in memory, so the garage works for the session even if storage is blocked.
const toCount = (v) => Math.max(0, parseInt(v, 10) || 0);
const career = {
  // First visit since the garage was added: earlier high scores count towards the unlocks.
  points: toCount(store.get('neonheat.career', DISTRICTS.reduce((n, d) => n + loadBest(d, CARS[0]), 0))),
  unlocked: new Set(String(store.get('neonheat.unlocked', '')).split(',')),
};
function saveCareer() { // returns the cars this just unlocked
  const fresh = CARS.filter((c) => career.points >= c.need && !career.unlocked.has(c.id));
  for (const c of fresh) career.unlocked.add(c.id);
  store.set('neonheat.career', career.points);
  store.set('neonheat.unlocked', CARS.filter((c) => career.unlocked.has(c.id)).map((c) => c.id).join(','));
  return fresh;
}
function bankCareer(score) {
  career.points = Math.max(career.points, toCount(store.get('neonheat.career', 0))) + score; // another tab may have banked too
  return saveCareer();
}
saveCareer();
const isUnlocked = (c) => career.unlocked.has(c.id);
let CAR = CARS.find((c) => c.id === store.get('neonheat.car', '') && isUnlocked(c)) || CARS[0]; // car for the next run
let viewCar = CAR; // car shown on the start screen (may still be locked)

const G = {
  state: 'start', paused: false, time: 0, clock: 0,
  score: 0, wrecked: 0, wreckScore: 0, driftBonus: 0, driftChain: 0, driftIdle: 0,
  heat: 1, gadget: 'nitro', charges: 2, powerCD: 0, nitroT: 0,
  copSpawnT: 1.5, roadblockT: 6, cabSpawnT: 0, streetOrbT: 1, copCount: 0, repairT: REPAIR_FIRST, combo: 0, comboT: 0,
  shake: 0, overT: 0, overShown: false, reason: '',
};
const cam = { x: map.start.x, y: map.start.y };
let player = null;
let cops = [], cabs = [], orbs = [], puddles = [], emps = [], skids = [], particles = [], popups = [];
let pads = new Map();

function makePlayer() {
  const s = map.start;
  return {
    x: s.x, y: s.y, a: s.a, vx: Math.cos(s.a) * 150, vy: Math.sin(s.a) * 150,
    car: CAR, r: CAR.r, len: CAR.len, wid: CAR.wid, mass: CAR.mass, steer: 0, steerHold: 0, slip: 0, drifting: false,
    armor: CAR.armor, invuln: 0, alive: true, wheels: null,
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
  viceBroken.clear();
  harborNav.fogT = 12; harborNav.t = 0; harborNav.chase = harborNav.ahead = null;
  Object.assign(G, {
    rookie: !isUnlocked(CARS[1]), coachT: 0, steered: 0, powered: false,
    time: 0, clock: 0, score: 0, wrecked: 0, wreckScore: 0, driftBonus: 0, driftChain: 0, driftIdle: 0,
    heat: 1, gadget: 'nitro', charges: CAR.charges, powerCD: 0, nitroT: 0, magnetT: 1,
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
  if (k === 'ArrowUp' || k === 'ArrowDown') e.preventDefault(); // never scroll a page the game is embedded in
  if (Poki.busy) { e.preventDefault(); return; }
  if (G.userPaused) {
    if (k === 'm' || k === 'M') toggleMute();
    else if (k === 'Escape' || k === 'p' || k === 'P' || ((k === ' ' || k === 'Enter') && e.target !== ui.quit)) { e.preventDefault(); if (!e.repeat) resumeGame(); }
    return;
  }
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') { keys.left = true; e.preventDefault(); }
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.right = true; e.preventDefault(); }
  else if (k === ' ' || k === 'Spacebar') {
    e.preventDefault();
    if (G.state === 'play' && !e.repeat) usePower();
  } else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 'Enter' || k === 'r' || k === 'R') {
    // Enter on any other focused button belongs to that button.
    const other = k === 'Enter' && e.target.closest && e.target.closest('button') && e.target !== ui.play && e.target !== ui.restart;
    if (!other && !e.repeat && ((G.state === 'start' && k === 'Enter') || (G.state === 'over' && G.overShown))) { e.preventDefault(); startGame(); }
  } else if ((k === 'Escape' || k === 'p' || k === 'P') && G.state === 'play') { if (!e.repeat) pauseGame(); }
  else if (k === 'Escape' && G.state === 'over' && G.overShown) goToMenu();
});
window.addEventListener('keyup', (e) => {
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
});
// Switching tab or window, or clicking outside the game's frame: pause the run and stop all sound.
let away = false;
function syncAudio() {
  if (!Sound.ctx) return;
  if (document.hidden || away || G.userPaused || Poki.busy) Sound.ctx.suspend(); else Sound.ctx.resume();
}
const back = () => { if (away) { away = false; syncAudio(); } };
window.addEventListener('blur', () => { keys.left = keys.right = false; touchSides.clear(); away = true; pauseGame(); syncAudio(); });
window.addEventListener('focus', back);
window.addEventListener('pointerdown', back, true);
window.addEventListener('keydown', back, true);

window.addEventListener('wheel', (e) => { if (!e.target.closest || !e.target.closest('.screen')) e.preventDefault(); }, { passive: false });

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
  start: $('startScreen'), over: $('overScreen'), play: $('playBtn'), restart: $('restartBtn'), menu: $('menuBtn'),
  overDistrictBtn: $('overDistrictBtn'), overDistrict: $('overDistrict'),
  district: $('districtBtn'), districtName: $('districtName'), bestStart: $('bestStart'),
  finalScore: $('finalScore'), finalWrecked: $('finalWrecked'), finalBest: $('finalBest'), finalBestLabel: $('finalBestLabel'), bestLabel: $('bestLabel'),
  garage: $('garage'), cars: $('cars'), carStats: $('carStats'), carPerk: $('carPerk'), carGoal: $('carGoal'), carBar: $('carBar'),
  overCarBtn: $('overCarBtn'), overCar: $('overCar'), unlock: $('unlock'), careerLine: $('careerLine'),
  pauseBtn: $('pauseBtn'), pause: $('pauseScreen'), resume: $('resumeBtn'), quit: $('quitBtn'),
  coach: $('coach'), newBest: $('newBest'), reason: $('overReason'), hint: $('controlHint'), restartHint: $('restartHint'),
};
const hudCache = {};
function showStartBest() {
  ui.bestLabel.textContent = `${D.name} · ${viewCar.name} BEST`;
  ui.bestStart.textContent = fmt(loadBest(D, viewCar));
}

const touchFirst = window.matchMedia('(pointer: coarse)').matches; // laptops with a touchscreen still get the keyboard wording
if (touchFirst) {
  ui.hint.textContent = 'Press and hold the left or right side of the screen to steer · tap the big button for your power-up';
  ui.restartHint.textContent = 'Tap DISTRICT to pick the map for your next run';
}
showStartBest();
ui.districtName.textContent = ui.overDistrict.textContent = D.name;

function renderMute() {
  ui.mute.innerHTML = Sound.muted ? MUTE_OFF_SVG : MUTE_ON_SVG;
  ui.mute.classList.toggle('muted', Sound.muted);
  ui.mute.setAttribute('aria-label', Sound.muted ? 'Unmute sound' : 'Mute sound');
}
function toggleMute() { Sound.setMuted(!Sound.muted); renderMute(); }
renderMute();
ui.pauseBtn.innerHTML = PAUSE_SVG;
ui.mute.addEventListener('click', (e) => { e.stopPropagation(); Sound.init(); toggleMute(); ui.mute.blur(); });

ui.play.addEventListener('click', () => startGame());
ui.restart.addEventListener('click', () => startGame());
ui.menu.addEventListener('click', () => goToMenu());
function nextDistrict() {
  districtIdx = (districtIdx + 1) % DISTRICTS.length;
  store.set('neonheat.district', districtIdx);
  ui.districtName.textContent = ui.overDistrict.textContent = DISTRICTS[districtIdx].name;
}
ui.district.addEventListener('click', (e) => { nextDistrict(); setDistrict(districtIdx); if (e.detail) ui.district.blur(); });
// On the game over screen the crash scene keeps playing, so the new map loads on RESTART.
ui.overDistrictBtn.addEventListener('click', () => { nextDistrict(); ui.overDistrictBtn.blur(); });

function chooseCar(c) {
  viewCar = c;
  if (isUnlocked(c)) { CAR = c; store.set('neonheat.car', c.id); }
  showGarage();
}
const pips = (n, max = n) => '<i></i>'.repeat(n) + '<i class="off"></i>'.repeat(max - n); // empty slots can be filled during a run
const nextUnlock = () => CARS.find((c) => !isUnlocked(c));
function showGarage() {
  const c = viewCar, open = isUnlocked(c);
  for (const el of ui.cars.children) {
    const k = CARS[el.dataset.i];
    el.classList.toggle('sel', k === c);
    el.classList.toggle('locked', !isUnlocked(k));
    el.setAttribute('aria-pressed', k === c);
    el.setAttribute('aria-label', k.name + (isUnlocked(k) ? '' : ', locked'));
  }
  showStartBest();
  ui.garage.style.setProperty('--cc', c.color);
  ui.carStats.innerHTML = `<span>SPEED</span><u><i style="width:${c.bars[0] * 100}%"></i></u><span>ARMOR</span><em>${pips(c.armor)}</em>`
    + `<span>HANDLING</span><u><i style="width:${c.bars[1] * 100}%"></i></u><span>CHARGES</span><em>${pips(c.charges, c.maxCharges)}</em>`;
  ui.carPerk.textContent = c.perk;
  const goal = open ? nextUnlock() : c;
  ui.carGoal.classList.toggle('hidden', !goal); ui.carBar.parentNode.classList.toggle('hidden', !goal); // nothing left to unlock
  if (goal) {
    ui.carGoal.textContent = `${open ? 'NEXT: ' : ''}${goal.name} · ${fmt(career.points)} / ${fmt(goal.need)} CAREER POINTS`;
    ui.carBar.style.width = clamp(career.points / goal.need, 0, 1) * 100 + '%';
  }
  ui.play.disabled = !open;
  ui.play.textContent = open ? 'PLAY' : 'LOCKED';
  ui.overCar.textContent = CAR.name;
  ui.overCarBtn.classList.toggle('hidden', CARS.filter(isUnlocked).length < 2);
}
function buildGarage() {
  CARS.forEach((c, i) => {
    const b = document.createElement('button'), art = document.createElement('canvas'), name = document.createElement('span');
    b.className = 'car'; b.dataset.i = i; b.style.setProperty('--cc', c.color);
    art.width = 168; art.height = 100; name.textContent = c.name;
    b.append(art, name); ui.cars.append(b);
    b.addEventListener('click', () => { chooseCar(c); b.blur(); });
    const main = ctx;
    ctx = art.getContext('2d');
    ctx.translate(84, 50); ctx.scale(3.3, 3.3);
    drawCar({ x: 0, y: 0, a: 0, len: c.len, wid: c.wid }, carStyle(c, false));
    ctx = main;
  });
  showGarage();
}
ui.overCarBtn.addEventListener('click', () => {
  const own = CARS.filter(isUnlocked);
  chooseCar(own[(own.indexOf(CAR) + 1) % own.length]);
  ui.overCarBtn.blur();
});

// ---- Pause ----
function pauseGame() {
  if (G.state !== 'play' || G.userPaused) return;
  G.userPaused = G.paused = true;
  keys.left = keys.right = false; touchSides.clear();
  syncAudio();
  ui.pause.classList.remove('hidden');
  ui.pauseBtn.classList.add('hidden'); ui.power.classList.add('hidden');
  if (!isTouch) ui.resume.focus({ preventScroll: true });
  Poki.stop();
}
function closePause() {
  G.userPaused = G.paused = false;
  last = performance.now();
  away = false; syncAudio();
  ui.pause.classList.add('hidden');
  ui.resume.blur(); ui.quit.blur();
}
function resumeGame() {
  if (!G.userPaused) return;
  closePause();
  ui.pauseBtn.classList.remove('hidden'); ui.power.classList.toggle('hidden', !isTouch);
  Poki.start();
}
// Leaving mid-run still banks the score.
function quitRun() {
  if (!G.userPaused) return;
  closePause();
  const score = Math.floor(G.score);
  if (score > loadBest(D, player.car)) saveBest(D, player.car, score);
  bankCareer(score);
  Sound.stopMusic(0.2);
  goToMenu();
}
ui.pauseBtn.addEventListener('click', () => { ui.pauseBtn.blur(); pauseGame(); });
ui.resume.addEventListener('click', () => resumeGame());
ui.quit.addEventListener('click', () => quitRun());

function goToMenu() {
  viewCar = CAR; showGarage();
  resetRun();
  setDistrict(districtIdx);
  player.alive = false;
  for (let k = 0; k < 10; k++) spawnCab(cam.x, cam.y, true);
  G.state = 'start'; Sound.hush = false;
  Sound.update({ speed: 0, nitro: false, active: false, heat: 1, time: 0, siren: 0, drift: 0 });
  ui.pauseBtn.classList.add('hidden'); ui.coach.className = 'coach';
  ui.over.classList.add('hidden'); ui.hud.classList.add('hidden'); ui.power.classList.add('hidden');
  ui.start.classList.remove('hidden');
  ui.menu.blur();
}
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
  D = DISTRICTS[idx]; PAL = D.palette; map = makeMap(D); harborNav.chase = null;
  ui.districtName.textContent = D.name;
  showStartBest();
  cabs = []; cam.x = map.start.x; cam.y = map.start.y;
}

function startGame() {
  if (G.state === 'play') return;
  if (G.state === 'start' && !isUnlocked(viewCar)) { Sound.denied(); return; } // previewing a locked car
  if (Poki.busy) return;
  if (G.state === 'over') Poki.between(beginRun); else beginRun();
}
function beginRun() {
  Sound.hush = away = false;
  Sound.init();
  try { window.focus(); } catch (e) { /* ignore */ } // an ad may have taken the keyboard
  if (D !== DISTRICTS[districtIdx]) setDistrict(districtIdx);
  resetRun();
  Sound.music.level = 1; Sound.music.map = D.id;
  Sound.startMusic();
  G.state = 'play';
  ui.start.classList.add('hidden');
  ui.over.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.power.classList.toggle('hidden', !isTouch);
  for (const k in hudCache) delete hudCache[k];
  ui.play.blur(); ui.restart.blur();
  ui.pauseBtn.classList.remove('hidden');
  showBanner(D.name + ' · RUN!');
  Poki.start();
  if (document.hidden) pauseGame(); // the tab was switched away during an ad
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

// First runs only: show the controls until they have been used once.
function coach(dt) {
  let show = '';
  if (G.rookie && G.state === 'play') {
    if (steerInput()) G.steered += dt;
    if (G.steered < 0.4 && G.time < 8) show = 'steer';
    else if (!G.powered && G.charges > 0 && G.coachT < 5) {
      if (G.coachT > 0 || cops.some((c) => !c.wrecked && Math.hypot(c.x - player.x, c.y - player.y) < 260)) { G.coachT += dt; show = 'power'; }
    }
  }
  if (hudCache.coach !== show) { hudCache.coach = show; ui.coach.className = 'coach' + (touchFirst ? ' touch ' : ' ') + show; }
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
    ui.armor.innerHTML = Array.from({ length: player.car.armor }, (_, i) => `<span class="${i >= player.armor ? 'off' : ''}"></span>`).join('');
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
    for (let i = 0; i < player.car.maxCharges; i++) p += `<i class="${i < G.charges ? '' : 'off'}"></i>`;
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
  ui.pauseBtn.classList.add('hidden');
  Poki.stop();
  G.unlocks = bankCareer(G.score); // saved at the crash, so closing the page early loses nothing
  Sound.stopMusic(1.2);
  updateHud();
}

function showGameOver() {
  G.overShown = true; Sound.hush = true;
  const score = Math.floor(G.score);
  const car = player.car, isBest = score > loadBest(D, car);
  if (isBest) saveBest(D, car, score);
  ui.finalScore.textContent = fmt(score);
  ui.finalWrecked.textContent = fmt(G.wrecked);
  ui.finalBest.textContent = fmt(loadBest(D, car));
  ui.finalBestLabel.textContent = `${D.name} · ${car.name} BEST`;
  ui.newBest.classList.toggle('hidden', !isBest);
  ui.reason.textContent = G.reason;
  const next = nextUnlock();
  ui.unlock.textContent = G.unlocks.map((c) => c.name).join(' + ') + ' UNLOCKED!';
  ui.unlock.classList.toggle('hidden', !G.unlocks.length);
  ui.careerLine.textContent = next ? `NEXT CAR: ${next.name} · ${fmt(career.points)} / ${fmt(next.need)}` : '';
  ui.careerLine.classList.toggle('hidden', !next);
  showGarage();
  ui.over.classList.remove('hidden');
  ui.power.classList.add('hidden');
  if (!isTouch) ui.restart.focus({ preventScroll: true });
}

function usePower() {
  G.powered = true;
  if (!player.alive || G.powerCD > 0) return;
  if (G.charges <= 0) { Sound.denied(); return; }
  G.charges -= 1;
  G.powerCD = 0.35;
  const p = player;
  const fx = Math.cos(p.a), fy = Math.sin(p.a);
  if (G.gadget === 'nitro') {
    G.nitroT = p.car.nitro;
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
    // Applies instantly; never exceeds the car's armor (a full tank pays a small bonus instead).
    if (player.armor < player.car.armor) {
      player.armor = Math.min(player.car.armor, player.armor + 1);
      popup(player.x, player.y - 26, '+1 ARMOR', ORB_COLORS.repair);
    } else {
      G.wreckScore += 100;
      popup(player.x, player.y - 26, 'ARMOR FULL +100', ORB_COLORS.repair);
    }
    return;
  }
  if (G.charges >= player.car.maxCharges && (type === 'charge' || type === G.gadget)) {
    popup(player.x, player.y - 26, 'CHARGES FULL', ORB_COLORS[type]);
  } else if (type === 'charge') {
    G.charges = Math.min(player.car.maxCharges, G.charges + 1);
    popup(player.x, player.y - 26, '+1 CHARGE', ORB_COLORS.charge);
  } else if (type === G.gadget) {
    G.charges = Math.min(player.car.maxCharges, G.charges + 1);
    popup(player.x, player.y - 26, '+1 ' + GADGETS[type].name, ORB_COLORS[type]);
  } else {
    G.gadget = type;
    G.charges = Math.max(G.charges, 1);
    popup(player.x, player.y - 26, GADGETS[type].name, ORB_COLORS[type]);
  }
}
// Volt's magnet. It skips orbs that would be wasted, and ones that would swap out a loaded
// power-up, so what you carry stays your choice. Grabbing those by driving over them still works.
function magnetWants(o) {
  if (o.type === 'repair') return player.armor < player.car.armor;
  if (o.type === 'charge' || o.type === G.gadget) return G.charges < player.car.maxCharges;
  return G.charges === 0;
}
function magnetTick(dt) {
  const p = player, m = p.car.magnet;
  G.magnetT = Math.max(0, G.magnetT - dt);
  if (G.magnetT <= 0 && !orbs.some((o) => o.pull && o.life > 0)) {
    let best = null, bd = m.range;
    for (const o of orbs) {
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (o.life > 0 && d < bd && magnetWants(o)) { best = o; bd = d; }
    }
    if (best) { best.pull = 1; G.magnetT = m.every; Sound.magnet(); }
  }
  for (const o of orbs) {
    if (!o.pull || o.life <= 0) continue;
    o.pull += dt; o.life = Math.max(o.life, 3.2);
    const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy) || 1, s = Math.min(d, 620 * o.pull * dt);
    o.x += dx / d * s; o.y += dy / d * s;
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
  if (map.harbor) return harborStreetOrb(type);
  if (map.vice) return viceStreetOrb(type);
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
  if (map.harbor && onScreen(c.x, c.y, 100)) Sound.steam();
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
  if (map.harbor) return harborSpawnCop(type);
  if (map.vice) return viceSpawnCop(type);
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
  if (map.harbor) return harborRoadblock();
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
    const roadW = vertical ? (map.roadWidth ? map.roadWidth(i) : map.aw) : map.sw;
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
  if (map.harbor) return harborSpawnTruck(fx, fy, anywhere);
  if (map.vice) return viceSpawnCar(fx, fy, anywhere);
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
// Harbor gameplay: police routing, trucks and spawning
// =====================================================================
const harborNav = { t: 0, chase: null, ahead: null, fogT: 12 };
const carNear = (x, y, r) => cops.some((c) => Math.hypot(c.x - x, c.y - y) < r) || cabs.some((c) => Math.hypot(c.x - x, c.y - y) < r + (c.half || 0));

function harborTick(dt) {
  const p = player;
  if (G.state === 'play' && (harborNav.fogT -= dt) <= 0) { Sound.foghorn(); harborNav.fogT = rand(28, 50); }
  harborNav.t -= dt;
  if (harborNav.t <= 0 || !harborNav.chase) {
    harborNav.t = 0.25;
    harborNav.chase = map.field(p.x, p.y);
    harborNav.ahead = map.field(p.x + p.vx * 1.5, p.y + p.vy * 1.5);
  }
}

// Far away, police follow the docks and bridges. Within 260 units and with a clear run they
// drive straight at the player.
function harborCopAngle(c) {
  const p = player;
  const dist = Math.hypot(p.x - c.x, p.y - c.y);
  c.tDist = dist;
  c.locked = p.alive && dist < 260 && map.clearLine(c.x, c.y, p.x, p.y);
  if (c.locked) return Math.atan2(p.y + p.vy * 0.45 - c.y, p.x + p.vx * 0.45 - c.x);
  if (c.aim && G.time < c.aimT) return Math.atan2(c.aim.y - c.y, c.aim.x - c.x);
  const field = c.role !== 'chase' && dist > 300 ? harborNav.ahead : harborNav.chase;
  let cx = Math.floor(c.x / NAV), cy = Math.floor(c.y / NAV), d = field ? field.at(cx, cy) : -1;
  if (field && d < 0) { // clipping an edge: step back onto the nearest open cell
    let best = 99;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const v = field.at(cx + a, cy + b), m = a * a + b * b;
      if (v >= 0 && m < best) { best = m; d = v; c.aim = { x: (cx + a + 0.5) * NAV, y: (cy + b + 0.5) * NAV }; }
    }
    if (d < 0) { c.lost = (c.lost || 0) + 1; return c.a; }
    c.aimT = G.time + 0.1;
    return Math.atan2(c.aim.y - c.y, c.aim.x - c.x);
  }
  if (!field) return c.a;
  c.lost = 0;
  if (d === 0) return Math.atan2(p.y - c.y, p.x - c.x);
  let aim = null;
  for (let k = 0; k < 9 && d > 0; k++) {
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (field.at(cx + a, cy + b) === d - 1) { cx += a; cy += b; d--; break; }
    const x = (cx + 0.5) * NAV, y = (cy + 0.5) * NAV;
    if (aim && !map.clearLine(c.x, c.y, x, y)) break;
    aim = { x, y };
  }
  c.aim = aim; c.aimT = G.time + 0.1;
  return Math.atan2(aim.y - c.y, aim.x - c.x);
}
// Brake for a dock edge ahead, unless locked on to the player.
function harborCopPace(c) {
  return !c.locked && map.waterAt(c.x + c.vx * 0.32, c.y + c.vy * 0.32) ? 0.4 : 1;
}

// A random roomy spot at distance d0..d1 from the player, optionally in front of them.
function harborSpot(d0, d1, spread, hidden) {
  const p = player, heading = Math.atan2(p.vy, p.vx);
  for (let t = 0; t < 30; t++) {
    const ang = t < 20 && spread ? heading + rand(-spread, spread) : rand(0, TAU), d = rand(d0, d1);
    const cx = Math.floor((p.x + Math.cos(ang) * d) / NAV), cy = Math.floor((p.y + Math.sin(ang) * d) / NAV);
    const x = (cx + 0.5) * NAV, y = (cy + 0.5) * NAV;
    if (!map.roomy(cx, cy) || (hidden && onScreen(x, y, 60)) || carNear(x, y, 60)) continue;
    if (harborNav.chase && harborNav.chase.at(cx, cy) < 0) continue; // must be reachable
    return { x, y, cx, cy };
  }
  return null;
}
function harborSpawnCop(type) {
  const s = harborSpot(620, 1000, Math.random() < (G.heat >= 3 ? 0.65 : 0.4) ? 1.2 : 0, true);
  if (!s) return false;
  const c = makeCop(s.x, s.y, 0, type);
  c.role = ROLE_CYCLE[G.copCount++ % ROLE_CYCLE.length];
  c.a = harborCopAngle(c);
  c.vx = Math.cos(c.a) * 120; c.vy = Math.sin(c.a) * 120;
  cops.push(c);
  return true;
}
function harborStreetOrb(type) {
  const s = harborSpot(320, 760, 1.1, false);
  if (!s || orbs.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 60) || map.padsIn(s.x - 60, s.y - 60, s.x + 60, s.y + 60).length) return false;
  type = type || randomOrbType();
  orbs.push({ x: s.x, y: s.y, type, life: 30, t: 0, street: true, repair: type === 'repair' });
  sparks(s.x, s.y, 10, '#ffffff', 120);
  return true;
}
// Roadblocks close off a pier (never the bridge itself) or a quay road ahead of the player.
function harborRoadblock() {
  const p = player, sp = Math.hypot(p.vx, p.vy);
  if (sp < 120) return false;
  const vertical = Math.abs(p.vy) > Math.abs(p.vx), spots = [];
  if (Math.max(Math.abs(p.vx), Math.abs(p.vy)) / sp < 0.85) return false;
  const i = Math.floor(p.x / TW), j = Math.floor(p.y / TH);
  if (vertical) {
    const lane = PIERS.find((c) => Math.abs(mod(p.x, TW) - c.x) < 75);
    if (!lane) return false;
    for (let k = -1; k <= 1; k++) for (const v of lane.blocks) spots.push({ x: i * TW + lane.x, y: (j + k) * TH + v, w: 140 });
  } else {
    const lane = QUAY_Y.find((c) => Math.abs(mod(p.y, TH) - c) < 65);
    if (!lane) return false;
    for (let k = -1; k <= 1; k++) for (const u of [520, 860, 1320, 1700]) spots.push({ x: (i + k) * TW + u, y: j * TH + lane, w: 130 });
  }
  for (const s of spots) {
    const ahead = vertical ? (s.y - p.y) * Math.sign(p.vy) : (s.x - p.x) * Math.sign(p.vx);
    if (ahead < 380 || ahead > 1100 || onScreen(s.x, s.y, 40) || carNear(s.x, s.y, 120)) continue;
    const side = Math.random() < 0.5 ? -1 : 1, phase = rand(0, TAU);
    for (let k = 0; k < 3; k++) {
      const off = side * (s.w / 2 - 15 - k * 29);
      const x = vertical ? s.x + off : s.x, y = vertical ? s.y : s.y + off;
      const c = makeCop(x, y, vertical ? (k % 2 ? 0 : Math.PI) : (k % 2 ? Math.PI / 2 : -Math.PI / 2), 'block');
      c.sway = { bx: x, by: y, ax: vertical ? -side : 0, ay: vertical ? 0 : -side, t: phase };
      cops.push(c);
    }
    return true;
  }
  return false;
}
// Cargo trucks and vans crawl along the quay roads, which run unbroken across the canals.
function harborSpawnTruck(fx, fy, anywhere) {
  for (let t = 0; t < 12; t++) {
    const d = anywhere ? rand(150, 1000) : rand(650, 1100), ang = rand(0, TAU);
    const x = fx + Math.cos(ang) * d, v = QUAY_Y[Math.random() < 0.5 ? 0 : 1], east = Math.random() < 0.5;
    const y = Math.round((fy + Math.sin(ang) * d - v) / TH) * TH + v + (east ? 30 : -30);
    if (Math.abs(y - fy) > 1150 || (!anywhere && onScreen(x, y, 60)) || carNear(x, y, 110)) continue;
    if (player && player.alive && Math.hypot(x - player.x, y - player.y) < 200) continue;
    const van = Math.random() < 0.4, neon = PAL.neon;
    const c = makeCab(x, y, east ? 0 : Math.PI);
    Object.assign(c, { truck: true, van, speed: east ? 95 : 82, len: van ? 40 : 66, wid: van ? 20 : 24, r: van ? 10 : 12, mass: van ? 2 : 4, color: neon[Math.floor(Math.random() * neon.length)], nmMin: 190 });
    c.half = c.len / 2 - c.r;
    c.vx = Math.cos(c.a) * c.speed; c.vy = 0;
    cabs.push(c);
    return true;
  }
  return false;
}
// Nearest point on a long vehicle's spine, as an offset from its centre (cars: zero).
function spine(c, x, y) {
  if (!c.half) return { x: 0, y: 0 };
  const fx = Math.cos(c.a), fy = Math.sin(c.a), s = clamp((x - c.x) * fx + (y - c.y) * fy, -c.half, c.half);
  return { x: fx * s, y: fy * s };
}
function resolveTraffic(a, c) {
  if (!c.half) return resolvePair(a, c);
  const o = spine(c, a.x, a.y);
  c.x += o.x; c.y += o.y;
  const res = resolvePair(a, c);
  c.x -= o.x; c.y -= o.y;
  return res;
}

// =====================================================================
// Vice gameplay: beach furniture, traffic, spawning and police on the sand
// =====================================================================
const viceBroken = new Map(); // umbrella id -> { t, vx, vy } once knocked over this run
const onSand = (o) => !!map.vice && map.onSand(o.x);

function viceTick(dt) {
  const knock = (o) => {
    if (!onSand(o)) return;
    map.eachFurniture(o.x, o.y, o.x, o.y, (f) => {
      if (f.kind !== 'umbrella' || viceBroken.has(f.id) || Math.hypot(f.x - o.x, f.y - o.y) > f.r + o.r) return;
      viceBroken.set(f.id, { t: 0, vx: o.vx * 0.7 + rand(-60, 60), vy: o.vy * 0.7 + rand(-60, 60) });
      o.vx *= 0.93; o.vy *= 0.93; // light obstacle: costs a little speed, never armor
      sparks(f.x, f.y, 6, f.color, 120);
      if (onScreen(f.x, f.y, 60)) Sound.umbrella();
    });
  };
  if (player.alive) knock(player);
  for (const c of cops) {
    if (c.static || c.wrecked) continue;
    knock(c);
    if (!onSand(c)) { c.track = null; continue; }
    c.trackT = (c.trackT || 0) - dt;
    if (c.trackT <= 0) {
      if (c.track && onScreen(c.x, c.y, 120)) skids.push({ x1: c.track.x, y1: c.track.y, x2: c.x, y2: c.y, life: SKID_LIFE * 0.7, sand: true });
      c.track = { x: c.x, y: c.y }; c.trackT = 0.06;
    }
  }
  for (const b of viceBroken.values()) b.t += dt;
}

// A free spot d0..d1 from the player: a street corner in the city, open sand on the beach.
function viceSpot(d0, d1, spread, hidden) {
  const p = player, heading = Math.atan2(p.vy, p.vx);
  for (let t = 0; t < 30; t++) {
    const ang = t < 20 && spread ? heading + rand(-spread, spread) : rand(0, TAU), d = rand(d0, d1);
    let x = p.x + Math.cos(ang) * d, y = p.y + Math.sin(ang) * d;
    if (x < 0) continue;
    if (x < map.beachX) {
      const i = clamp(Math.round((x - map.aw / 2) / map.PX), 0, VICE_COLS), j = Math.round((y - map.sw / 2) / map.PY);
      ({ x, y } = map.padPos(i, j));
    } else if (x > map.shore(y) - 70 || map.collideCircle(x, y, 34)) continue;
    if (Math.hypot(x - p.x, y - p.y) < d0 * 0.75 || (hidden && onScreen(x, y, 60)) || carNear(x, y, 60)) continue;
    return { x, y };
  }
  return null;
}
function viceSpawnCop(type) {
  const s = viceSpot(620, 1000, Math.random() < (G.heat >= 3 ? 0.65 : 0.4) ? 1.2 : 0, true);
  if (!s) return false;
  const a = Math.atan2(player.y - s.y, player.x - s.x), c = makeCop(s.x, s.y, a, type);
  c.role = ROLE_CYCLE[G.copCount++ % ROLE_CYCLE.length];
  c.vx = Math.cos(a) * 120; c.vy = Math.sin(a) * 120;
  cops.push(c);
  return true;
}
function viceStreetOrb(type) {
  const s = viceSpot(320, 760, 0.9, false);
  if (!s || orbs.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 60)) return false;
  if (s.x < map.beachX && map.isPad(map.cellI(s.x), map.cellJ(s.y))) return false;
  type = type || randomOrbType();
  orbs.push({ x: s.x, y: s.y, type, life: 30, t: 0, street: true, repair: type === 'repair' });
  sparks(s.x, s.y, 10, '#ffffff', 120);
  return true;
}
// Coupes and convertibles keep to the city streets, turning at the bayfront and Ocean Drive.
function viceSpawnCar(fx, fy, anywhere) {
  for (let t = 0; t < 12; t++) {
    const ang = rand(0, TAU), d = anywhere ? rand(150, 1000) : rand(650, 1100);
    const i = map.cellI(fx + Math.cos(ang) * d), j = map.cellJ(fy + Math.sin(ang) * d);
    if (i < 0 || i > VICE_COLS) continue;
    let x, y, a;
    if (i === VICE_COLS || Math.random() < 0.5) {
      const north = i === 0 || (i !== VICE_COLS && Math.random() < 0.5); // the two edge roads run one way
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
    const c = makeCab(x, y, a), neon = PAL.neon;
    c.coupe = true; c.open = Math.random() < 0.5; c.color = neon[Math.floor(Math.random() * neon.length)];
    cabs.push(c);
    return true;
  }
  return false;
}
function viceSteerCar(c, dt) {
  const R = 30;
  if (c.turn == null) {
    if (Math.abs(Math.sin(c.a)) > 0.5) return;
    const east = Math.cos(c.a) > 0;
    if (east && c.x >= VICE_COLS * map.PX + map.aw / 4 - R) c.turn = Math.PI / 2;
    else if (!east && c.x <= map.aw * 0.75 + R) c.turn = Math.PI * 1.5;
    if (c.turn == null) return;
    c.a = east ? 0 : Math.PI;
  }
  c.a = Math.min(c.turn, c.a + c.speed / R * dt);
  if (c.a >= c.turn) { c.a = c.turn > 3 ? -Math.PI / 2 : c.turn; c.turn = null; }
}

// Police on Ocean Drive or the sand. Returns null when the normal street navigation applies.
function viceCopAngle(c) {
  if (c.x < map.beachX - map.aw) return null;
  const t = viceClamp(copTarget(c));
  c.tDist = Math.hypot(t.x - c.x, t.y - c.y);
  let tx = t.x, ty = t.y;
  if (t.x < map.beachX - map.aw) { // back into the city: aim for a street, not the side of a hotel
    if (c.x <= map.beachX) return null;
    tx = map.beachX - map.aw / 2;
    ty = Math.round((c.y + clamp(t.y - c.y, -300, 300) * 0.5 - map.sw / 2) / map.PY) * map.PY + map.sw / 2;
  }
  const want = Math.atan2(ty - c.y, tx - c.x), reach = Math.min(110, c.tDist);
  for (const off of [0, 0.45, -0.45, 0.9, -0.9]) { // swing around cabanas and towers
    const a = want + off * c.side;
    let clear = true;
    for (let d = 30; clear && d <= reach; d += 25) if (map.collideCircle(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, c.r)) clear = false;
    if (clear) return a;
  }
  return want;
}
function viceClamp(t) { t.x = clamp(t.x, map.aw / 2, map.shore(t.y) - 45); return t; }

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
      Sound.scrape(hit.kind);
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
  p.steer += (input - p.steer) * Math.min(1, dt * p.car.response);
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
  const sand = onSand(p);
  const max = (nitro ? p.car.nitroMax : p.car.speed) * (sand ? SAND_SPEED : 1);

  // Corner assist: holding a turn eases off to CORNER_SPEED so the car fits the cross streets.
  const cornering = !nitro && Math.abs(input) > 0.5;
  const cap = cornering ? Math.min(max, p.car.corner) : max;
  if (p.bumpT > 0) vf *= Math.exp(-5 * dt); // rolling back off a roadblock: engine off
  else if (vf < cap) vf += (nitro ? ACCEL * 2.4 : p.car.accel) * dt;
  else vf += (cap - vf) * Math.min(1, dt * (cornering ? 9 : 2.5));

  if (Math.abs(input) > 0.5 && speed > 160) p.steerHold = Math.min(1, p.steerHold + dt * 1.2);
  else p.steerHold = Math.max(0, p.steerHold - dt * 3);

  // High grip keeps corners tight; holding a turn loosens it slightly for a controlled drift.
  const grip = p.bumpT > 0 || onWall ? 3 : lerp(26, 13, p.steerHold) * (sand ? SAND_GRIP : 1);
  vl *= Math.exp(-grip * dt);
  const slipF = clamp(Math.abs(vl) / 150, 0, 1);
  vf -= vf * 0.18 * slipF * dt;

  // Steering never dies completely at low speed, so a stopped car can always turn itself out.
  const turnF = p.bumpT > 0 ? 1 : clamp(Math.abs(vf) / 90, input ? 0.6 : 0, 1);
  if (onWall) p.a += clamp(angDiff(p.a, p.wall.angle), -8 * dt, 8 * dt);
  else p.a += p.steer * p.car.turn * turnF * dt;

  // Straighten assist: with no steering input, ease onto the nearest road axis and away from curbs.
  if (input === 0 && Math.abs(p.steer) < 0.25) {
    const axis = Math.round(p.a / (Math.PI / 2)) * (Math.PI / 2);
    const off = angDiff(p.a, axis);
    if (Math.abs(off) < ASSIST_ANGLE) {
      p.a += off * Math.min(1, dt * 8);
      if (map.harbor) {
        const c = Math.cos(p.a), n = Math.sin(p.a), vert = Math.abs(n) > Math.abs(c);
        const dx = vert ? 0 : Math.sign(c), dy = vert ? Math.sign(n) : 0;
        if (Math.max(Math.abs(c), Math.abs(n)) > 0.9) {
          const push = map.edgePush(p.x, p.y, dx, dy) * Math.min(1, dt * 4);
          p.x -= dy * push; p.y += dx * push;
        }
      }
      const rd = map.harbor ? { park: true } : map.roadInfo(p.x, p.y);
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
  if ((sand && speed > 60) || (p.slip > 0.24 && speed > 130)) { // tyres always leave tracks in sand
    const bx = p.x - fx * p.len * 0.32, by = p.y - fy * p.len * 0.32;
    const w = p.wid * 0.42;
    const L = [bx - rx * w, by - ry * w], R = [bx + rx * w, by + ry * w];
    if (p.wheels) {
      skids.push({ x1: p.wheels[0][0], y1: p.wheels[0][1], x2: L[0], y2: L[1], life: SKID_LIFE, sand });
      skids.push({ x1: p.wheels[1][0], y1: p.wheels[1][1], x2: R[0], y2: R[1], life: SKID_LIFE, sand });
      if (skids.length > 1400) skids.splice(0, skids.length - 1400);
    }
    p.wheels = [L, R];
    if (sand) {
      if (p.slip > 0.2 && Math.random() < 0.5) addParticle({ x: bx, y: by, vx: rand(-35, 35), vy: rand(-35, 35), life: 0.7, max: 0.7, size: rand(3, 6), color: 'rgba(217,166,90,0.28)', glow: false, drag: 1.5, grow: 14 });
    } else if (Math.random() < 0.35) addParticle({ x: bx, y: by, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.8, max: 0.8, size: rand(4, 8), color: 'rgba(170,175,210,0.12)', glow: false, drag: 1, grow: 18 });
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
  if (map.harbor) return harborCopAngle(c);
  const beach = map.vice ? viceCopAngle(c) : null;
  if (beach !== null) return beach;
  const t = map.vice ? viceClamp(copTarget(c)) : copTarget(c);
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
      const chaseSpeed = Math.max(c.maxSpeed, player.car.speed * 1.1);
      const catchUp = lerp(1, chaseSpeed / c.maxSpeed, clamp((pd - 300) / 200, 0, 1));
      // Interceptors/flankers that reach their spot ease off and wait.
      const arrive = c.role !== 'chase' && c.tDist < 70 ? 0.3 : 1;
      const peel = c.hitCD > 0.8 ? 0.5 : 1;
      const target = c.maxSpeed * (ad > 1.2 ? 0.45 : ad > 0.6 ? 0.72 : 1) * catchUp * arrive * peel * (map.harbor ? harborCopPace(c) : 1) * (onSand(c) ? SAND_SPEED : 1) * (G.state === 'over' ? 0.5 : 1);
      if (vf < target) vf += (c.type === 'swat' ? 330 : 420) * dt;
      else vf -= 900 * dt;
      vf = Math.max(vf, -60);
    }
    vl *= Math.exp(-(onSand(c) ? 8 * SAND_GRIP : 8) * dt);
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
    skids.push({ x1: c.x, y1: c.y, x2: c.x - c.vx * dt, y2: c.y - c.vy * dt, life: SKID_LIFE * 0.7, sand: onSand(c) });
  }
}

function updateCab(c, dt) {
  if (c.knocked) {
    c.knockT += dt;
    c.vx *= Math.exp(-1.6 * dt); c.vy *= Math.exp(-1.6 * dt);
    c.a += c.spinV * dt; c.spinV *= Math.exp(-2 * dt);
  } else {
    if (map.vice) viceSteerCar(c, dt);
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
    if (map.vice) cam.x = clamp(cam.x, 200, map.beachX + 150);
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

  coach(dt);
  updatePlayer(dt);
  for (const c of cops) updateCop(c, dt);
  for (const c of cabs) updateCab(c, dt);
  if (map.harbor) harborTick(dt);
  if (map.vice) viceTick(dt);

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
      const sp = spine(c, p.x, p.y);
      const dx = c.x + sp.x - p.x, dy = c.y + sp.y - p.y;
      if (dx * dx + dy * dy >= min * min) continue;
      const cfx = Math.cos(c.a), cfy = Math.sin(c.a);
      const vx = p.vx, vy = p.vy;
      const res = resolveTraffic(p, c);
      if (!res) continue;
      if (nitro) {
        c.vx += res.nx * 300; c.vy += res.ny * 300;
        knockCab(c, rand(-7, 7));
        sparks(c.x, c.y, 10); Sound.graze(); shake(5);
        continue;
      }
      if (p.car.smash) { // Enforcer: shoulders traffic aside for a little speed, never armor
        if (!c.knocked) {
          const keep = c.half ? 0.72 : 0.86;
          p.vx = vx * keep; p.vy = vy * keep;
          c.vx += res.nx * 260; c.vy += res.ny * 260;
          knockCab(c, rand(-7, 7));
          sparks(c.x, c.y, 12); Sound.smash(); shake(5);
        }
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
      const res = resolveTraffic(c, k);
      if (res && !k.knocked && res.rv > 50) knockCab(k);
    }
  }

  // Near misses: a vehicle passes within a few units at real closing speed without touching.
  if (p.alive && G.state === 'play') {
    const ps = Math.hypot(p.vx, p.vy);
    const check = (c, kind) => {
      const sp = spine(c, p.x, p.y);
      const gap = Math.hypot(c.x + sp.x - p.x, c.y + sp.y - p.y) - p.r - c.r;
      if (gap < NEAR_MISS_GAP && ps > 150) {
        if (!c.nm) c.nm = { touched: false, rel: 0 };
        if (gap < 2 || nitro) c.nm.touched = true; // ramming through isn't a miss
        c.nm.rel = Math.max(c.nm.rel, Math.hypot(p.vx - c.vx, p.vy - c.vy));
      } else if (c.nm && gap > NEAR_MISS_GAP + 14) {
        const nm = c.nm; c.nm = null;
        if (!nm.touched && nm.rel > (c.nmMin || NEAR_MISS_SPEED) && !c.nmDone && !c.wrecked && !c.knocked) {
          c.nmDone = true; // each vehicle pays once
          award(NEAR_MISS_POINTS[kind], 'NEAR MISS', '#ffe14d', 'bonus');
          Sound.whoosh();
          if (kind === 'cab') Sound.horn(c.truck);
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
  if (p.alive && p.car.magnet) magnetTick(dt);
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
      if (p.alive && p.armor < player.car.armor && !orbs.some((o) => o.repair && o.life > 0) && spawnStreetOrb('repair')) {
        G.repairT = rand(REPAIR_EVERY[0], REPAIR_EVERY[1]);
      } else G.repairT = 2;
    }
  }
  if (map.harbor) {
    for (const q of p.alive ? map.padsIn(p.x - 34, p.y - 34, p.x + 34, p.y + 34) : []) {
      const st = padState(q.i, q.j);
      if (G.time < st.next || Math.hypot(q.x - p.x, q.y - p.y) >= 34) continue;
      const type = padType(q.i, q.j, st);
      applyOrb(type);
      sparks(q.x, q.y, 16, ORB_COLORS[type], 200);
      st.next = G.time + 18; st.cycle += 1;
    }
  } else if (p.alive) {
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
      const ease = G.rookie && ROOKIE_COPS.find((r) => G.time < r.until);
      if (active < (ease ? Math.min(ease.max, h.maxCops) : h.maxCops)) spawnCop(Math.random() < h.swat ? 'swat' : 'cruiser');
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
    if (map.harbor && (d > 1450 || c.lost > 240)) return false; // out of reach: free the slot for a fresh unit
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
    siren: clamp(1 - (nearest - 120) / 900, 0, 1) * (p.alive ? 1 : 0), // the run is over: nothing left humming
    sand: p.alive && onSand(p), surf: map.vice && p.alive ? clamp(1.15 - (map.shore(p.y) - p.x) / 2400, 0.1, 1) : 0,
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
      drawPad(map.padPos(i, j), i, j, time);
    }
  }
}

function drawPad(pos, i, j, time) {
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

// ---- Harbor rendering ------------------------------------------------
function eachTile(v, m, fn) {
  for (let i = Math.floor((v.l - m) / TW); i <= Math.floor((v.r + m) / TW); i++)
    for (let j = Math.floor((v.t - m) / TH); j <= Math.floor((v.b + m) / TH); j++) fn(i * TW, j * TH, i, j);
}
const inView = (v, x, y, w, h, m = 0) => x < v.r + m && x + w > v.l - m && y < v.b + m && y + h > v.t - m;

function drawWater(v, time) {
  ctx.fillStyle = PAL.water;
  ctx.fillRect(v.l, v.t, v.r - v.l, v.b - v.t);
  // Slow swell lines, then short drifting glints.
  ctx.lineCap = 'round';
  ctx.strokeStyle = PAL.ripple; ctx.lineWidth = 2; ctx.globalAlpha = 0.16;
  ctx.beginPath();
  for (let y = Math.floor(v.t / 46) * 46; y < v.b + 20; y += 46) {
    for (let x = Math.floor(v.l / 26) * 26, first = true; x < v.r + 26; x += 26) {
      const yy = y + Math.sin(x * 0.021 + time * 0.9 + y) * 7 + Math.sin(x * 0.047 - time * 1.3) * 3;
      if (first) { ctx.moveTo(x, yy); first = false; } else ctx.lineTo(x, yy);
    }
  }
  ctx.stroke();
  ctx.lineWidth = 1.6; ctx.globalAlpha = 0.5;
  ctx.beginPath();
  for (let i = Math.floor(v.l / 86); i * 86 < v.r; i++) for (let j = Math.floor(v.t / 64); j * 64 < v.b; j++) {
    const h = hash2(i, j, 5), life = Math.sin(time * (0.7 + h * 0.6) + h * 40);
    if (life < 0.15) continue;
    const x = i * 86 + h * 60 + Math.sin(time * 0.4 + h * 9) * 8, y = j * 64 + hash2(i, j, 6) * 44, w = 7 + life * 13;
    ctx.moveTo(x - w, y); ctx.quadraticCurveTo(x - w / 2, y - 4, x, y); ctx.quadraticCurveTo(x + w / 2, y + 4, x + w, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1; ctx.lineCap = 'butt';
}

function drawShip(x, y, s, time) {
  const bob = Math.sin(time * 0.8 + x) * 2, long = s.w > s.h, L = long ? s.w : s.h, B = long ? s.h : s.w;
  ctx.save();
  ctx.translate(x + s.w / 2, y + s.h / 2 + bob);
  if (!long) ctx.rotate(-Math.PI / 2);
  ctx.beginPath();
  ctx.moveTo(-L / 2, -B / 2 + 6); ctx.lineTo(L / 2 - 50, -B / 2); ctx.quadraticCurveTo(L / 2 - 8, -B / 4, L / 2, 0);
  ctx.quadraticCurveTo(L / 2 - 8, B / 4, L / 2 - 50, B / 2); ctx.lineTo(-L / 2, B / 2 - 6); ctx.closePath();
  ctx.fillStyle = '#050d12'; ctx.fill();
  ctx.strokeStyle = s.color;
  ctx.globalAlpha = 0.22; ctx.lineWidth = 8; ctx.stroke();
  ctx.globalAlpha = 0.85; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
  ctx.strokeRect(-L / 2 + 10, -B / 2 + 14, 32, B - 28);
  for (let k = -L / 2 + 54; k < L / 2 - 70; k += 34) for (let q = 0; q < 2; q++) ctx.strokeRect(k, -B / 2 + 12 + q * (B - 24) / 2, 30, (B - 24) / 2 - 3);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function strokeSegs(segs, ox, oy, off) {
  ctx.beginPath();
  for (const e of segs) { ctx.moveTo(ox + e.x0 - e.nx * off, oy + e.y0 - e.ny * off); ctx.lineTo(ox + e.x1 - e.nx * off, oy + e.y1 - e.ny * off); }
  ctx.stroke();
}

// Roof-offset box shared by containers, sheds and crane feet.
function drawContainer(b) {
  const h = b.height, ox = (b.x + b.w / 2 - cam.x) * h, oy = (b.y + b.h / 2 - cam.y) * h;
  const x = b.x, y = b.y, x1 = x + b.w, y1 = y + b.h;
  ctx.fillStyle = PAL.wall;
  ctx.beginPath();
  for (const [ax, ay, bx, by] of [[x, y, x1, y], [x1, y, x1, y1], [x1, y1, x, y1], [x, y1, x, y]]) {
    ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx + ox, by + oy); ctx.lineTo(ax + ox, ay + oy); ctx.closePath();
  }
  ctx.fill();
  ctx.strokeStyle = b.color; ctx.globalAlpha = 0.3; ctx.lineWidth = 1; ctx.stroke();
  // Two containers side by side; sheds and crane feet are a single box.
  const lanes = b.kind === 'container' ? 2 : 1, tall = b.h > b.w && lanes > 1, bw = tall ? b.w / 2 : b.w, bh = tall ? b.h : b.h / lanes, cut = lanes > 1 ? 1.5 : 0;
  for (let k = 0; k < lanes; k++) {
    const rx = x + ox + (tall ? k * bw : 0), ry = y + oy + (tall ? 0 : k * bh), rw = bw - (tall ? cut : 0), rh = bh - (tall ? 0 : cut);
    ctx.globalAlpha = 1; ctx.fillStyle = PAL.building; ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = k ? b.color2 : b.color;
    ctx.globalAlpha = 0.2; ctx.lineWidth = 6; ctx.strokeRect(rx, ry, rw, rh);
    ctx.globalAlpha = 1; ctx.lineWidth = 1.5; ctx.strokeRect(rx, ry, rw, rh);
    ctx.globalAlpha = 0.28; ctx.lineWidth = 1;
    ctx.beginPath();
    if (tall) for (let q = ry + 9; q < ry + rh - 4; q += 9) { ctx.moveTo(rx + 4, q); ctx.lineTo(rx + rw - 4, q); }
    else if (b.kind === 'container') for (let q = rx + 9; q < rx + b.w - 4; q += 9) { ctx.moveTo(q, ry + 4); ctx.lineTo(q, ry + rh - 4); }
    else if (b.kind === 'shed') { ctx.moveTo(rx + b.w / 2, ry); ctx.lineTo(rx + b.w / 2, ry + rh); for (let q = ry + 20; q < ry + rh; q += 20) { ctx.moveTo(rx + 6, q); ctx.lineTo(rx + b.w - 6, q); } }
    else { ctx.moveTo(rx, ry); ctx.lineTo(rx + b.w, ry + rh); ctx.moveTo(rx + b.w, ry); ctx.lineTo(rx, ry + rh); }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
function drawTank(b) {
  const x = b.cx + (b.cx - cam.x) * b.height, y = b.cy + (b.cy - cam.y) * b.height;
  ctx.fillStyle = PAL.wall; ctx.beginPath(); ctx.arc(b.cx, b.cy, b.cr, 0, TAU); ctx.fill();
  ctx.fillStyle = PAL.building; ctx.beginPath(); ctx.arc(x, y, b.cr, 0, TAU); ctx.fill();
  ctx.strokeStyle = b.color;
  ctx.globalAlpha = 0.2; ctx.lineWidth = 7; ctx.stroke();
  ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(x, y, b.cr * 0.62, 0, TAU); ctx.moveTo(x - b.cr, y); ctx.lineTo(x + b.cr, y); ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawHarbor(v, time) {
  drawWater(v, time);
  eachTile(v, 60, (ox, oy) => { for (const s of HARBOR_SHIPS) if (inView(v, ox + s.x, oy + s.y, s.w, s.h, 20)) drawShip(ox + s.x, oy + s.y, s, time); });
  const edges = map.edges.filter((e) => !e.bridge), rails = map.edges.filter((e) => e.bridge);

  eachTile(v, 20, (ox, oy) => {
    // Submerged dock wall, then the deck
    ctx.fillStyle = '#010709'; ctx.globalAlpha = 0.75;
    for (const r of HARBOR_LAND) if (inView(v, ox + r.x, oy + r.y, r.w, r.h, 20)) ctx.fillRect(ox + r.x - 3, oy + r.y + 4, r.w + 6, r.h + (r.kind === 'bridge' ? 3 : 8));
    ctx.globalAlpha = 1;
  });
  eachTile(v, 20, (ox, oy, i, j) => {
    for (const r of HARBOR_LAND) {
      if (!inView(v, ox + r.x, oy + r.y, r.w, r.h)) continue;
      ctx.fillStyle = r.kind === 'bridge' || r.kind === 'ramp' ? PAL.deck : r.kind === 'pier' ? PAL.pier : PAL.road;
      ctx.fillRect(ox + r.x, oy + r.y, r.w, r.h);
    }
    // Concrete slab joints
    ctx.strokeStyle = PAL.ripple; ctx.globalAlpha = 0.06; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 100; x < CANAL_X; x += 100) if (ox + x > v.l && ox + x < v.r) { ctx.moveTo(ox + x, oy); ctx.lineTo(ox + x, oy + YARD_H); }
    for (let y = 100; y < YARD_H; y += 100) if (oy + y > v.t && oy + y < v.b) { ctx.moveTo(ox, oy + y); ctx.lineTo(ox + CANAL_X, oy + y); }
    ctx.stroke();
    // Planking on piers
    ctx.globalAlpha = 0.1;
    ctx.beginPath();
    for (const r of HARBOR_LAND) if (r.kind === 'pier' && inView(v, ox + r.x, oy + r.y, r.w, r.h)) for (let y = 14; y < r.h; y += 14) { ctx.moveTo(ox + r.x, oy + r.y + y); ctx.lineTo(ox + r.x + r.w, oy + r.y + y); }
    ctx.stroke();

    // Lane paint: quay roads, pier approaches and the through lanes that lead to them
    ctx.globalAlpha = 1; ctx.strokeStyle = PAL.lane; ctx.lineWidth = 2; ctx.setLineDash([24, 20]);
    ctx.beginPath();
    for (const y of QUAY_Y) { ctx.moveTo(ox, oy + y); ctx.lineTo(ox + TW, oy + y); }
    for (const x of LANE_X) { ctx.moveTo(ox + x, oy + 150); ctx.lineTo(ox + x, oy + 750); }
    for (const q of PIERS) {
      const b = q.bridge || [q.top, q.top];
      if (q.bridge) { ctx.moveTo(ox + q.x, oy + q.top + 20); ctx.lineTo(ox + q.x, oy + b[0] - 5); }
      ctx.moveTo(ox + q.x, oy + b[1] + 5); ctx.lineTo(ox + q.x, oy + TH - 20);
    }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = PAL.lane;
    ctx.font = 'bold 26px "Avenir Next", "Segoe UI", sans-serif'; ctx.globalAlpha = 0.4;
    PIERS.forEach((q, k) => { const n = 1 + mod(i * 4 + j * 3 + k, 9); if (q.bridge) ctx.fillText('PIER ' + n, ox + q.x, oy + 965); ctx.fillText('PIER ' + n, ox + q.x, oy + 1655); });
    ctx.globalAlpha = 1;

    // Drift plaza rings
    const pz = map.solids(i, j).plaza;
    if (pz && inView(v, pz.x0, pz.y - 280, pz.x1 - pz.x0, 560)) {
      ctx.strokeStyle = PAL.curb; ctx.globalAlpha = 0.28; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pz.x, pz.y, 130, 0, TAU); ctx.moveTo(pz.x + 62, pz.y); ctx.arc(pz.x, pz.y, 62, 0, TAU); ctx.stroke();
      ctx.setLineDash([16, 14]); ctx.globalAlpha = 0.2;
      ctx.strokeRect(pz.x0 + 14, pz.y - 285, pz.x1 - pz.x0 - 28, 570); ctx.setLineDash([]);
      ctx.fillStyle = PAL.curb; ctx.globalAlpha = 0.3; ctx.fillText('YARD ' + (1 + mod(i * 5 + j * 7, 24)), pz.x, pz.y);
      ctx.globalAlpha = 1;
    }
    // Solid barrier along every dock edge: striped kerb, glowing rail and posts
    ctx.strokeStyle = '#0b0a04'; ctx.lineWidth = 8; strokeSegs(edges, ox, oy, 4);
    ctx.strokeStyle = PAL.hazard; ctx.globalAlpha = 0.45; ctx.lineWidth = 5; ctx.setLineDash([11, 11]); strokeSegs(edges, ox, oy, 5); ctx.setLineDash([]);
    ctx.strokeStyle = PAL.curb; ctx.globalAlpha = 0.25; ctx.lineWidth = 11; strokeSegs(edges, ox, oy, 0);
    ctx.globalAlpha = 1; ctx.lineWidth = 3.5; strokeSegs(edges, ox, oy, 0);
    ctx.strokeStyle = '#d8feff'; ctx.lineWidth = 7; ctx.setLineDash([4, 36]); strokeSegs(edges, ox, oy, 0); ctx.setLineDash([]);
    // Drawbridges: steel ribs, centre seam, rails and warning beacons
    for (const r of HARBOR_LAND) {
      if (r.kind === 'pier' || r.kind === 'yard' || !inView(v, ox + r.x, oy + r.y, r.w, r.h, 20)) continue;
      const x = ox + r.x, y = oy + r.y, vert = r.dir === 'v';
      ctx.strokeStyle = PAL.hazard; ctx.globalAlpha = 0.22; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (vert) for (let q = 10; q < r.h; q += 12) { ctx.moveTo(x + 5, y + q); ctx.lineTo(x + r.w - 5, y + q); }
      else for (let q = 10; q < r.w; q += 12) { ctx.moveTo(x + q, y + 5); ctx.lineTo(x + q, y + r.h - 5); }
      ctx.stroke();
      if (r.kind === 'ramp') { ctx.globalAlpha = 1; continue; }
      ctx.globalAlpha = 0.9; ctx.lineWidth = 3;
      ctx.beginPath();
      if (vert) { ctx.moveTo(x, y + r.h / 2 - 1); ctx.lineTo(x + r.w, y + r.h / 2 - 1); } else { ctx.moveTo(x + r.w / 2 - 1, y); ctx.lineTo(x + r.w / 2 - 1, y + r.h); }
      ctx.stroke();
      const on = Math.sin(time * 5 + x) > 0;
      ctx.globalCompositeOperation = 'lighter';
      for (const [bx, by] of [[x, y], [x + r.w, y], [x, y + r.h], [x + r.w, y + r.h]]) glow('orange', bx, by, on ? 24 : 13, on ? 0.9 : 0.35);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = PAL.hazard; ctx.globalAlpha = 0.25; ctx.lineWidth = 10; strokeSegs(rails, ox, oy, 0); ctx.globalAlpha = 1; ctx.lineWidth = 3.5; strokeSegs(rails, ox, oy, 0);
    for (const b of map.solids(i, j)) {
      if (b.kind === 'tank') { if (inView(v, b.cx - b.cr, b.cy - b.cr, b.cr * 2, b.cr * 2, 30)) drawTank(b); }
      else if (inView(v, b.x, b.y, b.w, b.h, 40)) drawContainer(b);
    }
  });

  for (const q of map.padsIn(v.l - 50, v.t - 50, v.r + 50, v.b + 50)) drawPad(q, q.i, q.j, time);
}

// Cranes hang over the traffic: outlines only, with strong parallax so they read as high up.
function drawCranes(v, time) {
  const up = (x, y, h) => [x + (x - cam.x) * h, y + (y - cam.y) * h];
  const line = (pts, h) => { pts.forEach((p, k) => { const q = up(p[0], p[1], h); if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); };
  const truss = (x0, y0, x1, y1, w, h) => {
    const vert = Math.abs(y1 - y0) > Math.abs(x1 - x0), len = vert ? y1 - y0 : x1 - x0, n = Math.round(Math.abs(len) / 34);
    const at = (t, s) => (vert ? [x0 + s, y0 + len * t] : [x0 + len * t, y0 + s]);
    line([at(0, -w), at(1, -w), at(1, w), at(0, w), at(0, -w)], h);
    for (let k = 0; k < n; k++) line([at(k / n, k % 2 ? w : -w), at((k + 1) / n, k % 2 ? -w : w)], h);
  };
  const ink = (color) => { ctx.strokeStyle = color; ctx.globalAlpha = 0.07; ctx.lineWidth = 7; ctx.stroke(); ctx.globalAlpha = 0.3; ctx.lineWidth = 1.3; ctx.stroke(); }; // faint, so they never read as walls
  eachTile(v, 260, (ox, oy, i, j) => {
    for (const c of HARBOR_CRANES) { // ship-to-shore cranes reaching out over the channel
      const x = ox + c.x, y = oy + c.y;
      if (!inView(v, x - 60, y - 60, 120, 420, 120)) continue;
      ctx.beginPath();
      truss(x, y - 50, x, y + 330, 13, 0.16);
      line([[x - 48, y], [x + 48, y], [x + 48, y + 90], [x - 48, y + 90], [x - 48, y]], 0.13);
      ink(PAL.crane);
      const t = up(x, y + 190 + Math.sin(time * 0.35 + x) * 110, 0.16);
      ctx.fillStyle = PAL.crane; ctx.globalAlpha = 0.7; ctx.fillRect(t[0] - 11, t[1] - 7, 22, 14);
      const tip = up(x, y + 330, 0.16);
      ctx.globalCompositeOperation = 'lighter'; glow('red', tip[0], tip[1], 20, 0.35 + 0.4 * (Math.sin(time * 3 + x) > 0)); ctx.globalCompositeOperation = 'source-over';
    }
    const pz = map.solids(i, j).plaza; // gantry straddling the plaza, standing on its four feet
    if (pz && inView(v, pz.x - 220, pz.y - 200, 440, 400, 80)) {
      ctx.beginPath();
      truss(pz.x - 160, pz.y - 170, pz.x - 160, pz.y + 170, 9, 0.12);
      truss(pz.x + 160, pz.y - 170, pz.x + 160, pz.y + 170, 9, 0.12);
      const gy = pz.y + Math.sin(time * 0.25 + i) * 120;
      truss(pz.x - 190, gy, pz.x + 190, gy, 12, 0.13);
      ink(PAL.neon[1]);
    }
  });
  ctx.globalAlpha = 1;
}

function truckStyle(c) {
  return {
    body: c.van ? '#101c22' : '#0a1216', glow: c.color, glass: 'rgba(10,30,36,0.95)',
    extra: (L, Wd) => {
      if (c.van) { ctx.fillStyle = c.color; ctx.globalAlpha = 0.55; ctx.fillRect(-L * 0.4, -1.5, L * 0.36, 3); return; }
      // Trailer: a cargo container behind the cab
      ctx.fillStyle = '#0c181d'; ctx.fillRect(-L / 2 + 1, -Wd / 2 + 1, L * 0.68, Wd - 2);
      ctx.strokeStyle = c.color; ctx.lineWidth = 1.3; ctx.strokeRect(-L / 2 + 1, -Wd / 2 + 1, L * 0.68, Wd - 2);
      ctx.globalAlpha = 0.4; ctx.lineWidth = 1; ctx.beginPath();
      for (let q = -L / 2 + 8; q < L * 0.16; q += 7) { ctx.moveTo(q, -Wd / 2 + 4); ctx.lineTo(q, Wd / 2 - 4); }
      ctx.stroke();
    },
  };
}

// ---- Vice rendering ----------------------------------------------------
function drawPalm(x, y, time, s = 1) {
  const sway = Math.sin(time * 1.1 + x * 0.05 + y * 0.03) * 0.07;
  const cx = x + (x - cam.x) * 0.045, cy = y + (y - cam.y) * 0.045;
  ctx.strokeStyle = PAL.trunk; ctx.lineWidth = 3; ctx.globalAlpha = 0.9;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(cx, cy); ctx.stroke();
  ctx.strokeStyle = PAL.palm;
  ctx.beginPath();
  for (let k = 0; k < 8; k++) { // each frond is a slim leaf with a spine
    const a = k * TAU / 8 + sway + x + (k % 2 ? 0.16 : -0.08), L = (k % 2 ? 23 : 18) * s, c = Math.cos(a), n = Math.sin(a), w = 4.5 * s;
    ctx.moveTo(cx, cy); ctx.quadraticCurveTo(cx + c * L * 0.5 - n * w, cy + n * L * 0.5 + c * w, cx + c * L, cy + n * L);
    ctx.quadraticCurveTo(cx + c * L * 0.5 + n * w, cy + n * L * 0.5 - c * w, cx, cy);
  }
  ctx.fillStyle = PAL.palm; ctx.globalAlpha = 0.22; ctx.fill();
  ctx.globalAlpha = 0.12; ctx.lineWidth = 6; ctx.stroke();
  ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawVice(v, time) {
  const { PX, PY, aw, sw, beachX } = map, H0 = v.b - v.t;
  const j0 = Math.floor(v.t / PY) - 1, j1 = Math.floor(v.b / PY) + 1;
  const i0 = Math.max(0, Math.floor(v.l / PX) - 1), i1 = Math.min(VICE_COLS, Math.floor(v.r / PX) + 1);
  const bw = VICE_BLVD_EXTRA, bx = VICE_BLVD * PX;

  // ---- Bay to the west
  if (v.l < 0) {
    ctx.fillStyle = PAL.water; ctx.fillRect(v.l, v.t, -v.l, H0);
    ctx.strokeStyle = PAL.wave; ctx.globalAlpha = 0.22; ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let y = Math.floor(v.t / 38) * 38; y < v.b; y += 38) for (let x = -30; x > v.l - 90; x -= 90) {
      const o = hash2(Math.round(x), Math.round(y), 5) * 40 + Math.sin(time * 0.6 + y) * 8;
      ctx.moveTo(x - o - 26, y); ctx.quadraticCurveTo(x - o - 13, y - 5, x - o, y);
    }
    ctx.stroke();
  }

  // ---- City streets
  if (v.l < beachX) {
    ctx.globalAlpha = 1; ctx.fillStyle = PAL.road;
    ctx.fillRect(Math.max(0, v.l), v.t, Math.min(beachX, v.r) - Math.max(0, v.l), H0);
    ctx.fillStyle = PAL.blvd; ctx.fillRect(bx - bw, v.t, aw + bw * 2, H0);
    ctx.lineCap = 'butt'; ctx.strokeStyle = PAL.lane; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const x = i * PX + aw / 2, ya = j * PY + sw, yb = (j + 1) * PY;
      ctx.moveTo(x - 3, ya); ctx.lineTo(x - 3, yb); ctx.moveTo(x + 3, ya); ctx.lineTo(x + 3, yb);
    }
    ctx.stroke();
    ctx.setLineDash([24, 20]); ctx.beginPath();
    for (let j = j0; j <= j1; j++) for (let i = i0; i < i1; i++) { const y = j * PY + sw / 2; ctx.moveTo(i * PX + aw, y); ctx.lineTo((i + 1) * PX, y); }
    ctx.stroke();
    // Boulevard: glowing pink and cyan lane lines
    ctx.setLineDash([30, 18]);
    for (const [dx, col] of [[-2, PAL.neon[0]], [aw + 2, PAL.neon[1]]]) {
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(bx + dx, v.t - mod(v.t, 48)); ctx.lineTo(bx + dx, v.b + 48);
      ctx.globalAlpha = 0.15; ctx.lineWidth = 8; ctx.stroke(); ctx.globalAlpha = 0.75; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.strokeStyle = PAL.crosswalk; ctx.lineWidth = 12; ctx.setLineDash([6, 7]);
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const e = i === VICE_BLVD ? bw : 0, x0 = i * PX - e, y0 = j * PY, w = aw + e * 2;
      ctx.moveTo(x0 + 6, y0 - 8); ctx.lineTo(x0 + w - 6, y0 - 8); ctx.moveTo(x0 + 6, y0 + sw + 8); ctx.lineTo(x0 + w - 6, y0 + sw + 8);
      if (i > 0) { ctx.moveTo(x0 - 8, y0 + 6); ctx.lineTo(x0 - 8, y0 + sw - 6); }
      if (i < VICE_COLS) { ctx.moveTo(x0 + w + 8, y0 + 6); ctx.lineTo(x0 + w + 8, y0 + sw - 6); }
    }
    ctx.stroke(); ctx.setLineDash([]);
  }

  // ---- Beach and ocean
  if (v.r > beachX) {
    ctx.globalAlpha = 1; ctx.fillStyle = PAL.sand; ctx.fillRect(Math.max(beachX, v.l), v.t, v.r - Math.max(beachX, v.l), H0);
    // Wind ripples and shell glints
    ctx.strokeStyle = PAL.sandLine; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.3;
    ctx.beginPath();
    for (let a = Math.floor(Math.max(beachX, v.l) / 70); a * 70 < v.r; a++) for (let b = Math.floor(v.t / 44); b * 44 < v.b; b++) {
      const h = hash2(a, b, 7); if (h < 0.4) continue;
      const x = a * 70 + h * 40, y = b * 44 + hash2(a, b, 8) * 30; if (x < beachX + 60) continue;
      ctx.moveTo(x - 17, y); ctx.quadraticCurveTo(x - 8, y - 5, x, y); ctx.quadraticCurveTo(x + 8, y + 5, x + 17, y);
    }
    ctx.stroke();
    // Boardwalk between Ocean Drive and the sand
    ctx.globalAlpha = 1; ctx.fillStyle = PAL.boardwalk; ctx.fillRect(beachX, v.t, 44, H0);
    ctx.strokeStyle = PAL.neon[2]; ctx.globalAlpha = 0.18; ctx.lineWidth = 1; ctx.beginPath();
    for (let y = Math.floor(v.t / 12) * 12; y < v.b; y += 12) { ctx.moveTo(beachX, y); ctx.lineTo(beachX + 44, y); }
    ctx.stroke();
    ctx.setLineDash([20, 14]);
    for (const [x, col] of [[beachX, PAL.neon[0]], [beachX + 44, PAL.neon[2]]]) {
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(x, v.t - mod(v.t, 34)); ctx.lineTo(x, v.b + 34);
      ctx.globalAlpha = 0.2; ctx.lineWidth = 7; ctx.stroke(); ctx.globalAlpha = 0.8; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ctx.setLineDash([]);
    if (v.r > beachX + VICE_BEACH_W - 130) {
      const y0 = Math.floor(v.t / 24) * 24 - 24, y1 = v.b + 24;
      const line = (off, wob) => { ctx.beginPath(); for (let y = y0; y <= y1; y += 24) { const x = map.shore(y) + off + Math.sin(y * 0.021 + time * 1.2 + off) * wob; if (y === y0) ctx.moveTo(x, y); else ctx.lineTo(x, y); } };
      const wash = 14 + 12 * Math.sin(time * 0.9); // wet sand left by the last wave
      ctx.lineJoin = 'round';
      line(-wash, 5); ctx.lineTo(v.r + 20, y1); ctx.lineTo(v.r + 20, y0); ctx.closePath();
      ctx.fillStyle = PAL.wetSand; ctx.globalAlpha = 0.8; ctx.fill();
      line(0, 0); ctx.lineTo(v.r + 20, y1); ctx.lineTo(v.r + 20, y0); ctx.closePath();
      ctx.fillStyle = PAL.water; ctx.globalAlpha = 1; ctx.fill();
      ctx.strokeStyle = PAL.wave; // swell rolling in
      for (let k = 0; k < 9; k++) {
        const d = 8 + mod(k * 46 - time * 24, 414);
        line(d, 7); ctx.globalAlpha = 0.6 * (1 - d / 430) + 0.06; ctx.lineWidth = 1.2 + 2.2 * (1 - d / 414); ctx.stroke();
      }
      line(0, 0); // the shoreline itself: a bright solid edge
      ctx.globalAlpha = 0.25; ctx.lineWidth = 13; ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 3.5; ctx.stroke();
      line(-wash, 5); ctx.strokeStyle = '#d9fbff'; ctx.globalAlpha = 0.35; ctx.lineWidth = 2; ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineJoin = 'miter';
    }
  }

  // Seawall along the bay
  if (v.l < 20) {
    ctx.strokeStyle = PAL.neon[1]; ctx.beginPath(); ctx.moveTo(0, v.t); ctx.lineTo(0, v.b);
    ctx.globalAlpha = 0.25; ctx.lineWidth = 11; ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 3.5; ctx.stroke();
  }

  // ---- Art Deco blocks: dark roofs with stacked neon speed lines
  for (let i = i0; i < Math.min(VICE_COLS, i1 + 1); i++) for (let j = j0; j <= j1; j++) {
    const b = map.blockRect(i, j);
    ctx.fillStyle = PAL.sidewalk; ctx.fillRect(b.x, b.y, b.w, b.h);
    for (const bd of map.buildings(i, j)) {
      drawBuilding(bd);
      const ox = bd.x + (bd.x + bd.w / 2 - cam.x) * bd.height, oy = bd.y + (bd.y + bd.h / 2 - cam.y) * bd.height;
      ctx.strokeStyle = PAL.neon[(Math.round(bd.x) + j * 7 & 1) ? 1 : 0]; ctx.globalAlpha = 0.55; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) { ctx.moveTo(ox + 5, oy + bd.h - 18 + k * 5); ctx.lineTo(ox + bd.w - 5, oy + bd.h - 18 + k * 5); }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = PAL.curb;
    ctx.globalAlpha = 0.25; ctx.lineWidth = 5; ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.strokeRect(b.x, b.y, b.w, b.h); ctx.globalAlpha = 1;
  }
  // Palms: both sides of the boulevard, and along Ocean Drive's hotels
  for (let j = j0; j <= j1; j++) for (let k = 0; k < 3; k++) {
    const y = j * PY + sw + map.bh * (k + 0.5) / 3;
    for (const x of [bx - bw - 7, bx + aw + bw + 7, VICE_COLS * PX - 7]) if (x > v.l - 40 && x < v.r + 40) drawPalm(x, y, time);
  }
  // Power-up pads
  for (let i = Math.max(1, i0); i <= i1; i++) for (let j = j0; j <= j1 + 1; j++) if (map.isPad(i, j)) drawPad(map.padPos(i, j), i, j, time);
}

function drawFurniture(v) {
  map.eachFurniture(v.l, v.t, v.r, v.b, (f) => {
    if (f.kind === 'umbrella') {
      const b = viceBroken.get(f.id);
      let x = f.x, y = f.y, s = 1, al = 1;
      if (b) { const t = Math.min(b.t, 0.8); if (b.t >= 0.8) return; x += b.vx * t; y += b.vy * t; s = 1 + Math.sin(t / 0.8 * Math.PI) * 0.6; al = 1 - t / 0.8; }
      ctx.save(); ctx.translate(x, y); ctx.rotate(f.x + (b ? b.t * 9 : 0)); ctx.scale(s, s);
      ctx.globalAlpha = al; ctx.fillStyle = '#1b0a18'; ctx.beginPath(); ctx.arc(0, 0, f.r, 0, TAU); ctx.fill();
      ctx.fillStyle = f.color; ctx.globalAlpha = al * 0.5; ctx.beginPath();
      for (let k = 0; k < 4; k++) { ctx.moveTo(0, 0); ctx.arc(0, 0, f.r, k * TAU / 4, k * TAU / 4 + TAU / 8); ctx.closePath(); }
      ctx.fill();
      ctx.strokeStyle = f.color; ctx.globalAlpha = al * 0.2; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, f.r, 0, TAU); ctx.stroke();
      ctx.globalAlpha = al * 0.9; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore(); ctx.globalAlpha = 1;
      return;
    }
    // Cabanas and lifeguard towers are solid, and as bright as buildings so they read that way.
    const ox = (f.x + f.w / 2 - cam.x) * f.height, oy = (f.y + f.h / 2 - cam.y) * f.height, x = f.x + ox, y = f.y + oy;
    ctx.fillStyle = PAL.wall; ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.strokeStyle = f.color; ctx.globalAlpha = 0.4; ctx.lineWidth = 1.5; ctx.strokeRect(f.x, f.y, f.w, f.h);
    ctx.beginPath();
    for (const [a, b] of [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]]) { ctx.moveTo(f.x + a, f.y + b); ctx.lineTo(x + a, y + b); }
    ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = PAL.building; ctx.fillRect(x, y, f.w, f.h);
    ctx.fillStyle = f.color; ctx.globalAlpha = 0.28;
    if (f.kind === 'cabana') { const long = f.w > f.h, n = 6; for (let k = 0; k < n; k += 2) if (long) ctx.fillRect(x + k * f.w / n, y, f.w / n, f.h); else ctx.fillRect(x, y + k * f.h / n, f.w, f.h / n); }
    else { ctx.fillRect(x + f.w / 2 - 4, y + 7, 8, f.h - 14); ctx.fillRect(x + 7, y + f.h / 2 - 4, f.w - 14, 8); }
    ctx.globalAlpha = 0.22; ctx.lineWidth = 7; ctx.strokeRect(x, y, f.w, f.h);
    ctx.globalAlpha = 1; ctx.lineWidth = 1.8; ctx.strokeRect(x, y, f.w, f.h);
  });
}

function coupeStyle(c) {
  return {
    body: '#1c0a1e', glow: c.color, stripe: c.open ? null : c.color, glass: c.open ? 'rgba(0,0,0,0)' : 'rgba(30,12,40,0.95)',
    extra: (L, Wd) => {
      if (!c.open) return;
      ctx.fillStyle = '#05060d'; rr(-L * 0.28, -Wd / 2 + 2.5, L * 0.42, Wd - 5, 2.5); ctx.fill(); // open cabin
      ctx.fillStyle = '#ffe9d0'; for (const y of [-Wd * 0.2, Wd * 0.2]) { ctx.fillRect(-L * 0.08, y - 2, 5, 4); ctx.fillRect(-L * 0.24, y - 2, 4, 4); }
      ctx.strokeStyle = 'rgba(180,240,255,0.9)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(L * 0.16, -Wd / 2 + 2); ctx.lineTo(L * 0.16, Wd / 2 - 2); ctx.stroke();
    },
  };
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
  if (style.path) style.path(L, Wd); else rr(-L / 2, -Wd / 2, L, Wd, Wd * 0.3);
  ctx.fill();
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

// Look of each getaway car: also used for the garage pictures.
function carStyle(car, nitro, alpha = 1) {
  const base = { body: car.body, glow: nitro ? '#ff8a2a' : car.color, stripe: nitro ? '#ffd35a' : car.trim, glass: 'rgba(25,10,45,0.95)', alpha };
  if (car.id === 'volt') { // low wedge: pointed nose, wide tail, rear wing
    base.stripe = null;
    base.path = (L, Wd) => {
      ctx.beginPath(); ctx.moveTo(L / 2, -Wd * 0.2);
      ctx.quadraticCurveTo(L * 0.3, -Wd * 0.48, 0, -Wd * 0.42); ctx.lineTo(-L * 0.3, -Wd / 2); ctx.lineTo(-L / 2, -Wd * 0.4);
      ctx.lineTo(-L / 2, Wd * 0.4); ctx.lineTo(-L * 0.3, Wd / 2); ctx.lineTo(0, Wd * 0.42);
      ctx.quadraticCurveTo(L * 0.3, Wd * 0.48, L / 2, Wd * 0.2); ctx.closePath();
    };
    base.extra = (L, Wd) => {
      ctx.strokeStyle = nitro ? '#ffd35a' : car.trim; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(L * 0.44, 0); ctx.lineTo(L * 0.24, -Wd * 0.26); ctx.moveTo(L * 0.44, 0); ctx.lineTo(L * 0.24, Wd * 0.26); ctx.stroke();
      ctx.fillStyle = nitro ? '#ff8a2a' : car.color; ctx.fillRect(-L / 2 - 1, -Wd / 2 - 1, 2.6, Wd + 2);
    };
  } else if (car.id === 'enforcer') { // slab-sided muscle: ram bar, twin stripes, hood intake, side armor
    base.stripe = null;
    base.extra = (L, Wd) => {
      ctx.fillStyle = nitro ? '#ffd35a' : car.trim;
      ctx.globalAlpha *= 0.85; ctx.fillRect(-L / 2 + 2, -4, L - 5, 2); ctx.fillRect(-L / 2 + 2, 2, L - 5, 2); ctx.globalAlpha = alpha;
      ctx.fillStyle = '#050308'; ctx.fillRect(L * 0.26, -3.5, 6, 7);
      ctx.fillStyle = nitro ? '#ff8a2a' : car.color; ctx.fillRect(L / 2 - 0.5, -Wd / 2 - 0.5, 3, Wd + 1);
      ctx.fillRect(-L * 0.3, -Wd / 2 - 1.5, L * 0.5, 2); ctx.fillRect(-L * 0.3, Wd / 2 - 0.5, L * 0.5, 2);
    };
  }
  return base;
}
function playerStyle(time) {
  const blink = player.invuln > 0 && Math.floor(time * 16) % 2 === 0;
  return carStyle(player.car, G.nitroT > 0, blink ? 0.35 : 1);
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

  if (map.harbor) drawHarbor(v, time); else if (map.vice) drawVice(v, time); else drawCity(v, time);

  // Skid marks
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3.2;
  for (let bucket = 1; bucket <= 4; bucket++) {
    const lo = (bucket - 1) / 4 * SKID_LIFE, hi = bucket / 4 * SKID_LIFE;
    ctx.globalAlpha = 0.18 * bucket;
    ctx.beginPath();
    for (const s of skids) {
      if (s.sand || s.life <= lo || s.life > hi) continue;
      ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }
  if (map.vice) { // tracks in the sand
    ctx.strokeStyle = PAL.track; ctx.lineWidth = 3;
    for (let bucket = 1; bucket <= 4; bucket++) {
      const lo = (bucket - 1) / 4 * SKID_LIFE, hi = bucket / 4 * SKID_LIFE;
      ctx.globalAlpha = 0.11 * bucket;
      ctx.beginPath();
      for (const s of skids) if (s.sand && s.life > lo && s.life <= hi) { ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawFurniture(v);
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
  for (const c of cabs) if (onScreen(c.x, c.y, 40)) drawCar(c, c.truck ? truckStyle(c) : c.coupe ? coupeStyle(c) : cs);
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
    glow(p.car.glow, p.x, p.y, 44, 0.18);
    if (p.car.magnet) { // the ring closes as the magnet recharges
      const k = 1 - G.magnetT / p.car.magnet.every;
      ctx.strokeStyle = p.car.color; ctx.lineWidth = 1.6; ctx.globalAlpha = k >= 1 ? 0.5 : 0.22;
      ctx.beginPath(); ctx.arc(p.x, p.y, 27, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
      ctx.lineWidth = 2.5; ctx.globalAlpha = 0.55;
      for (const o of orbs) if (o.pull) { ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(o.x, o.y); ctx.stroke(); }
      ctx.globalAlpha = 1;
    }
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

  if (map.harbor) drawCranes(v, time);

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
    pauseGame(); // mid-run, coming back shows the pause screen instead of dropping straight into traffic
    G.paused = true;
    keys.left = keys.right = false; touchSides.clear();
  } else if (!G.userPaused) {
    G.paused = false;
    last = performance.now();
  }
  syncAudio();
});

buildGarage();

// Attract mode: cabs cruising around the start screen.
player = makePlayer();
player.alive = false;
for (let k = 0; k < 10; k++) spawnCab(cam.x, cam.y, true);
requestAnimationFrame(frame);

Poki.load();

// debug:start (hook for automated checks; left out of the Poki build)
window.__neonHeat = { G, get player() { return player; }, get cops() { return cops; }, get orbs() { return orbs; }, get cabs() { return cabs; }, get popups() { return popups; }, Sound, career, CARS, chooseCar, get car() { return CAR; }, makeCab, spawnRoadblock, startGame, usePower, gameOver, goToMenu, setDistrict, get map() { return map; }, update };
// debug:end
})();
