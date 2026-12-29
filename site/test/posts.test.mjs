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
  assert.deepEqual(Object.keys(post).sort(), ["author", "body", "created", "date", "draft", "editedBy", "id", "link", "linkDesc", "linkSite", "photo", "photoAlt", "rideAt", "rideWhere", "title", "updated", "youtube"]);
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
  for (const p of posts) assert.deepEqual(Object.keys(p).sort(), ["added", "body", "date", "id", "link", "linkDesc", "linkSite", "photo", "photoAlt", "rideAt", "rideWhere", "title", "youtube"]);
});

test("article previews refuse private and local addresses", async () => {
  for (const link of ["http://127.0.0.1/", "http://localhost/", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://192.168.1.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://2130706433/", "file:///etc/passwd", "ftp://example.com/", "http://user:pw@example.com/", "http://example.com:8080/"]) {
    const res = await send("/admin/api/preview", { method: "POST", body: { link } });
    assert.equal(res.status, 400, link);
  }
});

test("article previews refuse extra fields and need sign-in", async () => {
  assert.equal((await send("/admin/api/preview", { method: "POST", body: { link: "https://example.com/", isAdmin: true } })).status, 400);
  const saveCookie = cookie;
  cookie = undefined;
  assert.equal((await send("/admin/api/preview", { method: "POST", body: { link: "https://example.com/" } })).status, 401);
  cookie = saveCookie;
});

test("a shared article saves its link, and only web links are allowed", async () => {
  const ok = await send("/admin/api/posts", { method: "POST", body: { title: "Worth a read", body: "Good tips.", link: "https://example.com/story#top", linkSite: "Example", linkDesc: "A story." } });
  assert.equal(ok.status, 200);
  const { post } = await ok.json();
  assert.equal(post.link, "https://example.com/story");
  assert.equal(post.linkSite, "Example");
  for (const link of ["javascript:alert(1)", "data:text/html,hi", "//example.com"]) {
    const res = await send("/admin/api/posts", { method: "POST", body: { title: "x", body: "y", link } });
    assert.equal(res.status, 400, link);
  }
  const res = await send("/admin/api/posts", { method: "POST", body: { title: "x", link: "https://example.com/a", linkImage: "http://127.0.0.1/x.png" } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).post.photo, null);
});

test("a photo can't be posted without a description", async () => {
  const png = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
  const bad = await send("/admin/api/posts", { method: "POST", body: { title: "Photo", body: "x", photo: png } });
  assert.equal(bad.status, 400);
  const good = await send("/admin/api/posts", { method: "POST", body: { title: "Photo", body: "x", photo: png, photoAlt: "Riders at the boathouse" } });
  assert.equal(good.status, 200);
  assert.equal((await good.json()).post.photoAlt, "Riders at the boathouse");
});

test("a ride needs a real date and time", async () => {
  for (const rideAt of ["tomorrow", "2027-13-01T08:00", "2027-01-03 08:00", "2027-01-03T25:00"]) {
    const res = await send("/admin/api/posts", { method: "POST", body: { title: "Ride", rideAt } });
    assert.equal(res.status, 400, rideAt);
  }
  const ok = await send("/admin/api/posts", { method: "POST", body: { title: "Sunday loop", rideAt: "2027-01-03T08:00", rideWhere: "Grand Army Plaza" } });
  assert.equal(ok.status, 200);
  const { post } = await ok.json();
  assert.equal(post.rideAt, "2027-01-03T08:00");
  assert.equal(post.rideWhere, "Grand Army Plaza");
});

test("pages are rendered on the server with escaped content", async () => {
  const res = await send("/admin/api/posts", { method: "POST", body: { title: `<script>alert(1)</script> "quoted"`, body: "Hello <b>there</b>\n\nhttps://example.com/route" } });
  assert.equal(res.status, 200);
  const { post } = await res.json();
  const home = await (await fetch(BASE + "/")).text();
  assert.ok(home.includes("&lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot;"));
  assert.ok(!home.includes("<script>alert(1)"));
  assert.ok(!home.includes("<!--"), "no template markers left");
  assert.match(home, /class="next-ride"/);
  const story = await fetch(`${BASE}/stories/${post.id}`);
  assert.equal(story.status, 200);
  const html = await story.text();
  assert.ok(html.includes(`<link rel="canonical" href="${BASE}/stories/${post.id}">`));
  assert.ok(html.includes("Hello &lt;b&gt;there&lt;/b&gt;"));
  assert.ok(html.includes('<a href="https://example.com/route" rel="noopener">example.com/route</a>'));
  assert.ok(!html.includes("<!--"));
});

test("old story links redirect, missing stories are real 404s, sitemap lists stories", async () => {
  const old = await fetch(`${BASE}/story.html?id=abc`, { redirect: "manual" });
  assert.equal(old.status, 301);
  assert.equal(old.headers.get("location"), "/stories/abc");
  assert.equal((await fetch(`${BASE}/stories/does-not-exist`)).status, 404);
  const map = await (await fetch(`${BASE}/sitemap.xml`)).text();
  assert.match(map, /<urlset/);
  assert.match(map, /\/stories\//);
  assert.match(await (await fetch(`${BASE}/robots.txt`)).text(), /Sitemap: /);
});

test("the same post sent twice in a row is saved once", async () => {
  const body = { title: "Twin check", body: "same" };
  const a = await (await send("/admin/api/posts", { method: "POST", body })).json();
  const b = await (await send("/admin/api/posts", { method: "POST", body })).json();
  assert.equal(a.post.id, b.post.id);
  assert.equal(saved().filter((p) => p.title === "Twin check").length, 1);
});

test("rider of the week posts get their own label", async () => {
  const res = await send("/admin/api/posts", { method: "POST", body: { title: "Rider of the week: Sam", body: "Sam rode 120 miles." } });
  assert.equal(res.status, 200);
  const home = await (await fetch(BASE + "/")).text();
  assert.match(home, /cover-rotw" aria-hidden="true"><span>Rider of the week<\/span>/);
});

test("people get their own logins; editors can post but not manage people; removal signs them out", async () => {
  const add = await send("/admin/api/people", { method: "POST", body: { name: "Ken", username: "Ken", role: "editor" } });
  assert.equal(add.status, 200);
  const { person, password } = await add.json();
  assert.equal(person.username, "ken");
  assert.ok(password.length >= 10);
  const login = await send("/admin/api/login", { method: "POST", body: { username: "KEN", password }, headers: { Cookie: "" } });
  assert.equal(login.status, 200);
  const kenCookie = login.headers.get("set-cookie").split(";")[0];
  const as = (path, opts = {}) => send(path, { ...opts, headers: { Cookie: kenCookie } });
  const session = await (await as("/admin/api/session")).json();
  assert.equal(session.user.role, "editor");
  assert.equal(session.user.mustChange, true);
  // a temporary password opens nothing but the change-password step
  assert.equal((await as("/admin/api/posts")).status, 403);
  const changed = await as("/admin/api/password", { method: "POST", body: { current: password, next: "ken-own-password-1" } });
  assert.equal(changed.status, 200);
  const kenCookie2 = changed.headers.get("set-cookie").split(";")[0];
  const as2 = (path, opts = {}) => send(path, { ...opts, headers: { Cookie: kenCookie2 } });
  assert.equal((await as("/admin/api/posts")).status, 401); // the old session ended with the change
  assert.equal((await as2("/admin/api/people")).status, 403);
  const post = await as2("/admin/api/posts", { method: "POST", body: { title: "From Ken", body: "hi", draft: true } });
  assert.equal((await post.json()).post.author, "Ken");
  const wrong = await send("/admin/api/login", { method: "POST", body: { username: "ken", password: "nope-nope-nope" }, headers: { Cookie: "" } });
  assert.equal(wrong.status, 401);
  assert.equal((await send(`/admin/api/people/${person.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await as2("/admin/api/posts")).status, 401);
});

test("a faked X-Forwarded-For can't dodge the login limit", async () => {
  let last;
  for (let i = 0; i < 12; i++) {
    last = await send("/admin/api/login", { method: "POST", body: { username: "nobody", password: "wrong-password-x" }, headers: { Cookie: "", "X-Forwarded-For": `10.0.0.${i}, 203.0.113.9` } });
  }
  assert.equal(last.status, 429);
});

test("photos are refused when embedded on another site (hotlink protection)", async () => {
  const png = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(40)]).toString("base64");
  const res = await send("/admin/api/posts", { method: "POST", body: { title: "Has a photo", body: "x", photo: png, photoAlt: "a test photo" } });
  const { post } = await res.json();
  const name = String(post?.photo || "").split("/").pop();
  assert.ok(name, "photo stored");
  const url = `/media/${name}`;
  assert.equal((await fetch(BASE + url)).status, 200); // direct / no referer
  assert.equal((await fetch(BASE + url, { headers: { Referer: BASE + "/" } })).status, 200); // our own page
  assert.equal((await fetch(BASE + url, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 200);
  assert.equal((await fetch(BASE + url, { headers: { Referer: "https://evil.example/x" } })).status, 403);
  assert.equal((await fetch(BASE + url, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
});
