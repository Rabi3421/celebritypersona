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
