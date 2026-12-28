// Owner-only backup: one .zip of the club's stories, photos and Sprint results.
// Passwords, two-step secrets and the session key are never included.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";

const MEDIA_NAME = /^[a-z0-9]+-[a-f0-9]{12}\.(jpg|png|webp)$/;

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// A plain "stored" zip (photos are already compressed), opened by any phone or computer.
export function makeZip(files, when = new Date()) {
  const { time, date } = dosTime(when);
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), "utf8");
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(time, 12); head.writeUInt16LE(date, 14);
    head.writeUInt32LE(crc, 16); head.writeUInt32LE(data.length, 20); head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(name.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    central.push(head, name);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const README = (stamp, counts) => `CyBlime Cycling Club website backup
Made ${stamp} (UTC)

What's inside
- posts.json: every story, ride and article card (${counts.posts})
- media/: the photos uploaded with those posts (${counts.media})
- sprint.json: Cyblime Sprint leaderboard results and friend challenges
- people.json: who can post (names, usernames and roles only)

Not included, on purpose: passwords, two-step sign-in secrets, recovery codes and the site's
sign-in key. If the site ever has to be rebuilt, everyone gets a new temporary password.

To restore: give this file to whoever looks after the site. posts.json, sprint.json and the
media folder go back into the site's data volume on Railway (/data).
`;

export async function buildBackup(dataDir, peopleList) {
  const files = [];
  let posts = [];
  try {
    const raw = await readFile(join(dataDir, "posts.json"));
    posts = JSON.parse(raw.toString("utf8"));
    files.push({ name: "posts.json", data: raw });
  } catch { files.push({ name: "posts.json", data: "[]\n" }); }
  try { files.push({ name: "sprint.json", data: await readFile(join(dataDir, "sprint.json")) }); } catch { /* no races yet */ }
  let media = [];
  try { media = (await readdir(join(dataDir, "media"))).filter((n) => MEDIA_NAME.test(n)).sort(); } catch { /* no photos yet */ }
  for (const n of media) files.push({ name: `media/${n}`, data: await readFile(join(dataDir, "media", n)) });
  files.push({ name: "people.json", data: JSON.stringify(peopleList.map(({ name, username, role, created }) => ({ name, username, role, created })), null, 2) + "\n" });
  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace("T", " ");
  files.unshift({ name: "README.txt", data: README(stamp, { posts: Array.isArray(posts) ? posts.length : 0, media: media.length }) });
  return { zip: makeZip(files, now), name: `cyblime-backup-${now.toISOString().slice(0, 10)}.zip` };
}
