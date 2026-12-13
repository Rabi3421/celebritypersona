/**
 * Whether a photo can skip the image optimizer and be served as-is.
 *
 * True only for files in the site's Firebase bucket. Every look photo uploaded
 * through the admin is stored there as a WebP of at most 50KB and 1200px wide
 * (see lib/photo-compress.ts), which is already the file the optimizer would
 * make — sending it through /_next/image only added a cold fetch-and-re-encode
 * before the first byte and spent the Hobby plan's transformation allowance.
 *
 * Anything else (a local /public asset, or a stray remote URL) keeps the
 * optimizer: the CSP's img-src allows only 'self' and the bucket, so a remote
 * URL served as-is from another host would be blocked outright.
 *
 * Use it on photos shown at card size or larger. Tiny avatars (under ~70px)
 * should stay optimized: a list of dozens of them would pull the full 50KB
 * each where the optimizer sends 2–3KB.
 */
export function servedAsIs(src: string | null | undefined): boolean {
  return typeof src === "string" && src.startsWith("https://firebasestorage.googleapis.com/");
}

const BUCKET = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "celebritypersona-918fc.firebasestorage.app";
const STORED = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/`;

/** Path segments and tokens as uploads write them. Anything else is not rewritten or fetched. */
const SEGMENT = /^(?!\.{1,2}$)[\w.-]+$/;
const TOKEN = /^[\w-]{8,64}$/;

/**
 * The address a page shows a stored photo at: `/photos/<token>/<path>` on this
 * site instead of the Firebase download URL.
 *
 * Firebase took 2.4s to start answering for a 50KB photo (December 2026) and
 * marks it `private, max-age=0`, so no CDN or browser kept it. That wait was
 * most of the LCP on look, celebrity and occasion pages. The route at
 * app/photos sends the same bytes with a cacheable header.
 *
 * Anything that is not a stored photo's download URL comes back unchanged.
 */
export function photoSrc(src: string): string {
  if (!src.startsWith(STORED)) return src;
  const url = new URL(src);
  const token = url.searchParams.get("token") ?? "";
  let path: string[];
  try {
    path = decodeURIComponent(url.pathname.split("/o/")[1] ?? "").split("/");
  } catch {
    return src;
  }
  return TOKEN.test(token) && path.every((part) => SEGMENT.test(part)) ? `/photos/${token}/${path.join("/")}` : src;
}

/** The download URL behind a `/photos` address, or null when it cannot be one. The host and bucket are fixed. */
export function storedPhotoUrl(token: string, path: readonly string[]): string | null {
  if (!TOKEN.test(token) || !path.length || !path.every((part) => SEGMENT.test(part))) return null;
  return `${STORED}${encodeURIComponent(path.join("/"))}?alt=media&token=${token}`;
}
