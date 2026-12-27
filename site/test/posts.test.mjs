import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 8300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "test-password-123";
let dir, server, cookie;

const send = (path, { method = "GET", body, headers = {} } = {}) =>
  fetch(BASE + path, {
    method,
    headers: { Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

const saved = () => {
  try { return JSON.parse(readFileSync(join(dir, "posts.json"), "utf8")); } catch { return []; }
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "cyblime-"));
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: join(here, ".."),
    env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: PASSWORD, DATA_DIR: dir },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/api/posts")).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const res = await send("/admin/api/login", { method: "POST", body: { password: PASSWORD } });
  assert.equal(res.status, 200);
  cookie = res.headers.get("set-cookie").split(";")[0];
});

after(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("a normal post saves only the fields the server builds", async () => {
  const res = await send("/admin/api/posts", { method: "POST", body: { title: "Ride recap", body: "Good loop.", draft: false } });
  assert.equal(res.status, 200);
  const [post] = saved();
  assert.deepEqual(Object.keys(post).sort(), ["body", "date", "draft", "id", "photo", "photoAlt", "title", "updated", "youtube"]);
});

test("extra fields like isAdmin and role are refused and nothing is saved", async () => {
  const before = saved().length;
  for (const extra of [{ isAdmin: true }, { role: "admin" }, { updated: "1999-01-01" }, { admin: 1 }]) {
    const res = await send("/admin/api/posts", { method: "POST", body: { title: "x", body: "y", ...extra } });
    assert.equal(res.status, 400, JSON.stringify(extra));
  }
  assert.equal(saved().length, before);
  assert.ok(saved().every((p) => !("isAdmin" in p) && !("role" in p)));
});

test("prototype tricks are refused", async () => {
  for (const raw of ['{"title":"x","body":"y","__proto__":{"isAdmin":true}}', '{"title":"x","body":"y","constructor":{"prototype":{"isAdmin":true}}}']) {
    const res = await send("/admin/api/posts", { method: "POST", body: raw });
    assert.equal(res.status, 400);
  }
  assert.equal({}.isAdmin, undefined);
});

test("fields with the wrong kind of value are refused", async () => {
  for (const body of [{ title: { $ne: "" }, body: "y" }, { title: ["a"], body: "y" }, { title: "x", body: "y", draft: "false" }, { title: "x", body: 5 }]) {
    const res = await send("/admin/api/posts", { method: "POST", body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  const res = await send("/admin/api/posts", { method: "POST", body: "[1,2]" });
  assert.equal(res.status, 400);
});

test("a made-up post id can't be used to write a new record", async () => {
  for (const id of ["../../etc", "x".repeat(60), "not-a-real-post"]) {
    const res = await send("/admin/api/posts", { method: "POST", body: { id, title: "x", body: "y" } });
    assert.equal(res.status, 400, id);
  }
});

test("sign-in refuses anything but a password", async () => {
  const saveCookie = cookie;
  cookie = undefined;
  const res = await send("/admin/api/login", { method: "POST", body: { password: PASSWORD, isAdmin: true } });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get("set-cookie"), null);
  cookie = saveCookie;
});

test("without signing in, or from another site, nothing can be posted", async () => {
  const saveCookie = cookie;
  cookie = undefined;
  assert.equal((await send("/admin/api/posts", { method: "POST", body: { title: "x", body: "y" } })).status, 401);
  cookie = "cy_admin=9999999999999.abc.def";
  assert.equal((await send("/admin/api/posts", { method: "POST", body: { title: "x", body: "y" } })).status, 401);
  cookie = saveCookie;
  assert.equal((await send("/admin/api/posts", { method: "POST", body: { title: "x", body: "y" }, headers: { Origin: "https://evil.example" } })).status, 403);
});

test("the public feed shows only public fields", async () => {
  const { posts } = await (await fetch(BASE + "/api/posts")).json();
  assert.ok(posts.length >= 1);
  for (const p of posts) assert.deepEqual(Object.keys(p).sort(), ["body", "date", "id", "photo", "photoAlt", "title", "youtube"]);
});
