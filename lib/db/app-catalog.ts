import "server-only";
import { unstable_cache } from "next/cache";
import { APP_CATALOG_TAG, buildAppCatalog } from "@/lib/app-catalog";
import { getCelebrityViews, getOccasionViews, getPublishedOutfits } from "@/lib/db/content";
import { buildSearchIndex } from "@/lib/search";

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

/**
 * The website's search index (lib/search.ts, as /search and /api/search-index
 * build it), for GET /api/app/v1/search. Built from the merged celebrity and
 * occasion views, not the records, so everything the site's search reaches the
 * app's does too. Same tag and fallback as the catalog, so they refresh together.
 */
export const getAppSearchIndex = unstable_cache(
  async () => {
    const [outfits, celebrities, occasions] = await Promise.all([
      getPublishedOutfits(),
      getCelebrityViews(),
      getOccasionViews(),
    ]);
    return buildSearchIndex({ outfits, celebrities, occasions });
  },
  ["app-search-index", "v1"],
  { tags: [APP_CATALOG_TAG], revalidate: 3600 },
);
