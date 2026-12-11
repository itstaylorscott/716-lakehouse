import { createHmac, timingSafeEqual } from "node:crypto";

// Tally signs each webhook: Tally-Signature = base64(HMAC-SHA256(rawBody, signingSecret)).
export function verifyTallySignature(rawBody, signature, secret) {
  if (!secret || !signature || typeof rawBody !== "string") return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Question labels on the "Free home redesign · Lynx Designs" Tally form (DqVVYl).
// Matched by exact label so a reworded question fails loudly in tests, not silently.
export const LABELS = {
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Mobile phone",
  smsConsent: "Text me when my redesign is ready",
  street: "Street address",
  city: "City or town",
  state: "State",
  zip: "ZIP code",
  propertyType: "Property type",
  spaces: "Which spaces would you like redesigned?",
  rentalStatus: "Are you thinking about renting it out?",
  listingUrl: "Link to your listing",
  vision: "What are you picturing?",
  styles: "Styles you're drawn to",
  budget: "Rough budget for the project",
  timing: "When would you like to start?",
  photos: "Photos of your space",
  extraLink: "Anything else? (optional link)",
  permission: "Permission",
};

const RENTAL = {
  "It's already listed on Airbnb or Vrbo": "listed",
  "Thinking about listing it": "considering",
  "No, it's my home": "not_renting",
};

const clean = (v, max = 500) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

// Compare labels loosely: HTML entities, curly quotes, case and spacing vary.
export function normLabel(s) {
  return String(s || "")
    .replace(/&#39;|&apos;|[\u2018\u2019]/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function optionTexts(field) {
  const ids = Array.isArray(field?.value) ? field.value : [];
  const opts = Array.isArray(field?.options) ? field.options : [];
  return ids.map((id) => opts.find((o) => o.id === id)?.text).filter(Boolean).map((t) => clean(t, 200));
}

function truthy(field) {
  if (!field) return false;
  if (field.value === true) return true;
  if (Array.isArray(field.value)) return field.value.length > 0;
  return false;
}

export function normalizeEmail(e) {
  const v = clean(e, 254).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : "";
}

// Returns E.164 (+15551234567) or "" if it doesn't look like a phone number.
export function normalizePhone(p) {
  const raw = clean(p, 40);
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : "";
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return "";
}

function httpsUrl(v) {
  const s = clean(v, 1000);
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

// Turn a Tally FORM_RESPONSE payload into clean records.
// The client record uses plain, stable field names the CMS can map 1:1.
export function normalizeSubmission(payload) {
  if (payload?.eventType !== "FORM_RESPONSE" || !payload?.data) throw new Error("not a form response");
  const d = payload.data;
  const fields = Array.isArray(d.fields) ? d.fields : [];
  const byLabel = (label) => fields.find((f) => f && normLabel(f.label) === normLabel(label));
  const text = (label, max) => clean(byLabel(label)?.value, max);
  const hidden = (name) => clean(fields.find((f) => f?.type === "HIDDEN_FIELDS" && f.label === name)?.value, 200);

  const email = normalizeEmail(text(LABELS.email));
  if (!email) throw new Error("submission has no valid email");

  const rentalText = optionTexts(byLabel(LABELS.rentalStatus))[0] || "";
  const photosField = byLabel(LABELS.photos);
  const files = (Array.isArray(photosField?.value) ? photosField.value : [])
    .slice(0, 20)
    .map((f) => ({
      name: clean(f?.name, 200),
      url: typeof f?.url === "string" ? f.url : "",
      mimeType: clean(f?.mimeType, 100),
      size: Number(f?.size) || 0,
    }))
    .filter((f) => f.url);

  const client = {
    first_name: text(LABELS.firstName, 100),
    last_name: text(LABELS.lastName, 100),
    email,
    phone: normalizePhone(byLabel(LABELS.phone)?.value),
    sms_opt_in: truthy(byLabel(LABELS.smsConsent)),
    address_street: text(LABELS.street, 200),
    address_city: text(LABELS.city, 100),
    address_state: text(LABELS.state, 50).toUpperCase(),
    address_zip: text(LABELS.zip, 20),
    source: hidden("source") || "free-redesign",
    utm_campaign: hidden("utm_campaign"),
    referral: hidden("ref"),
  };

  const request = {
    tally_submission_id: clean(d.submissionId || d.responseId, 100),
    tally_event_id: clean(payload.eventId, 100),
    submitted_at: clean(d.createdAt || payload.createdAt, 40) || new Date().toISOString(),
    property_type: optionTexts(byLabel(LABELS.propertyType))[0] || "",
    spaces: optionTexts(byLabel(LABELS.spaces)),
    rental_status: RENTAL[rentalText] || "unknown",
    listing_url: httpsUrl(byLabel(LABELS.listingUrl)?.value),
    vision: text(LABELS.vision, 3000),
    styles: optionTexts(byLabel(LABELS.styles)),
    budget: optionTexts(byLabel(LABELS.budget))[0] || "",
    timing: optionTexts(byLabel(LABELS.timing))[0] || "",
    extra_link: httpsUrl(byLabel(LABELS.extraLink)?.value),
    permission_confirmed: truthy(byLabel(LABELS.permission)),
    photo_count: files.length,
  };

  return { client, request, files };
}

// File URLs in Tally payloads carry a non-expiring access token. They are only
// ever fetched server-side, and only from Tally's storage hosts.
export function isAllowedTallyFileUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    if (u.hostname === "storage.googleapis.com") return /^\/tally-/.test(u.pathname);
    return u.hostname === "tally.so" || u.hostname.endsWith(".tally.so");
  } catch {
    return false;
  }
}
