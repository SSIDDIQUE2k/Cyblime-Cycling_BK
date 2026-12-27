// Cyblime Sprint race simulation.
// Shared by the browser (live racing) and the server (re-checking submitted races),
// so it only uses + - * / and comparisons: every JS engine gets the same answer.

export const GAME_VERSION = 1;
export const HZ = 120;                 // fixed simulation steps per second
export const DT = 1 / HZ;
export const MIN_GAP = 7;              // steps between counted pedal strokes (about 17 per second max)
export const MAX_STEPS = HZ * 120;     // a race ends after two minutes
export const COUNTDOWN_MS = 3000;

// Pedalling physics, in track units (a route is 1000 units per virtual lap)
const PUSH = 10.7;      // speed added by one stroke at rest
const VMAX = 400;       // strokes add less as speed builds (rising resistance)
const DRAG = 0.8;       // per second, proportional to speed: coasting slows down smoothly
const ROLL = 1.5;       // rolling resistance, units/s per second
const CLIMB = 190;      // extra resistance per unit of gradient

export const ROUTES = {
  prospect: {
    id: "prospect", name: "Prospect Park", place: "Brooklyn, NY", length: 1000, miles: 3.35, level: "Beginner",
    // [progress, gradient] points, linear in between. The loop's climb is on the west drive.
    grade: [[0, 0], [0.18, 0], [0.24, 0.035], [0.34, 0.035], [0.4, 0], [0.62, -0.02], [0.7, 0], [1, 0]],
  },
  bridge: {
    id: "bridge", name: "Brooklyn Bridge", place: "Brooklyn, NY", length: 1000, miles: 1.3, level: "Intermediate",
    grade: [[0, 0], [0.08, 0.03], [0.45, 0.03], [0.5, 0], [0.55, -0.03], [0.92, -0.03], [1, 0]],
  },
  waterfront: {
    id: "waterfront", name: "Brooklyn Waterfront", place: "DUMBO, Brooklyn", length: 1000, miles: 2.1, level: "Intermediate",
    grade: [[0, 0], [0.2, 0.015], [0.3, 0.015], [0.36, 0], [0.6, 0], [0.66, 0.025], [0.74, 0.025], [0.8, 0], [1, 0]],
  },
  coney: {
    id: "coney", name: "Coney Island", place: "Brooklyn, NY", length: 1000, miles: 2.7, level: "Intermediate",
    grade: [[0, 0], [0.5, 0.01], [0.55, 0], [1, 0]],
  },
  night: {
    id: "night", name: "Brooklyn Night Ride", place: "Brooklyn, NY", length: 1000, miles: 2.5, level: "Advanced",
    grade: [[0, 0], [0.3, 0.02], [0.4, 0], [0.75, 0.025], [0.85, 0], [1, 0]],
  },
  endurance: {
    id: "endurance", name: "Endurance: Two Laps", place: "Prospect Park", length: 2000, miles: 6.7, level: "Endurance",
    grade: [[0, 0], [0.09, 0], [0.12, 0.035], [0.17, 0.035], [0.2, 0], [0.31, -0.02], [0.35, 0], [0.59, 0], [0.62, 0.035], [0.67, 0.035], [0.7, 0], [0.81, -0.02], [0.85, 0], [1, 0]],
  },
};
export const ROUTE_IDS = Object.keys(ROUTES);

export const DIFFICULTY = { easy: 40, normal: 52, hard: 68, elite: 85 };

export const RIDERS = {
  sprinter: { name: "The Sprinter", react: 0.12, accel: 2.4, climb: 1 },
  endurance: { name: "The Diesel", react: 0.3, accel: 1.1, climb: 0.85 },
  finisher: { name: "The Finisher", react: 0.25, accel: 1.4, climb: 1 },
  climber: { name: "The Climber", react: 0.22, accel: 1.3, climb: 0.35 },
  champion: { name: "The Champion", react: 0.15, accel: 1.9, climb: 0.7 },
};
const LINEUP = {
  easy: ["sprinter", "endurance", "finisher"],
  normal: ["sprinter", "endurance", "finisher"],
  hard: ["sprinter", "climber", "finisher"],
  elite: ["champion", "climber", "finisher"],
};
const SPREAD = [-0.045, 0, 0.035];

function lerpTable(table, p) {
  if (p <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [p1, v1] = table[i];
    if (p <= p1) {
      const [p0, v0] = table[i - 1];
      return v0 + ((v1 - v0) * (p - p0)) / (p1 - p0);
    }
  }
  return table[table.length - 1][1];
}
export const gradeAt = (route, p) => lerpTable(route.grade, p);

// How hard each personality rides at each point of the race (1 = its base pace)
const PACE = {
  sprinter: [[0, 1.3], [0.35, 1.08], [0.75, 0.92], [1, 0.86]],
  endurance: [[0, 1], [1, 1]],
  finisher: [[0, 0.9], [0.68, 0.94], [0.86, 1.18], [1, 1.2]],
  climber: [[0, 0.98], [1, 0.98]],
  champion: [[0, 1.08], [0.8, 1.06], [1, 1.14]],
};

// small deterministic random numbers (mulberry32 uses integer maths only)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeOpponents(difficulty, seed) {
  const base = DIFFICULTY[difficulty] || DIFFICULTY.normal;
  const r = rng(seed);
  return (LINEUP[difficulty] || LINEUP.normal).map((kind, i) => {
    // a wobble table: pace drifts a few percent around the plan
    const wob = [];
    for (let k = 0; k <= 8; k++) wob.push([k / 8, (r() - 0.5) * (kind === "endurance" ? 0.03 : 0.07)]);
    return { kind, name: RIDERS[kind].name, base: base * (1 + SPREAD[i]), react: RIDERS[kind].react + r() * 0.15, wob };
  });
}

