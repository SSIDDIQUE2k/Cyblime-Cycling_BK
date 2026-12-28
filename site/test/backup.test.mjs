// Owner-only backup download: who can get it, what's inside, and that no secrets leak into it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { makeZip } from "../backup.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 9500 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "club-password-for-tests";
let dir, server, ipN = 1;

const call = async (path, { method = "GET", body, cookie = "" } = {}) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { Origin: BASE, Cookie: cookie, "X-Real-IP": `198.51.100.${ipN++ % 250}`, "X-Forwarded-For": `198.51.100.${ipN % 250}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const jar = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
  const buf = Buffer.from(await r.arrayBuffer());
  let data = {};
  try { data = JSON.parse(buf.toString("utf8")); } catch {}
  return { status: r.status, data, jar, buf, headers: r.headers };
};

// read a stored zip back through its central directory, checking every CRC
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "zip has an end record");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 24), nlen = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const lnlen = buf.readUInt16LE(off + 26), lxlen = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + size);
    assert.equal(crc32(data) >>> 0, crc, `CRC of ${name}`);
    out[name] = data;
    p += 46 + nlen;
  }
  return out;
}

let owner;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "cyblime-bak-"));
  server = spawn(process.execPath, ["server.mjs"], { cwd: join(here, ".."), env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: PASSWORD, DATA_DIR: dir, PUBLIC_URL: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + "/healthz")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  owner = (await call("/admin/api/login", { method: "POST", body: { password: PASSWORD } })).jar;
});
after(() => { server.kill(); rmSync(dir, { recursive: true, force: true }); });

test("makeZip writes a valid archive", () => {
  const files = unzip(makeZip([{ name: "a.txt", data: "hello" }, { name: "media/b.jpg", data: Buffer.from([1, 2, 3]) }]));
  assert.equal(files["a.txt"].toString(), "hello");
  assert.deepEqual([...files["media/b.jpg"]], [1, 2, 3]);
});

test("signed-out visitors and editors can't download a backup", async () => {
  assert.equal((await call("/admin/api/backup")).status, 401);
  const add = await call("/admin/api/people", { method: "POST", body: { name: "Ed", username: "eddie", role: "editor" }, cookie: owner });
  assert.equal(add.status, 200);
  let s = await call("/admin/api/login", { method: "POST", body: { username: "eddie", password: add.data.password } });
  s = await call("/admin/api/password", { method: "POST", body: { current: add.data.password, next: "eddie-own-password-123" }, cookie: s.jar });
  assert.equal(s.status, 200);
  const r = await call("/admin/api/backup", { cookie: s.jar });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("content-type").includes("zip"), false);
});

test("an owner gets stories, photos and Sprint results, and no secrets", async () => {
  const post = await call("/admin/api/posts", { method: "POST", body: { title: "Backup test ride", body: "Out to Coney Island." }, cookie: owner });
  assert.equal(post.status, 200);
  mkdirSync(join(dir, "media"), { recursive: true });
  writeFileSync(join(dir, "media", "photo-0123456789ab.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  writeFileSync(join(dir, "media", "stray.txt"), "not a photo");
  writeFileSync(join(dir, "sprint.json"), JSON.stringify({ results: [] }));

  const r = await call("/admin/api/backup", { cookie: owner });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/zip");
  assert.match(r.headers.get("content-disposition"), /^attachment; filename="cyblime-backup-\d{4}-\d{2}-\d{2}\.zip"$/);
  assert.equal(r.headers.get("cache-control"), "no-store");

  const files = unzip(r.buf);
  assert.deepEqual(Object.keys(files).sort(), ["README.txt", "media/photo-0123456789ab.jpg", "people.json", "posts.json", "sprint.json"]);
  assert.ok(JSON.parse(files["posts.json"]).some((p) => p.title === "Backup test ride"));
  assert.deepEqual([...files["media/photo-0123456789ab.jpg"]], [0xff, 0xd8, 0xff, 0xd9]);
  const ppl = JSON.parse(files["people.json"]);
  assert.ok(ppl.some((p) => p.username === "eddie"));
  for (const p of ppl) assert.deepEqual(Object.keys(p).sort(), ["created", "name", "role", "username"]);

  // nothing from the account file or the sign-in key ends up in the zip
  const all = r.buf.toString("latin1");
  const accounts = JSON.parse(readFileSync(join(dir, "admins.json"), "utf8"));
  for (const u of accounts.users) {
    assert.equal(all.includes(u.hash), false, "password hash leaked");
    if (u.totp) assert.equal(all.includes(u.totp), false, "two-step secret leaked");
  }
  assert.equal(all.includes(PASSWORD), false, "club password leaked");
  const key = readFileSync(join(dir, "session.key"));
  assert.equal(r.buf.includes(key), false, "sign-in key leaked");
  assert.equal(all.includes(key.toString("hex")), false, "sign-in key leaked");
  assert.equal(/"hash"|"totp"|"recovery"/.test(all), false);
});

