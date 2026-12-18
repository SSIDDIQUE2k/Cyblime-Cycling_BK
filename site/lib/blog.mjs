// Blog + videos: storage (Supabase REST, no SDK), admin auth and HTTP routes.
//
// Env:
//   SUPABASE_URL               https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  server-only key (Supabase → Project Settings → API). Never sent to browsers.
//   ADMIN_PASSWORD             the password the club uses on /admin
//   SESSION_SECRET             any long random string; signs the admin login cookie
//
// Tables/bucket are created by supabase/migrations/20261218100000_site_posts.sql.

import { createHmac, randomBytes, timingSafeEqual, createHash } from "node:crypto";

const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const BUCKET = "cyblime-media";
const TABLE = "site_posts";
const MAX_UPLOAD = 50 * 1024 * 1024; // Supabase free plan's per-file limit
const UPLOAD_TYPES = {
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "text/vtt": "vtt",
};

export const blogConfigured = () => Boolean(SB_URL && SB_KEY);
const adminConfigured = () => Boolean(blogConfigured() && ADMIN_PASSWORD && SESSION_SECRET.length >= 16);
export const supabaseOrigin = () => (SB_URL ? new URL(SB_URL).origin : "");

// ------------------------------------------------------------------ helpers
export function parseVideo(raw) {
  if (!raw) return null;
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  // Our own Supabase bucket (checked first so local testing over http works too).
  if (SB_URL && u.origin === supabaseOrigin() && u.pathname.startsWith(`/storage/v1/object/public/${BUCKET}/`)) {
    return { source: "upload", id: null, url: u.href };
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, "");
  const idOk = (s) => /^[A-Za-z0-9_-]{6,20}$/.test(s || "");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1).split("/")[0];
    return idOk(id) ? { source: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` } : null;
  }
  if (host === "youtube.com") {
    let id = u.searchParams.get("v");
    const m = u.pathname.match(/^\/(shorts|embed|live)\/([^/]+)/);
    if (m) id = m[2];
    return idOk(id) ? { source: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` } : null;
  }
  if (host === "instagram.com") {
    const m = u.pathname.match(/^\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    return m ? { source: "instagram", id: m[2], url: `https://www.instagram.com/reel/${m[2]}/` } : null;
  }
  return null;
}

// Captions must be a .vtt in our own bucket (browsers only load tracks we serve with CORS).
function parseCaptions(raw) {
  try {
    const u = new URL(String(raw).trim());
    return SB_URL && u.origin === supabaseOrigin() && u.pathname.startsWith(`/storage/v1/object/public/${BUCKET}/`) && u.pathname.endsWith(".vtt") ? u.href : null;
  } catch { return null; }
}

function cleanImage(raw) {
  if (!raw) return null;
  try {
    const u = new URL(String(raw).trim());
    return u.protocol === "https:" || (SB_URL && u.origin === supabaseOrigin()) ? u.href : null;
  } catch { return null; }
}

