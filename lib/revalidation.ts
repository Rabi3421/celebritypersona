import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { APP_CATALOG_TAG } from "@/lib/app-catalog";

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
 *  (lib/db/app-catalog.ts). */
export function revalidatePublicSite() {
  revalidatePath("/", "layout");
  for (const path of STANDALONE_PATHS) revalidatePath(path);
  // The app API is dynamic and reads a tagged cache rather than a path.
  // `expire: 0` makes the next request rebuild instead of serving the old
  // catalog once, so an edit reaches the app as soon as it reaches the page.
  revalidateTag(APP_CATALOG_TAG, { expire: 0 });
}
