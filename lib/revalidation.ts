import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { after } from "next/server";
import { APP_CATALOG_TAG } from "@/lib/app-catalog";
import { pagesToWarm, warmPages } from "@/lib/warm-pages";

/**
 * Routes that read the archive but sit outside the root layout, so
 * `revalidatePath("/", "layout")` does not reach them. Each has to be named.
 *
 * The panel only ever refreshed the layout, which is how the sitemap went on
 * omitting five published looks for days after they were created: every page
 * they appear on was current, and the one file that tells Google they exist
 * was not.
 */
export const STANDALONE_PATHS = ["/sitemap.xml", "/llms.txt", "/api/search-index"] as const;

/** Everything public that is built from the database: every page under the
 *  root layout, the standalone routes above, and the mobile app's catalog
 *  (lib/db/app-catalog.ts).
 *
 *  Clearing a page makes its next visitor wait for the rebuild, so the hubs and
 *  the `touched` pages are then asked for once from here. They are still
 *  cleared first: nobody is served an old price while the new page is built. */
export function revalidatePublicSite(touched: string[] = []) {
  revalidatePath("/", "layout");
  for (const path of STANDALONE_PATHS) revalidatePath(path);
  // The app API is dynamic and reads a tagged cache rather than a path.
  // `expire: 0` makes the next request rebuild instead of serving the old
  // catalog once, so an edit reaches the app as soon as it reaches the page.
  revalidateTag(APP_CATALOG_TAG, { expire: 0 });

  // Only where there is a public cache to fill. A preview would be warming the
  // live site, and a script or a test has no server to ask.
  if (process.env.VERCEL_ENV === "production") {
    after(() => warmPages(pagesToWarm(touched)));
  }
}
