// Cyblime Sprint server: race ids, re-checked results, leaderboards, weekly challenge, friend challenges.
// Results live in DATA_DIR/sprint.json on the Railway volume (written atomically).
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ROUTES, DIFFICULTY, GAME_VERSION, simulate, strokeStats, weekWindow, dayWindow, monthWindow, weeklyConfig, MAX_STEPS } from "./public/sprint/sim.mjs";

const DATA = process.env.DATA_DIR || (existsSync("/data") ? "/data" : join(process.cwd(), "data"));
const FILE = join(DATA, "sprint.json");
const KEEP_MS = 2 * 365 * 864e5;       // results are kept two years
const CHALLENGE_MS = 60 * 864e5;       // challenge links last 60 days
const RACE_MS = 15 * 60 * 1000;        // a race id must be finished within 15 minutes
const MODES = new Set(["quick", "trial", "weekly", "endurance", "challenge"]);
const JERSEY_IDS = new Set(["original", "black", "green", "sunset", "water", "night", "red", "gold", "weekly", "elite"]);

// ---------- storage with versioned migrations ----------
const MIGRATIONS = [
  (d) => ({ schema: 1, results: Array.isArray(d.results) ? d.results : [], challenges: d.challenges && typeof d.challenges === "object" ? d.challenges : {} }),
];
let db = null, saving = Promise.resolve();
async function load() {
  if (db) return db;
  let raw = {};
  try { raw = JSON.parse(await readFile(FILE, "utf8")); } catch {}
  if (!raw || typeof raw !== "object") raw = {};
  let d = raw;
  for (let v = d.schema || 0; v < MIGRATIONS.length; v++) d = MIGRATIONS[v](d);
  const cut = Date.now() - KEEP_MS;
  d.results = d.results.filter((r) => r && r.at > cut);
  for (const [k, c] of Object.entries(d.challenges)) if (!c || c.at < Date.now() - CHALLENGE_MS) delete d.challenges[k];
  db = d;
  return db;
}
function persist() {
  saving = saving.then(async () => {
    await mkdir(DATA, { recursive: true });
    const tmp = `${FILE}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmp, JSON.stringify(db));
    await rename(tmp, FILE);
  }).catch((e) => console.error("sprint save failed:", e.message));
  return saving;
}

// ---------- helpers ----------
const races = new Map();
const hits = new Map();
function ipOf(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : String(req.socket.remoteAddress || "");
}
function limited(req, key, max, windowMs = 60000) {
  const k = `${key}:${ipOf(req)}`, now = Date.now();
  const h = hits.get(k);
  if (!h || now - h.at > windowMs) { hits.set(k, { at: now, n: 1 }); return false; }
  h.n++;
  return h.n > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, r] of races) if (now - r.issued > RACE_MS * 2) races.delete(k);
  for (const [k, h] of hits) if (now - h.at > 120000) hits.delete(k);
}, 60000).unref();

export function cleanName(v) {
  const s = String(v ?? "").normalize("NFKC").replace(/[\u0000-\u001f\u007f<>"`\\{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
  if (s.length < 2) return null;
  if (!/^[\p{L}\p{N} .'_-]+$/u.test(s)) return null;
  if (/(https?:|www\.|\.com\b)/i.test(s)) return null;
  return s;
}
const code = (n = 8) => { const a = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const b = randomBytes(n); return Array.from(b, (x) => a[x % a.length]).join(""); };

async function body(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 64 * 1024) throw Object.assign(new Error("Too big"), { status: 413 }); chunks.push(c); }
  try { const d = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); if (d && typeof d === "object" && !Array.isArray(d)) return d; } catch {}
  throw Object.assign(new Error("Couldn't read that request"), { status: 400 });
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return req.headers["sec-fetch-site"] !== "cross-site";
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

// best valid time per player, ranked
function board(list, pid) {
  const best = new Map();
  for (const r of list) { const b = best.get(r.pid); if (!b || r.time < b.time || (r.time === b.time && r.at < b.at)) best.set(r.pid, r); }
  const rows = [...best.values()].sort((a, b) => a.time - b.time || a.at - b.at);
  const out = rows.slice(0, 50).map((r, i) => ({ rank: i + 1, name: r.name, jersey: r.jersey, time: r.time, avg: r.avg, at: r.at, you: !!pid && r.pid === pid }));
  const yi = pid ? rows.findIndex((r) => r.pid === pid) : -1;
  return { rows: out, you: yi >= 0 ? { rank: yi + 1, time: rows[yi].time } : null };
}
const periodWindow = (p) => (p === "today" ? dayWindow() : p === "week" ? weekWindow() : p === "month" ? monthWindow() : { start: 0, end: Infinity });

function weeklyTable(d, w, pid) {
  return board(d.results.filter((r) => r.mode === "weekly" && r.week === w.id && !r.assisted && r.v === GAME_VERSION), pid);
}

// ---------- routes ----------
export async function handleSprint(req, res, url, send) {
  const p = url.pathname;
  if (!p.startsWith("/api/sprint/")) return false;
  const json = (status, obj) => send(res, status, JSON.stringify(obj), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  try {
    if (req.method === "POST" && !sameOrigin(req)) { json(403, { error: "Not allowed" }); return true; }

    if (p === "/api/sprint/start" && req.method === "POST") {
      if (limited(req, "start", 40)) { json(429, { error: "Slow down a little" }); return true; }
      const b = await body(req);
      const mode = MODES.has(b.mode) ? b.mode : "quick";
      let route = ROUTES[b.route] ? b.route : "prospect";
      let difficulty = DIFFICULTY[b.difficulty] ? b.difficulty : "normal";
      let seed = 1 + (randomBytes(4).readUInt32BE(0) % 1000000);
      let challenge = null;
      if (mode === "endurance") route = "endurance";
      if (mode === "weekly") { const c = weeklyConfig(weekWindow().id); route = c.route; difficulty = c.difficulty; seed = c.seed; }
      if (mode === "challenge") {
        const d = await load();
        challenge = typeof b.challenge === "string" ? d.challenges[b.challenge] : null;
        if (!challenge) { json(404, { error: "That challenge has expired" }); return true; }
        route = challenge.route;
      }
      if (races.size > 20000) races.clear();
      const id = code(16);
      races.set(id, { id, mode, route, difficulty, seed, assisted: !!b.assisted, ai: mode === "quick" || mode === "weekly" || mode === "endurance", challenge: challenge ? challenge.code : null, issued: Date.now(), used: false, week: weekWindow().id });
      json(200, { id, seed, route, difficulty, v: GAME_VERSION });
      return true;
    }

    if (p === "/api/sprint/finish" && req.method === "POST") {
      if (limited(req, "finish", 40)) { json(429, { error: "Too many results at once" }); return true; }
      const b = await body(req);
      const race = races.get(String(b.id || ""));
      if (!race || Date.now() - race.issued > RACE_MS) { json(410, { error: "That race expired" }); return true; }
      if (race.used) { json(409, { error: "That race was already saved" }); return true; }
      const name = cleanName(b.name);
      if (!name) { json(400, { error: "Use 2 to 20 letters or numbers for your rider name" }); return true; }
      const pid = /^[a-f0-9]{16}$/.test(b.pid || "") ? b.pid : null;
      if (!pid) { json(400, { error: "Missing player id" }); return true; }
      if (!Array.isArray(b.strokes) || b.strokes.length > 4000) { json(400, { error: "Couldn't read that race" }); return true; }
      const strokes = b.strokes.filter((n) => Number.isInteger(n) && n > 0 && n <= MAX_STEPS);
      // replay the race with the same physics; the browser's own time is never trusted
      const sim = simulate({ route: race.route, difficulty: race.difficulty, seed: race.seed, strokes, ai: race.ai });
      if (sim.time === null) { json(422, { error: "That race didn't reach the finish" }); return true; }
      const elapsed = Date.now() - race.issued;
      if (elapsed < sim.time * 1000 + 1000) { json(422, { error: "That time came in faster than the race could be ridden" }); return true; }
      race.used = true;
      const st = strokeStats(strokes, sim.time);
      const d = await load();
      const r = {
        id: race.id, pid, name, jersey: JERSEY_IDS.has(b.jersey) ? b.jersey : "original", route: race.route, mode: race.mode, difficulty: race.difficulty,
        assisted: race.assisted, time: Math.round(sim.time * 1000) / 1000, place: sim.place, field: sim.field, avg: Math.round(st.avg * 10) / 10, peak: st.peak, clicks: st.total,
        at: Date.now(), week: weekWindow().id, v: GAME_VERSION,
      };
      d.results.push(r);
      if (d.results.length > 200000) d.results.splice(0, d.results.length - 200000);
      race.result = r; race.strokes = strokes; race.pid = pid;
      let challengeResult = null;
      if (race.challenge && d.challenges[race.challenge]) {
        const c = d.challenges[race.challenge];
        c.attempts = (c.attempts || []).concat({ name, time: r.time, at: r.at }).slice(-200);
        const diff = Math.abs(c.time - r.time).toFixed(3);
        challengeResult = r.time < c.time ? `You beat ${c.name} by ${diff} sec` : r.time > c.time ? `${c.name} was ${diff} sec faster` : `Dead heat with ${c.name}`;
      }
      await persist();
      const all = board(d.results.filter((x) => x.route === r.route && x.assisted === r.assisted && x.v === GAME_VERSION), pid);
      const w = weekWindow();
      const week = board(d.results.filter((x) => x.route === r.route && x.assisted === r.assisted && x.v === GAME_VERSION && x.at >= w.start && x.at < w.end), pid);
      json(200, { time: r.time, place: r.place, field: r.field, rank: all.you?.rank || null, weekRank: week.you?.rank || null, challengeResult });
      return true;
    }

    if (p === "/api/sprint/board" && req.method === "GET") {
      const route = ROUTES[url.searchParams.get("route")] ? url.searchParams.get("route") : "prospect";
      const period = ["today", "week", "month", "all"].includes(url.searchParams.get("period")) ? url.searchParams.get("period") : "week";
      const assisted = url.searchParams.get("assisted") === "1";
      const pid = url.searchParams.get("pid");
      const d = await load();
      const w = periodWindow(period);
      json(200, { route, period, assisted, ...board(d.results.filter((r) => r.route === route && r.assisted === assisted && r.v === GAME_VERSION && r.at >= w.start && r.at < w.end), pid) });
      return true;
    }

    if (p === "/api/sprint/weekly" && req.method === "GET") {
      const pid = url.searchParams.get("pid");
      const d = await load();
      const w = weekWindow();
      const cfg = weeklyConfig(w.id);
      const t = weeklyTable(d, w, pid);
      // winners of finished weeks, newest first
      const weeks = [...new Set(d.results.filter((r) => r.mode === "weekly" && r.week !== w.id).map((r) => r.week))].sort().reverse();
      const champions = [];
      let wins = 0;
      for (const wk of weeks) {
        const top = board(d.results.filter((r) => r.mode === "weekly" && r.week === wk && !r.assisted && r.v === GAME_VERSION), null).rows[0];
        if (!top) continue;
        if (champions.length < 8) champions.push({ week: wk, name: top.name, time: top.time });
        const winner = d.results.find((r) => r.mode === "weekly" && r.week === wk && r.time === top.time && r.name === top.name);
        if (pid && winner && winner.pid === pid) wins++;
      }
      json(200, { id: w.id, start: w.start, end: w.end, route: cfg.route, difficulty: cfg.difficulty, rows: t.rows, you: t.you, champions, wins });
      return true;
    }

    if (p === "/api/sprint/challenge" && req.method === "POST") {
      if (limited(req, "challenge", 15)) { json(429, { error: "Slow down a little" }); return true; }
      const b = await body(req);
      const race = races.get(String(b.id || ""));
      if (!race || !race.result || race.pid !== b.pid) { json(404, { error: "Save the race to the leaderboard first" }); return true; }
      const d = await load();
      if (!race.challengeCode) {
        let c = code(8);
        while (d.challenges[c]) c = code(8);
        d.challenges[c] = { code: c, name: race.result.name, jersey: race.result.jersey, route: race.route, difficulty: race.difficulty, time: race.result.time, strokes: race.strokes, at: Date.now(), attempts: [] };
        race.challengeCode = c;
        await persist();
      }
      json(200, { code: race.challengeCode });
      return true;
    }

    const cm = /^\/api\/sprint\/challenge\/([A-Za-z0-9]{6,12})$/.exec(p);
    if (cm && req.method === "GET") {
      const d = await load();
      const c = d.challenges[cm[1]];
      if (!c) { json(404, { error: "That challenge has expired" }); return true; }
      const attempts = [...(c.attempts || [])].sort((a, b) => a.time - b.time).slice(0, 10);
      json(200, { code: c.code, name: c.name, jersey: c.jersey, route: c.route, difficulty: c.difficulty, time: c.time, strokes: c.strokes, attempts, expires: c.at + CHALLENGE_MS });
      return true;
    }

    json(404, { error: "Not found" });
    return true;
  } catch (e) {
    json(e.status || 500, { error: e.status ? e.message : "Something went wrong" });
    if (!e.status) console.error("sprint:", e.message);
    return true;
  }
}

// pages served by sprint.html
export const isSprintPage = (p) => p === "/sprint" || p === "/sprint/" || p === "/sprint/leaderboard" || p === "/sprint/achievements" || /^\/sprint\/challenge\/[A-Za-z0-9]{6,12}\/?$/.test(p);
