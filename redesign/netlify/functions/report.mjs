import { requestForToken, reportView, getFile } from "../../lib/requests.mjs";
import { json, rateLimit, clientIp } from "../../lib/util.mjs";

// Homeowner report API: /api/report and /api/report/image?n=
// The token travels in the Authorization header (the page reads it from the
// URL fragment, which browsers never send to servers or put in Referer).
export async function handle(req, context = {}) {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  const ip = clientIp(req, context);
  if (!(await rateLimit(`report:${ip}`, 120, 600))) return json({ error: "slow down" }, 429);

  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const r = await requestForToken(token);
  if (!r) return json({ error: "This link has expired or isn't valid. Text 716-640-6060 for a fresh one." }, 404);

  const url = new URL(req.url);
  if (url.pathname.endsWith("/image")) {
    const f = await getFile(r.id, "rendering", url.searchParams.get("n"));
    if (!f) return json({ error: "not found" }, 404);
    return new Response(f.bytes, {
      headers: { "content-type": f.type, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  }
  return json({ report: reportView(r) });
}

export default (req, context) => handle(req, context);
export const config = { path: ["/api/report", "/api/report/image"] };
