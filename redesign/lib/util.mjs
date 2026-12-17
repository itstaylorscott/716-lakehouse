import { createHash, randomBytes } from "node:crypto";
import { store } from "./store.mjs";

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const newId = () => randomBytes(12).toString("base64url");

export const emailKey = (email) => createHash("sha256").update(String(email).toLowerCase()).digest("hex").slice(0, 40);

export function clientIp(req, context) {
  return context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
}

// Read a request body with a hard size cap (bytes).
export async function readBody(req, maxBytes) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > maxBytes) throw Object.assign(new Error("too large"), { status: 413 });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length > maxBytes) throw Object.assign(new Error("too large"), { status: 413 });
  return buf;
}

// ---------- rate limiting (fixed window, stored in Blobs) ----------
export async function rateLimit(key, limit, windowSeconds, now = Date.now()) {
  const s = store();
  const bucket = Math.floor(now / (windowSeconds * 1000));
  const k = `ratelimit/${createHash("sha256").update(key).digest("hex").slice(0, 32)}-${bucket}`;
  const cur = (await s.getJSON(k)) || { n: 0 };
  cur.n += 1;
  await s.setJSON(k, cur);
  return cur.n <= limit;
}

// ---------- images ----------
// Identify by magic bytes, never by file name or declared type.
export function sniffImage(bytes) {
  const b = bytes;
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  const brand = String.fromCharCode(b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11]);
  if (brand.startsWith("ftyp") && /heic|heix|mif1|msf1|hevc/.test(brand.slice(4))) return "image/heic";
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  return null;
}

// ---------- 3-day clock ----------
export function dueAt(submittedAt, hours) {
  const t = Date.parse(submittedAt);
  return new Date((Number.isFinite(t) ? t : Date.now()) + hours * 3600_000).toISOString();
}

export function hoursLeft(due, now = Date.now()) {
  return Math.round((Date.parse(due) - now) / 360_000) / 10;
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
