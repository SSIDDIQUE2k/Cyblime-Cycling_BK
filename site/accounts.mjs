// Admin accounts: personal logins, two-step sign-in (authenticator app + recovery codes),
// and club-wide sign-in settings. Stored in DATA_DIR/admins.json (owner-only file permissions).
import { readFile, writeFile, mkdir, rename, chmod } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, scrypt as _scrypt, timingSafeEqual, createHmac, createHash } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(_scrypt);
const DATA = process.env.DATA_DIR || (existsSync("/data") ? "/data" : join(process.cwd(), "data"));
const FILE = join(DATA, "admins.json");
const KEY_FILE = join(DATA, "session.key");
export const OWNER = { id: "owner", name: "Club owner", username: "", role: "owner", v: 0 };

// ---------- storage ----------
let cache = null;
async function load() {
  if (cache) return cache;
  let raw = null;
  try { raw = JSON.parse(await readFile(FILE, "utf8")); } catch {}
  // version 1 was a bare list of people; version 2 adds club-wide settings
  if (Array.isArray(raw)) raw = { users: raw };
  if (!raw || typeof raw !== "object") raw = {};
  cache = {
    users: Array.isArray(raw.users) ? raw.users : [],
    settings: { clubLogin: true, require2fa: false, ...(raw.settings || {}) },
  };
  return cache;
}
async function save(db) {
  await mkdir(DATA, { recursive: true });
  const tmp = `${FILE}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify({ schema: 2, ...db }, null, 2), { mode: 0o600 });
  await rename(tmp, FILE);
  cache = db;
}

// The key that signs sign-in cookies. Random, kept on the volume, never derived from a password,
// so a leaked club password can't be used to forge someone else's session.
let secret = null;
export async function sessionSecret() {
  if (secret) return secret;
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) return (secret = Buffer.from(process.env.SESSION_SECRET));
  try { secret = Buffer.from((await readFile(KEY_FILE, "utf8")).trim(), "hex"); } catch {}
  if (!secret || secret.length < 32) {
    secret = randomBytes(32);
    try { await mkdir(DATA, { recursive: true }); await writeFile(KEY_FILE, secret.toString("hex"), { mode: 0o600 }); await chmod(KEY_FILE, 0o600); } catch {}
  }
  return secret;
}

// ---------- passwords ----------
export const cleanUsername = (s) => String(s || "").trim().toLowerCase();
const validUsername = (u) => /^[a-z0-9._-]{3,30}$/.test(u);
async function hash(pw) {
  const salt = randomBytes(16);
  const key = await scrypt(String(pw), salt, 32);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}
async function verify(pw, stored) {
  const [s, k] = String(stored || "").split(":");
  if (!s || !k) return false;
  const key = await scrypt(String(pw), Buffer.from(s, "hex"), 32);
  const want = Buffer.from(k, "hex");
  return want.length === key.length && timingSafeEqual(key, want);
}
function tempPassword() {
  const words = ["ride", "loop", "park", "hill", "pace", "spin", "gear", "lane", "sprint", "climb", "wheel", "pedal", "bridge", "river", "boardwalk", "meadow"];
  const b = randomBytes(8);
  const tail = randomBytes(3).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x");
  return `${words[b[0] % 16]}-${words[b[1] % 16]}-${1000 + (b.readUInt16BE(2) % 9000)}-${words[b[4] % 16]}-${tail}`;
}

// ---------- two-step sign-in (RFC 6238 time codes) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of String(s).replace(/=+$/, "").toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totpAt(secretB32, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", unbase32(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const stepNow = (ms = Date.now()) => Math.floor(ms / 30000);
// accepts the current code and one either side (clock drift); each code works once
function checkTotp(u, code, now = Date.now()) {
  code = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code) || !u.totp) return false;
  for (const d of [0, -1, 1]) {
    const s = stepNow(now) + d;
    if (s <= (u.totpStep || 0)) continue;
    const want = Buffer.from(totpAt(u.totp, s)), got = Buffer.from(code);
    if (timingSafeEqual(want, got)) { u.totpStep = s; return true; }
  }
  return false;
}
const codeHash = (c) => createHash("sha256").update(`cyblime-recovery:${String(c).toLowerCase().replace(/[^a-z0-9]/g, "")}`).digest("hex");
function recoveryCodes() {
  return Array.from({ length: 10 }, () => { const s = base32(randomBytes(5)).toLowerCase(); return `${s.slice(0, 4)}-${s.slice(4, 8)}`; });
}

// ---------- people ----------
const pub = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, created: u.created, mustChange: !!u.mustChange, twoStep: !!u.totp, recoveryLeft: (u.recovery || []).length });
export class AccountError extends Error {}

export async function settings() { return { ...(await load()).settings }; }
export async function people() { return (await load()).users.map(pub); }
export async function findById(id) { return id === "owner" ? OWNER : (await load()).users.find((u) => u.id === id) || null; }

export async function findByUsername(username) { return (await load()).users.find((x) => x.username === cleanUsername(username)) || null; }

export async function checkLogin(username, password) {
  const u = (await load()).users.find((x) => x.username === cleanUsername(username));
  if (!u) { await hash("timing-pad"); return null; }
  return (await verify(password, u.hash)) ? u : null;
}

// second step: a 6-digit app code, or one of the recovery codes (used up once spent)
export async function checkSecondStep(id, code) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u || !u.totp) return null;
  if (checkTotp(u, code)) { await save(db); return { user: u, recovery: false }; }
  const h = codeHash(code);
  const i = (u.recovery || []).findIndex((x) => x === h);
  if (i >= 0) { u.recovery.splice(i, 1); await save(db); return { user: u, recovery: true }; }
  return null;
}

export async function addPerson({ name, username, role }) {
  name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  username = cleanUsername(username);
  if (!name) throw new AccountError("Add their name.");
  if (!validUsername(username)) throw new AccountError("Usernames are 3 to 30 letters, numbers, dots, dashes or underscores.");
  if (role !== "owner" && role !== "editor") role = "editor";
  const db = await load();
  if (db.users.some((u) => u.username === username)) throw new AccountError("Someone already has that username.");
  if (db.users.length >= 50) throw new AccountError("That's the most people the site allows.");
  const pw = tempPassword();
  const u = { id: randomBytes(6).toString("hex"), name, username, role, hash: await hash(pw), v: 1, mustChange: true, created: new Date().toISOString() };
  db.users.push(u);
  await save(db);
  return { person: pub(u), password: pw };
}

// a lost phone or forgotten password: new temporary password, two-step turned off, signed out everywhere
export async function resetPerson(id) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u) throw new AccountError("That person was removed.");
  if (!db.settings.clubLogin && u.role === "owner" && u.totp && !db.users.some((x) => x !== u && x.role === "owner" && x.totp)) throw new AccountError("This is the only owner with two-step sign-in while the club password is off. Turn the club password back on first.");
  const pw = tempPassword();
  u.hash = await hash(pw); u.v = (u.v || 1) + 1; u.mustChange = true;
  delete u.totp; delete u.totpPending; delete u.totpStep; delete u.recovery;
  await save(db);
  return { person: pub(u), password: pw };
}

export async function removePerson(id) {
  const db = await load();
  if (!db.users.some((u) => u.id === id)) throw new AccountError("That person was already removed.");
  const left = db.users.filter((u) => u.id !== id);
  if (!db.settings.clubLogin && !left.some((u) => u.role === "owner" && u.totp)) throw new AccountError("Keep at least one owner with two-step sign-in while the club password is turned off.");
  db.users = left;
  await save(db);
}

export async function changeOwnPassword(id, current, next) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u) throw new AccountError("The club password can only be changed in Railway.");
  if (!(await verify(current, u.hash))) throw new AccountError("Your current password isn't right.");
  next = String(next || "");
  if (next.length < 10) throw new AccountError("Use at least 10 characters for your new password.");
  if (next.trim().length < 8) throw new AccountError("Your password needs at least 8 real characters, not just spaces.");
  if (next === String(current)) throw new AccountError("Pick a password you haven't used here before.");
  u.hash = await hash(next); u.v = (u.v || 1) + 1; u.mustChange = false;
  await save(db);
  return u;
}

export async function startTwoStep(id) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u) throw new AccountError("Two-step sign-in is for personal logins. Sign in with your own username.");
  if (u.totp) throw new AccountError("Two-step sign-in is already on.");
  u.totpPending = base32(randomBytes(20));
  await save(db);
  const label = encodeURIComponent(`CyBlime:${u.username}`);
  return { secret: u.totpPending, uri: `otpauth://totp/${label}?secret=${u.totpPending}&issuer=CyBlime&algorithm=SHA1&digits=6&period=30` };
}

