import { config } from "../config.mjs";

// Pluggable SMS. SMS_PROVIDER = "twilio" | "console" (default: logs, sends nothing).
// Only ever called for clients who ticked the text opt-in on the form.
export async function sendSms({ to, body }) {
  if (!/^\+[1-9]\d{7,14}$/.test(to || "")) return { ok: false, skipped: "invalid number" };
  const text = String(body).slice(0, 600);
  const provider = config.smsProvider();

  if (provider === "twilio") {
    const sid = config.twilioSid();
    const token = config.twilioToken();
    const from = config.twilioFrom();
    if (!sid || !token || !from) return { ok: false, error: "Twilio env vars missing" };
    const form = new URLSearchParams({ To: to, Body: text });
    if (from.startsWith("MG")) form.set("MessagingServiceSid", from);
    else form.set("From", from);
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, id: data.sid } : { ok: false, error: `Twilio ${res.status}: ${data.message || "error"}` };
  }

  console.log(`[sms:console] to=${to.slice(0, 5)}… body=${JSON.stringify(text.replace(/#t=[A-Za-z0-9_-]+/g, "#t=[redacted]"))}`);
  return { ok: true, id: "console" };
}