function slugify(title) {
  return String(title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "post";
}

// Public shape — never leak anything else from the row.
function publicPost(r) {
  const video = r.video_url ? parseVideo(r.video_url) : null;
  return {
    id: r.id, kind: r.kind, slug: r.slug, title: r.title, summary: r.summary || "",
    body: r.body || "", cover_url: r.cover_url || (video?.source === "youtube" ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : null),
    video, published: r.published,
    cover_alt: r.cover_alt || "",
    captions_url: r.captions_url && parseCaptions(r.captions_url) ? r.captions_url : null, published_at: r.published_at, updated_at: r.updated_at,
  };
}

// ------------------------------------------------------------------ Supabase REST
async function sb(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${SB_URL}${path}`, {
    method,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      ...(body && !(body instanceof ReadableStream) && typeof body === "string" ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body,
    ...(body && typeof body !== "string" ? { duplex: "half" } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`supabase ${method} ${path.split("?")[0]} ${res.status}: ${text.slice(0, 200)}`);
    err.status = res.status;
    err.body = text;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

let listCache = { at: 0, rows: null };
const bust = () => { listCache = { at: 0, rows: null }; };

async function listPublished() {
  if (listCache.rows && Date.now() - listCache.at < 60_000) return listCache.rows;
  const rows = await sb(`/rest/v1/${TABLE}?published=eq.true&order=published_at.desc&limit=200&select=*`);
  listCache = { at: Date.now(), rows };
  return rows;
}

async function insertPost(row) {
  let slug = slugify(row.title);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const [created] = await sb(`/rest/v1/${TABLE}`, {
        method: "POST",
        body: JSON.stringify({ ...row, slug }),
        headers: { Prefer: "return=representation" },
      });
      return created;
    } catch (err) {
      if (err.status === 409 || /duplicate key/.test(err.body || "")) {
        slug = `${slugify(row.title)}-${randomBytes(2).toString("hex")}`;
        continue;
      }
      throw err;
    }
  }
  throw new Error("could not create a unique slug");
}

// ------------------------------------------------------------------ admin session
const attempts = new Map(); // ip -> {n, until}
let globalFails = { n: 0, since: Date.now() }; // cap across all IPs, in case addresses rotate
function rateLimited(ip) {
  if (Date.now() - globalFails.since > 15 * 60 * 1000) globalFails = { n: 0, since: Date.now() };
  if (globalFails.n >= 50) return true;
  const a = attempts.get(ip);
  return a && a.n >= 5 && Date.now() < a.until;
}
function noteFailure(ip) {
  globalFails.n++;
  if (attempts.size > 5000) attempts.clear();
  const a = attempts.get(ip) || { n: 0, until: 0 };
  a.n = Date.now() > a.until ? 1 : a.n + 1;
  a.until = Date.now() + 15 * 60 * 1000;
  attempts.set(ip, a);
}

const sign = (v) => createHmac("sha256", SESSION_SECRET).update(v).digest("base64url");
function makeSession() {
  const exp = String(Date.now() + 12 * 3600 * 1000);
  return `${exp}.${sign(exp)}`;
}
function validSession(cookie) {
  if (!adminConfigured() || !cookie) return false;
  const [exp, mac] = cookie.split(".");
  if (!exp || !mac || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(exp));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}
function passwordMatches(input) {
  const a = createHash("sha256").update(String(input)).digest();
  const b = createHash("sha256").update(ADMIN_PASSWORD).digest();
  return timingSafeEqual(a, b);
}

// ------------------------------------------------------------------ request helpers
async function readJson(req, limit = 200_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function validatePost(input, partial = false) {
  const out = {};
  const errors = [];
  const str = (v, max) => (v == null ? "" : String(v).trim().slice(0, max));
  if (!partial || "kind" in input) {
    if (!["blog", "video"].includes(input.kind)) errors.push("Choose Post or Video.");
    else out.kind = input.kind;
  }
  if (!partial || "title" in input) {
    out.title = str(input.title, 140);
    if (!out.title) errors.push("Add a title.");
  }
  if ("summary" in input) out.summary = str(input.summary, 300);
  if ("body" in input) out.body = str(input.body, 50_000);
  if ("cover_url" in input) {
    out.cover_url = input.cover_url ? cleanImage(input.cover_url) : null;
    if (input.cover_url && !out.cover_url) errors.push("The cover image link must start with https://.");
  }
  if ("video_url" in input) {
    const v = input.video_url ? parseVideo(input.video_url) : null;
    if (input.video_url && !v) errors.push("Use a YouTube link, an Instagram Reel link, or upload a video file.");
    out.video_url = v ? v.url : null;
  }
  if ("cover_alt" in input) out.cover_alt = str(input.cover_alt, 200) || null;
  if ("captions_url" in input) {
    out.captions_url = input.captions_url ? parseCaptions(input.captions_url) : null;
    if (input.captions_url && !out.captions_url) errors.push("Upload the captions as a .vtt file here, or paste its link from this site's media storage.");
  }
  if ("published" in input) out.published = Boolean(input.published);
  const kind = out.kind || input.kind;
  if (!partial && kind === "video" && !out.video_url && !input.video_url) errors.push("Videos need a YouTube link, an Instagram Reel link or an uploaded file.");
  if (!partial && kind === "blog" && !out.body) errors.push("Write the post before saving.");
  return { out, errors };
}

// ------------------------------------------------------------------ routes
// Returns true if it handled the request.
export async function handleBlog(req, res, url, { send, json, cookies, clientIp }) {
  const p = url.pathname;

  // ---- public API
  if (p === "/api/posts" && req.method === "GET") {
    if (!blogConfigured()) return json(res, 200, { configured: false, posts: [] }), true;
    const kind = url.searchParams.get("kind");
    const rows = await listPublished();
    const posts = rows.filter((r) => !kind || r.kind === kind).map(publicPost);
    return json(res, 200, { configured: true, posts }, { "Cache-Control": "public, max-age=60" }), true;
  }
  const one = p.match(/^\/api\/posts\/([a-z0-9-]{1,90})$/);
  if (one && req.method === "GET") {
    if (!blogConfigured()) return json(res, 404, { error: "not found" }), true;
    const rows = await listPublished();
    const row = rows.find((r) => r.slug === one[1]);
    return row ? json(res, 200, publicPost(row), { "Cache-Control": "public, max-age=60" }) : json(res, 404, { error: "not found" }), true;
  }

  // ---- admin
  if (!p.startsWith("/api/admin/")) return false;
  const noStore = { "Cache-Control": "no-store" };

  if (p === "/api/admin/status" && req.method === "GET") {
    return json(res, 200, { ready: adminConfigured(), signed_in: validSession(cookies(req).cy_admin) }, noStore), true;
  }

  // Every state-changing admin call must come from this site (CSRF guard on top of SameSite=Strict).
  if (req.method !== "GET" && !sameOrigin(req)) return json(res, 403, { error: "Blocked: request didn't come from this site." }, noStore), true;

  if (p === "/api/admin/login" && req.method === "POST") {
    if (!adminConfigured()) return json(res, 503, { error: "Admin isn't set up yet. Add the admin settings in Railway." }, noStore), true;
    const ip = clientIp(req);
    if (rateLimited(ip)) return json(res, 429, { error: "Too many tries. Wait 15 minutes and try again." }, noStore), true;
    const { password } = await readJson(req, 2_000);
    if (!password || !passwordMatches(password)) {
      noteFailure(ip);
      return json(res, 401, { error: "That password isn't right." }, noStore), true;
    }
    attempts.delete(ip);
    return json(res, 200, { ok: true }, {
      ...noStore,
      "Set-Cookie": `cy_admin=${makeSession()}; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict`,
    }), true;
  }

  if (p === "/api/admin/logout" && req.method === "POST") {
    return json(res, 200, { ok: true }, { ...noStore, "Set-Cookie": "cy_admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict" }), true;
  }

  if (!validSession(cookies(req).cy_admin)) return json(res, 401, { error: "Sign in again." }, noStore), true;

  if (p === "/api/admin/posts" && req.method === "GET") {
    const rows = await sb(`/rest/v1/${TABLE}?order=updated_at.desc&limit=500&select=*`);
    return json(res, 200, { posts: rows.map(publicPost) }, noStore), true;
  }

  if (p === "/api/admin/posts" && req.method === "POST") {
    const { out, errors } = validatePost(await readJson(req));
    if (errors.length) return json(res, 400, { error: errors.join(" ") }, noStore), true;
    const now = new Date().toISOString();
    const created = await insertPost({ ...out, published_at: out.published ? now : null, updated_at: now });
    bust();
    return json(res, 201, publicPost(created), noStore), true;
  }

  const byId = p.match(/^\/api\/admin\/posts\/([0-9a-f-]{36})$/);
  if (byId && req.method === "PUT") {
    const input = await readJson(req);
    const { out, errors } = validatePost(input, true);
    if (errors.length) return json(res, 400, { error: errors.join(" ") }, noStore), true;
    const [current] = await sb(`/rest/v1/${TABLE}?id=eq.${byId[1]}&select=*`);
    if (!current) return json(res, 404, { error: "That post was already deleted." }, noStore), true;
    const merged = { ...current, ...out };
    if (merged.kind === "video" && !merged.video_url) return json(res, 400, { error: "Videos need a YouTube link, an Instagram Reel link or an uploaded file." }, noStore), true;
    if (merged.kind === "blog" && !merged.body) return json(res, 400, { error: "Write the post before saving." }, noStore), true;
    const patch = { ...out, updated_at: new Date().toISOString() };
    if (out.published && !current.published_at) patch.published_at = patch.updated_at;
    const [updated] = await sb(`/rest/v1/${TABLE}?id=eq.${byId[1]}`, {
      method: "PATCH", body: JSON.stringify(patch), headers: { Prefer: "return=representation" },
    });
    bust();
    return json(res, 200, publicPost(updated), noStore), true;
  }
  if (byId && req.method === "DELETE") {
    await sb(`/rest/v1/${TABLE}?id=eq.${byId[1]}`, { method: "DELETE" });
    bust();
    return json(res, 200, { ok: true }, noStore), true;
  }

  if (p === "/api/admin/upload" && req.method === "POST") {
    const type = String(req.headers["content-type"] || "").split(";")[0].trim();
    const ext = UPLOAD_TYPES[type];
    if (!ext) return json(res, 415, { error: "Upload an MP4, MOV or WebM video, a JPG, PNG or WebP image, or a .vtt captions file." }, noStore), true;
    const size = Number(req.headers["content-length"] || 0);
    if (!size) return json(res, 411, { error: "The upload was empty." }, noStore), true;
    if (size > MAX_UPLOAD) return json(res, 413, { error: "That file is over 50 MB. Upload it to YouTube and paste the link instead." }, noStore), true;
    const name = `${new Date().toISOString().slice(0, 10)}/${randomBytes(8).toString("hex")}.${ext}`;
    // Stream straight through to Supabase Storage.
    let seen = 0;
    const capped = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of req) {
            seen += chunk.length;
            if (seen > MAX_UPLOAD) { controller.error(new Error("too large")); return; }
            controller.enqueue(chunk);
          }
          controller.close();
        } catch (e) { controller.error(e); }
      },
    });
    await sb(`/storage/v1/object/${BUCKET}/${name}`, {
      method: "POST",
      body: capped,
      headers: { "Content-Type": type, "Content-Length": String(size), "x-upsert": "false", "Cache-Control": "max-age=31536000" },
    });
    return json(res, 201, { url: `${SB_URL}/storage/v1/object/public/${BUCKET}/${name}`, kind: type.split("/")[0] }, noStore), true;
  }

  return json(res, 404, { error: "not found" }, noStore), true;
}
