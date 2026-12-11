import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setupEnv, samplePayload, signedTallyRequest, studioReq, PASSWORD, ORIGIN, JPEG, fakeFetch } from "./helpers.mjs";
import { normalizeSubmission, verifyTallySignature, isAllowedTallyFileUrl, normalizePhone } from "../lib/tally.mjs";
import { createSession, readSession, verifyPassword, hashPassword } from "../lib/auth.mjs";
import { sniffImage } from "../lib/util.mjs";
import { mergeClient } from "../lib/providers/cms.mjs";
import intake from "../netlify/functions/intake.mjs";
import { handle as studio } from "../netlify/functions/studio.mjs";
import { handle as report } from "../netlify/functions/report.mjs";
import { ingestPhotos, assess, getRequest, listRequests } from "../lib/requests.mjs";

let mem;
const realFetch = globalThis.fetch;
beforeEach(() => {
  mem = setupEnv();
  globalThis.fetch = async () => new Response(null, { status: 202 }); // background trigger
});

async function login() {
  const res = await studio(studioReq("login", { method: "POST", json: { password: PASSWORD } }));
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie").split(";")[0];
}

async function submit(opts) {
  const res = await intake(signedTallyRequest(samplePayload(opts)));
  return { res, body: await res.json() };
}

// ---------- normalizing ----------
test("normalizes a Tally submission into clean client fields", () => {
  const { client, request, files } = normalizeSubmission(samplePayload());
  assert.equal(client.first_name, "Jordan");
  assert.equal(client.email, "jordan.test@example.com");
  assert.equal(client.phone, "+15555550123");
  assert.equal(client.sms_opt_in, true);
  assert.equal(client.address_state, "NY");
  assert.equal(request.rental_status, "listed");
  assert.deepEqual(request.spaces, ["Living room", "Kitchen"]);
  assert.deepEqual(request.styles, ["Modern"], "curly apostrophe label still matches");
  assert.equal(request.extra_link, "", "javascript: URL is dropped");
  assert.equal(files.length, 1);
});

test("sms consent is false when the box is unticked", () => {
  assert.equal(normalizeSubmission(samplePayload({ sms: false })).client.sms_opt_in, false);
});

test("phone normalization", () => {
  assert.equal(normalizePhone("(716) 555-0100"), "+17165550100");
  assert.equal(normalizePhone("12"), "");
});

test("only Tally storage hosts are fetched", () => {
  assert.ok(isAllowedTallyFileUrl("https://storage.googleapis.com/tally-response-assets/x.jpg"));
  assert.ok(!isAllowedTallyFileUrl("https://storage.googleapis.com/other-bucket/x.jpg"));
  assert.ok(!isAllowedTallyFileUrl("http://169.254.169.254/latest/meta-data"));
  assert.ok(!isAllowedTallyFileUrl("https://evil.example/tally.so"));
});

test("image sniffing uses bytes, not names", () => {
  assert.equal(sniffImage(JPEG), "image/jpeg");
  assert.equal(sniffImage(new TextEncoder().encode("<svg onload=alert(1)></svg>")), null);
});

// ---------- intake ----------
test("intake rejects unsigned and wrongly signed webhooks", async () => {
  const bad = signedTallyRequest(samplePayload(), "wrong-secret");
  assert.equal((await intake(bad)).status, 401);
  const none = new Request(`${ORIGIN}/api/intake`, { method: "POST", body: JSON.stringify(samplePayload()) });
  assert.equal((await intake(none)).status, 401);
  assert.equal((await listRequests()).length, 0);
});

test("intake creates a client, then updates the same client on a second submission", async () => {
  assert.equal((await submit()).res.status, 200);
  const again = await submit({ submissionId: "sub_1" });
  assert.equal(again.body.duplicate, true, "Tally retries are idempotent");
  await submit({ submissionId: "sub_2", sms: false });
  const clients = [...mem._data.keys()].filter((k) => k.startsWith("clients/"));
  assert.equal(clients.length, 1, "matched on email, not duplicated");
  const c = JSON.parse(mem._data.get(clients[0]).value);
  assert.equal(c.redesign_request_ids.length, 2);
  assert.equal(c.sms_opt_in, false, "latest consent wins");
});

