// All settings come from environment variables set in the Netlify dashboard.
// Nothing secret is ever committed to this (public) repository.

const env = (name, fallback = "") => {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
};

export const config = {
  // Public base URL of this site, e.g. https://lynx-redesign.netlify.app (Netlify sets URL automatically)
  siteUrl: () => env("SITE_URL", env("URL", "")).replace(/\/$/, ""),

  // Tally
  tallySigningSecret: () => env("TALLY_SIGNING_SECRET"),
  tallyFormId: () => env("TALLY_FORM_ID", "DqVVYl"),

  // Studio login
  adminPasswordHash: () => env("ADMIN_PASSWORD_HASH"),
  sessionSecret: () => env("SESSION_SECRET"),

  // AI first look
  anthropicKey: () => env("ANTHROPIC_API_KEY"),
  aiModel: () => env("AI_MODEL", "claude-opus-5-5"),
  aiEffort: () => env("AI_EFFORT", "high"),

  // Turnaround promise, in hours
  turnaroundHours: () => Number(env("TURNAROUND_HOURS", "72")) || 72,

  // Booking link put in every report and text
  calendlyUrl: () => env("CALENDLY_URL", "https://tally.so/r/LDPxDJ?service=interior"),

  // Report links expire after this many days
  reportTtlDays: () => Number(env("REPORT_TTL_DAYS", "60")) || 60,

  // Providers: "console" logs instead of sending, so nothing goes out until configured
  smsProvider: () => env("SMS_PROVIDER", "console"),
  emailProvider: () => env("EMAIL_PROVIDER", "console"),
  cmsProvider: () => env("CMS_PROVIDER", "none"),

  twilioSid: () => env("TWILIO_ACCOUNT_SID"),
  twilioToken: () => env("TWILIO_AUTH_TOKEN"),
  twilioFrom: () => env("TWILIO_FROM"), // E.164 number or a Messaging Service SID (MG...)

  resendKey: () => env("RESEND_API_KEY"),
  emailFrom: () => env("EMAIL_FROM", "Taylor at Lynx Designs <hello@example.com>"),
  emailReplyTo: () => env("EMAIL_REPLY_TO", ""),
  studioNotifyEmail: () => env("STUDIO_NOTIFY_EMAIL", ""),

  cmsWebhookUrl: () => env("CMS_WEBHOOK_URL"),
  cmsWebhookSecret: () => env("CMS_WEBHOOK_SECRET"),

  businessPhone: () => env("BUSINESS_PHONE", "716-640-6060"),
};

// Fail closed: list what is missing for a given capability.
export function missing(...names) {
  return names.filter((n) => !process.env[n]);
}
