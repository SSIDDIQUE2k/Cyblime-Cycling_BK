
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handlePosts } from "./posts.mjs";
import { handleSprint, isSprintPage } from "./sprint.mjs";
import { getRides } from "./rides.mjs";
import { renderHome, renderStory, renderSitemap } from "./pages.mjs";
import { chownSync, readdirSync, existsSync as _exists } from "node:fs";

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

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": [
    "default-src 'self'",
    "img-src 'self' data: blob: https://*.cdninstagram.com https://*.fbcdn.net https://*.elfsight.com https://*.elfsightcdn.com https://elfsightcdn.com https://i.ytimg.com",
    "style-src 'self' 'unsafe-inline' https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "font-src 'self' https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "frame-src https://www.strava.com https://www.instagram.com https://*.elfsight.com https://www.youtube-nocookie.com",
    "media-src 'self' https://*.cdninstagram.com https://*.fbcdn.net https://*.elfsightcdn.com",
    "script-src 'self' https://elfsightcdn.com https://*.elfsightcdn.com https://static.elfsight.com https://*.elfsight.com",
    "connect-src 'self' https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com",
    "frame-ancestors 'none'",
  ].join("; "),
};

function publicUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const proto = req.headers["x-forwarded-proto"] || "http";
  return `${proto}://${req.headers.host}`;
}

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
    const cache = [".html", ".js", ".mjs", ".css", ".json"].includes(ext) ? "no-cache" : "public, max-age=86400";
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

const CANONICAL = (() => { try { return process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL) : null; } catch { return null; } })();
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/healthz") return send(res, 200, "ok");

    const host = String(req.headers.host || "").toLowerCase();
    if (CANONICAL && host && host !== CANONICAL.host && !LOCAL_HOST.test(host) && !host.endsWith(".railway.internal") && (req.method === "GET" || req.method === "HEAD")) {
      return send(res, 301, "", { Location: `${CANONICAL.origin}${url.pathname}${url.search}` });
    }

    if (await handlePosts(req, res, url, send)) return;
    if (await handleSprint(req, res, url, send)) return;

    if (url.pathname === "/admin" ) return send(res, 301, "", { Location: "/admin/" });

    if (url.pathname === "/api/rides") {
      return send(res, 200, JSON.stringify({ rides: await getRides() }), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");

    const html = (status, body) => send(res, status, req.method === "HEAD" ? "" : body, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
    if (url.pathname === "/" || url.pathname === "/index.html") return html(200, await renderHome(publicUrl(req)));
    const story = /^\/stories\/([^/]+)\/?$/.exec(url.pathname);
    if (story) {
      const page = await renderStory(decodeURIComponent(story[1]), publicUrl(req));
      return html(page.status, page.html);
    }
    if (url.pathname === "/story.html") {
      const id = url.searchParams.get("id");
      return send(res, 301, "", { Location: id ? `/stories/${encodeURIComponent(id)}` : "/#stories" });
    }
    if (url.pathname === "/privacy") return serveStatic(req, res, "/privacy.html");
    if (isSprintPage(url.pathname)) return serveStatic(req, res, "/sprint.html");
    if (url.pathname === "/sitemap.xml") return send(res, 200, req.method === "HEAD" ? "" : await renderSitemap(publicUrl(req)), { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    if (url.pathname === "/robots.txt") return send(res, 200, `User-agent: *\nAllow: /\nDisallow: /admin/\n\nSitemap: ${publicUrl(req)}/sitemap.xml\n`, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(`${url.pathname} error:`, err.message);
    return send(res, 500, "Something went wrong");
  }
});

server.listen(PORT, () => {
  console.log(`cyblime site on :${PORT}`);
  getRides().catch(() => {});
});