test("merge never erases existing data with blanks", () => {
  const out = mergeClient({ phone: "+15555550123", first_name: "Jo" }, { phone: "", first_name: "Jordan", sms_opt_in: false });
  assert.equal(out.phone, "+15555550123");
  assert.equal(out.first_name, "Jordan");
});

// ---------- studio access control ----------
test("studio: anonymous and forged sessions get nothing", async () => {
  await submit();
  assert.equal((await studio(studioReq("requests"))).status, 401);
  const forged = createSession("x".repeat(48));
  assert.equal((await studio(studioReq("requests", { cookie: `__Host-lynx_studio=${forged}` }))).status, 401);
  const expired = createSession(process.env.SESSION_SECRET, Date.now() - 13 * 3600_000);
  assert.equal((await studio(studioReq("requests", { cookie: `__Host-lynx_studio=${expired}` }))).status, 401);
});

test("studio: wrong password fails and login is rate limited", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await studio(studioReq("login", { method: "POST", json: { password: "nope" } }))).status, 401);
  assert.equal((await studio(studioReq("login", { method: "POST", json: { password: PASSWORD } }))).status, 429);
});

test("studio: mutations need same origin and the custom header (CSRF)", async () => {
  const cookie = await login();
  await submit();
  const [r] = await listRequests();
  const cross = await studio(studioReq(`request?id=${r.id}`, { method: "POST", cookie, json: { body: "x" }, origin: "https://evil.example" }));
  assert.equal(cross.status, 403);
  const noHeader = await studio(studioReq(`request?id=${r.id}`, { method: "POST", cookie, json: { body: "x" }, header: false }));
  assert.equal(noHeader.status, 403);
});

test("studio view never exposes Tally's tokenized file URLs", async () => {
  const cookie = await login();
  await submit();
  const [r] = await listRequests();
  const res = await studio(studioReq(`request?id=${r.id}`, { cookie }));
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!text.includes("token=secret"));
  assert.ok(!text.includes("_private"));
});

test("studio rejects path tricks in ids", async () => {
  const cookie = await login();
  assert.equal((await studio(studioReq("request?id=../clients/x", { cookie }))).status, 404);
});

test("renderings: only real JPG/PNG/WebP bytes, size capped", async () => {
  const cookie = await login();
  await submit();
  const [r] = await listRequests();
  const svg = await studio(studioReq(`rendering?id=${r.id}`, { method: "POST", cookie, body: new TextEncoder().encode("<svg onload=alert(1)>padding..") }));
  assert.equal(svg.status, 415);
  const big = await studio(studioReq(`rendering?id=${r.id}`, { method: "POST", cookie, body: new Uint8Array(6 * 1024 * 1024 + 1) }));
  assert.equal(big.status, 413);
  const ok = await studio(studioReq(`rendering?id=${r.id}&caption=Living`, { method: "POST", cookie, body: JPEG }));
  assert.equal(ok.status, 200);
});

// ---------- delivery + report links ----------
test("deliver needs a plan and a rendering, then the report link works and leaks nothing private", async () => {
  const cookie = await login();
  await submit();
  const [r] = await listRequests();
  assert.equal((await studio(studioReq(`deliver?id=${r.id}`, { method: "POST", cookie }))).status, 400);
  await studio(studioReq(`request?id=${r.id}`, { method: "POST", cookie, json: { headline: "Warm and open", body: "Para one.\n\nPara two.", private_notes: "PRIVATE-NOTE" } }));
  await studio(studioReq(`rendering?id=${r.id}`, { method: "POST", cookie, body: JPEG }));
  const sent = await (await studio(studioReq(`deliver?id=${r.id}`, { method: "POST", cookie }))).json();
  assert.equal(sent.ok, true);
  assert.equal(sent.sms.ok, true, "texted because they opted in");
  const token = sent.link.split("#t=")[1];
  assert.ok(sent.link.startsWith(`${ORIGIN}/report/#t=`));

  const rep = await report(new Request(`${ORIGIN}/api/report`, { headers: { authorization: `Bearer ${token}` } }));
  const body = await rep.text();
  assert.equal(rep.status, 200);
  for (const secret of ["PRIVATE-NOTE", "jordan.test@example.com", "+15555550123", "12 Test Ln", "token=secret"]) {
    assert.ok(!body.includes(secret), `report must not include ${secret}`);
  }
  const img = await report(new Request(`${ORIGIN}/api/report/image?n=0`, { headers: { authorization: `Bearer ${token}` } }));
  assert.equal(img.status, 200);

  // A wrong token, or another request's token, gets nothing
  assert.equal((await report(new Request(`${ORIGIN}/api/report`, { headers: { authorization: `Bearer ${"A".repeat(43)}` } }))).status, 404);

  // Re-sending rotates the link; the old one stops working
  const again = await (await studio(studioReq(`deliver?id=${r.id}`, { method: "POST", cookie }))).json();
  assert.notEqual(again.link, sent.link);
  assert.equal((await report(new Request(`${ORIGIN}/api/report`, { headers: { authorization: `Bearer ${token}` } }))).status, 404);
});

