const FEED = process.env.STRAVA_EVENTS_ICS || "";
const CLUB = (process.env.STRAVA_CLUB_ID || "762372").replace(/\D/g, "");
const MATCH = (process.env.RIDES_MATCH || "cyblime").toLowerCase();
const TTL = 30 * 60e3;

const unescape = (s) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

const nyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function toNewYork(ms) {
  const p = Object.fromEntries(nyFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function parseStart(params, value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", , z] = m;
  if (z) {
    const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi);
    return { rideAt: toNewYork(ms), ms };
  }
  const tz = /TZID=([^;:]+)/i.exec(params)?.[1];
  if (tz && !/new_york|eastern/i.test(tz)) {
    const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi);
    const off = guess - Date.parse(new Date(guess).toLocaleString("en-US", { timeZone: tz }) + " UTC");
    const ms = guess + off;
    return { rideAt: toNewYork(ms), ms };
  }
  const rideAt = `${y}-${mo}-${d}T${h}:${mi}`;
  return { rideAt, ms: Date.UTC(+y, +mo - 1, +d, +h + 5, +mi) };
}

export function parseIcs(text) {
  const lines = String(text).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events = [];
  let ev = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { ev = {}; continue; }
    if (line === "END:VEVENT") { if (ev) events.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(":");
    if (i < 1) continue;
    const head = line.slice(0, i);
    const name = head.split(";")[0].toUpperCase();
    const value = line.slice(i + 1);
    if (name === "DTSTART") ev.start = parseStart(head, value);
    else if (["SUMMARY", "LOCATION", "URL", "DESCRIPTION"].includes(name)) ev[name.toLowerCase()] = unescape(value);
  }
  return events;
}

const safeLink = (u) => {
  try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)strava\.com$/.test(x.hostname) ? x.href : null; } catch { return null; }
};

export function pickRides(events, now = Date.now()) {
  const ours = (e) => {
    const hay = `${e.url || ""} ${e.description || ""} ${e.summary || ""} ${e.location || ""}`.toLowerCase();
    return hay.includes(`/clubs/${CLUB}`) || (MATCH && hay.includes(MATCH));
  };
  return events
    .filter((e) => e.start && e.summary && e.start.ms > now - 2 * 3600e3 && ours(e))
    .sort((a, b) => a.start.ms - b.start.ms)
    .slice(0, 6)
    .map((e) => {
      const link = safeLink(e.url) || safeLink((/https:\/\/www\.strava\.com\/clubs\/\d+\/group_events\/\d+/.exec(e.description || "") || [])[0]);
      return { title: e.summary.slice(0, 120), rideAt: e.start.rideAt, rideWhere: (e.location || "").slice(0, 120), link, source: "strava" };
    });
}

let cache = { at: 0, rides: [], loaded: false };
let pending = null;

async function refresh() {
  try {
    const r = await fetch(FEED, { signal: AbortSignal.timeout(10000), redirect: "follow", headers: { Accept: "text/calendar" } });
    if (!r.ok) throw new Error(`feed ${r.status}`);
    const text = await r.text();
    if (text.length > 2e6) throw new Error("feed too big");
    cache = { at: Date.now(), rides: pickRides(parseIcs(text)), loaded: true };
  } catch (e) {
    console.error("rides feed failed:", e.message);
    cache = { ...cache, at: Date.now() - TTL + 5 * 60e3 };
  } finally {
    pending = null;
  }
}

export async function getRides() {
  if (!FEED) return [];
  if (Date.now() - cache.at >= TTL && !pending) pending = refresh();
  if (!cache.loaded && pending) await Promise.race([pending, new Promise((r) => setTimeout(r, 2500))]);
  return cache.rides;
}
