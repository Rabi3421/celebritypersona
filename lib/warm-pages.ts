import { site } from "@/lib/site-config";

/**
 * Rebuilding pages right after an edit clears them, so a visitor does not have
 * to wait for it.
 *
 * Only a few on purpose. Every rebuild is a render and a cache write, and the
 * Hobby plan limits both; the rest are rebuilt when somebody opens them.
 */

/** The busiest pages. /budget is missing because it reads its query string and
 *  is never cached, so asking for it would save nobody anything. */
const HUBS = ["/", "/outfits", "/celebrities", "/occasions", "/trending"];

/** A ceiling, in case a caller ever passes a long list. */
const MAX_PAGES = 20;
const AT_ONCE = 3;
const TIMEOUT_MS = 20_000;

/** The clear has to reach the CDN first, or the old page is what comes back. */
const SETTLE_MS = 2_000;

/** The edited pages first: the editor is about to look at them. */
export function pagesToWarm(touched: string[] = []): string[] {
  const paths = [...touched, ...HUBS].filter((path) => path.startsWith("/") && !path.startsWith("//"));
  return [...new Set(paths)].slice(0, MAX_PAGES);
}

/** Never throws: the edit is already saved, and a page that could not be
 *  rebuilt here is rebuilt by its next visitor, as it was before. */
export async function warmPages(
  paths: string[],
  { request = fetch, settleMs = SETTLE_MS }: { request?: typeof fetch; settleMs?: number } = {},
): Promise<void> {
  await new Promise((done) => setTimeout(done, settleMs));
  const queue = [...paths];
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        const response = await request(`${site.url}${path}`, {
          cache: "no-store",
          redirect: "manual",
          headers: { "User-Agent": "CelebrityPersona-Warmup" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        await response.arrayBuffer();
      } catch {
        // See above.
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
