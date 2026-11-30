import "server-only";
import { unstable_cache } from "next/cache";
import { APP_CATALOG_TAG, buildAppCatalog } from "@/lib/app-catalog";
import { getPublishedOutfits } from "@/lib/db/content";

/**
 * The app catalog, built once and shared by every app API request.
 *
 * The list endpoint reads its query string, so it cannot be prerendered the
 * way the site's pages are; caching the built catalog instead keeps the
 * database read off the request path. `unstable_cache` rather than `use cache`
 * because the site does not run Cache Components.
 *
 * Freshness matches the pages: `revalidatePublicSite()` (lib/revalidation.ts),
 * which every admin save and the post-deploy refresh call, expires this tag,
 * and the hour is the same fallback the pages use. The version in the key
 * keeps a cached entry from an older response shape out of a new deployment.
 */
export const getAppCatalog = unstable_cache(
  async () => buildAppCatalog(await getPublishedOutfits()),
  ["app-catalog", "v1"],
  { tags: [APP_CATALOG_TAG], revalidate: 3600 },
);
