// Cyblime Sprint: route scenery, drawn in parallax layers on canvas.
import { roundRect } from "./rider.js";

// repeatable pseudo-random numbers from a position (so scenery never pops or jumps)
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u; };

export const THEMES = {
  prospect: {
    sky: ["#3fb0c2", "#a9e0e6"], haze: "#9fd0d4", far: "#6aa98a", tree: ["#2f6e45", "#3a7d4f", "#438a58", "#285e3b"],
    meadow: "#5f9e4f", meadow2: "#6fae5a", road: "#3a3f45", roadTop: "#5b6168", line: "#f7f7f2", kerb: "#8d928b",
  },
  bridge: {
    sky: ["#f2a65a", "#ffe2a8"], haze: "#e9b986", far: "#b98a6a", tree: ["#4d6b4a"], meadow: "#3f7895", meadow2: "#4d88a5",
    road: "#6b5844", roadTop: "#8a7458", line: "#f7f0dc", kerb: "#5a4a3a",
  },
  night: {
    sky: ["#0b1430", "#26385f"], haze: "#2b3a5c", far: "#1b2540", tree: ["#16271f", "#1c3326"], meadow: "#1a2a22", meadow2: "#203328",
    road: "#24282e", roadTop: "#3a4048", line: "#e7e3c8", kerb: "#4a5058",
  },
};
THEMES.waterfront = {
  sky: ["#5d9fc9", "#d6e9f2"], haze: "#9db8c8", far: "#7e93a3", tree: ["#3a7d4f", "#2f6e45"], meadow: "#4d7f97", meadow2: "#5b8fa8",
  road: "#5b5550", roadTop: "#7a726b", line: "#f2efe6", kerb: "#8d8478", cobble: true,
};
THEMES.coney = {
  sky: ["#f07a4f", "#ffd59a"], haze: "#e9a27c", far: "#c98c6e", tree: ["#3a7d4f"], meadow: "#e8cf9a", meadow2: "#f0dcae",
  road: "#9a7148", roadTop: "#b7895a", line: "#fff1d6", kerb: "#6e4f33", planks: true,
};
THEMES.endurance = THEMES.prospect;

export function layout(W, H) {
  const horizon = H * 0.43;
  const roadTop = H * 0.6, roadBot = H * 0.985;
  const unit = Math.min(H / 430, W / 520);
  const lanes = [0.685, 0.77, 0.865, 0.965].map((f) => H * f);
  const rs = Math.min(H / 300, W / 330) * 0.52;
  const scales = [0.74, 0.81, 0.9, 1].map((s) => s * rs);
  const ppu = Math.max(W, H * 1.4) / 115;
  const anchor = W < 520 ? W * 0.34 : W * 0.42;
  return { W, H, horizon, roadTop, roadBot, lanes, scales, ppu, anchor, unit };
}

const sx = (L, lx, cam, f) => L.anchor + (lx - cam * f) * L.ppu;

