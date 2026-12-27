// Cyblime Cycling Club — site server.
// No dependencies: Node 22+ only.
//
// Env:
//   PORT                       set by Railway
//   STRAVA_CLIENT_ID           from strava.com/settings/api
//   STRAVA_CLIENT_SECRET       from strava.com/settings/api
//   STRAVA_REFRESH_TOKEN       a club member's refresh token (scope: read) — used only for club info
//   STRAVA_CLUB_ID             defaults to 762372
//   STRAVA_CLUB_WIDGET         optional: overrides the built-in club widget code
//                              (https://www.strava.com/clubs/<id>/latest-rides/<CODE>?show_rides=true)
//   RIDE_CARD                  set to "on" once Strava allows more than 1 connected athlete
//   ADMIN_PASSWORD             turns on the posting page at /admin (see posts.mjs)
//   DATA_DIR                   where posts are kept; defaults to a Railway volume at /data
//   PUBLIC_URL                 e.g. https://web-production-abb25.up.railway.app (for the OAuth redirect)
//
// Strava's API agreement (§2.3) only lets us show a rider's data to that rider,
// so the "your ride card" flow never stores tokens or stats on the server:
// the callback hands the stats straight to that rider's browser.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { handlePosts } from "./posts.mjs";
import { chownSync, readdirSync, existsSync as _exists } from "node:fs";

// Railway mounts the storage volume owned by root. Start as root, give the
// volume to the unprivileged "node" user, then drop to that user before
// serving anything.
(function dropRoot() {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return;
  const UID = 1000, GID = 1000; // "node" in the official image
  const dir = process.env.DATA_DIR || "/data";
  const own = (p) => {
    try { chownSync(p, UID, GID); } catch {}
    let kids = [];
    try { kids = readdirSync(p, { withFileTypes: true }); } catch {}
    for (const k of kids) {
      const c = `${p}/${k.name}`;
      if (k.isDirectory()) own(c); else try { chownSync(c, UID, GID); } catch {}
    }
  };
  if (_exists(dir)) own(dir);
  process.setgid(GID);
  process.setuid(UID);
})();


const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const PORT = Number(process.env.PORT || 8000);
const CLUB_ID = process.env.STRAVA_CLUB_ID || "762372";
const CLIENT_ID = process.env.STRAVA_CLIENT_ID || "";
const CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET || "";
// Ride cards stay off until Strava raises the app's athlete limit above 1.
const RIDE_CARD = Boolean(CLIENT_ID && CLIENT_SECRET && process.env.RIDE_CARD === "on");
// Public embed code from the club page (Share Club Activities). Not a secret; it never expires.
const WIDGET = (process.env.STRAVA_CLUB_WIDGET || "0a98b07249a51bc431e896e6fb7be559b91b16ce").replace(/[^a-zA-Z0-9]/g, "");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": [
    "default-src 'self'",
    // Elfsight's Instagram widget loads its own script, styles, images and data.
    "img-src 'self' data: blob: https://*.cloudfront.net https://*.strava.com https://dgalywyr863hv.cloudfront.net https://behold.pictures https://*.behold.pictures https://*.cdninstagram.com https://*.fbcdn.net https://*.elfsight.com https://*.elfsightcdn.com https://elfsightcdn.com https://i.ytimg.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "font-src https://fonts.gstatic.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "frame-src https://www.strava.com https://www.instagram.com https://*.elfsight.com https://www.youtube-nocookie.com",
    "media-src 'self' https://*.cdninstagram.com https://*.fbcdn.net https://*.elfsightcdn.com",
    "script-src 'self' https://elfsightcdn.com https://*.elfsightcdn.com https://static.elfsight.com https://*.elfsight.com",
    "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "frame-ancestors 'none'",
  ].join("; "),
};

// ---------------------------------------------------------------- Instagram
// The club's latest posts come from a free Behold.so JSON feed (Behold keeps the
// Instagram connection alive). Put the feed URL in public/instagram.json as
// "beholdFeed", or set BEHOLD_FEED. Fetched at most once a day, so the free plan's
// monthly view limit is never reached however many people visit.
let gramCache = { at: 0, feed: "", posts: [] };

async function beholdFeedUrl() {
  if (process.env.BEHOLD_FEED) return process.env.BEHOLD_FEED.trim();
  try {
    const cfg = JSON.parse(await readFile(join(ROOT, "instagram.json"), "utf8"));
    return String(cfg.beholdFeed || "").trim();
  } catch { return ""; }
}

