import type {
  AppBudgetSwap,
  AppFacets,
  AppOutfitDetail,
  AppOutfitListResponse,
  AppOutfitSummary,
  AppPhoto,
  AppPiece,
  AppPieceSide,
  AppSearchGroupHit,
  AppSearchResponse,
  AppSort,
} from "@/lib/app-catalog-types";
import {
  celebrityNames,
  hasOccasion,
  isNewLook,
  occasionNames,
  sameName,
  savingThresholds,
  swapPriceRange,
} from "@/lib/archive";
import { piecePrice, tagFor, type PriceMode } from "@/lib/link-display";
import { headline } from "@/lib/outfit-seo";
import { suggestPhotoAlt } from "@/lib/photo-alt";
import { isSpecificCredit } from "@/lib/photo-credit";
import { searchWithFallback, type SearchEntry } from "@/lib/search";
import { outfitSlug } from "@/lib/slugs";
import {
  budgetSwapsOf,
  budgetTier,
  effectiveCredit,
  isBuyable,
  isMonetised,
  outfitOccasions,
  outfitPhotos,
  pieceLink,
  pricing,
  type Outfit,
  type OutfitItem,
  type PieceLink,
} from "@/lib/types";

/**
 * The mobile app's catalog, built from the published looks.
 *
 * Pure: no database, no Next. The routes under app/api/app/v1 feed it
 * `getPublishedOutfits()` through a tagged cache (lib/db/app-catalog.ts), so
 * a draft can never reach it and an admin save refreshes it with the rest of
 * the site. Every number and every word here comes from the helpers the
 * website itself renders with, so the app cannot disagree with the page.
 */

/** Cache tag for the app catalog. Cleared by `revalidatePublicSite()`. */
export const APP_CATALOG_TAG = "app-catalog";

/** Sent with every app API response. */
export const APP_API_HEADERS = {
  // The app decides when to refetch; no CDN or proxy should hold an old answer
  // after an admin edit has refreshed the catalog.
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
} as const;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
export const MAX_SLUGS = 100;
const RELATED_LIMIT = 4;

const SORTS: readonly AppSort[] = ["new", "saving", "cheap", "lux"];

/** One look, prepared once per cache fill. Plain JSON, because the cache serialises it. */
export type AppCatalogEntry = {
  detail: AppOutfitDetail;
  /** Sort key for "biggest saving", which the summary does not carry. */
  savingTotal: number;
};

export type AppCatalog = {
  /** Newest first, ties in archive order: the site's default sort. */
  entries: AppCatalogEntry[];
  facets: AppFacets;
  builtAt: string;
};

/* ------------------------------------------------------------- building */

/** The path a click goes through, so it is counted and dead links are caught (app/go/[pieceId]). */
export function goPath(pieceId: string, side: "original" | "swap", slug: string, budget?: number) {
  const params = new URLSearchParams({ side });
  if (budget !== undefined) params.set("budget", String(budget));
  // `from` is how the click report tells app traffic from the site's.
  params.set("from", `/app/outfits/${slug}`);
  return `/go/${encodeURIComponent(pieceId)}?${params.toString()}`;
}

function photosOf(outfit: Outfit): AppPhoto[] {
  return outfitPhotos(outfit).map((photo, index) => {
    const credit = effectiveCredit(outfit, photo);
    return {
      url: photo.url,
      // The detail page's own rule (components/site/Thumb.tsx outfitAlt).
      alt: photo.alt?.trim() || suggestPhotoAlt(outfit, index),
      // An unspecific credit is printed by the site as "source not yet credited".
      credit: credit && isSpecificCredit(credit) ? credit : null,
    };
  });
}

function summaryOf(outfit: Outfit, now: Date): AppOutfitSummary {
  const money = pricing(outfit);
  return {
    slug: outfitSlug(outfit),
    title: headline(outfit),
    celebrity: outfit.celebrity,
    event: outfit.event,
    occasions: outfitOccasions(outfit),
    date: outfit.date,
    isNew: isNewLook(outfit, now),
    image: photosOf(outfit)[0] ?? null,
    pricing: {
      worn: money.anyPriced ? money.wornTotal : null,
      swap: money.anySwapped ? money.swapTotal : null,
      savingPct: money.savingPct,
      pieces: money.pieces,
      swapped: money.swapped,
      allSwapped: money.allSwapped,
    },
  };
}

