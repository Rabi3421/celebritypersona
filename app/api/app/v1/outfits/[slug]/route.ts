import { APP_API_HEADERS, findDetail } from "@/lib/app-catalog";
import type { AppErrorResponse, AppOutfitDetailResponse } from "@/lib/app-catalog-types";
import { getAppCatalog } from "@/lib/db/app-catalog";
import { movedOutfitSlug } from "@/lib/db/content";

/**
 * GET /api/app/v1/outfits/[slug] — one published look for the mobile app.
 *
 * 404 for a draft and for a slug that never existed: the catalog holds only
 * published looks, so a draft is indistinguishable from nothing. A slug that
 * was renamed answers 308 to the new one, as the page does, so a bookmark
 * saved under the old name still opens.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Params) {
  const { slug } = await params;
  const catalog = await getAppCatalog();

  const outfit = findDetail(catalog, slug);
  if (outfit) {
    const body: AppOutfitDetailResponse = { outfit };
    return Response.json(body, { headers: APP_API_HEADERS });
  }

  // Only on a miss, so a live slug never costs a database read.
  const moved = await movedOutfitSlug(slug);
  if (moved && moved !== slug && findDetail(catalog, moved)) {
    const target = new URL(`/api/app/v1/outfits/${encodeURIComponent(moved)}`, request.url);
    return new Response(null, { status: 308, headers: { ...APP_API_HEADERS, Location: target.toString() } });
  }

  const body: AppErrorResponse = { error: "not_found", message: "No published outfit has that slug." };
  return Response.json(body, { status: 404, headers: APP_API_HEADERS });
}