export async function finishTwoStep(id, code) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u || !u.totpPending) throw new AccountError("Start the setup again.");
  const probe = { totp: u.totpPending, totpStep: 0 };
  if (!checkTotp(probe, code)) throw new AccountError("That code didn't match. Check the time on your phone and try the newest code.");
  const codes = recoveryCodes();
  u.totp = u.totpPending; u.totpStep = probe.totpStep; delete u.totpPending;
  u.recovery = codes.map(codeHash);
  u.v = (u.v || 1) + 1; // other devices sign in again
  await save(db);
  return { user: u, codes };
}

export async function newRecoveryCodes(id, code) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u || !u.totp) throw new AccountError("Turn on two-step sign-in first.");
  if (!checkTotp(u, code)) throw new AccountError("That code didn't match.");
  const codes = recoveryCodes();
  u.recovery = codes.map(codeHash);
  await save(db);
  return codes;
}

export async function turnOffTwoStep(id, password, code) {
  const db = await load();
  const u = db.users.find((x) => x.id === id);
  if (!u || !u.totp) throw new AccountError("Two-step sign-in is already off.");
  if (db.settings.require2fa) throw new AccountError("Two-step sign-in is required for everyone, so it can't be turned off.");
  if (!(await verify(password, u.hash))) throw new AccountError("Your password isn't right.");
  if (!checkTotp(u, code)) throw new AccountError("That code didn't match.");
  if (!db.settings.clubLogin && u.role === "owner" && !db.users.some((x) => x !== u && x.role === "owner" && x.totp)) throw new AccountError("Another owner needs two-step sign-in before you turn yours off, because the club password is off.");
  delete u.totp; delete u.totpStep; delete u.recovery;
  u.v = (u.v || 1) + 1;
  await save(db);
  return u;
}

export async function updateSettings(next) {
  const db = await load();
  const s = { ...db.settings };
  if (typeof next.clubLogin === "boolean") s.clubLogin = next.clubLogin;
  if (typeof next.require2fa === "boolean") s.require2fa = next.require2fa;
  // never lock everyone out: the club password can only go off once an owner has two-step sign-in
  if (!s.clubLogin && !db.users.some((u) => u.role === "owner" && u.totp)) throw new AccountError("Before turning off the club password, add an owner account and turn on its two-step sign-in.");
  db.settings = s;
  await save(db);
  return { ...s };
}
