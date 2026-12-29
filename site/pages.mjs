import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publishedPosts } from "./posts.mjs";
import { getRides, toNewYork } from "./rides.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const CLUB = "https://www.strava.com/clubs/762372";
const LIVE_BASE = "https://web-production-abb25.up.railway.app";
const PAGE = 6;

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const templates = {};
async function template(name) {
  if (!templates[name] || process.env.NODE_ENV !== "production") templates[name] = await readFile(join(ROOT, name), "utf8");
  return templates[name];
}

const parts = (s) => {
  const [d, t] = s.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, da, h, mi));
};
const fmt = (date, opts) => date.toLocaleString("en-US", { timeZone: "UTC", ...opts });
export const rideShort = (rideAt) => {
  const d = parts(rideAt);
  return `${fmt(d, { weekday: "short", month: "short", day: "numeric" })} · ${fmt(d, { hour: "numeric", minute: "2-digit" })}`;
};
export const rideLong = (rideAt) => {
  const d = parts(rideAt);
  return `${fmt(d, { weekday: "long", month: "long", day: "numeric" })} at ${fmt(d, { hour: "numeric", minute: "2-digit" })}`;
};
export const dayLong = (date) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  return m ? fmt(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)), { month: "long", day: "numeric", year: "numeric" }) : "";
};

// "December 29, 2026 at 3:05 PM", New York time
export const postedAt = (iso) => {
  const d = new Date(iso || "");
  return isNaN(d) ? "" : d.toLocaleString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};
const nyDay = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : "");
// the post's own date is only worth showing when it isn't the day it was added (an event date, say)
const dateLine = (p) => {
  const posted = postedAt(p.added);
  if (!posted) return dayLong(p.date);
  return nyDay(p.added) === p.date ? `Posted ${posted}` : `${dayLong(p.date)} · Posted ${posted}`;
};

export const storyPath = (id) => `/stories/${encodeURIComponent(id)}`;
const siteOf = (link) => { try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return ""; } };
const isStory = (p) => !p.rideAt || p.body || p.photo || p.youtube;

export function upcomingRides(posts, feed, nowNy = toNewYork(Date.now() - 2 * 3600e3)) {
  return [...posts.filter((p) => p.rideAt), ...feed]
    .filter((r) => r.rideAt > nowNy)
    .sort((a, b) => a.rideAt.localeCompare(b.rideAt))
    .filter((r, i, all) => i === 0 || r.rideAt !== all[i - 1].rideAt);
}

const rideHref = (r) => r.link || (r.id ? storyPath(r.id) : CLUB);

export function nextRideHtml(rides) {
  if (!rides.length) {
    return `        <a class="next-ride" id="next-ride" href="${CLUB}" rel="noopener">
          <span class="next-ride-tag">Next ride</span>
          <span class="next-ride-when">Coming soon</span>
          <span class="next-ride-title">The next ride is posted on Strava a few days ahead.</span>
          <span class="next-ride-go">See the schedule on Strava</span>
        </a>`;
  }
  const [r, ...rest] = rides;
  const go = r.link ? "RSVP on Strava" : r.id ? "Ride details" : "See it on Strava";
  const more = rest.slice(0, 2).map((x) => `<li><a href="${esc(rideHref(x))}" rel="noopener">${esc(rideShort(x.rideAt))}: ${esc(x.title)}</a></li>`).join("");
  return `        <a class="next-ride" id="next-ride" href="${esc(rideHref(r))}" rel="noopener">
          <span class="next-ride-tag">Next ride</span>
          <span class="next-ride-when">${esc(rideShort(r.rideAt))}</span>
          <span class="next-ride-title">${esc(r.title)}</span>
          ${r.rideWhere ? `<span class="next-ride-where">Meet at ${esc(r.rideWhere)}</span>` : ""}
          <span class="next-ride-go">${go}</span>
        </a>${more ? `\n        <ul class="more-rides" aria-label="Later rides">${more}</ul>` : ""}`;
}

