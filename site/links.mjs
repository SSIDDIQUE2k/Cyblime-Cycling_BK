import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] ) blocked.addSubnet(net, bits, "ipv6");

export class LinkError extends Error {}

export function cleanUrl(input) {
  let u;
  try { u = new URL(String(input || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  u.hash = "";
  return u.href.length <= 2000 ? u : null;
}

function isBlockedAddr(address, family) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  if (family === 6 && /^::ffff:/i.test(address)) return true;
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

// The socket's own resolver: it hands back only a public address, and because the
// connection is made to exactly this address, a domain can't resolve to a public IP
// for a separate check and then to an internal one for the fetch (DNS rebinding).
function guardedLookup(hostname, options, cb) {
  const opts = typeof options === "function" ? {} : (options || {});
  const done = typeof options === "function" ? options : cb;
  const name = String(hostname).replace(/^\[|\]$/g, "");
  const give = (list) => {
    if (!list.length || list.some((a) => isBlockedAddr(a.address, a.family))) return done(new LinkError("That link can't be reached."));
    return opts.all ? done(null, list) : done(null, list[0].address, list[0].family);
  };
  const fam = isIP(name);
  if (fam) return give([{ address: name, family: fam }]);
  dnsLookup(name, { all: true }, (err, addrs) => {
    if (err || !addrs || !addrs.length) return done(new LinkError("That link can't be reached."));
    give(addrs);
  });
}

function once(u, accept) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? httpsRequest : httpRequest;
    const req = mod(u, { method: "GET", lookup: guardedLookup, headers: { Accept: accept, "User-Agent": "Mozilla/5.0 (compatible; CyBlimeLinkPreview/1.0)" } }, resolve);
    req.setTimeout(8000, () => req.destroy(new LinkError("That page took too long to load.")));
    req.on("error", (e) => reject(e instanceof LinkError ? e : new LinkError("That link can't be reached.")));
    req.end();
  });
}

export async function safeFetch(input, { maxBytes, accept }) {
  let u = cleanUrl(input);
  for (let hop = 0; hop < 4; hop++) {
    if (!u) throw new LinkError("That link doesn't look right.");
    const res = await once(u, accept);
    const status = res.statusCode;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      u = cleanUrl(new URL(res.headers.location, u).href);
      continue;
    }
    if (status < 200 || status >= 300) { res.destroy(); throw new LinkError("That page didn't load. Check the link."); }
    if (Number(res.headers["content-length"] || 0) > maxBytes) { res.destroy(); throw new LinkError("That page is too big to preview."); }
    const type = res.headers["content-type"] || "";
    const chunks = [];
    let size = 0;
    for await (const value of res) {
      size += value.length;
      if (size > maxBytes) { res.destroy(); break; }
      chunks.push(value);
    }
    return { url: u, type, buf: Buffer.concat(chunks) };
  }
  throw new LinkError("That link redirects too many times.");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const tidy = (s, n) => decode(String(s || "")).replace(/\s+/g, " ").trim().slice(0, n);

export async function preview(link) {
  const { url, type, buf } = await safeFetch(link, { maxBytes: 1_500_000, accept: "text/html,application/xhtml+xml" });
  if (!/html/i.test(type)) throw new LinkError("That link isn't a web page.");
  const html = buf.toString("utf8");
  const head = html.slice(0, html.search(/<\/head>/i) > 0 ? html.search(/<\/head>/i) : 300_000);
  const meta = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const key = (/\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag) || [])[1];
    const val = (/\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag) || [])[1];
    if (key && val !== undefined && !(key.toLowerCase() in meta)) meta[key.toLowerCase()] = val;
  }
  const titleTag = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1];
  const image = meta["og:image:secure_url"] || meta["og:image"] || meta["twitter:image"] || "";
  let imageUrl = "";
  try { imageUrl = image ? cleanUrl(new URL(decode(image), url).href)?.href || "" : ""; } catch {}
  return {
    link: url.href,
    title: tidy(meta["og:title"] || meta["twitter:title"] || titleTag, 200),
    description: tidy(meta["og:description"] || meta["twitter:description"] || meta.description, 400),
    site: tidy(meta["og:site_name"], 80) || url.hostname.replace(/^www\./, ""),
    image: imageUrl,
  };
}

export async function fetchImage(link) {
  const { buf } = await safeFetch(link, { maxBytes: 6 * 1024 * 1024, accept: "image/jpeg,image/png,image/webp" });
  return buf;
}
