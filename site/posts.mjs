
import { readFile, writeFile, mkdir, rename, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { preview, fetchImage, cleanUrl, LinkError } from "./links.mjs";
import { OWNER, findById, checkLogin, people, addPerson, resetPerson, removePerson, changeOwnPassword, AccountError } from "./accounts.mjs";

const DATA = process.env.DATA_DIR || (existsSync("/data") ? "/data" : join(process.cwd(), "data"));
const POSTS_FILE = join(DATA, "posts.json");
const MEDIA = join(DATA, "media");
const PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_DAYS = 7;
const MAX_BODY = 8 * 1024 * 1024;

export const adminEnabled = () => PASSWORD.length >= 8;

let cache = null;

async function load() {
  if (cache) return cache;
  try { cache = JSON.parse(await readFile(POSTS_FILE, "utf8")); }
  catch { cache = []; }
  if (!Array.isArray(cache)) cache = [];
  return cache;
}

async function save(list) {
  await mkdir(DATA, { recursive: true });
  const tmp = `${POSTS_FILE}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(list, null, 2));
  await rename(tmp, POSTS_FILE); // never leaves a half-written file
  cache = list;
}

const publicPost = (p) => ({ id: p.id, title: p.title, date: p.date, body: p.body, photo: p.photo || null, photoAlt: p.photoAlt || "", youtube: p.youtube || null, link: p.link || null, linkSite: p.linkSite || "", linkDesc: p.linkDesc || "", rideAt: p.rideAt || null, rideWhere: p.rideWhere || "" });

export async function publishedPosts() {
  const list = await load();
  return list.filter((p) => !p.draft).sort((a, b) => (b.date || "").localeCompare(a.date || "")).map(publicPost);
}

export function youtubeId(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u;
  try { u = new URL(s); } catch { return undefined; }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  let id = null;
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/) || [])[1] || null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined;
}

function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

async function savePhoto(dataUrl) {
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw new UserError("The photo must be a JPG, PNG or WebP.");
  return storeImage(Buffer.from(m[1], "base64"));
}

async function storeImage(buf) {
  if (buf.length > 6 * 1024 * 1024) throw new UserError("The photo is over 6 MB. Pick a smaller one.");
  const ext = imageType(buf);
  if (!ext) throw new UserError("That file isn't a JPG, PNG or WebP photo.");
  await mkdir(MEDIA, { recursive: true });
  const name = `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.${ext}`;
  await writeFile(join(MEDIA, name), buf);
  return `/media/${name}`;
}

async function removePhoto(path) {
  const name = String(path || "").replace(/^\/media\//, "");
  if (/^[a-z0-9]+-[a-f0-9]{12}\.(jpg|png|webp)$/.test(name)) await unlink(join(MEDIA, name)).catch(() => {});
}

class UserError extends Error {}

const key = () => createHash("sha256").update(`cyblime-admin:${PASSWORD}`).digest();
const sign = (v) => createHmac("sha256", key()).update(v).digest("base64url");

function sessionCookie(secure, user) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const v = `${exp}.${user.id}.${user.v || 0}.${randomBytes(9).toString("base64url")}`;
  return `cy_admin=${v}.${sign(v)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

// returns the signed-in person, or null
async function currentUser(req) {
  if (!adminEnabled()) return null;
  const raw = (req.headers.cookie || "").split(";").map((c) => c.trim()).find((c) => c.startsWith("cy_admin="));
  if (!raw) return null;
  const parts = raw.slice(9).split(".");
  if (parts.length !== 5) return null;
  const v = parts.slice(0, 4).join(".");
  const a = Buffer.from(parts[4]), b = Buffer.from(sign(v));
  if (!(a.length === b.length && timingSafeEqual(a, b) && Number(parts[0]) > Date.now())) return null;
  const user = await findById(parts[1]);
  if (!user) return null; // removed people are signed out at once
  if (user.id !== "owner" && String(user.v || 0) !== parts[2]) return null; // password was reset
  return user;
}

function samePassword(given) {
  const a = createHash("sha256").update(String(given || "")).digest();
  const b = createHash("sha256").update(PASSWORD).digest();
  return timingSafeEqual(a, b);
}

const attempts = new Map();
function clientIp(req) {
  // Railway's proxy adds the real address at the end of X-Forwarded-For; earlier entries can be faked by the sender
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : String(req.socket.remoteAddress || "");
}
function blocked(ip) {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.first > 15 * 60 * 1000) return false;
  return a.count >= 10;
}
function failed(ip) {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.first > 15 * 60 * 1000) attempts.set(ip, { first: Date.now(), count: 1 });
  else a.count++;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] === "same-origin";
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new UserError("That's too big to upload. Try a smaller photo.");
    chunks.push(c);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw new UserError("Couldn't read that request."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new UserError("Couldn't read that request.");
  return data;
}

const FIELDS = {
  login: { username: "string", password: "string" },
  person: { name: "string", username: "string", role: "string" },
  password: { current: "string", next: "string" },
  post: {
    id: "string", title: "string", date: "string", body: "string", youtube: "string",
    photo: "string?", keepPhoto: "boolean", photoAlt: "string", draft: "boolean",
    link: "string", linkSite: "string", linkDesc: "string", linkImage: "string",
    rideAt: "string", rideWhere: "string",
  },
  preview: { link: "string" },
};

export function pick(data, kind) {
  const allowed = FIELDS[kind];
  const out = Object.create(null);
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(allowed, key)) throw new UserError(`"${key.slice(0, 40)}" isn't something you can set.`);
    const want = allowed[key];
    const v = data[key];
    if (v === null || v === undefined) { if (want.endsWith("?")) out[key] = null; continue; }
    if (typeof v !== want.replace("?", "")) throw new UserError(`"${key}" has the wrong kind of value.`);
    out[key] = v;
  }
  return out;
}

