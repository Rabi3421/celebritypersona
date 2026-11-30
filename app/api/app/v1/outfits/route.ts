import { APP_API_HEADERS, parseListQuery, queryCatalog } from "@/lib/app-catalog";
import type { AppErrorResponse } from "@/lib/app-catalog-types";
import { getAppCatalog } from "@/lib/db/app-catalog";

/**
 * GET /api/app/v1/outfits — published looks for the mobile app, paged and
 * filtered. Query parameters and the response shape: lib/app-catalog.ts and
 * lib/app-catalog-types.ts.
 *
 * Runs per request because it reads the query string; the catalog itself
 * comes from a tagged cache, so this does not touch the database.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = parseListQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    const body: AppErrorResponse = { error: "bad_request", message: parsed.message };
    return Response.json(body, { status: 400, headers: APP_API_HEADERS });
  }
  const catalog = await getAppCatalog();
  return Response.json(queryCatalog(catalog, parsed.query), { headers: APP_API_HEADERS });
}
