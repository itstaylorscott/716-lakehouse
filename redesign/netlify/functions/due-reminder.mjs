import { config as cfg } from "../../lib/config.mjs";
import { listRequests } from "../../lib/requests.mjs";
import { sendEmail } from "../../lib/providers/email.mjs";
import { hoursLeft, escapeHtml } from "../../lib/util.mjs";

// Every morning at 13:00 UTC (8 AM Eastern in winter, 9 AM in summer),
// email Taylor the redesigns that are overdue or due in the next 24 hours.
export default async () => {
  const to = cfg.studioNotifyEmail();
  if (!to) return;
  const open = (await listRequests()).filter((r) => !["delivered", "archived"].includes(r.status));
  const urgent = open.filter((r) => hoursLeft(r.due_at) <= 24);
  if (!urgent.length) return;
  const lines = urgent.map((r) => {
    const h = hoursLeft(r.due_at);
    const who = `${r.client.first_name} ${r.client.last_name}`.trim();
    return `${h < 0 ? `OVERDUE by ${Math.abs(h)}h` : `due in ${h}h`}: ${who} (${r.spaces.join(", ") || "spaces not given"})`;
  });
  const studio = `${cfg.siteUrl()}/studio/`;
  await sendEmail({
    to,
    subject: `${urgent.length} redesign${urgent.length > 1 ? "s" : ""} due within 24 hours`,
    text: `${lines.join("\n")}\n\nOpen the studio: ${studio}`,
    html: `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul><p><a href="${escapeHtml(studio)}">Open the studio</a></p>`,
  });
};

export const config = { schedule: "0 13 * * *" };
