import { createHmac } from "node:crypto";
import { useMemoryStore } from "../lib/store.mjs";
import { hashPassword } from "../lib/auth.mjs";

export const PASSWORD = "correct horse battery staple";
export const ORIGIN = "https://redesign.test";

export function setupEnv(extra = {}) {
  const env = {
    SITE_URL: ORIGIN,
    TALLY_SIGNING_SECRET: "tally-test-secret",
    SESSION_SECRET: "s".repeat(48),
    ADMIN_PASSWORD_HASH: hashPassword(PASSWORD),
    SMS_PROVIDER: "console",
    EMAIL_PROVIDER: "console",
    CMS_PROVIDER: "none",
    CALENDLY_URL: "https://calendly.com/example/walkthrough",
    ANTHROPIC_API_KEY: "",
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  return useMemoryStore();
}

// Fake data only. No real people.
export function samplePayload({ email = "jordan.test@example.com", sms = true, files = 1, submissionId = "sub_1" } = {}) {
  const opt = (id, text) => ({ id, text });
  return {
    eventId: "evt_" + submissionId,
    eventType: "FORM_RESPONSE",
    createdAt: "2026-12-11T15:00:00.000Z",
    data: {
      responseId: "resp_" + submissionId,
      submissionId,
      formId: "DqVVYl",
      createdAt: "2026-12-11T15:00:00.000Z",
      fields: [
        { key: "h1", label: "source", type: "HIDDEN_FIELDS", value: "redesign-page" },
        { key: "q1", label: "First name", type: "INPUT_TEXT", value: " Jordan " },
        { key: "q2", label: "Last name", type: "INPUT_TEXT", value: "Rivera" },
        { key: "q3", label: "Email", type: "INPUT_EMAIL", value: email.toUpperCase() },
        { key: "q4", label: "Mobile phone", type: "INPUT_PHONE_NUMBER", value: "+15555550123" },
        { key: "q5", label: "Text me when my redesign is ready", type: "CHECKBOXES", value: sms ? ["o1"] : [], options: [opt("o1", "Yes, text me updates about my redesign")] },
        { key: "q5_o1", label: "Text me when my redesign is ready (Yes, text me updates about my redesign)", type: "CHECKBOXES", value: sms },
        { key: "q6", label: "Street address", type: "INPUT_TEXT", value: "12 Test Ln" },
        { key: "q7", label: "City or town", type: "INPUT_TEXT", value: "Jamestown" },
        { key: "q8", label: "State", type: "INPUT_TEXT", value: "ny" },
        { key: "q9", label: "ZIP code", type: "INPUT_TEXT", value: "14701" },
        { key: "q10", label: "Property type", type: "DROPDOWN", value: ["p2"], options: [opt("p1", "Single-family home"), opt("p2", "Lake house, cottage or cabin")] },
        { key: "q11", label: "Which spaces would you like redesigned?", type: "CHECKBOXES", value: ["s1", "s2"], options: [opt("s1", "Living room"), opt("s2", "Kitchen")] },
        { key: "q12", label: "Are you thinking about renting it out?", type: "MULTIPLE_CHOICE", value: ["r1"], options: [opt("r1", "It's already listed on Airbnb or Vrbo"), opt("r2", "Thinking about listing it")] },
        { key: "q13", label: "Link to your listing", type: "INPUT_LINK", value: "https://www.airbnb.com/rooms/1" },
        { key: "q14", label: "What are you picturing?", type: "TEXTAREA", value: "Brighter, <script>alert(1)</script> cozy" },
        { key: "q15", label: "Styles you’re drawn to", type: "MULTI_SELECT", value: ["y1"], options: [opt("y1", "Modern")] },
        { key: "q16", label: "Rough budget for the project", type: "DROPDOWN", value: ["b1"], options: [opt("b1", "$5,000 to $15,000")] },
        { key: "q17", label: "When would you like to start?", type: "DROPDOWN", value: ["t1"], options: [opt("t1", "In 1 to 3 months")] },
        { key: "q18", label: "Photos of your space", type: "FILE_UPLOAD", value: Array.from({ length: files }, (_, i) => ({ id: "f" + i, name: `room${i}.jpg`, url: `https://storage.googleapis.com/tally-response-assets/abc/room${i}.jpg?token=secret`, mimeType: "image/jpeg", size: 100 })) },
        { key: "q19", label: "Anything else? (optional link)", type: "INPUT_LINK", value: "javascript:alert(1)" },
        { key: "q20", label: "Permission", type: "CHECKBOXES", value: ["x1"], options: [opt("x1", "I own this home")] },
      ],
    },
  };
}

export function signedTallyRequest(payload, secret = process.env.TALLY_SIGNING_SECRET) {
  const body = JSON.stringify(payload);
  const sig = createHmac("sha256", secret).update(body).digest("base64");
  return new Request(`${ORIGIN}/api/intake`, { method: "POST", headers: { "content-type": "application/json", "tally-signature": sig }, body });
}

export const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 2, 3]);

export function studioReq(path, { method = "GET", cookie, json, body, origin = ORIGIN, header = true } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (method !== "GET") {
    if (origin) headers.origin = origin;
    if (header) headers["x-lynx-studio"] = "1";
  }
  if (json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(json); }
  return new Request(`${ORIGIN}/api/studio/${path}`, { method, headers, body });
}

export function fakeFetch(map) {
  return async (url) => {
    const entry = map[String(url).split("?")[0]];
    if (!entry) return new Response("nope", { status: 404 });
    return new Response(entry, { status: 200, headers: { "content-length": String(entry.length) } });
  };
}