async function getInstagram() {
  const feed = await beholdFeedUrl();
  if (!/^https:\/\/feeds\.behold\.so\/[A-Za-z0-9_-]+$/.test(feed)) return [];
  const fresh = gramCache.feed === feed && Date.now() - gramCache.at < 24 * 60 * 60 * 1000;
  if (fresh) return gramCache.posts;
  try {
    const res = await fetch(feed, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`behold ${res.status}`);
    const data = await res.json();
    const posts = (data.posts || []).slice(0, 6).map((p) => {
      const size = (p.sizes && (p.sizes.medium || p.sizes.small)) || {};
      return {
        url: String(p.permalink || ""),
        img: String(size.mediaUrl || p.thumbnailUrl || p.mediaUrl || ""),
        alt: String(p.altText || (p.prunedCaption || p.caption || "").split("\n")[0] || "CyBlime Cycling Club on Instagram").slice(0, 140),
        video: p.mediaType === "VIDEO",
        date: String(p.timestamp || ""),
      };
    }).filter((p) => /^https:\/\/www\.instagram\.com\//.test(p.url) && /^https:\/\/([a-z0-9-]+\.)?behold\.pictures\//.test(p.img));
    gramCache = { at: Date.now(), feed, posts };
    return posts;
  } catch (err) {
    console.error("instagram feed failed:", err.message);
    // keep showing the last good posts; try again in an hour
    gramCache = { at: Date.now() - 23 * 60 * 60 * 1000, feed, posts: gramCache.feed === feed ? gramCache.posts : [] };
    return gramCache.posts;
  }
}

// ---------------------------------------------------------------- Strava
let token = { access: "", expires: 0, refresh: process.env.STRAVA_REFRESH_TOKEN || "" };
let clubCache = { at: 0, data: null };

async function stravaToken(body) {
  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...body }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`strava token ${res.status}: ${detail}`);
  }
  return res.json();
}

async function clubAccessToken() {
  if (token.access && Date.now() / 1000 < token.expires - 120) return token.access;
  const t = await stravaToken({ grant_type: "refresh_token", refresh_token: token.refresh });
  token = { access: t.access_token, expires: t.expires_at, refresh: t.refresh_token || token.refresh };
  return token.access;
}

async function getClub() {
  const base = { club_id: CLUB_ID, widget: WIDGET || null, connect: RIDE_CARD };
  if (!CLIENT_ID || !CLIENT_SECRET || !token.refresh) return { ...base, live: false };
  if (clubCache.data && Date.now() - clubCache.at < 60 * 60 * 1000) return clubCache.data;
  try {
    const access = await clubAccessToken();
    const res = await fetch(`https://www.strava.com/api/v3/clubs/${CLUB_ID}`, {
      headers: { Authorization: `Bearer ${access}` },
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`club ${res.status}: ${detail}`);
    }
    const c = await res.json();
    // Club-level facts only — never individual members' activities.
    const data = {
      ...base,
      live: true,
      name: c.name,
      city: c.city,
      member_count: c.member_count,
      profile: c.profile,
      updated: new Date().toISOString(),
    };
    clubCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    console.error("club fetch failed:", err.message);
    // Back off for 10 minutes so a failing Strava call isn't repeated on every page view.
    const fallback = clubCache.data || { ...base, live: false };
    clubCache = { at: Date.now() - 50 * 60 * 1000, data: fallback };
    return fallback;
  }
}

function publicUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const proto = req.headers["x-forwarded-proto"] || "http";
  return `${proto}://${req.headers.host}`;
}

function cookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || "").split(";").map((p) => p.trim().split("=")).filter((p) => p[0]),
  );
}

function rideCard(athlete, stats) {
  const m = (x) => Math.round((x || 0) / 1609.344);
  const ft = (x) => Math.round((x || 0) * 3.28084);
  const ytd = stats.ytd_ride_totals || {};
  const all = stats.all_ride_totals || {};
  return {
    first: athlete.firstname || "Rider",
    photo: athlete.profile_medium || null,
    year: new Date().getFullYear(),
    ytd: { miles: m(ytd.distance), rides: ytd.count || 0, climb_ft: ft(ytd.elevation_gain), hours: Math.round((ytd.moving_time || 0) / 3600) },
    all: { miles: m(all.distance), rides: all.count || 0 },
    longest_mi: Math.round(((stats.biggest_ride_distance || 0) / 1609.344) * 10) / 10,
    biggest_climb_ft: ft(stats.biggest_climb_elevation_gain),
  };
}

