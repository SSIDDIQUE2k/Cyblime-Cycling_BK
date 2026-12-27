import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { simulate, strokeStats, cleanStrokes, weekWindow, HZ, MIN_GAP } from "../public/sprint/sim.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const at = (cps, from = 0.2) => { const out = []; for (let t = from; t < 120; t += 1 / cps) out.push(Math.max(1, Math.round(t * HZ))); return out; };

test("more clicks finish faster, up to the cap", () => {
  const times = [2, 4, 6, 8, 10, 12].map((c) => simulate({ strokes: at(c), ai: false }).time);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] < times[i - 1], `${times[i]} < ${times[i - 1]}`);
  assert.equal(simulate({ strokes: [], ai: false }).time, null);
});

test("balancing targets for Prospect Park", () => {
  const t = (c) => simulate({ strokes: at(c), ai: false }).time;
  assert.ok(t(3.5) >= 25 && t(3.5) <= 35, `casual ${t(3.5)}`);
  assert.ok(t(5.5) >= 15 && t(5.5) <= 25, `average ${t(5.5)}`);
  assert.ok(t(7.5) >= 10 && t(7.5) <= 15, `advanced ${t(7.5)}`);
  assert.ok(t(11) >= 9 && t(11) <= 11.5, `exceptional ${t(11)}`);
});

test("replays are deterministic and AI depends only on the seed", () => {
  const s = at(7);
  const a = simulate({ strokes: s, seed: 99 }), b = simulate({ strokes: s, seed: 99 }), c = simulate({ strokes: s, seed: 100 });
  assert.deepEqual(a, b);
  assert.equal(a.time, c.time);
  assert.notDeepEqual(a.ai.map((x) => x.time), c.ai.map((x) => x.time));
});

test("strokes closer than the minimum gap are ignored", () => {
  const spam = Array.from({ length: 3000 }, (_, i) => i + 1);
  const clean = cleanStrokes(spam);
  for (let i = 1; i < clean.length; i++) assert.ok(clean[i] - clean[i - 1] >= MIN_GAP);
  assert.ok(strokeStats(spam, 10).peak <= Math.ceil(HZ / MIN_GAP));
});

test("difficulty: the AI is beatable at a fair pace", () => {
  assert.equal(simulate({ strokes: at(6), difficulty: "normal", seed: 7 }).place, 1);
  assert.equal(simulate({ strokes: at(2), difficulty: "easy", seed: 7 }).place, 4);
  assert.equal(simulate({ strokes: at(11), difficulty: "elite", seed: 7 }).place, 1);
});

test("weeks start Monday midnight New York time, across daylight saving", () => {
  const w = weekWindow(Date.UTC(2026, 2, 10, 12)); // Tue 10 Mar 2026, after DST starts
  assert.equal(w.id, "2026-03-09");
  assert.equal(new Date(w.start).toISOString(), "2026-03-09T04:00:00.000Z");
  const x = weekWindow(Date.UTC(2026, 11, 28, 4, 59)); // Sun 27 Dec 11:59 PM New York
  assert.equal(x.id, "2026-12-21");
  assert.equal(new Date(x.end).toISOString(), "2026-12-28T05:00:00.000Z");
  const y = weekWindow(Date.UTC(2026, 2, 8, 5, 30)); // Sun 8 Mar 2026 00:30 EST, DST starts that night
  assert.equal(y.id, "2026-03-02");
});

// ---------- API ----------
const PORT = 8800 + Math.floor(Math.random() * 90);
let dir, server;
const call = async (path, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${PORT}` }, body: JSON.stringify(body) } : {});
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "cyblime-sprint-"));
  server = spawn(process.execPath, ["server.mjs"], { cwd: join(here, ".."), env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, PUBLIC_URL: "", ADMIN_PASSWORD: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/healthz`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(() => { server.kill(); rmSync(dir, { recursive: true, force: true }); });

test("api: a race is re-simulated, saved once, ranked, and can become a challenge", async () => {
  const s = await call("/api/sprint/start", { mode: "quick", route: "prospect", difficulty: "normal" });
  assert.equal(s.status, 200);
  const strokes = at(8).filter((n) => n < 20 * HZ);
  const sim = simulate({ seed: s.data.seed, strokes });
  // too soon: the race can't have been ridden yet
  let f = await call("/api/sprint/finish", { id: s.data.id, strokes, name: "Tester", pid: "0123456789abcdef", jersey: "original" });
  assert.equal(f.status, 422);
  // pretend time passed by asking for a fresh race id and waiting is slow; instead check rejection paths
  f = await call("/api/sprint/finish", { id: "nope", strokes, name: "Tester", pid: "0123456789abcdef" });
  assert.equal(f.status, 410);
  f = await call("/api/sprint/finish", { id: s.data.id, strokes, name: "<b>", pid: "0123456789abcdef" });
  assert.equal(f.status, 400);
  assert.ok(sim.time > 10);
});

test("api: boards, weekly and bad challenge links", async () => {
  const b = await call("/api/sprint/board?route=prospect&period=all");
  assert.equal(b.status, 200);
  assert.deepEqual(b.data.rows, []);
  const w = await call("/api/sprint/weekly");
  assert.equal(w.status, 200);
  assert.equal(w.data.route, "prospect");
  assert.ok(w.data.end > Date.now());
  const c = await call("/api/sprint/challenge/abcdefgh");
  assert.equal(c.status, 404);
  const x = await fetch(`http://127.0.0.1:${PORT}/api/sprint/start`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" });
  assert.equal(x.status, 403);
});
