// Cyblime Sprint progress kept on this device: records, jerseys, achievements, rider look.
import { JERSEYS } from "./rider.js";

const KEY = "cy_sprint_v1";

export function createStore() {
  let mem = {};
  let ok = true;
  try {
    const raw = localStorage.getItem(KEY);
    mem = raw ? JSON.parse(raw) : {};
    if (!mem || typeof mem !== "object" || Array.isArray(mem)) mem = {};
  } catch { ok = false; mem = {}; }
  const write = () => { if (!ok) return; try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { ok = false; } };
  return {
    get: (k, d) => (k in mem ? mem[k] : d),
    set: (k, v) => { mem[k] = v; write(); },
    saved: () => ok,
    playerId() {
      let id = mem.pid;
      if (typeof id !== "string" || !/^[a-z0-9]{16}$/.test(id)) {
        const a = new Uint8Array(8); crypto.getRandomValues(a);
        id = Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
        mem.pid = id; write();
      }
      return id;
    },
  };
}

export const ACHIEVEMENTS = [
  { id: "first", name: "First Ride", text: "Finish your first race", test: (s) => s.races >= 1, goal: (s) => [s.races, 1] },
  { id: "win1", name: "First Victory", text: "Win a race", test: (s) => s.wins >= 1, goal: (s) => [s.wins, 1] },
  { id: "podium", name: "Podium Finish", text: "Finish in the top three", test: (s) => s.podiums >= 1, goal: (s) => [s.podiums, 1] },
  { id: "pb", name: "Personal Best", text: "Beat your own record", test: (s) => s.pbs >= 1, goal: (s) => [s.pbs, 1] },
  { id: "regular", name: "Brooklyn Regular", text: "Finish 10 races", test: (s) => s.races >= 10, goal: (s) => [s.races, 10] },
  { id: "century", name: "Century Club", text: "Finish 100 races", test: (s) => s.races >= 100, goal: (s) => [s.races, 100] },
  { id: "sprint", name: "Sprint Specialist", text: "Hit 10 strokes in one second", test: (s) => s.peak >= 10, goal: (s) => [s.peak, 10] },
  { id: "streak", name: "Unstoppable", text: "Win 5 races in a row", test: (s) => s.bestStreak >= 5, goal: (s) => [s.bestStreak, 5] },
  { id: "explorer", name: "Route Explorer", text: "Finish every route", test: (s) => ["prospect", "bridge", "waterfront", "coney", "night", "endurance"].every((r) => s.routes[r]), goal: (s) => [["prospect", "bridge", "waterfront", "coney", "night", "endurance"].filter((r) => s.routes[r]).length, 6] },
  { id: "owl", name: "Night Owl", text: "Finish the Night Ride", test: (s) => !!s.routes.night, goal: (s) => [s.routes.night ? 1 : 0, 1] },
  { id: "rival", name: "Friendly Rivalry", text: "Race a friend's challenge", test: (s) => s.challenges >= 1, goal: (s) => [s.challenges, 1] },
  { id: "champ", name: "Club Champion", text: "Top a weekly challenge", test: (s) => s.weeklyWins >= 1, goal: (s) => [s.weeklyWins, 1] },
];

export function stats(store) {
  const s = store.get("stats", null);
  const base = { races: 0, wins: 0, podiums: 0, pbs: 0, clicks: 0, miles: 0, peak: 0, avgSum: 0, streak: 0, bestStreak: 0, challenges: 0, weeklyWins: 0, routes: {}, routeWins: {}, unlockedAt: {}, last: null };
  return s && typeof s === "object" ? { ...base, ...s, routes: { ...(s.routes || {}) }, routeWins: { ...(s.routeWins || {}) }, unlockedAt: { ...(s.unlockedAt || {}) } } : base;
}

export function jerseyUnlocked(id, s) {
  switch (id) {
    case "original": return true;
    case "black": return s.races >= 5;
    case "green": return (s.routeWins.prospect || 0) >= 3;
    case "sunset": return s.races >= 10;
    case "water": return !!s.routes.waterfront;
    case "night": return !!s.routes.night;
    case "red": return s.peak >= 10;
    case "gold": return s.wins >= 25;
    case "weekly": return s.weeklyWins >= 1;
    case "elite": return ["prospect", "bridge", "waterfront", "coney", "night", "endurance"].every((r) => (s.routeWins[r] || 0) >= 1);
    default: return false;
  }
}
export function jerseyProgress(id, s) {
  const map = { black: [s.races, 5], green: [s.routeWins.prospect || 0, 3], sunset: [s.races, 10], red: [s.peak, 10], gold: [s.wins, 25], weekly: [s.weeklyWins, 1], water: [s.routes.waterfront ? 1 : 0, 1], night: [s.routes.night ? 1 : 0, 1], elite: [["prospect", "bridge", "waterfront", "coney", "night", "endurance"].filter((r) => s.routeWins[r]).length, 6] };
  return map[id] || [1, 1];
}

// Record one finished race; returns what changed (new unlocks, achievements)
export function recordRace(store, r) {
  const s = stats(store);
  const beforeJ = new Set(JERSEYS.filter((j) => jerseyUnlocked(j.id, s)).map((j) => j.id));
  const beforeA = new Set(ACHIEVEMENTS.filter((a) => a.test(s)).map((a) => a.id));
  s.races++;
  s.clicks += r.clicks;
  s.miles += r.miles;
  s.peak = Math.max(s.peak, r.peak);
  s.avgSum += r.avg;
  s.routes[r.route] = (s.routes[r.route] || 0) + 1;
  if (r.place === 1 && r.field > 1) { s.wins++; s.streak++; s.routeWins[r.route] = (s.routeWins[r.route] || 0) + 1; } else if (r.field > 1) s.streak = 0;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  if (r.place && r.place <= 3 && r.field > 1) s.podiums++;
  if (r.pb) s.pbs++;
  if (r.challenge) s.challenges++;
  s.last = { time: r.time, route: r.route, place: r.place, at: Date.now() };
  const newJ = JERSEYS.filter((j) => jerseyUnlocked(j.id, s) && !beforeJ.has(j.id));
  const newA = ACHIEVEMENTS.filter((a) => a.test(s) && !beforeA.has(a.id));
  for (const a of newA) s.unlockedAt[a.id] = Date.now();
  store.set("stats", s);
  return { stats: s, jerseys: newJ, achievements: newA };
}