function sideOf(item: OutfitItem, mode: PriceMode, slug: string): AppPieceSide {
  const side = mode === "worn" ? "original" : "swap";
  const link: PieceLink | undefined = pieceLink(item, side);
  const brand = (mode === "worn" ? item.wornBrand : item.swapBrand) ?? null;
  return {
    match: mode === "swap" ? "Similar" : brand ? "Exact" : "Unidentified",
    brand,
    price: (mode === "worn" ? item.worn : item.swap) ?? null,
    priceText: piecePrice(item, mode),
    tag: tagFor(item, mode),
    // No id means no counted route to the shop; the site draws no button either.
    buyPath: item.id && isBuyable(link) ? goPath(item.id, side, slug) : null,
    retailer: link?.retailer ?? null,
    affiliate: isMonetised(link),
  };
}

function pieceOf(item: OutfitItem, slug: string): AppPiece {
  const budgetSwaps: AppBudgetSwap[] = budgetSwapsOf(item).map((swap, index) => ({
    tier: budgetTier(swap.price) ?? 0,
    brand: swap.brand,
    price: swap.price,
    // `budget` is the index in budgetSwapsOf order, which is what /go reads back.
    buyPath: item.id && isBuyable(swap.link) ? goPath(item.id, "swap", slug, index) : null,
    retailer: swap.link.retailer ?? null,
    affiliate: isMonetised(swap.link),
  }));
  return {
    id: item.id ?? null,
    name: item.name,
    category: item.category ?? null,
    note: item.note?.trim() || null,
    hotspot: item.hotspot ?? null,
    original: sideOf(item, "worn", slug),
    swap: sideOf(item, "swap", slug),
    budgetSwaps,
  };
}

function detailOf(outfit: Outfit, published: Outfit[], now: Date): AppOutfitDetail {
  const summary = summaryOf(outfit, now);
  const pieces = outfit.items.map((item) => pieceOf(item, summary.slug));
  return {
    ...summary,
    photos: photosOf(outfit),
    notes: (outfit.notes ?? []).map((note) => note.trim()).filter(Boolean),
    pieces,
    hasAffiliate: pieces.some(
      (piece) => piece.original.affiliate || piece.swap.affiliate || piece.budgetSwaps.some((swap) => swap.affiliate),
    ),
    webPath: `/outfits/${summary.slug}`,
    // The same rail the page shows (app/outfits/[slug]/page.tsx sameOccasion).
    related: published
      .filter((other) => other.id !== outfit.id && hasOccasion(other, outfit.occasion))
      .slice(0, RELATED_LIMIT)
      .map((other) => summaryOf(other, now)),
  };
}

function facetsOf(published: Outfit[], byNewest: Outfit[]): AppFacets {
  const latestPhoto = new Map<string, string>();
  for (const outfit of byNewest) {
    const photo = outfitPhotos(outfit)[0];
    if (photo && !latestPhoto.has(outfit.celebrity)) latestPhoto.set(outfit.celebrity, photo.url);
  }
  return {
    occasions: occasionNames(published).map((name) => ({
      name,
      count: published.filter((outfit) => hasOccasion(outfit, name)).length,
    })),
    celebrities: celebrityNames(published).map((name) => ({
      name,
      count: published.filter((outfit) => sameName(outfit.celebrity, name)).length,
      image: latestPhoto.get(name) ?? null,
    })),
    swapRange: swapPriceRange(published),
    savingThresholds: savingThresholds(published),
  };
}

/**
 * Builds the whole catalog. `published` must already be filtered by
 * `isPublished` — callers pass `getPublishedOutfits()`.
 */
export function buildAppCatalog(published: Outfit[], now = new Date()): AppCatalog {
  // Stable sort: equal dates keep archive order, as on the site.
  const byNewest = [...published].sort((a, b) => b.date.localeCompare(a.date));
  return {
    entries: byNewest.map((outfit) => ({
      detail: detailOf(outfit, published, now),
      savingTotal: pricing(outfit).savingTotal,
    })),
    facets: facetsOf(published, byNewest),
    builtAt: now.toISOString(),
  };
}

export const summaryFromDetail = (detail: AppOutfitDetail): AppOutfitSummary => ({
  slug: detail.slug,
  title: detail.title,
  celebrity: detail.celebrity,
  event: detail.event,
  occasions: detail.occasions,
  date: detail.date,
  isNew: detail.isNew,
  image: detail.image,
  pricing: detail.pricing,
});

