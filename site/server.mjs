// Cyblime Cycling Club — site server.
// No dependencies: Node 22+ only.
//
// Env:
//   PORT                       set by Railway
//   STRAVA_CLIENT_ID           from strava.com/settings/api
//   STRAVA_CLIENT_SECRET       from strava.com/settings/api
//   STRAVA_REFRESH_TOKEN       a club member's refresh token (scope: read) — used only for club info
//   STRAVA_CLUB_ID             defaults to 762372
//   STRAVA_CLUB_WIDGET         optional: the code from the club's "Share > Widgets" embed URL
//                              (https://www.strava.com/clubs/<id>/latest-rides/<CODE>?show_rides=true)
//   RIDE_CARD                  set to "on" once Strava allows more than 1 connected athlete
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
import { handleBlog, supabaseOrigin } from "./lib/blog.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const PORT = Number(process.env.PORT || 8000);
const CLUB_ID = process.env.STRAVA_CLUB_ID || "762372";
const CLIENT_ID = process.env.STRAVA_CLIENT_ID || "";
const CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET || "";
// Ride cards stay off until Strava raises the app's athlete limit above 1.
const RIDE_CARD = Boolean(CLIENT_ID && CLIENT_SECRET && process.env.RIDE_CARD === "on");
const WIDGET = (process.env.STRAVA_CLUB_WIDGET || "").replace(/[^a-zA-Z0-9]/g, "");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const SB_ORIGIN = supabaseOrigin();
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": [
    "default-src 'self'",
    `img-src 'self' data: https://*.cloudfront.net https://*.strava.com https://i.ytimg.com ${SB_ORIGIN}`.trim(),
    `media-src 'self' ${SB_ORIGIN}`.trim(),
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "frame-src https://www.strava.com https://www.youtube-nocookie.com https://www.instagram.com",
    "script-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
};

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

function json(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), { "Content-Type": "application/json", ...headers });
}

// Railway's proxy sets X-Real-IP; the last X-Forwarded-For hop is the one it added.
// (The first hop is whatever the client claims, so it can't be trusted.)
function clientIp(req) {
  if (req.headers["x-real-ip"]) return String(req.headers["x-real-ip"]).trim();
  const hops = String(req.headers["x-forwarded-for"] || "").split(",").map((h) => h.trim()).filter(Boolean);
  return hops.at(-1) || req.socket.remoteAddress || "";
}

// Clean URLs for the extra pages.
function pageFor(pathname) {
  if (pathname === "/blog" || pathname === "/blog/") return "/blog.html";
  if (/^\/blog\/[a-z0-9-]{1,90}\/?$/.test(pathname)) return "/post.html";
  if (pathname === "/admin" || pathname === "/admin/") return "/admin.html";
  return pathname;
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
    file = join(ROOT, "index.html"); // single-page fallback
  }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    const cache = ext === ".html" ? "no-cache" : "public, max-age=86400";
    send(res, 200, req.method === "HEAD" ? "" : body, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": cache });
  } catch {
    send(res, 404, "Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/healthz") return send(res, 200, "ok");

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

    if (await handleBlog(req, res, url, { send, json, cookies, clientIp })) return;

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, pageFor(url.pathname));
  } catch (err) {
    console.error(`${url.pathname} error:`, err.message);
    if (url.pathname.startsWith("/auth/")) return send(res, 302, "", { Location: "/?card=failed#card" });
    if (url.pathname.startsWith("/api/")) {
      if (err.status && err.status < 500) return json(res, err.status, { error: err.message });
      return json(res, 502, { error: "The blog database didn't answer. Try again in a minute." });
    }
    return send(res, 500, "Something went wrong");
  }
});

server.listen(PORT, () => console.log(`cyblime site on :${PORT}`));
