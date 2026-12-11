import { store, safeId } from "./store.mjs";
import { config } from "./config.mjs";
import { newId, emailKey, dueAt, sniffImage, escapeHtml } from "./util.mjs";
import { mergeClient, pushToCms } from "./providers/cms.mjs";
import { sendEmail } from "./providers/email.mjs";
import { sendSms } from "./providers/sms.mjs";
import { newReportToken, hashToken } from "./auth.mjs";
import { isAllowedTallyFileUrl } from "./tally.mjs";
import { runAssessment } from "./ai.mjs";

const reqKey = (id) => `requests/${id}.json`;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_RENDERING_BYTES = 6 * 1024 * 1024;

// ---------- intake ----------
export async function saveSubmission({ client, request, files }, now = new Date()) {
  const s = store();
  const subKey = `by-submission/${encodeURIComponent(request.tally_submission_id || request.tally_event_id || newId())}`;
  const already = await s.getJSON(subKey);
  if (already?.id) return { id: already.id, duplicate: true };

  const ck = emailKey(client.email);
  const existing = await s.getJSON(`clients/${ck}.json`);
  const merged = mergeClient(existing, client, now.toISOString());
  const id = newId();
  merged.redesign_request_ids = Array.from(new Set([...(existing?.redesign_request_ids || []), id]));
  await s.setJSON(`clients/${ck}.json`, merged);

  const record = {
    id,
    status: "new",
    client_key: ck,
    client: { ...client },
    ...request,
    created_at: now.toISOString(),
    due_at: dueAt(request.submitted_at, config.turnaroundHours()),
    photos: [],
    renderings: [],
    plan: { headline: "", body: "" },
    private_notes: "",
    ai: { status: "pending" },
    history: [{ at: now.toISOString(), event: "submitted" }],
    _private: { source_files: files },
  };
  await s.setJSON(reqKey(id), record);
  await s.setJSON(subKey, { id });

  const cms = await pushToCms({
    type: "client.upserted",
    occurred_at: now.toISOString(),
    client: merged,
    redesign_request: { id, status: "new", due_at: record.due_at, ...request },
  }).catch((e) => ({ ok: false, error: e.message }));
  if (!cms.ok) await addHistory(id, `cms push failed: ${cms.error}`);

  return { id, duplicate: false, existingClient: Boolean(existing) };
}

export async function getRequest(id) {
  if (!safeId(id)) return null;
  return store().getJSON(reqKey(id));
}

export async function putRequest(r) {
  await store().setJSON(reqKey(r.id), r);
}

async function addHistory(id, event) {
  const r = await getRequest(id);
  if (!r) return;
  r.history = [...(r.history || []), { at: new Date().toISOString(), event: String(event).slice(0, 300) }].slice(-100);
  await putRequest(r);
}

export async function listRequests() {
  const keys = await store().list("requests/");
  const all = await Promise.all(keys.map((k) => store().getJSON(k)));
  return all.filter(Boolean).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
}

// What the studio (Taylor) sees. Never includes Tally's tokenized file URLs.
export function studioView(r) {
  const { _private, ...rest } = r;
  return rest;
}

export function studioSummary(r) {
  return {
    id: r.id,
    status: r.status,
    name: `${r.client.first_name} ${r.client.last_name}`.trim(),
    town: [r.client.address_city, r.client.address_state].filter(Boolean).join(", "),
    spaces: r.spaces,
    rental_status: r.rental_status,
    photo_count: r.photos.length,
    rendering_count: r.renderings.length,
    ai_status: r.ai?.status,
    created_at: r.created_at,
    due_at: r.due_at,
    delivered_at: r.delivered_at || null,
  };
}

// What the homeowner sees on their report. Deliberately small: no email,
// phone, street address, private notes or AI notes.
export function reportView(r) {
  return {
    first_name: r.client.first_name,
    town: [r.client.address_city, r.client.address_state].filter(Boolean).join(", "),
    spaces: r.spaces,
    rental_status: r.rental_status,
    headline: r.plan.headline,
    body: r.plan.body,
    renderings: r.renderings.map((x, i) => ({ n: i, caption: x.caption })),
    booking_url: config.calendlyUrl(),
    phone: config.businessPhone(),
    delivered_at: r.delivered_at,
  };
}

