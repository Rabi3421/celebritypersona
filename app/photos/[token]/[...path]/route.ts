import { storedPhotoUrl } from "@/lib/stored-photo";

/**
 * Stored photos, served from this site so the CDN and the browser can keep
 * them. See `photoSrc` in lib/stored-photo.ts for why.
 *
 * Not a static route on purpose: `revalidatePublicSite()` clears every static
 * route on each edit, and the photos would go with it. A new photo is always a
 * new URL, so a cached copy never goes stale. Thirty days rather than a year,
 * so a photo that has been taken down does not outlive its removal for long.
 */
const CACHE = "public, max-age=2592000, s-maxage=2592000, immutable";
const IMAGE = /^image\/(webp|jpeg|png|avif)$/;

/** Nothing but a whole photo is ever cached: one that failed must be tried again. */
const NO_STORE = { "Cache-Control": "no-store" };
const notFound = () => new Response("Not found", { status: 404, headers: NO_STORE });

export async function GET(_request: Request, { params }: { params: Promise<{ token: string; path: string[] }> }) {
  const { token, path } = await params;
  const url = storedPhotoUrl(token, path);
  if (!url) return notFound();
  // Storage now and then leaves one request hanging. The visitor's browser then
  // fetches the photo from Storage itself, rather than showing a broken image.
  const direct = () => new Response(null, { status: 307, headers: { ...NO_STORE, Location: url } });

  try {
    const stored = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6_000) });
    // A wrong token is a 403 from Storage; to a visitor it is simply not there.
    if (stored.status >= 400 && stored.status < 500) return notFound();
    if (!stored.ok) return direct();
    const type = stored.headers.get("content-type") ?? "";
    if (!IMAGE.test(type)) return notFound();
    // Read in full before answering, so a broken download is never cached as a photo.
    const bytes = await stored.arrayBuffer();
    return new Response(bytes, { headers: { "Content-Type": type, "Cache-Control": CACHE } });
  } catch {
    return direct();
  }
}