export const findDetail = (catalog: AppCatalog, slug: string) =>
  catalog.entries.find((entry) => entry.detail.slug === slug)?.detail;

/* -------------------------------------------------------------- querying */

export type AppListQuery = AppOutfitListResponse["filters"] & { page: number; limit: number };

type Parsed = { ok: true; query: AppListQuery } | { ok: false; message: string };

function positiveInt(raw: string | null, fallback: number, name: string, max?: number): number | string {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < 1) return `${name} must be a whole number of 1 or more.`;
  const value = Number(raw);
  return max ? Math.min(value, max) : value;
}

function amount(raw: string | null, name: string): number | null | string {
  if (raw === null || raw === "") return null;
  if (!/^\d+$/.test(raw)) return `${name} must be a whole number.`;
  return Number(raw);
}

/**
 * Reads the list endpoint's query string. The filters are the ones the
 * website's outfits index offers (components/outfits/OutfitsExplorer.tsx):
 *   occasion   repeatable, any of
 *   celebrity  repeatable, any of
 *   maxSwap    rupees, swap total at or under
 *   minSaving  percent, saving at or over
 *   sort       new | saving | cheap | lux
 * plus `slugs` (comma-separated) for the Saved tab, and `page` / `limit`.
 */
export function parseListQuery(params: URLSearchParams): Parsed {
  const page = positiveInt(params.get("page"), 1, "page");
  const limit = positiveInt(params.get("limit"), DEFAULT_PAGE_SIZE, "limit", MAX_PAGE_SIZE);
  const maxSwap = amount(params.get("maxSwap"), "maxSwap");
  const minSaving = amount(params.get("minSaving"), "minSaving");
  for (const value of [page, limit, maxSwap, minSaving]) {
    if (typeof value === "string") return { ok: false, message: value };
  }

  const sort = (params.get("sort") ?? "new") as AppSort;
  if (!SORTS.includes(sort)) return { ok: false, message: `sort must be one of ${SORTS.join(", ")}.` };

  const list = (name: string) => params.getAll(name).map((value) => value.trim()).filter(Boolean);
  const slugsRaw = params.get("slugs");
  const slugs = slugsRaw === null ? null : [...new Set(slugsRaw.split(",").map((s) => s.trim()).filter(Boolean))];
  if (slugs && slugs.length > MAX_SLUGS) return { ok: false, message: `slugs takes at most ${MAX_SLUGS} values.` };

  return {
    ok: true,
    query: {
      page: page as number,
      limit: limit as number,
      occasion: list("occasion"),
      celebrity: list("celebrity"),
      maxSwap: maxSwap as number | null,
      minSaving: minSaving as number | null,
      sort,
      slugs,
    },
  };
}

/** Looks with nothing to compare sink, as on the site (lib/types.ts sort keys). */
const swapKey = (entry: AppCatalogEntry) => entry.detail.pricing.swap ?? Number.POSITIVE_INFINITY;
const wornKey = (entry: AppCatalogEntry) => entry.detail.pricing.worn ?? 0;

export function queryCatalog(catalog: AppCatalog, query: AppListQuery): AppOutfitListResponse {
  const wanted = query.slugs ? new Set(query.slugs) : null;
  const matches = catalog.entries.filter(({ detail }) => {
    if (wanted && !wanted.has(detail.slug)) return false;
    // `occasions` is the primary occasion followed by the rest, which is what hasOccasion reads.
    const filed = { occasion: detail.occasions[0] ?? "", occasions: detail.occasions };
    if (query.occasion.length && !query.occasion.some((name) => hasOccasion(filed, name))) return false;
    if (query.celebrity.length && !query.celebrity.some((name) => sameName(name, detail.celebrity))) return false;
    // A look with no swap has no swap total, so a price cap leaves it out (as on the site).
    if (query.maxSwap !== null && (detail.pricing.swap ?? Number.POSITIVE_INFINITY) > query.maxSwap) return false;
    if (query.minSaving !== null && (detail.pricing.savingPct ?? -1) < query.minSaving) return false;
    return true;
  });

  // Entries are already newest first; the other sorts are stable over that.
  const sorted =
    query.sort === "saving" ? [...matches].sort((a, b) => b.savingTotal - a.savingTotal)
    : query.sort === "cheap" ? [...matches].sort((a, b) => swapKey(a) - swapKey(b))
    : query.sort === "lux" ? [...matches].sort((a, b) => wornKey(b) - wornKey(a))
    : matches;

  const start = (query.page - 1) * query.limit;
  const items = sorted.slice(start, start + query.limit).map((entry) => summaryFromDetail(entry.detail));
  const { page, limit, ...filters } = query;
  return {
    items,
    page,
    limit,
    total: sorted.length,
    nextPage: start + query.limit < sorted.length ? page + 1 : null,
    filters,
    facets: catalog.facets,
  };
}