// ---------- photos + AI (runs in the background function) ----------
export async function ingestPhotos(id, fetchImpl = fetch) {
  const r = await getRequest(id);
  if (!r) throw new Error("request not found");
  const files = r._private?.source_files || [];
  const s = store();
  const kept = [];
  const notes = [];
  for (const [i, f] of files.entries()) {
    if (!isAllowedTallyFileUrl(f.url)) { notes.push(`skipped file ${i + 1}: unexpected host`); continue; }
    try {
      const res = await fetchImpl(f.url, { redirect: "error", signal: AbortSignal.timeout(20000) });
      if (!res.ok) { notes.push(`file ${i + 1}: HTTP ${res.status}`); continue; }
      const len = Number(res.headers.get("content-length") || 0);
      if (len > MAX_PHOTO_BYTES) { notes.push(`file ${i + 1}: too large`); continue; }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_PHOTO_BYTES) { notes.push(`file ${i + 1}: too large`); continue; }
      const type = sniffImage(bytes);
      if (!type) { notes.push(`file ${i + 1}: not an image or PDF`); continue; }
      const key = `photos/${id}/${kept.length}`;
      await s.setBytes(key, bytes, { type });
      kept.push({ key, name: f.name, mediaType: type, size: bytes.length });
    } catch (e) {
      notes.push(`file ${i + 1}: ${e.name === "TimeoutError" ? "timed out" : "download failed"}`);
    }
  }
  const fresh = await getRequest(id);
  fresh.photos = kept;
  // Drop the tokenized URLs once copied (they never expire on Tally's side).
  fresh._private = { ...fresh._private, source_files: [] };
  fresh.history.push({ at: new Date().toISOString(), event: `photos copied: ${kept.length}/${files.length}${notes.length ? ` (${notes.join("; ")})` : ""}` });
  await putRequest(fresh);
  return { kept: kept.length, notes };
}

export async function assess(id, deps = {}) {
  const r = await getRequest(id);
  if (!r) throw new Error("request not found");
  r.ai = { status: "running", started_at: new Date().toISOString() };
  if (r.status === "new") r.status = "assessing";
  await putRequest(r);

  const photos = [];
  for (const p of r.photos) {
    const b = await store().getBytes(p.key);
    if (b) photos.push({ name: p.name, mediaType: p.mediaType, bytes: b.bytes });
  }
  let result;
  try {
    result = await runAssessment({ request: r, client: r.client, photos }, deps);
  } catch (e) {
    result = { status: "error", reason: e.status ? `API ${e.status}` : "request failed" };
  }
  const fresh = await getRequest(id);
  fresh.ai = { ...result, finished_at: new Date().toISOString() };
  if (fresh.status === "assessing") fresh.status = "ready_for_design";
  fresh.history.push({ at: new Date().toISOString(), event: `ai first look: ${result.status}` });
  await putRequest(fresh);
  return result;
}

// ---------- studio edits ----------
const STATUSES = new Set(["new", "assessing", "ready_for_design", "designing", "delivered", "archived"]);

export async function updateRequest(id, patch) {
  const r = await getRequest(id);
  if (!r) return null;
  if (typeof patch.status === "string" && STATUSES.has(patch.status)) r.status = patch.status;
  if (typeof patch.headline === "string") r.plan.headline = patch.headline.slice(0, 200);
  if (typeof patch.body === "string") r.plan.body = patch.body.slice(0, 20000);
  if (typeof patch.private_notes === "string") r.private_notes = patch.private_notes.slice(0, 20000);
  r.updated_at = new Date().toISOString();
  await putRequest(r);
  return r;
}

export async function addRendering(id, bytes, caption) {
  const r = await getRequest(id);
  if (!r) return { error: "not found", status: 404 };
  if (r.renderings.length >= 30) return { error: "30 renderings max", status: 400 };
  const type = sniffImage(bytes);
  if (!["image/jpeg", "image/png", "image/webp"].includes(type)) return { error: "upload a JPG, PNG or WebP image", status: 415 };
  const key = `renderings/${id}/${newId()}`;
  await store().setBytes(key, bytes, { type });
  r.renderings.push({ key, caption: String(caption || "").slice(0, 200), mediaType: type, size: bytes.length });
  if (["new", "assessing", "ready_for_design"].includes(r.status)) r.status = "designing";
  await putRequest(r);
  return { ok: true, count: r.renderings.length };
}

export async function removeRendering(id, index) {
  const r = await getRequest(id);
  if (!r) return null;
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= r.renderings.length) return r;
  const [gone] = r.renderings.splice(i, 1);
  await store().del(gone.key);
  await putRequest(r);
  return r;
}

export async function getFile(id, kind, n) {
  const r = await getRequest(id);
  if (!r) return null;
  const list = kind === "photo" ? r.photos : kind === "rendering" ? r.renderings : null;
  const item = list?.[Number(n)];
  if (!item || !Number.isInteger(Number(n))) return null;
  const b = await store().getBytes(item.key);
  return b ? { bytes: b.bytes, type: item.mediaType } : null;
}