const MEDIA_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function handlePosts(req, res, url, send) {
  const json = (status, data, extra = {}) =>
    send(res, status, JSON.stringify(data), { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra });
  const path = url.pathname;

  if (path === "/api/posts" && (req.method === "GET" || req.method === "HEAD")) {
    send(res, 200, JSON.stringify({ posts: await publishedPosts() }), { "Content-Type": "application/json", "Cache-Control": "no-cache" });
    return true;
  }

  if (path.startsWith("/media/")) {
    const name = path.slice(7);
    const m = /^[a-z0-9]+-[a-f0-9]{12}\.(jpg|png|webp)$/.exec(name);
    if (!m) return false;
    try {
      const body = await readFile(join(MEDIA, name));
      send(res, 200, req.method === "HEAD" ? "" : body, { "Content-Type": MEDIA_TYPES[m[1]], "Cache-Control": "public, max-age=31536000, immutable" });
      return true;
    } catch { return false; }
  }

  if (!path.startsWith("/admin/api/")) return false;

  try {
    if (!adminEnabled()) { json(503, { error: "Posting is turned off. Set ADMIN_PASSWORD in Railway to turn it on." }); return true; }
    if (req.method !== "GET" && !sameOrigin(req)) { json(403, { error: "Blocked: that request didn't come from this site." }); return true; }

    if (path === "/admin/api/login" && req.method === "POST") {
      const ip = clientIp(req);
      if (blocked(ip)) { json(429, { error: "Too many wrong passwords. Wait 15 minutes and try again." }); return true; }
      const { username, password } = pick(await readJson(req), "login");
      const nameKey = `user:${String(username || "").trim().toLowerCase() || "club"}`;
      if (blocked(nameKey)) { json(429, { error: "Too many wrong passwords for this login. Wait 15 minutes and try again." }); return true; }
      let user = null;
      if (String(username || "").trim()) user = await checkLogin(username, password);
      else if (samePassword(password)) user = OWNER;
      if (!user) { failed(ip); failed(nameKey); json(401, { error: String(username || "").trim() ? "That username or password isn't right." : "That password isn't right." }); return true; }
      attempts.delete(ip); attempts.delete(nameKey);
      const secure = (req.headers["x-forwarded-proto"] || "") === "https";
      json(200, { ok: true }, { "Set-Cookie": sessionCookie(secure, user) });
      return true;
    }

    if (path === "/admin/api/logout" && req.method === "POST") {
      json(200, { ok: true }, { "Set-Cookie": "cy_admin=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict" });
      return true;
    }

    const user = await currentUser(req);
    if (!user) { json(401, { error: "Signed out. Sign in again." }); return true; }

    if (path === "/admin/api/session") {
      const persistent = Boolean(process.env.DATA_DIR) || existsSync("/data");
      json(200, { ok: true, persistent, user: { name: user.name, username: user.username, role: user.role, club: user.id === "owner", mustChange: !!user.mustChange } });
      return true;
    }

    if (path === "/admin/api/password" && req.method === "POST") {
      const { current, next } = pick(await readJson(req), "password");
      const u = await changeOwnPassword(user.id, current, next);
      const secure = (req.headers["x-forwarded-proto"] || "") === "https";
      json(200, { ok: true }, { "Set-Cookie": sessionCookie(secure, u) });
      return true;
    }

    if (path.startsWith("/admin/api/people")) {
      if (user.role !== "owner") { json(403, { error: "Only an owner can manage who can post." }); return true; }
      if (path === "/admin/api/people" && req.method === "GET") { json(200, { people: await people() }); return true; }
      if (path === "/admin/api/people" && req.method === "POST") { json(200, await addPerson(pick(await readJson(req), "person"))); return true; }
      const m = /^\/admin\/api\/people\/([a-f0-9]{12})(\/reset)?$/.exec(path);
      if (m && m[2] && req.method === "POST") { json(200, await resetPerson(m[1])); return true; }
      if (m && !m[2] && req.method === "DELETE") {
        if (m[1] === user.id) { json(400, { error: "You can't remove yourself." }); return true; }
        await removePerson(m[1]); json(200, { ok: true }); return true;
      }
      json(404, { error: "Not found" });
      return true;
    }

    if (path === "/admin/api/posts" && req.method === "GET") {
      const list = await load();
      json(200, { posts: [...list].sort((a, b) => (b.date || "").localeCompare(a.date || "")) });
      return true;
    }

    if (path === "/admin/api/posts" && req.method === "POST") {
      const input = pick(await readJson(req), "post");
      const title = String(input.title || "").trim().slice(0, 140);
      const body = String(input.body || "").replace(/\r\n/g, "\n").trim().slice(0, 20000);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date || "") ? input.date : new Date().toISOString().slice(0, 10);
      const yt = youtubeId(input.youtube);
      if (!title) throw new UserError("Give the post a title.");
      let link = null;
      if (input.link) {
        link = cleanUrl(input.link);
        if (!link) throw new UserError("That article link doesn't look right. Copy it from the address bar.");
        link = link.href;
      }
      let rideAt = null;
      if (input.rideAt) {
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.rideAt);
        const ok = m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] <= 23 && +m[5] <= 59;
        if (!ok) throw new UserError("Pick the ride's date and start time.");
        rideAt = input.rideAt;
      }
      const rideWhere = rideAt ? String(input.rideWhere || "").trim().slice(0, 120) : "";
      if (!body && !yt && !link && !rideAt && !input.photo && !input.keepPhoto) throw new UserError("Add some words, a photo, a video, a ride or an article link.");
      if (yt === undefined) throw new UserError("That YouTube link doesn't look right. Copy it from the video's Share button.");

      const list = [...(await load())];
      if (input.id && !/^[\w-]{1,40}$/.test(input.id)) throw new UserError("That post doesn't exist.");
      const i = input.id ? list.findIndex((p) => p.id === input.id) : -1;
      const old = i >= 0 ? list[i] : null;
      if (input.id && !old) throw new UserError("That post was deleted.");
      if (!old) {
        const twin = list.find((p) => p.title === title && (p.body || "") === body && Date.now() - Date.parse(p.updated || 0) < 60e3);
        if (twin) { json(200, { post: twin }); return true; }
      }

      const photoAlt = String(input.photoAlt || "").trim().slice(0, 200);
      if ((input.photo || (old && input.keepPhoto && old.photo)) && !photoAlt) throw new UserError("Describe the photo for people who can't see it.");
      let photo = old && input.keepPhoto ? old.photo : null;
      if (input.photo) photo = await savePhoto(input.photo);
      else if (!photo && link && input.linkImage) {
        try { photo = await storeImage(await fetchImage(input.linkImage)); } catch {}
      }
      if (old && old.photo && old.photo !== photo) await removePhoto(old.photo);

      const post = {
        id: old ? old.id : `${date}-${randomBytes(4).toString("hex")}`,
        title, date, body,
        photo, photoAlt: photo ? (photoAlt || (link ? `Picture from the article: ${title}`.slice(0, 200) : "")) : "",
        youtube: yt,
        link, linkSite: link ? String(input.linkSite || "").trim().slice(0, 80) : "", linkDesc: link ? String(input.linkDesc || "").trim().slice(0, 400) : "",
        rideAt, rideWhere,
        draft: Boolean(input.draft),
        author: old ? old.author || "" : user.name,
        editedBy: user.name,
        updated: new Date().toISOString(),
      };
      if (old) list[i] = post; else list.push(post);
      await save(list);
      json(200, { post });
      return true;
    }

    if (path === "/admin/api/preview" && req.method === "POST") {
      const { link } = pick(await readJson(req), "preview");
      try { json(200, await preview(link)); }
      catch (e) { json(400, { error: e instanceof LinkError ? e.message : "Couldn't read that page. You can still fill in the details yourself." }); }
      return true;
    }

    const del = /^\/admin\/api\/posts\/([\w-]{1,40})$/.exec(path);
    if (del && req.method === "DELETE") {
      const list = await load();
      const post = list.find((p) => p.id === del[1]);
      if (!post) { json(404, { error: "That post is already gone." }); return true; }
      await save(list.filter((p) => p !== post));
      await removePhoto(post.photo);
      json(200, { ok: true });
      return true;
    }

    json(404, { error: "Not found" });
    return true;
  } catch (err) {
    if (err instanceof UserError || err instanceof AccountError) json(400, { error: err.message });
    else { console.error("posts error:", err.message); json(500, { error: "Couldn't save. Try again in a minute." }); }
    return true;
  }
}
