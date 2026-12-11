import { createHmac } from "node:crypto";
import { config } from "../config.mjs";

// Pluggable client-database handoff. CMS_PROVIDER = "webhook" | "none".
//
// "webhook" POSTs a signed JSON event to CMS_WEBHOOK_URL. The CMS upserts by
// client.email (lowercased): create the client if new, otherwise update only
// the fields that arrived non-empty. Signature header:
//   X-Lynx-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with CMS_WEBHOOK_SECRET>
// Reject events older than 5 minutes to block replays.
//
// This app also keeps its own copy of each client (clients/<hash>) so the
// studio works even before the CMS exists.
export async function pushToCms(event) {
  const provider = config.cmsProvider();
  if (provider !== "webhook") return { ok: true, skipped: "CMS_PROVIDER is none" };
  const url = config.cmsWebhookUrl();
  const secret = config.cmsWebhookSecret();
  if (!url || !secret) return { ok: false, error: "CMS_WEBHOOK_URL / CMS_WEBHOOK_SECRET missing" };
  if (!url.startsWith("https://")) return { ok: false, error: "CMS_WEBHOOK_URL must be https" };

  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lynx-signature": `t=${t},v1=${sig}`, "x-lynx-event": event.type },
    body,
  });
  return res.ok ? { ok: true } : { ok: false, error: `CMS ${res.status}` };
}

// Upsert rule used for the local copy (and documented for the CMS):
// non-empty incoming values win; empty ones never erase what's there.
// sms_opt_in follows the latest submission, since consent can be withdrawn.
export function mergeClient(existing, incoming, now = new Date().toISOString()) {
  const out = { ...(existing || {}) };
  for (const [k, v] of Object.entries(incoming)) {
    if (k === "sms_opt_in") continue;
    if (v !== "" && v !== null && v !== undefined) out[k] = v;
  }
  out.sms_opt_in = Boolean(incoming.sms_opt_in);
  out.sms_opt_in_at = incoming.sms_opt_in ? now : existing?.sms_opt_in_at || null;
  out.created_at = existing?.created_at || now;
  out.updated_at = now;
  out.services = Array.from(new Set([...(existing?.services || []), "free-redesign"]));
  return out;
}