test("no text is sent without consent", async () => {
  const cookie = await login();
  await submit({ sms: false });
  const [r] = await listRequests();
  await studio(studioReq(`request?id=${r.id}`, { method: "POST", cookie, json: { body: "Plan" } }));
  await studio(studioReq(`rendering?id=${r.id}`, { method: "POST", cookie, body: JPEG }));
  const sent = await (await studio(studioReq(`deliver?id=${r.id}`, { method: "POST", cookie }))).json();
  assert.equal(sent.sms.ok, false);
  assert.equal(sent.sms.skipped, "no text consent");
});

test("expired report links stop working", async () => {
  process.env.REPORT_TTL_DAYS = "-1";
  const cookie = await login();
  await submit();
  const [r] = await listRequests();
  await studio(studioReq(`request?id=${r.id}`, { method: "POST", cookie, json: { body: "Plan" } }));
  await studio(studioReq(`rendering?id=${r.id}`, { method: "POST", cookie, body: JPEG }));
  const sent = await (await studio(studioReq(`deliver?id=${r.id}`, { method: "POST", cookie }))).json();
  const token = sent.link.split("#t=")[1];
  assert.equal((await report(new Request(`${ORIGIN}/api/report`, { headers: { authorization: `Bearer ${token}` } }))).status, 404);
  delete process.env.REPORT_TTL_DAYS;
});

// ---------- photos + AI ----------
test("photos are copied privately, tokenized URLs are dropped, AI runs on them", async () => {
  await submit();
  const [r] = await listRequests();
  const res = await ingestPhotos(r.id, fakeFetch({ "https://storage.googleapis.com/tally-response-assets/abc/room0.jpg": JPEG }));
  assert.equal(res.kept, 1);
  const after = await getRequest(r.id);
  assert.equal(after._private.source_files.length, 0);

  let sent;
  const fakeClient = { beta: { messages: { stream: (params) => { sent = params; return { finalMessage: async () => ({
    stop_reason: "end_turn", model: params.model,
    content: [{ type: "text", text: JSON.stringify({ summary: "Good light", rooms: [], quick_wins: [], bigger_moves: [], trades_needed: [], questions_for_walkthrough: [], rendering_prompts: ["Photo 1: warm modern"], photo_gaps: [] }) }],
  }) }; } } } };
  const out = await assess(r.id, { client: fakeClient });
  assert.equal(out.status, "done");
  assert.equal(sent.model, "claude-opus-5-5");
  assert.deepEqual(sent.thinking, { type: "adaptive" });
  assert.equal(sent.fallbacks, "default");
  assert.ok(sent.messages[0].content.some((b) => b.type === "image"));
  assert.ok(JSON.stringify(sent).includes("<homeowner_vision>"), "homeowner text is fenced");
  assert.equal((await getRequest(r.id)).status, "ready_for_design");
});

test("AI refusal is recorded, not crashed on", async () => {
  await submit();
  const [r] = await listRequests();
  const fakeClient = { beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: "refusal", stop_details: { category: "general_harms" }, content: [] }) }) } } };
  const out = await assess(r.id, { client: fakeClient });
  assert.equal(out.status, "refused");
});

test("password hashing", () => {
  const h = hashPassword("a long enough password");
  assert.ok(verifyPassword("a long enough password", h));
  assert.ok(!verifyPassword("wrong", h));
  assert.throws(() => hashPassword("short"));
  assert.equal(readSession("garbage", "s".repeat(48)), null);
});

test.after(() => { globalThis.fetch = realFetch; });