// ---------------------------------------------------------------- HTTP
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  let p = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  if (p.endsWith("/")) p += "index.html";
  let file = join(ROOT, p);
  if (!file.startsWith(ROOT)) return send(res, 403, "Forbidden");
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, "index.html");
  } catch {
    return notFound(req, res); // one-page site: anything else is a real 404
  }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    // Pages, scripts and styles are re-checked on every visit so updates show at once.
    const cache = [".html", ".js", ".css", ".json"].includes(ext) ? "no-cache" : "public, max-age=86400";
    const extra = p.startsWith("/admin") ? { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" } : {};
    send(res, 200, req.method === "HEAD" ? "" : body, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": cache, ...extra });
  } catch {
    return notFound(req, res);
  }
}

async function notFound(req, res) {
  try {
    const body = await readFile(join(ROOT, "404.html"));
    send(res, 404, req.method === "HEAD" ? "" : body, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  } catch {
    send(res, 404, "Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/healthz") return send(res, 200, "ok");

    if (await handlePosts(req, res, url, send)) return;

    if (url.pathname === "/admin" ) return send(res, 301, "", { Location: "/admin/" });

    if (url.pathname === "/api/instagram") {
      const posts = await getInstagram();
      return send(res, 200, JSON.stringify({ posts }), { "Content-Type": "application/json", "Cache-Control": "public, max-age=600" });
    }

    if (url.pathname === "/api/club") {
      const data = await getClub();
      return send(res, 200, JSON.stringify(data), { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" });
    }

    if (url.pathname === "/auth/strava") {
      if (!RIDE_CARD) return send(res, 302, "", { Location: "/#card" });
      const state = randomBytes(16).toString("hex");
      const q = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: `${publicUrl(req)}/auth/strava/callback`,
        response_type: "code",
        approval_prompt: "auto",
        scope: "read,activity:read",
        state,
      });
      return send(res, 302, "", {
        Location: `https://www.strava.com/oauth/authorize?${q}`,
        "Set-Cookie": `cy_state=${state}; Path=/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      });
    }

    if (url.pathname === "/auth/strava/callback") {
      const back = (reason) => send(res, 302, "", { Location: `/?card=${reason}#card`, "Set-Cookie": "cy_state=; Path=/auth; Max-Age=0" });
      const state = url.searchParams.get("state") || "";
      const expected = cookies(req).cy_state || "";
      if (!state || state.length !== expected.length || !timingSafeEqual(Buffer.from(state), Buffer.from(expected))) return back("expired");
      if (url.searchParams.get("error")) return back("cancelled");
      const scope = url.searchParams.get("scope") || "";
      if (!scope.includes("activity:read")) return back("noscope");

      const t = await stravaToken({ grant_type: "authorization_code", code: url.searchParams.get("code") });
      const sres = await fetch(`https://www.strava.com/api/v3/athletes/${t.athlete.id}/stats`, {
        headers: { Authorization: `Bearer ${t.access_token}` },
      });
      if (!sres.ok) {
        console.error("ride card stats failed:", sres.status, (await sres.text().catch(() => "")).slice(0, 300));
        return back("failed");
      }
      const card = rideCard(t.athlete, await sres.json());
      // The access token is used once here and never stored; it expires on its own.
      // Hand the card to this rider's browser only. Nothing is stored server-side.
      const nonce = randomBytes(16).toString("base64");
      const html = `<!doctype html><meta charset="utf-8"><title>Loading your card…</title>
<script nonce="${nonce}">sessionStorage.setItem("cy_card", ${JSON.stringify(JSON.stringify(card)).replace(/</g, "\\u003c")});location.replace("/#card");</script>`;
      return send(res, 200, html, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": "cy_state=; Path=/auth; Max-Age=0",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'`,
      });
    }

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(`${url.pathname} error:`, err.message);
    if (url.pathname.startsWith("/auth/")) return send(res, 302, "", { Location: "/?card=failed#card" });
    return send(res, 500, "Something went wrong");
  }
});

server.listen(PORT, () => console.log(`cyblime site on :${PORT}`));
