import { APP_API_HEADERS, parseSearchQuery, searchCatalog } from "@/lib/app-catalog";
import type { AppErrorResponse } from "@/lib/app-catalog-types";
import { getAppCatalog, getAppSearchIndex } from "@/lib/db/app-catalog";

/**
 * GET /api/app/v1/search?q= — the website's search for the mobile app: the
 * same index and ranking as the /search page, answered with looks as list
 * summaries and celebrities and occasions as list filters. An empty `q` is
 * not an error: it answers with suggestions. Shapes: lib/app-catalog-types.ts.
 *
 * Both inputs come from tagged caches, so this does not touch the database.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = parseSearchQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    const body: AppErrorResponse = { error: "bad_request", message: parsed.message };
    return Response.json(body, { status: 400, headers: APP_API_HEADERS });
  }
  const [catalog, index] = await Promise.all([getAppCatalog(), getAppSearchIndex()]);
  return Response.json(searchCatalog(catalog, index, parsed.query), { headers: APP_API_HEADERS });
}
