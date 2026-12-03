/**
 * The public catalog API's response shapes (GET /api/app/v1/outfits and
 * GET /api/app/v1/outfits/[slug]), read by the mobile app.
 *
 * Types only, with no imports, so mobile/ can type-check against this exact
 * file without pulling in any website code. The builder that fills these in
 * is lib/app-catalog.ts.
 *
 * v1 is a contract: add optional fields freely, but rename or remove one only
 * under a new version path, because installed apps keep reading the old shape.
 */

export type AppPhoto = {
  /** Public Firebase Storage URL, loaded directly (not through /_next/image). */
  url: string;
  alt: string;
  /** The credit that applies to this photo, or null when none is on record. */
  credit: string | null;
};

export type AppPricing = {
  /** Sum of confirmed original prices, or null when none is confirmed. */
  worn: number | null;
  /** Sum of the main swaps, or null when no piece has a swap. */
  swap: number | null;
  /** Whole-percent saving on the pieces that have both prices, or null. */
  savingPct: number | null;
  pieces: number;
  swapped: number;
  allSwapped: boolean;
};

export type AppOutfitSummary = {
  slug: string;
  title: string;
  celebrity: string;
  event: string;
  /** Primary occasion first, then the others it is filed under. */
  occasions: string[];
  /** YYYY-MM-DD, the day the look was worn or posted. */
  date: string;
  /** Added within the last three days (the site's "New" badge). */
  isNew: boolean;
  /** Lead photo, 4:5, or null when the look has none. */
  image: AppPhoto | null;
  pricing: AppPricing;
};

/** Mirrors lib/link-display.ts `tagFor`: the words the site prints beside a piece. */
export type AppTag = { text: string; archived: boolean };

export type AppPieceSide = {
  /** "Exact" or "Unidentified" on the original side; "Similar" on the swap side. */
  match: 'Exact' | 'Unidentified' | 'Similar';
  brand: string | null;
  price: number | null;
  /** The site's wording for the price: "₹2,999", "Price unconfirmed" or "No swap yet". */
  priceText: string;
  tag: AppTag;
  /** Path on the website (`/go/...`) that records the click and redirects to the shop,
   *  or null when the piece cannot be bought right now. Resolve against the API origin. */
  buyPath: string | null;
  retailer: string | null;
  /** The link is an affiliate link. */
  affiliate: boolean;
};

export type AppBudgetSwap = {
  /** The band it falls in: 1000, 2500 or 5000 ("Under ₹1,000"…). */
  tier: number;
  brand: string;
  price: number;
  buyPath: string | null;
  retailer: string | null;
  affiliate: boolean;
};

export type AppPiece = {
  id: string | null;
  name: string;
  category: string | null;
  note: string | null;
  /** Position on the lead photo, in percent of width and height. */
  hotspot: { x: number; y: number } | null;
  original: AppPieceSide;
  swap: AppPieceSide;
  /** Extra swaps at other prices, cheapest first. */
  budgetSwaps: AppBudgetSwap[];
};

export type AppOutfitDetail = AppOutfitSummary & {
  photos: AppPhoto[];
  /** "About this look" paragraphs. */
  notes: string[];
  pieces: AppPiece[];
  /** Any link on the page is an affiliate link: show the disclosure. */
  hasAffiliate: boolean;
  /** The look's page on the website, as a path (for sharing). */
  webPath: string;
  /** Up to four other looks for the same occasion. */
  related: AppOutfitSummary[];
};

export type AppSort = 'new' | 'saving' | 'cheap' | 'lux';

export type AppFacets = {
  occasions: { name: string; count: number }[];
  celebrities: { name: string; count: number; image: string | null }[];
  /** Bounds for "Max swap price", or null when the catalog cannot be split by it. */
  swapRange: { min: number; max: number; step: number } | null;
  /** Offered "Minimum saving" percentages. */
  savingThresholds: number[];
};

export type AppOutfitListResponse = {
  items: AppOutfitSummary[];
  page: number;
  limit: number;
  /** Looks matching the filters, across all pages. */
  total: number;
  nextPage: number | null;
  /** Echo of the filters that were applied. */
  filters: {
    occasion: string[];
    celebrity: string[];
    maxSwap: number | null;
    minSaving: number | null;
    sort: AppSort;
    slugs: string[] | null;
  };
  /** Counted over the whole published catalog, not the filtered page. */
  facets: AppFacets;
};

export type AppOutfitDetailResponse = { outfit: AppOutfitDetail };

export type AppErrorResponse = { error: 'not_found' | 'bad_request'; message: string };

/* ----------------------------------------------------------------- search */

/** A celebrity or occasion that matched: open the outfit list filtered by `name`. */
export type AppSearchGroupHit = {
  /** The value to pass as `celebrity` or `occasion` to GET /api/app/v1/outfits. */
  name: string;
  /** Published looks filed under it. */
  count: number;
  /** Lead photo of its newest look, or null. */
  image: string | null;
};

/**
 * GET /api/app/v1/search?q=: the website's search (lib/search.ts, the /search
 * page), with the same index and ranking. Brands and piece names are matched
 * too, and they lead to the looks carrying them.
 */
export type AppSearchResponse = {
  /** The query as it was searched: trimmed, at most 120 characters. */
  query: string;
  celebrities: AppSearchGroupHit[];
  occasions: AppSearchGroupHit[];
  looks: AppOutfitSummary[];
  /** Nothing matched every word, so these match only some: say so. */
  partial: boolean;
  /** Words the best result matched, and words in the query. */
  matched: number;
  words: number;
  /**
   * Things to search for: the busiest celebrities, occasions and labels, never
   * the query itself. Filled when the query is empty or found nothing.
   */
  suggestions: string[];
};

/* ---------------------------------------------------------------- updates */

/**
 * GET /api/app/v1/update-policy: whether an installed build should update.
 * Builds are compared with each platform's own rules: an Android versionCode
 * is one integer, an iOS CFBundleVersion is up to three dot-separated integers
 * ("12", "1.4.2"). `latestVersion` is the display version for messages only.
 */
export type AppPlatformUpdatePolicy =
  | { enabled: false }
  | {
      enabled: true;
      /** Android applicationId or iOS bundle ID the policy is for. The app ignores a policy for another ID. */
      appId: string;
      /** Newest build available to everyone in the store. */
      latestBuild: string;
      /** Display version of that build, e.g. "1.4.0". */
      latestVersion: string;
      /** Builds below this must update before the app can be used. */
      minimumBuild: string;
      /** The store listing (Google Play or App Store), always HTTPS. */
      storeUrl: string;
    };

export type AppUpdatePolicyResponse = {
  android: AppPlatformUpdatePolicy;
  ios: AppPlatformUpdatePolicy;
};
