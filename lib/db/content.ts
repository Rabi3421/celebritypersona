import "server-only";
import { cache } from "react";
import { getDb } from "@/lib/mongodb";
import { brandViews, celebrityViews, completeLooks, occasionViews } from "@/lib/archive";
import { inr, plural } from "@/lib/format";
import { MIN_ANSWERABLE_TRENDING, MIN_LOOKS_FOR_UNDER_5K, UNDER_5K } from "@/lib/thresholds";
import { isPublished, pricing } from "@/lib/types";
import { TRENDING_METHOD_ANSWER } from "@/lib/trending";
import { trendingAnswerer } from "@/lib/trending-answers";
import type { InstagramReel } from "@/lib/instagram";
import { celebritySlug, nameSlug, occasionSlug, outfitSlug } from "@/lib/slugs";
import type {
  Brand,
  BudgetPage,
  Celebrity,
  CelebrityRequest,
  HomeContent,
  LinkClick,
  MailJob,
  Occasion,
  Outfit,
  PriceReport,
  SlugRedirect,
  Subscriber,
  TrendingSearch,
} from "@/lib/types";

/** A leaderboard row as the public site publishes it. */
export type TrendingRow = TrendingSearch & { decoded: boolean };

/**
 * Every read the site makes. `cache()` dedupes within a single render, so a
 * page whose layout, header and body all want the outfit list still issues one
 * query. Public pages are prerendered, so in production these run at build.
 *
 * `_id` is always projected away: the documents cross into client components,
 * where an ObjectId would not serialise.
 */

const NO_ID = { projection: { _id: 0 } } as const;

/**
 * Every record in the collection, drafts and undecoded looks included.
 *
 * The admin panel only. A public surface that reads this publishes looks the
 * archive has not decoded — which is how a record with no pieces at all ended
 * up leading "Biggest complete-look savings" on the trending page.
 */
export const getAllOutfits = cache(async (): Promise<Outfit[]> => {
  const db = await getDb();
  return db.collection<Outfit>("outfits").find({}, NO_ID).sort({ id: 1 }).toArray();
});

/**
 * The looks a reader may see: not a draft, and carrying a swap or a confirmed
 * original price. See `isPublished`.
 *
 * Every public page, every count, the sitemap and the search index read this.
 * The old `getOutfits()` was removed rather than redefined, so that each of its
 * forty call sites had to be looked at and answered deliberately — and so that
 * a new public surface cannot reach the unfiltered list by reaching for the
 * obvious name.
 */
export const getPublishedOutfits = cache(async (): Promise<Outfit[]> => {
  // Drafts are left out by the database, so they are never sent over the wire;
  // the rest of the rule (a swap or a confirmed price) needs the items, so it
  // is still applied here, and `isPublished` stays the one definition.
  const db = await getDb();
  const live = await db.collection<Outfit>("outfits").find({ status: { $ne: "draft" } }, NO_ID).sort({ id: 1 }).toArray();
  return live.filter(isPublished);
});

/**
 * The one look that holds a piece, drafts included — for the /go redirect,
 * which used to read every look in full to follow one link. Uses the
 * `items.id` index (scripts/db-indexes.mjs).
 */
export async function getOutfitByPieceId(pieceId: string): Promise<Outfit | null> {
  const db = await getDb();
  return db.collection<Outfit>("outfits").findOne({ "items.id": pieceId }, NO_ID);
}

/**
 * The admin sidebar's counts that need no document: counted by the database
 * instead of loading every subscriber, report and request to take a length.
 */
export const getAdminCounts = cache(async () => {
  const db = await getDb();
  const [reports, requests, subscribers] = await Promise.all([
    db.collection("priceReports").countDocuments({}),
    db.collection("celebrityRequests").countDocuments({}),
    db.collection("subscribers").countDocuments({ status: "Active" }),
  ]);
  return { reports, requests, subscribers };
});

export const getOutfitBySlug = cache(async (slug: string) => {
  const outfits = await getPublishedOutfits();
  return outfits.find((outfit) => outfitSlug(outfit) === slug);
});

