/**
 * Whether a request to /go/[pieceId] is a person clicking a shop link.
 *
 * The user-agent test in the route catches crawlers that say what they are.
 * Most of what inflated the click log did not: in the week of 7 Dec, shop
 * clicks were logged in hours when the site recorded no visitor and no page
 * view, from desktop Chrome, often several on the same link seconds apart.
 * Something was requesting /go URLs directly.
 *
 * A browser says how a navigation started, in headers a page cannot forge:
 *
 * - `Sec-Fetch-Site: same-origin` (or same-site): a link on one of our pages.
 * - `Sec-Fetch-Site: none` with `Sec-Fetch-User: ?1`: opened by the person
 *   from outside a page. The app opens shop links this way (Linking.openURL),
 *   and its links carry `from=/app/...`, so that pair counts only for the app.
 * - No `Sec-Fetch-Site` at all: a browser older than these headers (Safari
 *   before 16.4) or a script. Counted only with a Referer from this site.
 *
 * Prefetches (`Sec-Purpose` / `Purpose: prefetch`) are never a click.
 *
 * The reader is redirected either way; this only decides what is counted.
 */

export type ClickHeaders = {
  get(name: string): string | null;
};

export function isPersonClick(headers: ClickHeaders, from: string | null, siteHost: string): boolean {
  const purpose = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""}`;
  if (/prefetch|prerender/i.test(purpose)) return false;

  const site = headers.get("sec-fetch-site")?.toLowerCase() ?? null;
  if (site === "same-origin" || site === "same-site") return true;
  if (site === "none") return headers.get("sec-fetch-user") === "?1" && (from ?? "").startsWith("/app/");
  if (site !== null) return false; // cross-site: a link to /go on somebody else's page

  const referer = headers.get("referer");
  if (!referer) return false;
  try {
    return new URL(referer).host === siteHost;
  } catch {
    return false;
  }
}

/** Two clicks on the same link from the same kind of device this close together are one click. */
export const REPEAT_CLICK_MS = 30_000;
