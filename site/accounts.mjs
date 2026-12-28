// Admin accounts: each person signs in with their own username and password.
// The club password (ADMIN_PASSWORD) still works as the owner's key.
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(_scrypt);
const DATA = process.env.DATA_DIR || (existsSync("/data") ? "/data" : join(process.cwd(), "data"));
const FILE = join(DATA, "admins.json");
export const OWNER = { id: "owner", name: "Club owner", username: "", role: "owner", v: 0 };

let cache = null;
async function load() {
  if (cache) return cache;
  try { cache = JSON.parse(await readFile(FILE, "utf8")); } catch { cache = []; }
  if (!Array.isArray(cache)) cache = [];
  return cache;
}
async function save(list) {
  await mkdir(DATA, { recursive: true });
  const tmp = `${FILE}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(list, null, 2));
  await rename(tmp, FILE);
  cache = list;
}

export const cleanUsername = (s) => String(s || "").trim().toLowerCase();
const validUsername = (u) => /^[a-z0-9._-]{3,30}$/.test(u);

async function hash(pw) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}
async function verify(pw, stored) {
  const [s, k] = String(stored || "").split(":");
  if (!s || !k) return false;
  const key = await scrypt(String(pw), Buffer.from(s, "hex"), 32);
  const want = Buffer.from(k, "hex");
  return want.length === key.length && timingSafeEqual(key, want);
}
// a readable temporary password, e.g. "ride-park-7342-hill-k9q"
function tempPassword() {
  const words = ["ride", "loop", "park", "hill", "pace", "spin", "gear", "lane", "sprint", "climb", "wheel", "pedal", "bridge", "river", "boardwalk", "meadow"];
  const b = randomBytes(8);
  const tail = randomBytes(3).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x");
  return `${words[b[0] % 16]}-${words[b[1] % 16]}-${1000 + (b.readUInt16BE(2) % 9000)}-${words[b[4] % 16]}-${tail}`;
}

const pub = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, created: u.created, mustChange: !!u.mustChange });

export async function people() { return (await load()).map(pub); }
export async function findById(id) { return id === "owner" ? OWNER : (await load()).find((u) => u.id === id) || null; }

export async function checkLogin(username, password) {
  const u = (await load()).find((x) => x.username === cleanUsername(username));
  if (!u) { await hash("timing-pad"); return null; }
  return (await verify(password, u.hash)) ? u : null;
}

export class AccountError extends Error {}

export async function addPerson({ name, username, role }) {
  name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  username = cleanUsername(username);
  if (!name) throw new AccountError("Add their name.");
  if (!validUsername(username)) throw new AccountError("Usernames are 3 to 30 letters, numbers, dots, dashes or underscores.");
  if (role !== "owner" && role !== "editor") role = "editor";
  const list = [...(await load())];
  if (list.some((u) => u.username === username)) throw new AccountError("Someone already has that username.");
  if (list.length >= 50) throw new AccountError("That's the most people the site allows.");
  const pw = tempPassword();
  const u = { id: randomBytes(6).toString("hex"), name, username, role, hash: await hash(pw), v: 1, mustChange: true, created: new Date().toISOString() };
  list.push(u);
  await save(list);
  return { person: pub(u), password: pw };
}

export async function resetPerson(id) {
  const list = [...(await load())];
  const u = list.find((x) => x.id === id);
  if (!u) throw new AccountError("That person was removed.");
  const pw = tempPassword();
  u.hash = await hash(pw); u.v = (u.v || 1) + 1; u.mustChange = true;
  await save(list);
  return { person: pub(u), password: pw };
}

export async function removePerson(id) {
  const list = await load();
  if (!list.some((u) => u.id === id)) throw new AccountError("That person was already removed.");
  await save(list.filter((u) => u.id !== id));
}

export async function changeOwnPassword(id, current, next) {
  const list = [...(await load())];
  const u = list.find((x) => x.id === id);
  if (!u) throw new AccountError("The club password can only be changed in Railway.");
  if (!(await verify(current, u.hash))) throw new AccountError("Your current password isn't right.");
  next = String(next || "");
  if (next.length < 10) throw new AccountError("Use at least 10 characters for your new password.");
  u.hash = await hash(next); u.v = (u.v || 1) + 1; u.mustChange = false;
  await save(list);
  return u;
}