// ---------- shared pieces ----------
function sky(ctx, L, th, t) {
  const g = ctx.createLinearGradient(0, 0, 0, L.horizon);
  g.addColorStop(0, th.sky[0]); g.addColorStop(1, th.sky[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, L.W, L.horizon + 2);
}
function clouds(ctx, L, cam, t, color, alpha) {
  ctx.fillStyle = color; ctx.globalAlpha = alpha;
  const f = 0.03, span = 60;
  const start = Math.floor((cam * f + t * 0.4 - 40) / span) - 1;
  for (let i = start; i < start + Math.ceil(L.W / L.ppu / span) + 3; i++) {
    const lx = i * span + hash(i) * 30;
    const x = sx(L, lx, cam, f) - t * 0.4 * L.ppu, y = L.horizon * (0.15 + hash(i + 9) * 0.4);
    const s = L.unit * (22 + hash(i + 3) * 18);
    ctx.beginPath();
    ctx.ellipse(x, y, s * 2.2, s * 0.6, 0, 0, Math.PI * 2);
    ctx.ellipse(x - s * 0.8, y - s * 0.3, s * 0.9, s * 0.7, 0, 0, Math.PI * 2);
    ctx.ellipse(x + s * 0.5, y - s * 0.5, s * 1.1, s * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function band(ctx, L, cam, f, base, amp, freq, color) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, L.H);
  for (let x = -4; x <= L.W + 8; x += 6) {
    const lx = (x - L.anchor) / L.ppu + cam * f;
    ctx.lineTo(x, base - amp * (noise(lx * freq) * 0.75 + noise(lx * freq * 3.1) * 0.25));
  }
  ctx.lineTo(L.W + 8, L.H); ctx.closePath(); ctx.fill();
}
// place objects along a layer: every `gap` layer units, kind chosen by fn(i)
function each(L, cam, f, gap, cb) {
  const left = cam * f + (-L.anchor) / L.ppu - gap * 2, right = cam * f + (L.W - L.anchor) / L.ppu + gap * 2;
  for (let i = Math.floor(left / gap); i <= Math.ceil(right / gap); i++) cb(i, sx(L, i * gap + hash(i * 7.3) * gap * 0.6, cam, f));
}

function tree(ctx, x, base, s, colors, i, sway) {
  const c = colors[Math.floor(hash(i + 2) * colors.length)];
  const tall = hash(i + 5) > 0.6;
  ctx.fillStyle = "#4b3a2c";
  ctx.fillRect(x - 3 * s, base - (tall ? 46 : 32) * s, 6 * s, (tall ? 46 : 32) * s);
  ctx.fillStyle = c;
  const top = base - (tall ? 70 : 52) * s, sw = sway * s;
  ctx.beginPath();
  if (tall) {
    ctx.ellipse(x + sw, top, 20 * s, 34 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 12 * s + sw * 0.6, top + 16 * s, 14 * s, 20 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 12 * s + sw * 0.6, top + 14 * s, 15 * s, 20 * s, 0, 0, Math.PI * 2);
  } else {
    ctx.ellipse(x + sw, top, 30 * s, 24 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 22 * s + sw * 0.6, top + 10 * s, 18 * s, 15 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 22 * s + sw * 0.6, top + 9 * s, 20 * s, 16 * s, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.08)";
  ctx.beginPath(); ctx.ellipse(x - 8 * s + sw, top - 8 * s, 12 * s, 9 * s, 0, 0, Math.PI * 2); ctx.fill();
}
function lamp(ctx, x, base, s, glow) {
  ctx.strokeStyle = "#1f3a2c"; ctx.lineWidth = 3 * s; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x, base - 58 * s); ctx.quadraticCurveTo(x, base - 68 * s, x + 9 * s, base - 66 * s); ctx.stroke();
  ctx.fillStyle = "#1f3a2c"; ctx.fillRect(x - 4 * s, base - 4 * s, 8 * s, 4 * s);
  if (glow) {
    const g = ctx.createRadialGradient(x + 10 * s, base - 60 * s, 1, x + 10 * s, base - 60 * s, 40 * s);
    g.addColorStop(0, "rgba(255,220,140,.55)"); g.addColorStop(1, "rgba(255,220,140,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x + 10 * s, base - 60 * s, 40 * s, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = glow ? "#ffe6a6" : "#f5d77a"; roundRect(ctx, x + 6 * s, base - 66 * s, 7 * s, 10 * s, 2 * s); ctx.fill();
}
function bench(ctx, x, base, s) {
  ctx.fillStyle = "#2b4a37"; ctx.fillRect(x - 16 * s, base - 9 * s, 2.5 * s, 9 * s); ctx.fillRect(x + 13 * s, base - 9 * s, 2.5 * s, 9 * s);
  ctx.fillStyle = "#7a5a3c"; ctx.fillRect(x - 18 * s, base - 11 * s, 36 * s, 3 * s); ctx.fillRect(x - 18 * s, base - 19 * s, 36 * s, 3 * s);
}
const OUTFITS = ["#f2642d", "#1e9db0", "#f5c518", "#f7f7f2", "#9b6bd6", "#c8302c", "#2d6fe0", "#3a3f45"];
function person(ctx, x, base, s, i, t, cheer) {
  const top = OUTFITS[Math.floor(hash(i + 1) * OUTFITS.length)], legs = hash(i + 4) > 0.5 ? "#2a2e33" : "#3b5a8a";
  const skin = ["#f1c7a5", "#c68a5e", "#9a633d", "#6b4127", "#dba47c"][Math.floor(hash(i + 8) * 5)];
  const bob = cheer ? Math.abs(Math.sin(t * 6 + i)) * 4 * s : 0;
  const h = (0.9 + hash(i + 6) * 0.2) * s;
  ctx.fillStyle = legs; roundRect(ctx, x - 4 * h, base - 16 * h - bob, 8 * h, 16 * h + bob, 2 * h); ctx.fill();
  ctx.fillStyle = top; roundRect(ctx, x - 6 * h, base - 33 * h - bob, 12 * h, 19 * h, 4 * h); ctx.fill();
  ctx.strokeStyle = skin; ctx.lineWidth = 3.2 * h; ctx.lineCap = "round";
  ctx.beginPath();
  if (cheer) { const w = Math.sin(t * 8 + i) * 3 * h; ctx.moveTo(x - 5 * h, base - 30 * h - bob); ctx.lineTo(x - 9 * h + w, base - 44 * h - bob); ctx.moveTo(x + 5 * h, base - 30 * h - bob); ctx.lineTo(x + 9 * h - w, base - 44 * h - bob); }
  else { ctx.moveTo(x - 6 * h, base - 30 * h); ctx.lineTo(x - 7 * h, base - 18 * h); ctx.moveTo(x + 6 * h, base - 30 * h); ctx.lineTo(x + 7 * h, base - 18 * h); }
  ctx.stroke();
  ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(x, base - 38 * h - bob, 5 * h, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = hash(i + 11) > 0.5 ? "#2a1d14" : "#4b3a2c"; ctx.beginPath(); ctx.arc(x, base - 40 * h - bob, 5 * h, Math.PI, 0); ctx.fill();
}

// ---------- road, lines, markers, finish ----------
function road(ctx, L, th, cam, route, sprint, night) {
  ctx.fillStyle = th.kerb; ctx.fillRect(0, L.roadTop - 5 * L.unit, L.W, 5 * L.unit);
  ctx.fillStyle = th.road; ctx.fillRect(0, L.roadTop, L.W, L.H - L.roadTop);
  ctx.fillStyle = th.roadTop; ctx.fillRect(0, L.roadTop, L.W, 3 * L.unit);
  // texture streaks that move with the road
  ctx.fillStyle = "rgba(255,255,255,.035)";
  each(L, cam, 1, 9, (i, x) => { const y = L.roadTop + (0.1 + hash(i) * 0.85) * (L.H - L.roadTop); ctx.fillRect(x, y, (6 + hash(i + 1) * 14) * L.unit, 1.5 * L.unit); });
  // lane dashes between lanes
  ctx.fillStyle = th.line;
  for (let k = 0; k < 3; k++) {
    const y = (L.lanes[k] + L.lanes[k + 1]) / 2 - 2 * L.unit;
    ctx.globalAlpha = k === 1 ? 0.9 : 0.35;
    each(L, cam, 1, 8, (i, x) => ctx.fillRect(x, y, 4 * L.ppu, 3 * L.unit));
  }
  ctx.globalAlpha = 1;
  if (th.planks) {
    ctx.fillStyle = "rgba(60,35,15,.35)";
    each(L, cam, 1, 2.2, (i, x) => ctx.fillRect(x, L.roadTop, 1.4 * L.unit, L.H - L.roadTop));
  }
  if (th.cobble) {
    ctx.fillStyle = "rgba(255,255,255,.07)";
    each(L, cam, 1, 1.6, (i, x) => { for (let r = 0; r < 9; r++) { const y = L.roadTop + 6 * L.unit + r * (L.H - L.roadTop) / 9; ctx.beginPath(); ctx.ellipse(x + (r % 2) * 0.8 * L.ppu, y, 0.6 * L.ppu, 2.2 * L.unit, 0, 0, Math.PI * 2); ctx.fill(); } });
  }
  if (night) {
    ctx.fillStyle = "rgba(255,225,150,.06)";
    each(L, cam, 1, 30, (i, x) => ctx.fillRect(x, L.roadTop, 10 * L.ppu, L.H - L.roadTop));
  }
  // start and finish lines
  for (const at of [0, route.length]) {
    const x = sx(L, at, cam, 1);
    if (x < -80 || x > L.W + 80) continue;
    const sq = 6 * L.unit;
    for (let r = 0; r * sq < L.H - L.roadTop; r++) for (let c = 0; c < 3; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#f7f7f2" : "#16181b";
      ctx.fillRect(x + c * sq, L.roadTop + r * sq, sq, sq);
    }
  }
  // distance markers every quarter
  for (let q = 1; q < 4; q++) {
    const at = route.length * q / 4, x = sx(L, at, cam, 1);
    if (x < -60 || x > L.W + 60) continue;
    const s = L.unit;
    ctx.fillStyle = "#2a2e33"; ctx.fillRect(x - s, L.roadTop - 44 * s, 2.5 * s, 40 * s);
    ctx.fillStyle = "#f7f7f2"; roundRect(ctx, x - 22 * s, L.roadTop - 60 * s, 46 * s, 20 * s, 3 * s); ctx.fill();
    ctx.fillStyle = "#2a2e33"; ctx.font = `700 ${10 * s}px Archivo, Arial, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(`${(route.miles * (1 - q / 4)).toFixed(2)} mi`, x + 1 * s, L.roadTop - 50 * s);
  }
}

function barriers(ctx, L, cam, route, y, front) {
  const from = route.length * 0.82, to = route.length + 40;
  const s = L.unit;
  each(L, cam, 1, 6, (i, x) => {
    const lx = i * 6;
    if (lx < from || lx > to) return;
    const w = 6 * L.ppu - 2;
    ctx.fillStyle = i % 2 ? "#f2642d" : "#1e9db0";
    ctx.fillRect(x, y - 18 * s, w, 16 * s);
    ctx.fillStyle = "#f7f7f2"; ctx.font = `700 ${8.5 * s}px Archivo, Arial, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (w > 44 * s) ctx.fillText(i % 3 === 0 ? "CYBLIME CYCLING CLUB" : i % 3 === 1 ? "RIDE BROOKLYN" : "CYBLIME SPRINT", x + w / 2, y - 10 * s);
    ctx.fillStyle = "#c4c8c1"; ctx.fillRect(x + 2, y - 2 * s, 2 * s, (front ? 4 : 3) * s); ctx.fillRect(x + w - 4, y - 2 * s, 2 * s, 3 * s);
  });
}

function finishArch(ctx, L, cam, route, t, near) {
  const x = sx(L, route.length, cam, 1) + 9 * L.unit;
  if (x < -300 || x > L.W + 300) return;
  const s = L.unit;
  const top = L.roadTop - 150 * s;
  const postBot = near ? L.H : L.roadTop;
  ctx.fillStyle = "#2a2e33";
  ctx.fillRect(x - 6 * s, top, 12 * s, postBot - top);
  if (!near) {
    // banner hangs over the road towards the viewer
    ctx.fillStyle = "#2a2e33"; ctx.fillRect(x - 2 * s, top, 4 * s, 26 * s);
    const bw = 170 * s, bh = 32 * s, bx = x - bw / 2, by = top - 4 * s;
    ctx.fillStyle = "#f7f7f2"; roundRect(ctx, bx, by, bw, bh, 4 * s); ctx.fill();
    ctx.fillStyle = "#16181b";
    for (let c = 0; c < 17; c++) { ctx.fillRect(bx + c * 10 * s, by + bh - 7 * s + (c % 2) * 3.5 * s, 10 * s, 3.5 * s); }
    ctx.fillStyle = "#2a2e33"; ctx.font = `${15 * s}px Bungee, 'Arial Black', sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("FINISH", x, by + 12 * s);
    // timing clock
    ctx.fillStyle = "#16181b"; roundRect(ctx, x + 12 * s, top + 40 * s, 52 * s, 18 * s, 3 * s); ctx.fill();
    ctx.fillStyle = "#f5c518"; ctx.font = `700 ${11 * s}px Archivo, Arial, sans-serif`; ctx.fillText("CYBLIME", x + 38 * s, top + 49.5 * s);
    // flags on top
    for (const k of [-1, 1]) {
      const fx = x + k * 70 * s, fy = by - 2 * s;
      ctx.strokeStyle = "#2a2e33"; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - 26 * s); ctx.stroke();
      const w = Math.sin(t * 4 + k) * 3 * s;
      ctx.fillStyle = k < 0 ? "#f2642d" : "#1e9db0";
      ctx.beginPath(); ctx.moveTo(fx, fy - 26 * s); ctx.quadraticCurveTo(fx + 10 * s, fy - 28 * s + w, fx + 20 * s, fy - 22 * s + w); ctx.lineTo(fx, fy - 16 * s); ctx.fill();
    }
  }
}

// ---------- the routes ----------
function prospect(ctx, L, th, cam, route, t, sprint) {
  sky(ctx, L, th, t);
  // sun
  const sun = ctx.createRadialGradient(L.W * 0.8, L.horizon * 0.35, 4, L.W * 0.8, L.horizon * 0.35, 90 * L.unit);
  sun.addColorStop(0, "rgba(255,244,200,.95)"); sun.addColorStop(0.25, "rgba(255,244,200,.5)"); sun.addColorStop(1, "rgba(255,244,200,0)");
  ctx.fillStyle = sun; ctx.fillRect(0, 0, L.W, L.horizon);
  clouds(ctx, L, cam, t, "#ffffff", 0.75);
  // distant Brooklyn: brownstone rows, a church spire, the Grand Army Plaza arch
  ctx.fillStyle = th.haze;
  each(L, cam, 0.07, 26, (i, x) => {
    const s = L.unit, w = (16 + hash(i) * 22) * s, h = (18 + hash(i + 1) * 26) * s;
    if (hash(i + 2) > 0.85) { ctx.fillRect(x, L.horizon - 34 * s, 9 * s, 34 * s); ctx.beginPath(); ctx.moveTo(x - 2 * s, L.horizon - 34 * s); ctx.lineTo(x + 4.5 * s, L.horizon - 58 * s); ctx.lineTo(x + 11 * s, L.horizon - 34 * s); ctx.fill(); }
    ctx.fillRect(x + 10 * s, L.horizon - h, w, h);
    ctx.fillRect(x + 10 * s + w, L.horizon - h * 0.8, w * 0.7, h * 0.8);
  });
  const ax = sx(L, -12, cam, 0.07);
  if (ax > -200 && ax < L.W + 200) {
    const s = L.unit; ctx.fillStyle = "#8fc1c5";
    ctx.fillRect(ax - 30 * s, L.horizon - 52 * s, 60 * s, 52 * s);
    ctx.fillStyle = th.sky[1]; ctx.beginPath(); ctx.moveTo(ax - 12 * s, L.horizon); ctx.lineTo(ax - 12 * s, L.horizon - 26 * s); ctx.arc(ax, L.horizon - 26 * s, 12 * s, Math.PI, 0); ctx.lineTo(ax + 12 * s, L.horizon); ctx.fill();
    ctx.fillStyle = "#8fc1c5"; ctx.fillRect(ax - 34 * s, L.horizon - 58 * s, 68 * s, 7 * s);
    ctx.beginPath(); ctx.moveTo(ax - 10 * s, L.horizon - 58 * s); ctx.lineTo(ax, L.horizon - 70 * s); ctx.lineTo(ax + 10 * s, L.horizon - 58 * s); ctx.fill();
  }
  band(ctx, L, cam, 0.16, L.horizon + 4 * L.unit, 34 * L.unit, 0.06, th.far);
  band(ctx, L, cam, 0.26, L.horizon + 16 * L.unit, 26 * L.unit, 0.09, th.tree[3] || th.tree[0]);
  // Long Meadow
  ctx.fillStyle = th.meadow; ctx.fillRect(0, L.horizon + 12 * L.unit, L.W, L.roadTop - L.horizon);
  ctx.fillStyle = th.meadow2;
  each(L, cam, 0.4, 14, (i, x) => { ctx.beginPath(); ctx.ellipse(x, L.horizon + (26 + hash(i) * 20) * L.unit, (30 + hash(i + 1) * 30) * L.unit, 4 * L.unit, 0, 0, Math.PI * 2); ctx.fill(); });
  // midground: trees, lamps, benches, people, a stone bridge
  const mid = L.roadTop - 8 * L.unit;
  each(L, cam, 0.55, 11, (i, x) => {
    const s = L.unit * (0.85 + hash(i + 3) * 0.25), k = hash(i + 13);
    if (k < 0.07) stoneBridge(ctx, x, mid, L.unit);
    else if (k < 0.62) tree(ctx, x, mid, s, th.tree, i, Math.sin(t * 1.3 + i) * 1.5);
    else if (k < 0.75) { lamp(ctx, x, mid, L.unit * 0.9, false); }
    else if (k < 0.86) { bench(ctx, x, mid, L.unit); }
    else person(ctx, x, mid, L.unit * 0.85, i, t, false);
  });
  // spectators near the finish stand behind the far barrier
  each(L, cam, 1, 3.2, (i, x) => {
    const lx = i * 3.2;
    if (lx < route.length * 0.84 || lx > route.length + 36) return;
    person(ctx, x, L.roadTop - 14 * L.unit, L.unit * 0.95, i, t, sprint);
  });
}

function stoneBridge(ctx, x, base, s) {
  ctx.fillStyle = "#a59a86";
  ctx.beginPath(); ctx.moveTo(x - 70 * s, base); ctx.lineTo(x - 70 * s, base - 40 * s); ctx.lineTo(x + 70 * s, base - 40 * s); ctx.lineTo(x + 70 * s, base);
  ctx.lineTo(x + 28 * s, base); ctx.arc(x, base, 28 * s, 0, Math.PI, true); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#8b806c"; ctx.fillRect(x - 74 * s, base - 46 * s, 148 * s, 7 * s);
  ctx.strokeStyle = "rgba(0,0,0,.15)"; ctx.lineWidth = 1;
  for (let r = 1; r < 4; r++) { ctx.beginPath(); ctx.moveTo(x - 70 * s, base - r * 10 * s); ctx.lineTo(x + 70 * s, base - r * 10 * s); ctx.stroke(); }
  ctx.fillStyle = "#2c3a2e"; ctx.beginPath(); ctx.arc(x, base, 24 * s, Math.PI, 0); ctx.fill();
}

function bridge(ctx, L, th, cam, route, t, sprint) {
  sky(ctx, L, th, t);
  const sun = ctx.createRadialGradient(L.W * 0.25, L.horizon * 0.8, 4, L.W * 0.25, L.horizon * 0.8, 120 * L.unit);
  sun.addColorStop(0, "rgba(255,250,220,1)"); sun.addColorStop(0.2, "rgba(255,230,160,.7)"); sun.addColorStop(1, "rgba(255,220,150,0)");
  ctx.fillStyle = sun; ctx.fillRect(0, 0, L.W, L.horizon);
  clouds(ctx, L, cam, t, "#fff3dc", 0.55);
  // Manhattan skyline
  ctx.fillStyle = "#b07a5c";
  each(L, cam, 0.05, 10, (i, x) => {
    const s = L.unit, w = (8 + hash(i) * 12) * s, h = (30 + hash(i + 1) * 80) * s;
    ctx.fillRect(x, L.horizon - h, w, h);
    if (hash(i + 4) > 0.8) { ctx.fillRect(x + w * 0.35, L.horizon - h - 20 * s, w * 0.3, 20 * s); }
  });
  // East River
  const water = ctx.createLinearGradient(0, L.horizon, 0, L.roadTop);
  water.addColorStop(0, "#d99a6a"); water.addColorStop(1, "#3f7895");
  ctx.fillStyle = water; ctx.fillRect(0, L.horizon, L.W, L.roadTop - L.horizon);
  ctx.fillStyle = "rgba(255,235,190,.45)";
  each(L, cam, 0.2, 7, (i, x) => ctx.fillRect(x + Math.sin(t + i) * 4, L.horizon + (6 + hash(i) * 60) * L.unit, (8 + hash(i + 2) * 16) * L.unit, 1.6 * L.unit));
  // boats
  each(L, cam, 0.12, 90, (i, x) => {
    const s = L.unit, bx = x + ((t * 6) % 200) * s - 100 * s, y = L.horizon + (24 + hash(i) * 30) * s;
    ctx.fillStyle = "#2a2e33"; ctx.beginPath(); ctx.moveTo(bx - 26 * s, y); ctx.lineTo(bx + 30 * s, y); ctx.lineTo(bx + 22 * s, y + 7 * s); ctx.lineTo(bx - 20 * s, y + 7 * s); ctx.fill();
    ctx.fillStyle = "#f7f7f2"; ctx.fillRect(bx - 10 * s, y - 8 * s, 22 * s, 8 * s);
  });
  // towers and cables
  const deck = L.roadTop - 6 * L.unit;
  const towers = [];
  each(L, cam, 0.9, 120, (i, x) => towers.push(x));
  ctx.strokeStyle = "#5a4a3a"; ctx.lineWidth = 2 * L.unit;
  for (let k = 0; k < towers.length - 1; k++) {
    const a = towers[k], b = towers[k + 1], top = deck - 170 * L.unit;
    ctx.beginPath(); ctx.moveTo(a, top); ctx.quadraticCurveTo((a + b) / 2, deck + 40 * L.unit, b, top); ctx.stroke();
    ctx.lineWidth = 0.8 * L.unit;
    for (let c = 1; c < 16; c++) { const cx = a + ((b - a) * c) / 16, u = c / 16, cy = top + (deck - 20 * L.unit - top) * 4 * u * (1 - u) * 0.9; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, deck); ctx.stroke(); }
    ctx.lineWidth = 2 * L.unit;
  }
  for (const x of towers) {
    const s = L.unit, top = deck - 190 * s;
    ctx.fillStyle = "#b39a7a"; ctx.fillRect(x - 32 * s, top, 64 * s, deck - top);
    ctx.fillStyle = "#9a8266"; ctx.fillRect(x - 36 * s, top - 6 * s, 72 * s, 10 * s);
    ctx.fillStyle = th.sky[1];
    for (const k of [-1, 1]) { const ax = x + k * 13 * s; ctx.beginPath(); ctx.moveTo(ax - 8 * s, deck - 70 * s); ctx.lineTo(ax - 8 * s, deck - 130 * s); ctx.quadraticCurveTo(ax, deck - 150 * s, ax + 8 * s, deck - 130 * s); ctx.lineTo(ax + 8 * s, deck - 70 * s); ctx.fill(); }
  }
  ctx.fillStyle = "#5a4a3a"; ctx.fillRect(0, deck - 4 * L.unit, L.W, 6 * L.unit);
  each(L, cam, 1, 3.2, (i, x) => {
    const lx = i * 3.2;
    if (lx < route.length * 0.84 || lx > route.length + 36) return;
    person(ctx, x, L.roadTop - 12 * L.unit, L.unit * 0.95, i, t, sprint);
  });
}

function night(ctx, L, th, cam, route, t, sprint) {
  sky(ctx, L, th, t);
  ctx.fillStyle = "#f3f0d8";
  for (let i = 0; i < 40; i++) { const x = (hash(i) * L.W + 0) % L.W, y = hash(i + 50) * L.horizon * 0.8; ctx.globalAlpha = 0.3 + hash(i + 3) * 0.6; ctx.fillRect(x, y, 1.6, 1.6); }
  ctx.globalAlpha = 1;
  ctx.beginPath(); ctx.arc(L.W * 0.78, L.horizon * 0.3, 18 * L.unit, 0, Math.PI * 2); ctx.fill();
  for (const [f, col, hmin, hmax, win] of [[0.06, "#18213a", 40, 120, 0.25], [0.22, "#121a2e", 30, 90, 0.45]]) {
    each(L, cam, f, 14, (i, x) => {
      const s = L.unit, w = (16 + hash(i) * 18) * s, h = (hmin + hash(i + 1) * (hmax - hmin)) * s, base = L.horizon + (f > 0.1 ? 30 : 10) * s;
      ctx.fillStyle = col; ctx.fillRect(x, base - h, w, h);
      ctx.fillStyle = "#ffd98a";
      for (let r = 6 * s; r < h - 4 * s; r += 7 * s) for (let c = 3 * s; c < w - 3 * s; c += 6 * s) if (hash(i * 31 + r * 7 + c) < win) { ctx.globalAlpha = 0.5 + hash(i + r) * 0.5; ctx.fillRect(x + c, base - h + r, 2.6 * s, 3.2 * s); }
      ctx.globalAlpha = 1;
    });
  }
  ctx.fillStyle = th.meadow; ctx.fillRect(0, L.horizon + 30 * L.unit, L.W, L.roadTop - L.horizon);
  const mid = L.roadTop - 8 * L.unit;
  each(L, cam, 0.55, 12, (i, x) => {
    const k = hash(i + 13);
    if (k < 0.45) tree(ctx, x, mid, L.unit, th.tree, i, 0);
    else lamp(ctx, x, mid, L.unit, true);
  });
  each(L, cam, 1, 3.2, (i, x) => {
    const lx = i * 3.2;
    if (lx < route.length * 0.84 || lx > route.length + 36) return;
    person(ctx, x, L.roadTop - 14 * L.unit, L.unit * 0.95, i, t, sprint);
  });
}


function railing(ctx, L, cam, y, color) {
  ctx.strokeStyle = color; ctx.lineWidth = 2 * L.unit;
  ctx.beginPath(); ctx.moveTo(0, y - 16 * L.unit); ctx.lineTo(L.W, y - 16 * L.unit); ctx.moveTo(0, y - 8 * L.unit); ctx.lineTo(L.W, y - 8 * L.unit); ctx.stroke();
  ctx.lineWidth = 2.4 * L.unit;
  each(L, cam, 0.9, 3, (i, x) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 18 * L.unit); ctx.stroke(); });
}
function crowd(ctx, L, cam, route, t, sprint, y) {
  each(L, cam, 1, 3.2, (i, x) => {
    const lx = i * 3.2;
    if (lx < route.length * 0.84 || lx > route.length + 36) return;
    person(ctx, x, y, L.unit * 0.95, i, t, sprint);
  });
}

function waterfront(ctx, L, th, cam, route, t, sprint) {
  sky(ctx, L, th, t);
  clouds(ctx, L, cam, t, "#ffffff", 0.7);
  const s = L.unit;
  // Manhattan skyline across the river
  ctx.fillStyle = "#8fa6b6";
  each(L, cam, 0.04, 9, (i, x) => { const w = (7 + hash(i) * 12) * s, h = (30 + hash(i + 1) * 90) * s; ctx.fillRect(x, L.horizon - h, w, h); if (hash(i + 4) > 0.85) ctx.fillRect(x + w * 0.4, L.horizon - h - 18 * s, w * 0.2, 18 * s); });
  // a blue steel suspension bridge in the distance
  each(L, cam, 0.09, 260, (i, x) => {
    const deck = L.horizon - 14 * s;
    ctx.strokeStyle = "#5f86a8"; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(x - 130 * s, deck - 64 * s); ctx.quadraticCurveTo(x, deck + 30 * s, x + 130 * s, deck - 64 * s); ctx.stroke();
    ctx.fillStyle = "#4f7698";
    for (const k of [-130, 130]) { ctx.fillRect(x + k * s - 5 * s, deck - 70 * s, 10 * s, 70 * s + 14 * s); ctx.fillRect(x + k * s - 8 * s, deck - 46 * s, 16 * s, 3 * s); }
    ctx.fillRect(x - 220 * s, deck, 440 * s, 4 * s);
  });
  // East River
  const water = ctx.createLinearGradient(0, L.horizon, 0, L.roadTop);
  water.addColorStop(0, "#7fa3b8"); water.addColorStop(1, "#3f6f8a");
  ctx.fillStyle = water; ctx.fillRect(0, L.horizon, L.W, L.roadTop - L.horizon);
  ctx.fillStyle = "rgba(255,255,255,.35)";
  each(L, cam, 0.25, 6, (i, x) => ctx.fillRect(x + Math.sin(t + i) * 3, L.horizon + (6 + hash(i) * 40) * s, (6 + hash(i + 2) * 14) * s, 1.4 * s));
  // DUMBO brick warehouses with arched windows
  const base = L.roadTop - 22 * s;
  each(L, cam, 0.45, 40, (i, x) => {
    if (hash(i + 31) < 0.3) return;
    const w = (60 + hash(i) * 50) * s, h = (70 + hash(i + 2) * 60) * s;
    ctx.fillStyle = ["#8a4b36", "#9b5a3f", "#7a4031"][Math.floor(hash(i + 5) * 3)];
    ctx.fillRect(x, base - h, w, h);
    ctx.fillStyle = "#5e2f22"; ctx.fillRect(x - 2 * s, base - h - 4 * s, w + 4 * s, 5 * s);
    ctx.fillStyle = "#2b3640";
    for (let r = base - h + 12 * s; r < base - 14 * s; r += 18 * s) for (let c = x + 7 * s; c < x + w - 10 * s; c += 14 * s) {
      ctx.beginPath(); ctx.moveTo(c, r + 11 * s); ctx.lineTo(c, r + 4 * s); ctx.arc(c + 4 * s, r + 4 * s, 4 * s, Math.PI, 0); ctx.lineTo(c + 8 * s, r + 11 * s); ctx.fill();
    }
    if (hash(i + 8) > 0.7) { ctx.fillStyle = "#f7f7f2"; ctx.font = `700 ${8 * s}px Archivo, Arial, sans-serif`; ctx.textAlign = "left"; ctx.fillText(hash(i) > 0.5 ? "WAREHOUSE" : "FERRY", x + 6 * s, base - h + 8 * s); }
  });
  ctx.fillStyle = "#6a8f5a"; ctx.fillRect(0, base, L.W, L.roadTop - base);
  each(L, cam, 0.7, 16, (i, x) => { if (hash(i + 3) < 0.5) tree(ctx, x, L.roadTop - 6 * s, s * 0.7, th.tree, i, Math.sin(t + i)); else lamp(ctx, x, L.roadTop - 6 * s, s * 0.85, false); });
  railing(ctx, L, cam, L.roadTop - 4 * s, "#2a2e33");
  crowd(ctx, L, cam, route, t, sprint, L.roadTop - 14 * s);
}

function coney(ctx, L, th, cam, route, t, sprint) {
  sky(ctx, L, th, t);
  const s = L.unit;
  const sun = ctx.createRadialGradient(L.W * 0.7, L.horizon * 0.85, 4, L.W * 0.7, L.horizon * 0.85, 110 * s);
  sun.addColorStop(0, "rgba(255,240,190,1)"); sun.addColorStop(0.25, "rgba(255,200,120,.7)"); sun.addColorStop(1, "rgba(255,170,100,0)");
  ctx.fillStyle = sun; ctx.fillRect(0, 0, L.W, L.horizon);
  clouds(ctx, L, cam, t, "#ffe3c4", 0.5);
  // ocean on the horizon
  const sea = ctx.createLinearGradient(0, L.horizon, 0, L.horizon + 40 * s);
  sea.addColorStop(0, "#4f7fa0"); sea.addColorStop(1, "#6fa3c0");
  ctx.fillStyle = sea; ctx.fillRect(0, L.horizon, L.W, 40 * s);
  ctx.fillStyle = "rgba(255,230,190,.55)";
  each(L, cam, 0.12, 8, (i, x) => ctx.fillRect(x + Math.sin(t * 1.5 + i) * 4, L.horizon + (4 + hash(i) * 32) * s, (10 + hash(i + 2) * 18) * s, 1.5 * s));
  // amusement park: a Ferris wheel and a wooden roller coaster
  each(L, cam, 0.2, 300, (i, x) => {
    const cx = x, cy = L.horizon - 40 * s, r = 62 * s, a0 = still0(t) * 0.15;
    ctx.strokeStyle = "#7a3d52"; ctx.lineWidth = 3 * s;
    ctx.beginPath(); ctx.moveTo(cx - 34 * s, L.horizon + 10 * s); ctx.lineTo(cx, cy); ctx.lineTo(cx + 34 * s, L.horizon + 10 * s); ctx.stroke();
    ctx.lineWidth = 2.5 * s; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1 * s;
    for (let k = 0; k < 16; k++) { const a = a0 + (k * Math.PI) / 8; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); ctx.stroke(); ctx.fillStyle = ["#f2642d", "#1e9db0", "#f5c518", "#e2453c"][k % 4]; ctx.fillRect(cx + Math.cos(a) * r - 4 * s, cy + Math.sin(a) * r, 8 * s, 7 * s); }
    // coaster lattice
    const bx = x + 150 * s;
    ctx.strokeStyle = "#f3e6d0"; ctx.lineWidth = 2 * s;
    ctx.beginPath();
    for (let k = 0; k <= 40; k++) { const px = bx + k * 4 * s, py = L.horizon + 8 * s - (Math.sin(k / 6) * 0.5 + 0.6) * 60 * s * (k < 20 ? k / 20 : 1); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke();
    ctx.lineWidth = 0.8 * s;
    for (let k = 0; k <= 40; k += 2) { const px = bx + k * 4 * s, py = L.horizon + 8 * s - (Math.sin(k / 6) * 0.5 + 0.6) * 60 * s * (k < 20 ? k / 20 : 1); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, L.horizon + 12 * s); ctx.stroke(); }
  });
  // beach with umbrellas
  ctx.fillStyle = th.meadow; ctx.fillRect(0, L.horizon + 38 * s, L.W, L.roadTop - L.horizon);
  each(L, cam, 0.5, 13, (i, x) => {
    if (hash(i + 17) < 0.35) return;
    const y = L.horizon + (52 + hash(i) * 26) * s;
    ctx.strokeStyle = "#5a4a3a"; ctx.lineWidth = 1.6 * s; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 3 * s, y - 26 * s); ctx.stroke();
    ctx.fillStyle = ["#f2642d", "#1e9db0", "#f5c518", "#f7f7f2", "#e2453c"][Math.floor(hash(i + 2) * 5)];
    ctx.beginPath(); ctx.moveTo(x - 17 * s, y - 22 * s); ctx.quadraticCurveTo(x + 3 * s, y - 40 * s, x + 23 * s, y - 28 * s); ctx.closePath(); ctx.fill();
    if (hash(i + 9) > 0.6) person(ctx, x + 14 * s, y + 4 * s, s * 0.6, i, t, false);
  });
  // seagulls
  ctx.strokeStyle = "#3a3f45"; ctx.lineWidth = 1.5 * s;
  for (let k = 0; k < 4; k++) {
    const gx = ((hash(k) * L.W + t * 30 * (1 + k * 0.2)) % (L.W + 80)) - 40, gy = L.horizon * (0.25 + hash(k + 3) * 0.4), f = Math.sin(t * 6 + k) * 3 * s;
    ctx.beginPath(); ctx.moveTo(gx - 8 * s, gy - f); ctx.quadraticCurveTo(gx - 4 * s, gy - 4 * s, gx, gy); ctx.quadraticCurveTo(gx + 4 * s, gy - 4 * s, gx + 8 * s, gy - f); ctx.stroke();
  }
  railing(ctx, L, cam, L.roadTop - 4 * s, "#6e4f33");
  crowd(ctx, L, cam, route, t, sprint, L.roadTop - 14 * s);
}
const still0 = (t) => t;

const BACK = { prospect, endurance: prospect, bridge, night, waterfront, coney };

export function drawBackdrop(ctx, L, routeId, route, cam, t, sprint) {
  const th = THEMES[routeId] || THEMES.prospect;
  (BACK[routeId] || prospect)(ctx, L, th, cam, route, t, sprint);
  barriers(ctx, L, cam, route, L.roadTop - 1, false);
  finishArch(ctx, L, cam, route, t, false);
  road(ctx, L, th, cam, route, sprint, routeId === "night");
}

export function drawForeground(ctx, L, routeId, route, cam, t, sprint) {
  const th = THEMES[routeId] || THEMES.prospect;
  barriers(ctx, L, cam, route, L.H + 2, true);
  finishArch(ctx, L, cam, route, t, true);
  if (routeId === "bridge" || routeId === "coney") return;
  // passing foliage close to the camera
  each(L, cam, 1.6, 40, (i, x) => {
    if (hash(i + 21) > 0.45) return;
    const s = L.unit * 1.4;
    ctx.fillStyle = routeId === "night" ? "#0c1510" : th.tree[3] || th.tree[0];
    ctx.beginPath();
    ctx.ellipse(x, L.H + 6 * s, 40 * s, 22 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 30 * s, L.H + 2 * s, 26 * s, 18 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

// speed streaks during the final sprint
export function drawSpeedLines(ctx, L, speed, t) {
  const n = Math.min(14, Math.floor(speed / 8));
  ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineWidth = 1.4;
  for (let i = 0; i < n; i++) {
    const y = L.roadTop * 0.4 + hash(i + Math.floor(t * 9)) * L.H * 0.55;
    const x = (1 - ((t * 2.5 + hash(i)) % 1)) * L.W;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 50 + speed, y); ctx.stroke();
  }
}
