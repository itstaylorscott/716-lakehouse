import { config as cfg } from "../../lib/config.mjs";
import { verifyTallySignature, normalizeSubmission } from "../../lib/tally.mjs";
import { saveSubmission } from "../../lib/requests.mjs";
import { internalKey } from "../../lib/auth.mjs";
import { json, readBody } from "../../lib/util.mjs";

// Tally webhook: POST /api/intake
export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const secret = cfg.tallySigningSecret();
  if (!secret) return json({ error: "intake not configured" }, 503);

  let raw;
  try {
    raw = new TextDecoder().decode(await readBody(req, 512 * 1024));
  } catch (e) {
    return json({ error: "too large" }, e.status || 400);
  }
  if (!verifyTallySignature(raw, req.headers.get("tally-signature"), secret)) {
    return json({ error: "bad signature" }, 401);
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (payload?.data?.formId && payload.data.formId !== cfg.tallyFormId()) {
    return json({ ignored: "different form" }, 200);
  }

  let normalized;
  try {
    normalized = normalizeSubmission(payload);
  } catch (e) {
    console.warn("intake rejected:", e.message);
    return json({ error: "unusable submission" }, 422);
  }

  const saved = await saveSubmission(normalized);
  if (!saved.duplicate) {
    // Hand photos + AI off to the background function (runs up to 15 min).
    try {
      const base = cfg.siteUrl() || new URL(req.url).origin;
      await fetch(`${base}/.netlify/functions/assess-background`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-key": internalKey(cfg.sessionSecret()) },
        body: JSON.stringify({ id: saved.id }),
      });
    } catch (e) {
      // The request is saved either way; Taylor can press "Run AI first look" in the studio.
      console.error("could not start assessment:", e.message);
    }
  }
  return json({ ok: true, duplicate: saved.duplicate });
};

export const config = { path: "/api/intake" };