// ---------- delivery ----------
export async function deliver(id, now = new Date()) {
  const r = await getRequest(id);
  if (!r) return { error: "not found", status: 404 };
  if (!r.plan.body.trim()) return { error: "write the plan before sending", status: 400 };
  if (!r.renderings.length) return { error: "add at least one rendering before sending", status: 400 };

  const s = store();
  if (r.report?.token_hash) await s.del(`reports/${r.report.token_hash}.json`); // revoke the old link
  const token = newReportToken();
  const token_hash = hashToken(token);
  const expires_at = new Date(now.getTime() + config.reportTtlDays() * 86400_000).toISOString();
  await s.setJSON(`reports/${token_hash}.json`, { id, expires_at });

  const link = `${config.siteUrl()}/report/#t=${token}`;
  const first = r.client.first_name || "there";
  const booking = config.calendlyUrl();

  const email = await sendEmail({
    to: r.client.email,
    subject: `${first}, your Lynx Designs redesign is ready`,
    text: `Hi ${first},\n\nYour free redesign is ready: ${link}\n\nWhen you're ready, book a free walkthrough and I'll bring the renderings: ${booking}\n\nLynx Designs has a dedicated crew, from painters to architects to plumbers, and I'll project-manage the job no matter how big or small.\n\nTaylor Scott · Lynx Designs\n${config.businessPhone()}`,
    html: reportEmailHtml({ first, link, booking, headline: r.plan.headline }),
  }).catch((e) => ({ ok: false, error: e.message }));

  let sms = { ok: false, skipped: "no text consent" };
  if (r.client.sms_opt_in && r.client.phone) {
    sms = await sendSms({
      to: r.client.phone,
      body: `Lynx Designs: Hi ${first}, your free redesign is ready: ${link} Book a walkthrough: ${booking} Reply STOP to opt out.`,
    }).catch((e) => ({ ok: false, error: e.message }));
  }

  const fresh = await getRequest(id);
  fresh.status = "delivered";
  fresh.delivered_at = now.toISOString();
  fresh.report = { token_hash, expires_at };
  fresh.notifications = { email, sms, at: now.toISOString() };
  fresh.history.push({ at: now.toISOString(), event: `delivered (email ${email.ok ? "sent" : "failed"}, text ${sms.ok ? "sent" : sms.skipped || "failed"})` });
  await putRequest(fresh);

  await pushToCms({
    type: "redesign.delivered",
    occurred_at: now.toISOString(),
    client: { email: r.client.email },
    redesign_request: { id, status: "delivered", delivered_at: fresh.delivered_at },
  }).catch(() => {});

  return { ok: true, link, email, sms, expires_at };
}

export async function requestForToken(token, now = Date.now()) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const entry = await store().getJSON(`reports/${hashToken(token)}.json`);
  if (!entry || Date.parse(entry.expires_at) < now) return null;
  const r = await getRequest(entry.id);
  if (!r || r.report?.token_hash !== hashToken(token)) return null;
  return r;
}

function reportEmailHtml({ first, link, booking, headline }) {
  const e = escapeHtml;
  return `<!doctype html><html><body style="margin:0;background:#0a0807;color:#f3ead9;font-family:Georgia,serif">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<p style="color:#d2a24f;letter-spacing:.15em;font:600 12px Arial,sans-serif;text-transform:uppercase">Lynx Designs</p>
<h1 style="font-weight:normal;font-size:28px;margin:8px 0 16px">${e(first)}, your redesign is ready.</h1>
${headline ? `<p style="font-size:18px;color:#d6a862">${e(headline)}</p>` : ""}
<p style="font:16px/1.6 Arial,sans-serif">Your renderings and plan are waiting for you.</p>
<p><a href="${e(link)}" style="display:inline-block;background:#d2a24f;color:#0a0807;padding:14px 22px;border-radius:6px;font:700 15px Arial,sans-serif;text-decoration:none">See my redesign</a></p>
<p style="font:16px/1.6 Arial,sans-serif">When you're ready, <a href="${e(booking)}" style="color:#d2a24f">book a free walkthrough</a> and I'll bring the renderings with me. Lynx Designs has a dedicated crew, from painters to architects to plumbers, and I'll project-manage your job no matter how big or small.</p>
<p style="font:14px/1.6 Arial,sans-serif;color:#bfb3a0">Taylor Scott · Lynx Designs<br>${e(config.businessPhone())}</p>
<p style="font:12px/1.5 Arial,sans-serif;color:#8a8070">This link is private to you. Please don't forward it.</p>
</div></body></html>`;
}
