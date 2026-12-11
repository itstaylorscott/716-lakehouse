import { config as cfg } from "../../lib/config.mjs";
import { internalKey, safeEqual } from "../../lib/auth.mjs";
import { ingestPhotos, assess, getRequest } from "../../lib/requests.mjs";

// Background function (Netlify runs it for up to 15 minutes and replies 202 at once).
// Only callable with the internal key derived from SESSION_SECRET.
export default async (req) => {
  if (req.method !== "POST") return;
  let expected;
  try {
    expected = internalKey(cfg.sessionSecret());
  } catch {
    console.error("SESSION_SECRET not set");
    return;
  }
  if (!safeEqual(req.headers.get("x-internal-key"), expected)) return;

  const { id, photos = true } = await req.json().catch(() => ({}));
  const r = await getRequest(id);
  if (!r) return;
  if (photos && r._private?.source_files?.length) await ingestPhotos(id);
  await assess(id);
};
