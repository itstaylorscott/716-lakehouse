import { config } from "../config.mjs";

// Pluggable email. EMAIL_PROVIDER = "resend" | "console" (default: logs, sends nothing).
export async function sendEmail({ to, subject, html, text }) {
  if (!to) return { ok: false, skipped: "no recipient" };
  const provider = config.emailProvider();

  if (provider === "resend") {
    const key = config.resendKey();
    if (!key) return { ok: false, error: "RESEND_API_KEY missing" };
    const body = { from: config.emailFrom(), to: [to], subject, html, text };
    if (config.emailReplyTo()) body.reply_to = config.emailReplyTo();
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, id: data.id } : { ok: false, error: `Resend ${res.status}: ${data.message || "error"}` };
  }

  console.log(`[email:console] to=${to.replace(/(.).+@/, "$1…@")} subject=${JSON.stringify(subject)}`);
  return { ok: true, id: "console" };
}
