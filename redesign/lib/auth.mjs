import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash } from "node:crypto";

// ---------- password hashing (scrypt) ----------
// Stored format: scrypt$N$r$p$saltB64$hashB64
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password) {
  if (typeof password !== "string" || password.length < 12) throw new Error("password must be at least 12 characters");
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password, stored) {
  if (typeof password !== "string" || !password || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  let actual;
  try {
    actual = scryptSync(password.slice(0, 1024), Buffer.from(saltB64, "base64"), expected.length, {
      N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
    });
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---------- signed session cookie ----------
export const SESSION_COOKIE = "__Host-lynx_studio";
export const SESSION_HOURS = 12;

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const sign = (data, secret) => createHmac("sha256", secret).update(data).digest("base64url");

function assertSecret(secret) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
}

export function createSession(secret, now = Date.now()) {
  assertSecret(secret);
  const payload = b64url(JSON.stringify({ sub: "studio", iat: now, exp: now + SESSION_HOURS * 3600_000, n: b64url(randomBytes(9)) }));
  return `${payload}.${sign(payload, secret)}`;
}

export function readSession(token, secret, now = Date.now()) {
  if (!token || !secret || secret.length < 32) return null;
  const [payload, sig] = String(token).split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (data.sub !== "studio" || typeof data.exp !== "number" || data.exp < now) return null;
    return data;
  } catch {
    return null;
  }
}

export function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function getCookie(req, name) {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// ---------- CSRF ----------
// Mutations need the custom header (which a cross-site form can't send) AND a
// same-origin Origin header. SameSite=Strict on the cookie is a third layer.
export function isSameOriginMutation(req, siteUrl) {
  if (req.headers.get("x-lynx-studio") !== "1") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([new URL(req.url).origin]);
  if (siteUrl) {
    try { allowed.add(new URL(siteUrl).origin); } catch { /* ignore */ }
  }
  return allowed.has(origin);
}

// ---------- report tokens ----------
// The homeowner's link carries a random token; only its SHA-256 is stored.
export function newReportToken() {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

// Derived key for internal calls (intake -> background assessment).
export function internalKey(secret) {
  assertSecret(secret);
  return createHmac("sha256", secret).update("internal-call-v1").digest("base64url");
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