export function cardHtml(p, i) {
  const ext = p.link && !p.rideAt;
  const href = ext ? p.link : storyPath(p.id);
  const rotw = /^rider of the week/i.test(p.title || "");
  const kind = rotw ? "Rider of the week" : p.rideAt ? "Ride" : p.youtube ? "Video" : ext ? "Article" : "";
  const thumb = p.photo || (p.youtube && `https://i.ytimg.com/vi/${p.youtube}/hqdefault.jpg`);
  const media = thumb
    ? `<div class="story-media"><img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" width="640" height="400">${kind ? `<span class="story-tag">${kind}</span>` : ""}</div>`
    : `<div class="story-media story-cover${rotw ? " cover-rotw" : ext ? " cover-article" : p.rideAt ? " cover-ride" : ""}" aria-hidden="true"><span>${rotw ? "Rider of the week" : ext ? "Article" : p.rideAt ? "Ride" : "Club news"}</span></div>`;
  const date = p.rideAt ? `Ride · ${rideShort(p.rideAt)}${p.added ? ` · Posted ${postedAt(p.added)}` : ""}` : dateLine(p) + (ext ? ` · from ${p.linkSite || siteOf(p.link)}` : "");
  const text = (p.body || p.linkDesc || "").replace(/\s+/g, " ").trim();
  const ex = text ? `<p>${esc(text.length > 160 ? `${text.slice(0, 157).replace(/\s+\S*$/, "")}…` : text)}</p>` : "";
  return `<li class="story${i === 0 ? " story-first" : ""}"${i >= PAGE ? " hidden" : ""}><a class="story-link" href="${esc(href)}"${ext ? ' rel="noopener noreferrer"' : ""}>${media}<time datetime="${esc(p.added || p.date)}">${esc(date)}</time><h3>${esc(p.title)}</h3>${ex}</a></li>`;
}

export function videoHtml(p, i) {
  return `<li class="video"${i >= PAGE ? " hidden" : ""}><div class="post-video"><button type="button" data-yt="${esc(p.youtube)}" aria-label="Play video: ${esc(p.title)}"><img src="https://i.ytimg.com/vi/${esc(p.youtube)}/hqdefault.jpg" alt="" loading="lazy" width="480" height="360"><span class="play">Play</span></button></div><h3><a href="${esc(storyPath(p.id))}">${esc(p.title)}</a></h3>${p.added ? `<time datetime="${esc(p.added)}">Posted ${esc(postedAt(p.added))}</time>` : ""}</li>`;
}

async function gramConfigured() {
  try {
    const cfg = JSON.parse(await readFile(join(ROOT, "instagram.json"), "utf8"));
    return Boolean(String(cfg.elfsightWidget || "").trim() || String(cfg.beholdFeed || "").trim() || (cfg.posts || []).length);
  } catch { return false; }
}

const withBase = (html, base) => html.split(LIVE_BASE).join(base);

export async function renderHome(base) {
  let html = await template("index.html");
  const posts = await publishedPosts();
  const feed = await getRides();
  const all = posts.filter(isStory); // newest of anything, for the "new story" notice
  const stories = all.filter((p) => !p.youtube); // videos have their own section
  html = html.replace("<!--NEXT_RIDE-->", nextRideHtml(upcomingRides(posts, feed)));
  html = html
    .replace("<!--STORIES-->", stories.map(cardHtml).join(""))
    .replace("<!--NEWS_ID-->", esc(all[0]?.id ?? ""))
    .replace("<!--NEWS_HREF-->", all.length ? esc(storyPath(all[0].id)) : "/")
    .replace("<!--NEWS_TITLE-->", esc(all[0]?.title ?? ""));
  if (all.length) html = html.replace('id="nav-group" hidden', 'id="nav-group"');
  if (stories.length) {
    html = html
      .replace('id="stories" aria-labelledby="stories-title" hidden', 'id="stories" aria-labelledby="stories-title"')
      .replace('id="nav-stories" hidden', 'id="nav-stories"')
      .replace('id="stories-more" type="button" hidden', `id="stories-more" type="button"${stories.length > PAGE ? "" : " hidden"}`);
  }
  const videos = posts.filter((p) => p.youtube);
  html = html.replace("<!--VIDEOS-->", videos.map(videoHtml).join(""));
  if (videos.length) {
    html = html
      .replace('id="videos" aria-labelledby="videos-title" hidden', 'id="videos" aria-labelledby="videos-title"')
      .replace('id="nav-videos" hidden', 'id="nav-videos"')
      .replace('id="videos-more" type="button" hidden', `id="videos-more" type="button"${videos.length > PAGE ? "" : " hidden"}`);
  }
  if (await gramConfigured()) {
    html = html
      .replace('id="photos" aria-labelledby="gram-title" hidden', 'id="photos" aria-labelledby="gram-title"')
      .replace('id="nav-photos" hidden', 'id="nav-photos"')
      .replace('class="gram-posts" id="gram-posts" hidden', 'class="gram-posts gram-elfsight" id="gram-posts"');
  }
  return withBase(html, base);
}