// One rider's state. Player riders are driven by strokes, AI riders by a pace plan.
export function newRider() { return { x: 0, v: 0, finish: null, lastStroke: -1e9, strokes: 0 }; }

export function stepPlayer(s, route, strokes, step) {
  for (let i = 0; i < strokes; i++) s.v += PUSH * (1 - s.v / VMAX);
  const p = s.x / route.length;
  const g = gradeAt(route, p > 1 ? 1 : p);
  s.v -= (DRAG * s.v + ROLL + CLIMB * g) * DT;
  if (s.v < 0) s.v = 0;
  advance(s, route, step);
}

export function stepAI(s, o, route, step) {
  const t = step * DT;
  let target = 0;
  if (t >= o.react) {
    const p0 = s.x / route.length, p = p0 > 1 ? 1 : p0;
    target = o.base * lerpTable(PACE[o.kind], p) * (1 + lerpTable(o.wob, p)) - CLIMB * gradeAt(route, p) * RIDERS[o.kind].climb / DRAG;
    if (s.finish !== null) target = o.base * 0.35;
  }
  const k = RIDERS[o.kind].accel * DT;
  s.v += (target - s.v) * (k > 1 ? 1 : k);
  if (s.v < 0) s.v = 0;
  advance(s, route, step);
}

function advance(s, route, step) {
  const before = s.x;
  s.x += s.v * DT;
  if (s.finish === null && s.x >= route.length) {
    // the crossing happened part-way through this step
    const frac = s.x > before ? (route.length - before) / (s.x - before) : 1;
    s.finish = (step - 1 + frac) * DT;
  }
}

// Clean a stroke list: whole step numbers, in order, at least MIN_GAP apart, inside the race.
export function cleanStrokes(list) {
  const out = [];
  let last = -1e9;
  for (const n of Array.isArray(list) ? list : []) {
    if (!Number.isInteger(n) || n < 1 || n > MAX_STEPS) continue;
    if (n - last < MIN_GAP) continue;
    out.push(n); last = n;
  }
  return out;
}

// Replay a full race from strokes. Returns finish times (seconds) for player and AI.
export function simulate({ route: routeId = "prospect", difficulty = "normal", seed = 1, strokes = [], ai = true, trace = false }) {
  const route = ROUTES[routeId] || ROUTES.prospect;
  const list = cleanStrokes(strokes);
  const me = newRider();
  const opps = ai ? makeOpponents(difficulty, seed) : [];
  const os = opps.map(() => newRider());
  const samples = trace ? [0] : null;
  let j = 0;
  for (let step = 1; step <= MAX_STEPS; step++) {
    let n = 0;
    while (j < list.length && list[j] <= step) { if (list[j] === step) n++; j++; }
    stepPlayer(me, route, n, step);
    for (let i = 0; i < opps.length; i++) stepAI(os[i], opps[i], route, step);
    if (trace && step % 6 === 0) samples.push(me.x); // 20 samples per second for ghosts
    if (me.finish !== null && os.every((o) => o.finish !== null)) break;
    if (me.finish !== null && !ai) break;
  }
  const times = os.map((o) => o.finish);
  const place = me.finish === null ? null : 1 + times.filter((t) => t !== null && t < me.finish).length;
  return { time: me.finish, place, field: opps.length + 1, ai: opps.map((o, i) => ({ kind: o.kind, name: o.name, time: times[i] })), strokes: list.length, samples };
}

// Stroke-rate statistics for the results screen
export function strokeStats(strokes, finish) {
  const list = cleanStrokes(strokes);
  const dur = finish || (list.length ? list[list.length - 1] * DT : 0);
  let peak = 0;
  let a = 0;
  for (let b = 0; b < list.length; b++) {
    while (list[b] - list[a] >= HZ) a++;
    if (b - a + 1 > peak) peak = b - a + 1;
  }
  return { total: list.length, avg: dur > 0 ? list.length / dur : 0, peak };
}

// Weekly competitions run Monday 00:00 to Monday 00:00, New York time.
export function nyParts(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
function nyMidnight(y, m, d) {
  // find the UTC instant of 00:00 New York time on that date (handles daylight saving)
  let guess = Date.UTC(y, m - 1, d, 5);
  for (let i = 0; i < 3; i++) {
    const p = nyParts(guess);
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    guess -= asUtc - Date.UTC(y, m - 1, d, 0, 0, 0);
  }
  return guess;
}
export function weekWindow(ms = Date.now()) {
  const p = nyParts(ms);
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  const day = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - dow));
  const start = nyMidnight(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
  const next = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 7));
  const end = nyMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  const id = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, "0")}-${String(day.getUTCDate()).padStart(2, "0")}`;
  return { id, start, end };
}
export function dayWindow(ms = Date.now()) {
  const p = nyParts(ms);
  const start = nyMidnight(+p.year, +p.month, +p.day);
  const n = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + 1));
  return { start, end: nyMidnight(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate()) };
}
export function monthWindow(ms = Date.now()) {
  const p = nyParts(ms);
  const n = new Date(Date.UTC(+p.year, +p.month, 1));
  return { start: nyMidnight(+p.year, +p.month, 1), end: nyMidnight(n.getUTCFullYear(), n.getUTCMonth() + 1, 1) };
}
// The weekly race: same route, difficulty and AI for everyone that week
export function weeklyConfig(weekId) {
  let h = 2166136261;
  for (const c of weekId) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return { route: "prospect", difficulty: "normal", seed: h % 1000000 + 1 };
}
