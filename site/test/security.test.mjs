// Admin security: two-step sign-in, recovery codes, lockout that can't shut out real admins,
// forged cookies, setup enforcement and settings that can't lock everyone out.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createHmac } from "node:crypto";
import { totpAt } from "../accounts.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 9100 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "club-password-for-tests";
let dir, server, ipN = 1;

// every call comes from its own pretend address unless one is given (Railway adds the real one last)
const call = async (path, { method = "GET", body, cookie = "", ip } = {}) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { Origin: BASE, Cookie: cookie, "X-Forwarded-For": `1.2.3.4, ${ip || `198.51.100.${ipN++ % 250}`}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  const jar = cookies.map((c) => c.split(";")[0]).join("; ");
  let data = {};
  try { data = await r.json(); } catch {}
  return { status: r.status, data, jar, raw: cookies };
};
const code = (secret, offset = 0) => totpAt(secret, Math.floor(Date.now() / 30000) + offset);

let owner;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "cyblime-sec-"));
  server = spawn(process.execPath, ["server.mjs"], { cwd: join(here, ".."), env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: PASSWORD, DATA_DIR: dir, PUBLIC_URL: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + "/healthz")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  owner = (await call("/admin/api/login", { method: "POST", body: { password: PASSWORD } })).jar;
});
after(() => { server.kill(); rmSync(dir, { recursive: true, force: true }); });

async function newPerson(username, role = "editor") {
  const add = await call("/admin/api/people", { method: "POST", body: { name: username, username, role }, cookie: owner });
  assert.equal(add.status, 200);
  const temp = add.data.password;
  let s = await call("/admin/api/login", { method: "POST", body: { username, password: temp } });
  const own = `${username}-own-password!`;
  s = await call("/admin/api/password", { method: "POST", body: { current: temp, next: own }, cookie: s.jar });
  assert.equal(s.status, 200);
  return { id: add.data.person.id, username, password: own, jar: s.jar };
}

async function withTwoStep(p) {
  const start = await call("/admin/api/2fa/start", { method: "POST", cookie: p.jar });
  assert.equal(start.status, 200);
  assert.match(start.data.uri, /^otpauth:\/\/totp\/CyBlime/);
  const fin = await call("/admin/api/2fa/finish", { method: "POST", body: { code: code(start.data.secret) }, cookie: p.jar });
  assert.equal(fin.status, 200);
  assert.equal(fin.data.codes.length, 10);
  return { ...p, secret: start.data.secret, codes: fin.data.codes, jar: fin.jar };
}

test("two-step sign-in: password alone isn't enough, codes work once, recovery codes work once", async () => {
  const p = await withTwoStep(await newPerson("ana"));
  const step1 = await call("/admin/api/login", { method: "POST", body: { username: "ana", password: p.password } });
  assert.equal(step1.status, 200);
  assert.equal(step1.data.twoStep, true);
  assert.equal(step1.jar, ""); // no session yet
  assert.equal((await call("/admin/api/login/code", { method: "POST", body: { ticket: step1.data.ticket, code: "000000" } })).status, 401);
  // the code used during setup can't be replayed
  const replay = await call("/admin/api/login/code", { method: "POST", body: { ticket: step1.data.ticket, code: code(p.secret) } });
  assert.equal(replay.status, 401);
  const rec = await call("/admin/api/login/code", { method: "POST", body: { ticket: step1.data.ticket, code: p.codes[0].toUpperCase() } });
  assert.equal(rec.status, 200);
  assert.equal(rec.data.usedRecovery, true);
  assert.equal(rec.data.recoveryLeft, 9);
  assert.match(rec.jar, /cy_admin=/);
  const again = await call("/admin/api/login", { method: "POST", body: { username: "ana", password: p.password } });
  assert.equal((await call("/admin/api/login/code", { method: "POST", body: { ticket: again.data.ticket, code: p.codes[0] } })).status, 401);
});

test("a sign-in ticket allows five code tries, then the password is needed again", async () => {
  const p = await withTwoStep(await newPerson("ben"));
  const s = await call("/admin/api/login", { method: "POST", body: { username: "ben", password: p.password } });
  for (let i = 0; i < 5; i++) assert.equal((await call("/admin/api/login/code", { method: "POST", body: { ticket: s.data.ticket, code: "123456" } })).status, 401);
  const last = await call("/admin/api/login/code", { method: "POST", body: { ticket: s.data.ticket, code: code(p.secret, 1) } });
  assert.equal(last.status, 401);
  assert.equal(last.data.restart, true);
});

test("hammering a login from many addresses doesn't lock out its owner's own device", async () => {
  const p = await newPerson("cara");
  // cara has signed in on her device before, so she holds its device cookie
  const mine = await call("/admin/api/login", { method: "POST", body: { username: "cara", password: p.password }, ip: "203.0.113.50" });
  const device = mine.raw.find((c) => c.startsWith("cy_device=")).split(";")[0];
  for (let i = 0; i < 12; i++) await call("/admin/api/login", { method: "POST", body: { username: "cara", password: "attacker-guess" } });
  const stranger = await call("/admin/api/login", { method: "POST", body: { username: "cara", password: p.password } });
  assert.equal(stranger.status, 429); // a new device has to wait
  const her = await call("/admin/api/login", { method: "POST", body: { username: "cara", password: p.password }, cookie: device, ip: "203.0.113.50" });
  assert.equal(her.status, 200);
});

test("cookies signed with the old password-based key are refused", async () => {
  const key = createHash("sha256").update(`cyblime-admin:${PASSWORD}`).digest();
  const v = `${Date.now() + 864e5}.owner.0.abc`;
  const forged = `cy_admin=${v}.${createHmac("sha256", key).update(v).digest("base64url")}`;
  assert.equal((await call("/admin/api/session", { cookie: forged })).status, 401);
  const v2 = `${Date.now() + 864e5}.owner.0.x`;
  assert.equal((await call("/admin/api/session", { cookie: `cy_admin=${v2}.${createHmac("sha256", key).update(`session:${v2}`).digest("base64url")}` })).status, 401);
});

test("required two-step: people without it can do nothing else until they turn it on", async () => {
  const p = await newPerson("dev");
  assert.equal((await call("/admin/api/settings", { method: "POST", body: { require2fa: true }, cookie: owner })).status, 200);
  const blocked = await call("/admin/api/posts", { cookie: p.jar });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.setup, true);
  const done = await withTwoStep(p);
  assert.equal((await call("/admin/api/posts", { cookie: done.jar })).status, 200);
  assert.equal((await call("/admin/api/2fa/off", { method: "POST", body: { password: done.password, code: code(done.secret, 1) }, cookie: done.jar })).status, 400);
  await call("/admin/api/settings", { method: "POST", body: { require2fa: false }, cookie: owner });
});

test("the club password can't be turned off until an owner has two-step, and then it stops working", async () => {
  const refuse = await call("/admin/api/settings", { method: "POST", body: { clubLogin: false }, cookie: owner });
  assert.equal(refuse.status, 400);
  const boss = await withTwoStep(await newPerson("boss", "owner"));
  assert.equal((await call("/admin/api/settings", { method: "POST", body: { clubLogin: false }, cookie: boss.jar })).status, 200);
  assert.equal((await call("/admin/api/session", { cookie: owner })).status, 401); // club sessions end
  const club = await call("/admin/api/login", { method: "POST", body: { password: PASSWORD } });
  assert.equal(club.status, 401);
  // the last owner with two-step can't be removed or reset into a lock-out
  assert.equal((await call(`/admin/api/people/${boss.id}/reset`, { method: "POST", cookie: boss.jar })).status, 400);
  assert.equal((await call("/admin/api/settings", { method: "POST", body: { clubLogin: true }, cookie: boss.jar })).status, 200);
  owner = (await call("/admin/api/login", { method: "POST", body: { password: PASSWORD } })).jar;
});

test("editors can't manage people or settings; responses never carry password hashes or secrets", async () => {
  const p = await newPerson("eve");
  assert.equal((await call("/admin/api/people", { cookie: p.jar })).status, 403);
  assert.equal((await call("/admin/api/settings", { method: "POST", body: { clubLogin: false }, cookie: p.jar })).status, 403);
  assert.equal((await call("/admin/api/people", { method: "POST", body: { name: "x", username: "xyz", role: "owner" }, cookie: p.jar })).status, 403);
  const list = await call("/admin/api/people", { cookie: owner });
  const text = JSON.stringify(list.data);
  for (const bad of ["hash", "totp", "recovery\"", "secret", "own-password"]) assert.ok(!text.includes(bad), bad);
  const s = JSON.stringify((await call("/admin/api/session", { cookie: p.jar })).data);
  assert.ok(!/hash|totp"|secret/.test(s));
});

test("account and key files are readable only by the server", () => {
  for (const f of ["admins.json", "session.key"]) assert.equal(statSync(join(dir, f)).mode & 0o077, 0, f);
  const db = JSON.parse(readFileSync(join(dir, "admins.json"), "utf8"));
  assert.equal(db.schema, 2);
  assert.ok(db.users.every((u) => /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(u.hash)));
});

test("security headers on every page", async () => {
  const r = await fetch(BASE + "/admin/");
  for (const h of ["content-security-policy", "strict-transport-security", "x-content-type-options", "referrer-policy"]) assert.ok(r.headers.get(h), h);
  assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
});

test("a password that is only spaces is refused", async () => {
  const add = await call("/admin/api/people", { method: "POST", body: { name: "Wes", username: "wes", role: "editor" }, cookie: owner });
  const temp = add.data.password;
  const s = await call("/admin/api/login", { method: "POST", body: { username: "wes", password: temp } });
  const spaces = await call("/admin/api/password", { method: "POST", body: { current: temp, next: "            " }, cookie: s.jar });
  assert.equal(spaces.status, 400);
  assert.match(spaces.data.error, /real characters/);
  const real = await call("/admin/api/password", { method: "POST", body: { current: temp, next: "wes-real-pass-1" }, cookie: s.jar });
  assert.equal(real.status, 200);
});