/* ---------------------------------------------------------------- search */

/** The website's /search page trims queries to this length too. */
export const SEARCH_QUERY_MAX = 120;
/** As many results as the /search page shows. */
export const MAX_SEARCH_RESULTS = 60;
const SUGGESTIONS_EACH = 3;

export type AppSearchQuery = { q: string; limit: number };

/** Reads GET /api/app/v1/search: `q` (may be empty) and `limit` (at most 60). */
export function parseSearchQuery(
  params: URLSearchParams,
): { ok: true; query: AppSearchQuery } | { ok: false; message: string } {
  const limit = positiveInt(params.get("limit"), MAX_SEARCH_RESULTS, "limit", MAX_SEARCH_RESULTS);
  if (typeof limit === "string") return { ok: false, message: limit };
  return { ok: true, query: { q: (params.get("q") ?? "").trim().slice(0, SEARCH_QUERY_MAX), limit } };
}

const busiest = (names: { name: string; count: number }[]) =>
  [...names].sort((a, b) => b.count - a.count).slice(0, SUGGESTIONS_EACH).map((entry) => entry.name);

/**
 * What to offer when there is nothing to show, as on the /search page: the
 * busiest people and occasions and the labels in the archive, so every
 * suggestion returns something. Never the query that just failed.
 */
function suggestionsFor(catalog: AppCatalog, query: string): string[] {
  const labels = [
    ...new Set(
      catalog.entries.flatMap(({ detail }) =>
        detail.pieces.map((piece) => piece.original.brand ?? piece.swap.brand).filter(Boolean),
      ),
    ),
  ].slice(0, SUGGESTIONS_EACH) as string[];
  const asked = query.toLowerCase();
  return [...busiest(catalog.facets.celebrities), ...busiest(catalog.facets.occasions), ...labels]
    .filter((value, position, all) => all.indexOf(value) === position)
    .filter((value) => value.trim().toLowerCase() !== asked);
}

/**
 * Runs the website's search (lib/search.ts `searchWithFallback`, over the
 * index `buildSearchIndex` makes for /search) and answers in the app's shapes:
 * looks as list summaries, celebrities and occasions as filters for the list.
 */
export function searchCatalog(
  catalog: AppCatalog,
  index: SearchEntry[],
  { q, limit }: AppSearchQuery,
): AppSearchResponse {
  const outcome = q
    ? searchWithFallback(index, q, limit)
    : { entries: [] as SearchEntry[], partial: false, matched: 0, words: 0 };

  const bySlug = new Map(catalog.entries.map(({ detail }) => [detail.slug, detail]));
  const looks: AppOutfitSummary[] = [];
  const celebrities: AppSearchGroupHit[] = [];
  const occasions: AppSearchGroupHit[] = [];

  for (const entry of outcome.entries) {
    if (entry.kind === "Look") {
      // Look entries link to `/outfits/<slug>` (lib/search.ts).
      const detail = bySlug.get(entry.href.replace(/^\/outfits\//, ""));
      if (detail) looks.push(summaryFromDetail(detail));
    } else if (entry.kind === "Celebrity") {
      const count = catalog.entries.filter(({ detail }) => sameName(detail.celebrity, entry.title)).length;
      if (count) celebrities.push({ name: entry.title, count, image: entry.image ?? null });
    } else {
      const count = catalog.entries.filter(({ detail }) =>
        hasOccasion({ occasion: detail.occasions[0] ?? "", occasions: detail.occasions }, entry.title),
      ).length;
      if (count) occasions.push({ name: entry.title, count, image: entry.image ?? null });
    }
  }

  const found = looks.length + celebrities.length + occasions.length;
  return {
    query: q,
    celebrities,
    occasions,
    looks,
    partial: outcome.partial && found > 0,
    matched: outcome.matched,
    words: outcome.words,
    suggestions: found ? [] : suggestionsFor(catalog, q),
  };
}