function linkify(line) {
  let out = "", last = 0;
  for (const m of line.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g)) {
    out += esc(line.slice(last, m.index));
    out += `<a href="${esc(m[0])}" rel="noopener">${esc(m[0].replace(/^https?:\/\/(www\.)?/, ""))}</a>`;
    last = m.index + m[0].length;
  }
  return out + esc(line.slice(last));
}

export const bodyHtml = (text) => text.split(/\n{2,}/).filter((p) => p.trim()).map((p) => `<p>${p.split("\n").map(linkify).join("<br>")}</p>`).join("\n");

const summary = (p) => {
  const t = (p.body || p.linkDesc || "").replace(/\s+/g, " ").trim();
  if (t) return t.length > 200 ? `${t.slice(0, 197).replace(/\s+\S*$/, "")}…` : t;
  if (p.rideAt) return `Group ride on ${rideLong(p.rideAt)}${p.rideWhere ? `, meeting at ${p.rideWhere}` : ""}.`;
  return "A story from CyBlime Cycling Club, a Brooklyn cycling club for riders of every level.";
};

export async function renderStory(id, base) {
  const posts = await publishedPosts();
  const post = posts.find((p) => p.id === id);
  let html = withBase(await template("story.html"), base);
  if (!post) {
    return {
      status: 404,
      html: html
        .replaceAll("<!--TITLE-->", "Story not found")
        .replaceAll("<!--DESC-->", "This story isn't on the CyBlime Cycling Club site anymore.")
        .replaceAll("<!--URL-->", `${base}/`)
        .replaceAll("<!--IMAGE-->", `${base}/img/og.png`)
        .replace("<!--ROBOTS-->", '  <meta name="robots" content="noindex">')
        .replace("<!--STORY-->", `      <h1>That story isn't here anymore</h1>
      <p class="post-missing">It may have been taken down or the link may be incomplete.</p>
      <p><a class="btn btn-orange" href="/">Back to the home page</a></p>`),
    };
  }
  const url = `${base}${storyPath(post.id)}`;
  const image = post.photo ? `${base}${post.photo}` : post.youtube ? `https://i.ytimg.com/vi/${post.youtube}/hqdefault.jpg` : `${base}/img/og.png`;
  const bits = [`      <time datetime="${esc(post.added || post.date)}">${esc(dateLine(post))}</time>`, `      <h1>${esc(post.title)}</h1>`];
  if (post.rideAt) bits.push(`      <p class="post-ride"><strong>${esc(rideLong(post.rideAt))}</strong>${post.rideWhere ? `<br>Meet at ${esc(post.rideWhere)}` : ""}</p>`);
  if (post.youtube) bits.push(`      <div class="post-video"><button type="button" data-yt="${esc(post.youtube)}" aria-label="Play video: ${esc(post.title)}"><img src="https://i.ytimg.com/vi/${esc(post.youtube)}/hqdefault.jpg" alt="" width="480" height="360"><span class="play">Play video</span></button></div>`);
  if (post.photo) bits.push(`      <img class="post-photo" src="${esc(post.photo)}" alt="${esc(post.photoAlt)}">`);
  if (post.body) bits.push(`      <div class="post-body">${bodyHtml(post.body)}</div>`);
  if (post.link && post.rideAt) {
    bits.push(`      <p><a class="btn btn-orange" href="${esc(post.link)}" rel="noopener">RSVP on Strava</a></p>`);
  } else if (post.link) {
    const site = post.linkSite || siteOf(post.link);
    bits.push(`      <a class="post-article" href="${esc(post.link)}" rel="noopener noreferrer"><span class="post-article-site">Article from ${esc(site)}</span>${post.linkDesc ? `<span class="post-article-desc">${esc(post.linkDesc)}</span>` : ""}<span class="post-article-go">Read it on ${esc(site)}</span></a>`);
  }
  return {
    status: 200,
    html: html
      .replaceAll("<!--TITLE-->", esc(post.title))
      .replaceAll("<!--DESC-->", esc(summary(post)))
      .replaceAll("<!--URL-->", esc(url))
      .replaceAll("<!--IMAGE-->", esc(image))
      .replace("<!--ROBOTS-->", "")
      .replace("<!--STORY-->", bits.join("\n")),
  };
}

export async function renderSitemap(base) {
  const posts = (await publishedPosts()).filter(isStory);
  const urls = [`<url><loc>${base}/</loc></url>`, `<url><loc>${base}/sprint</loc></url>`, ...posts.map((p) => `<url><loc>${esc(base + storyPath(p.id))}</loc>${/^\d{4}-\d{2}-\d{2}$/.test(p.date) ? `<lastmod>${p.date}</lastmod>` : ""}</url>`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