export const getCelebrities = cache(async (): Promise<Celebrity[]> => {
  const db = await getDb();
  return db
    .collection<Celebrity>("celebrities")
    .find({}, NO_ID)
    .sort({ id: 1 })
    .toArray();
});

/**
 * Records joined to the numbers the archive computes for them. Every public
 * page reads these rather than the raw documents: a card's look count and the
 * looks behind it come from the same query, so they cannot drift apart.
 */
export const getCelebrityViews = cache(async () => {
  const [celebrities, outfits] = await Promise.all([getCelebrities(), getPublishedOutfits()]);
  return celebrityViews(celebrities, outfits);
});

export const getCelebrityBySlug = cache(async (slug: string) => {
  const celebrities = await getCelebrityViews();
  return celebrities.find((celebrity) => celebritySlug(celebrity) === slug);
});

export const getBrands = cache(async (): Promise<Brand[]> => {
  const db = await getDb();
  return db.collection<Brand>("brands").find({}, NO_ID).sort({ id: 1 }).toArray();
});

/** Every label the archive names, with or without a record, joined to the
 *  looks behind it. */
export const getBrandViews = cache(async () => {
  const [brands, outfits] = await Promise.all([getBrands(), getPublishedOutfits()]);
  return brandViews(brands, outfits);
});

export const getBrandBySlug = cache(async (slug: string) => {
  const brands = await getBrandViews();
  return brands.find((brand) => nameSlug(brand.name) === slug);
});

/** The editorial half of the four budget pages, keyed by cap. A cap with no
 *  document yet simply has no intro or search overrides. */
export const getBudgetPages = cache(async (): Promise<BudgetPage[]> => {
  const db = await getDb();
  return db.collection<BudgetPage>("budgetPages").find({}, NO_ID).sort({ cap: 1 }).toArray();
});

export const getOccasions = cache(async (): Promise<Occasion[]> => {
  const db = await getDb();
  return db
    .collection<Occasion>("occasions")
    .find({}, NO_ID)
    .sort({ id: 1 })
    .toArray();
});

export const getOccasionViews = cache(async () => {
  const [occasions, outfits] = await Promise.all([getOccasions(), getPublishedOutfits()]);
  return occasionViews(occasions, outfits);
});

export const getOccasionBySlug = cache(async (slug: string) => {
  const occasions = await getOccasionViews();
  return occasions.find((occasion) => occasionSlug(occasion) === slug);
});

/**
 * The rows exactly as an editor stored them. The admin list and the admin edit
 * form read these, so editing a row cannot write a computed blurb back over
 * the editor's own wording.
 *
 * Nothing public should use this. Public surfaces read `getTrendingRows()`.
 */
