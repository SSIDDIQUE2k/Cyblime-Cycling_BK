import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 8900 + Math.floor(Math.random() * 90);
let dir, server;

const get = (path, host, method = "GET") => new Promise((resolve, reject) => {
  const req = request({ host: "127.0.0.1", port: PORT, path, method, headers: { Host: host } }, (res) => {
    res.resume();
    res.on("end", () => resolve({ status: res.statusCode, location: res.headers.location }));
  });
  req.on("error", reject);
  req.end();
});

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "cyblime-host-"));
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: join(here, ".."),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, PUBLIC_URL: "https://www.example.org", ADMIN_PASSWORD: "" },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await get("/healthz", "localhost")).status === 200) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
});

after(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("other hostnames redirect to the main address, keeping the path", async () => {
  assert.deepEqual(await get("/stories/abc?x=1", "web-production-abb25.up.railway.app"), { status: 301, location: "https://www.example.org/stories/abc?x=1" });
  assert.deepEqual(await get("/", "example.org"), { status: 301, location: "https://www.example.org/" });
});

test("the main address, local requests and health checks are served directly", async () => {
  assert.equal((await get("/", "www.example.org")).status, 200);
  assert.equal((await get("/", "localhost:8000")).status, 200);
  assert.equal((await get("/healthz", "healthcheck.railway.app")).status, 200);
  assert.equal((await get("/admin/api/login", "web-production-abb25.up.railway.app", "POST")).status !== 301, true);
});
