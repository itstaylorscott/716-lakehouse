import { config as cfg } from "../../lib/config.mjs";
import {
  verifyPassword, createSession, readSession, sessionCookie, clearSessionCookie,
  getCookie, SESSION_COOKIE, isSameOriginMutation, internalKey,
} from "../../lib/auth.mjs";
import {
  listRequests, getRequest, studioView, studioSummary, updateRequest,
  addRendering, removeRendering, getFile, deliver, MAX_RENDERING_BYTES,
} from "../../lib/requests.mjs";
import { json, readBody, rateLimit, clientIp, hoursLeft } from "../../lib/util.mjs";

// Studio API for Taylor: /api/studio/*
// Every route except login requires a valid signed session cookie, checked here on the server.
export async function handle(req, context = {}) {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/studio\/?/, "");
  const method = req.method;
  const secret = cfg.sessionSecret();
  if (!secret || secret.length < 32 || !cfg.adminPasswordHash()) return json({ error: "studio not configured" }, 503);

  const mutation = method !== "GET" && method !== "HEAD";
  if (mutation && !isSameOriginMutation(req, cfg.siteUrl())) return json({ error: "forbidden" }, 403);

  if (route === "login" && method === "POST") {
    const ip = clientIp(req, context);
    const okIp = await rateLimit(`login:${ip}`, 5, 900);
    const okAll = await rateLimit("login:all", 50, 900);
    if (!okIp || !okAll) return json({ error: "too many attempts, try again in 15 minutes" }, 429);
    const body = await req.json().catch(() => ({}));
    if (!verifyPassword(body?.password, cfg.adminPasswordHash())) {
      console.warn(`studio login failed from ${ip}`);
      return json({ error: "wrong password" }, 401);
    }
    console.log(`studio login from ${ip}`);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(createSession(secret)) });
  }

  const session = readSession(getCookie(req, SESSION_COOKIE), secret);
  if (!session) return json({ error: "sign in" }, 401);

  if (route === "logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  if (route === "me" && method === "GET") return json({ ok: true, expires: session.exp, booking_url: cfg.calendlyUrl(), turnaround_hours: cfg.turnaroundHours() });

  if (route === "requests" && method === "GET") {
    const all = await listRequests();
    return json({ requests: all.map((r) => ({ ...studioSummary(r), hours_left: hoursLeft(r.due_at) })) });
  }

  const id = url.searchParams.get("id");

  if (route === "request" && method === "GET") {
    const r = await getRequest(id);
    return r ? json({ request: { ...studioView(r), hours_left: hoursLeft(r.due_at) } }) : json({ error: "not found" }, 404);
  }

  if (route === "request" && method === "POST") {
    const patch = await req.json().catch(() => ({}));
    const r = await updateRequest(id, patch || {});
    return r ? json({ request: studioView(r) }) : json({ error: "not found" }, 404);
  }

  if (route === "rendering" && method === "POST") {
    let bytes;
    try {
      bytes = await readBody(req, MAX_RENDERING_BYTES);
    } catch (e) {
      return json({ error: "image must be under 6 MB" }, e.status || 400);
    }
    const out = await addRendering(id, bytes, url.searchParams.get("caption"));
    return out.error ? json({ error: out.error }, out.status) : json(out);
  }

  if (route === "rendering" && method === "DELETE") {
    const r = await removeRendering(id, url.searchParams.get("n"));
    return r ? json({ request: studioView(r) }) : json({ error: "not found" }, 404);
  }

  if (route === "file" && method === "GET") {
    const kind = url.searchParams.get("kind");
    const f = await getFile(id, kind, url.searchParams.get("n"));
    if (!f) return json({ error: "not found" }, 404);
    const inline = f.type.startsWith("image/") && f.type !== "image/heic";
    return new Response(f.bytes, {
      headers: {
        "content-type": f.type,
        "content-disposition": inline ? "inline" : `attachment; filename="${kind}-${Number(url.searchParams.get("n"))}${f.type === "application/pdf" ? ".pdf" : ".heic"}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (route === "reassess" && method === "POST") {
    const r = await getRequest(id);
    if (!r) return json({ error: "not found" }, 404);
    const base = cfg.siteUrl() || url.origin;
    await fetch(`${base}/.netlify/functions/assess-background`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-key": internalKey(secret) },
      body: JSON.stringify({ id, photos: true }),
    }).catch(() => {});
    return json({ ok: true });
  }

  if (route === "deliver" && method === "POST") {
    const out = await deliver(id);
    return out.error ? json({ error: out.error }, out.status) : json(out);
  }

  return json({ error: "not found" }, 404);
}

export default (req, context) => handle(req, context);
export const config = { path: "/api/studio/*" };