export const getTrendingSearches = cache(async (): Promise<TrendingSearch[]> => {
  const db = await getDb();
  const searches = await db
    .collection<TrendingSearch>("trendingSearches")
    .find({}, NO_ID)
    .sort({ volume: -1 })
    .toArray();

  const [outfits, celebrities, occasions] = await Promise.all([
    getPublishedOutfits(),
    getCelebrityViews(),
    getOccasionViews(),
  ]);
  const livePaths = new Set([
    "/",
    "/outfits",
    "/celebrities",
    "/occasions",
    "/budget",
    "/trending",
    "/saved",
    "/search",
    ...outfits.map((outfit) => `/outfits/${outfitSlug(outfit)}`),
    ...celebrities.map((celebrity) => `/celebrities/${celebritySlug(celebrity)}`),
    ...occasions.map((occasion) => `/occasions/${occasionSlug(occasion)}`),
  ]);

  return searches.map((search) => {
    // A leaderboard row is editorial and can outlive the page it once linked
    // to. Keep the question visible, but never publish a dead destination.
    const pathname = search.href.startsWith("/") && !search.href.startsWith("//")
      ? search.href.split(/[?#]/)[0]
      : "";
    return livePaths.has(pathname)
      ? search
      : { ...search, href: `/search?q=${encodeURIComponent(search.term)}` };
  });
});

/**
 * The leaderboard as the public site publishes it: every blurb computed from
 * the looks the term actually finds, and every row that finds nothing pointed
 * at the search results for it rather than at a page that cannot answer the
 * question.
 *
 * The stored `answer` is dropped here rather than in the components, so there
 * is one place where a fabricated blurb could get back onto the site and it is
 * this function.
 */
export const getTrendingRows = cache(async (): Promise<TrendingRow[]> => {
  const [searches, outfits, celebrities, occasions] = await Promise.all([
    getTrendingSearches(),
    getPublishedOutfits(),
    getCelebrityViews(),
    getOccasionViews(),
  ]);

  const answerFor = trendingAnswerer({ outfits, celebrities, occasions });

  return searches.map((search) => {
    const answer = answerFor(search.term);
    return {
      ...search,
      answer: answer.text,
      decoded: answer.decoded,
      // A question we have not answered goes to the search results for it,
      // which say honestly what the archive holds and lead somewhere real.
      href: answer.decoded
        ? search.href
        : `/search?q=${encodeURIComponent(search.term)}`,
    };
  });
});

/**
 * The rows a reader may see: only those the archive answers, and only once
 * there are enough of them for the board to be worth printing.
 *
 * An empty array means the leaderboard is not published at all — the caller
 * renders nothing rather than a heading over a gap.
 */
export const getPublicTrendingRows = cache(async (): Promise<TrendingRow[]> => {
  const answered = (await getTrendingRows()).filter((row) => row.decoded);
  return answered.length >= MIN_ANSWERABLE_TRENDING ? answered : [];
});

type SiteDoc<T> = { key: string; value: T };

async function siteContent<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  const doc = await db
    .collection<SiteDoc<T>>("siteContent")
    .findOne({ key }, NO_ID);
  return doc?.value;
}

export const getHomeContent = cache(async () => {
  const home = await siteContent<HomeContent>("home");
  if (!home) throw new Error("siteContent/home is missing. Run npm run seed:content.");
  return home;
});

/**
 * The reels the mirror last stored, with our own thumbnails.
 *
 * Empty until `npm run instagram:mirror` has run, which is the same state the
 * section already handled when no token was configured: it is simply absent.
 */
export const getMirroredReels = cache(async (): Promise<InstagramReel[]> => {
  return (await siteContent<InstagramReel[]>("reels")) ?? [];
});

export const getTrendingFaqs = cache(async () => {
  const [faqs, outfits] = await Promise.all([
    siteContent<{ q: string; a: string }[]>("trendingFaqs").then((value) => value ?? []),
    getPublishedOutfits(),
  ]);

  return faqs.map((faq) => {
    const question = faq.q.toLowerCase();
    if (question.includes("decide what is trending")) {
      return { ...faq, a: TRENDING_METHOD_ANSWER };
    }
    if (question.includes("prices") && question.includes("current")) {
      return {
        ...faq,
        a: "Every outfit page shows its exact verification date and warns when a recheck is due. Retailers change prices without warning, so always confirm the current figure on the retailer page.",
      };
    }
    // "Often, yes … mostly in the airport, casual and sangeet categories" was
    // a claim about an archive that did not exist: it named categories by
    // guess and promised a result the reader could not reproduce. Answered
    // from the looks that actually rebuild under the ceiling, or not promised.
    if (question.includes("under") && question.includes("5,000")) {
      return { ...faq, a: underBudgetAnswer(outfits) };
    }
    return faq;
  });
});

/** The honest answer to "can I find a full celebrity look under ₹5,000?" */
function underBudgetAnswer(outfits: Outfit[]): string {
  const within = completeLooks(outfits).filter(
    (outfit) => pricing(outfit).swapTotal <= UNDER_5K,
  );

  if (within.length < MIN_LOOKS_FOR_UNDER_5K) {
    return (
      `Sometimes. A complete look only counts here once every piece in it has an ` +
      `alternative we have found and priced, and the archive holds ${plural(within.length, "look")} ` +
      `that rebuilds for ${inr(UNDER_5K)} or less today. Sort the archive by budget to ` +
      `see exactly what that is, rather than taking our word for how common it is.`
    );
  }

  const occasions = [...new Set(within.map((outfit) => outfit.occasion.toLowerCase()))];
  const cheapest = Math.min(...within.map((outfit) => pricing(outfit).swapTotal));
  return (
    `Often, yes. ${plural(within.length, "look")} in the archive currently rebuilds for ` +
    `${inr(UNDER_5K)} or less, the cheapest at ${inr(cheapest)}, mostly in the ` +
    `${occasions.slice(0, 3).join(", ")} categories where the original leans on one ` +
    `expensive piece rather than four. Sort the archive by budget to see them.`
  );
}

export const getCelebrityRequests = cache(async (): Promise<CelebrityRequest[]> => {
  const db = await getDb();
  return db
    .collection<CelebrityRequest>("celebrityRequests")
    .find({}, NO_ID)
    // Most-wanted first, then whoever has been waiting longest.
    .sort({ votes: -1, firstAskedAt: 1 })
    .toArray();
});

export const getSubscribers = cache(async (): Promise<Subscriber[]> => {
  const db = await getDb();
  return db
    .collection<Subscriber>("subscribers")
    .find({}, NO_ID)
    .sort({ joinedAt: -1 })
    .toArray();
});

/** One address, read fresh. The sender checks this immediately before writing
 *  to somebody, so it must not be cached across the batch. */
export async function getSubscriberByEmail(email: string) {
  const db = await getDb();
  return db.collection<Subscriber>("subscribers").findOne({ email }, NO_ID);
}

export const getMailJobs = cache(async (): Promise<MailJob[]> => {
  const db = await getDb();
  return db
    .collection<MailJob>("mailJobs")
    .find({}, NO_ID)
    .sort({ createdAt: -1 })
    .toArray();
});

/**
 * Every recorded outbound click, newest first.
 *
 * Admin only; nothing public renders these. Not `cache`d across requests in
 * any meaningful way beyond the render, because the revenue screen is the one
 * place somebody is watching for a number to move.
 */
export const getLinkClicks = cache(async (): Promise<LinkClick[]> => {
  const db = await getDb();
  return db
    .collection<LinkClick>("linkClicks")
    .find({}, NO_ID)
    .sort({ at: -1 })
    .toArray();
});

/**
 * Clicks from the last `days` days, newest first, plus the all-time total —
 * what the revenue screen shows, without loading every click ever recorded.
 * `at` is an ISO string, so the range compares as text; it uses the `at`
 * index (scripts/db-indexes.mjs).
 */
export const getRecentLinkClicks = cache(async (days: number): Promise<{ clicks: LinkClick[]; total: number }> => {
  const db = await getDb();
  const collection = db.collection<LinkClick>("linkClicks");
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [clicks, total] = await Promise.all([
    collection.find({ at: { $gte: since } }, NO_ID).sort({ at: -1 }).toArray(),
    collection.estimatedDocumentCount(),
  ]);
  return { clicks, total };
});

export const getPriceReports = cache(async (): Promise<PriceReport[]> => {
  const db = await getDb();
  return db
    .collection<PriceReport>("priceReports")
    .find({}, NO_ID)
    .sort({ receivedAt: -1 })
    .toArray();
});

/**
 * Where a retired URL went, or null if it never existed.
 *
 * Read only when a slug matches nothing live, so a name that comes back into
 * use is served by the record rather than by its own history.
 */
const movedSlug = cache(async (kind: SlugRedirect["kind"], from: string) => {
  const db = await getDb();
  const row = await db.collection<SlugRedirect>("redirects").findOne({ kind, from }, NO_ID);
  return row?.to ?? null;
});

export const movedOutfitSlug = (slug: string) => movedSlug("outfit", slug);
export const movedCelebritySlug = (slug: string) => movedSlug("celebrity", slug);
export const movedOccasionSlug = (slug: string) => movedSlug("occasion", slug);
export const movedBrandSlug = (slug: string) => movedSlug("brand", slug);
