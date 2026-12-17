# Free home redesign · Lynx Designs

A standalone app where any homeowner can ask for a free redesign. It works the same whether or not they plan to rent the home out.

1. **Landing page** (`/`): the pitch, Taylor's bio, before-and-afters from the lake house, and the crew / project-management message. Its buttons open the Tally form **DqVVYl**.
2. **Tally form → `/api/intake`**: Tally sends a signed webhook. The app verifies the signature, cleans the answers into a client record, and does an upsert by email: a new email creates a client, a known email updates that client. It then starts the 3-day clock.
3. **Background job**: copies the photos into private storage, then runs an AI first look with Claude Opus 5.5. The AI notes are for Taylor only.
4. **Studio** (`/studio/`, password-protected): shows every request sorted by due date with a countdown. For each request Taylor sees the answers, photos, AI notes and rendering prompts. She uploads her renderings, writes the plan, and presses **Send report**.
5. **Report** (`/report/#t=…`): a private link that expires. It shows the renderings, the plan, and the booking link. It's sent by email, and by text **only if** the homeowner ticked the text opt-in.
6. **Daily email** to Taylor at 13:00 UTC listing anything due within 24 hours.

The client management system pulls the same Tally form directly (source kind "Lynx home redesign"), so every submission also lands there. The CMS webhook adapter here (`CMS_PROVIDER=webhook`) is optional. Leave it off.

## Deploy (Netlify)

Create a new Netlify site from this repo with **Base directory = `redesign`**. `netlify.toml` handles the rest. Netlify Blobs (storage) needs no setup.

### Environment variables

| Variable | Required | What it is |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 48+ random characters. Generate with `openssl rand -base64 48`. Changing it signs everyone out. |
| `ADMIN_PASSWORD_HASH` | yes | Run `npm run hash-password` and paste the output. The password itself is never stored. |
| `TALLY_SIGNING_SECRET` | yes | The signing secret you set on the Tally webhook (see below). |
| `SITE_URL` | yes | e.g. `https://lynx-redesign.netlify.app` (used in report links). |
| `ANTHROPIC_API_KEY` | for AI | From console.anthropic.com. Without it, requests still work but skip the AI first look. |
| `CALENDLY_URL` | yes | Your Calendly walkthrough link. Defaults to the Lynx "Start a project" Tally form. |
| `EMAIL_PROVIDER` | for email | `resend` to send, `console` (default) to only log. |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | for email | Resend key and a verified sender, e.g. `Taylor at Lynx Designs <taylor@yourdomain>`. |
| `STUDIO_NOTIFY_EMAIL` | optional | Where the daily due-soon email goes. |
| `SMS_PROVIDER` | for texts | `twilio` to send, `console` (default) to only log. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | for texts | `TWILIO_FROM` is your number in +1 format or a Messaging Service SID (`MG…`). |
| `AI_MODEL`, `AI_EFFORT`, `TURNAROUND_HOURS`, `REPORT_TTL_DAYS`, `BUSINESS_PHONE` | optional | Defaults: `claude-opus-5-5`, `high`, `72`, `60`, `716-640-6060`. |

### Tally

1. Publish form DqVVYl when you're ready.
2. In Tally: form → Integrations → Webhooks → add `https://<your site>/api/intake` and set a **signing secret**. Put the same value in `TALLY_SIGNING_SECRET`.

### Texts (Twilio)

US carriers block business texts from numbers that aren't registered. Before turning on `SMS_PROVIDER=twilio`:

- Buy a local number in Twilio.
- Complete **A2P 10DLC** registration: register the brand, then a campaign of type "Customer care / account notifications". Sole-proprietor registration is fine.
- Use the form's opt-in wording as your sample consent language.

Approval usually takes a few days to a few weeks, so the app sends email only until then.

## Develop

```
npm install
npm test
```

Tests use made-up data and an in-memory store. They never touch real clients or send anything.

## Security notes

- The studio checks the session on the server for every API call. The session cookie is HttpOnly, Secure, SameSite=Strict, and expires after 12 hours. Logins are limited to 5 tries per 15 minutes per IP. Changes also require a same-origin request with a custom header.
- Report links use a random 256-bit token. Only its hash is stored, and links expire after `REPORT_TTL_DAYS`. Sending a report again replaces the old link. The token sits in the URL fragment, so it never shows up in server logs or Referer headers.
- Tally's photo URLs carry a token that never expires. The app only fetches them on the server, and only from Tally's storage host. Once the photos are copied into private storage, it deletes those URLs.
- Uploads are checked by their file bytes, not by name or extension. Renderings must be JPG, PNG or WebP under 6 MB.
- The CSP allows no inline scripts. Every value a homeowner types is rendered as text, never as HTML.
- No secrets live in this repository.
