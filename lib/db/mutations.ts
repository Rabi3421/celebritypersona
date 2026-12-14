import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { revalidatePublicSite } from "@/lib/revalidation";
import { deleteObject, ref } from "firebase/storage";
import { uploaderStorage } from "@/lib/firebase";
import { getDb } from "@/lib/mongodb";
import { storageDeleteAllowed } from "@/lib/db-guard";
import { ARCHIVE_HUBS, pingIndexNow } from "@/lib/indexnow";
import { hasSwap, hasWornPrice, isPublished, MAILABLE, outfitOccasions, outfitPhotos } from "@/lib/types";
import { keepBudgetSwapStatus } from "@/lib/budget-swaps";
import { keepStockFacts } from "@/lib/stock-check";
import { withUniquePieceIds } from "@/lib/piece-ids";

/** Piece ids already used by other looks: all of them, or only older looks' (id below `olderThan`). */
async function pieceIdsElsewhere(ids: string[], exceptOutfit: number | null, olderThan?: number): Promise<Set<string>> {
  const wanted = ids.filter(Boolean);
  if (!wanted.length) return new Set();
  const filter = {
    "items.id": { $in: wanted },
    ...(exceptOutfit !== null ? { id: olderThan !== undefined ? { $ne: exceptOutfit, $lt: olderThan } : { $ne: exceptOutfit } } : {}),
  };
  const others = await (await getDb()).collection<Outfit>("outfits").find(filter, { projection: { _id: 0, items: 1 } }).toArray();
  return new Set(others.flatMap((o) => (o.items ?? []).map((item) => item.id).filter((id): id is string => Boolean(id) && wanted.includes(id!))));
}
import { sameName } from "@/lib/archive";
import { budgetBucket, budgetSlug } from "@/lib/budget";
import { blankBrand, blankCelebrity, blankOccasion, missingRecords } from "@/lib/archive-records";
import type { InstagramReel } from "@/lib/instagram";
import { celebritySlug, nameSlug, occasionSlug, outfitSlug } from "@/lib/slugs";
import { REPEAT_CLICK_MS } from "@/lib/click-filter";
import type {
  BudgetPage,
  HubSeo,
  Brand,
  Celebrity,
  MailDelivery,
  MailJob,
  MailJobStatus,
  OptInRecord,
  CelebrityRequest,
  HomeContent,
  LinkClick,
  Occasion,
  Outfit,
  OutfitItem,
  PriceReport,
  RequestStatus,
  SlugRedirect,
  Subscriber,
  SubscriberStatus,
  TrendingSearch,
} from "@/lib/types";

/**
 * Every write the panel makes.
 *
 * Public pages are prerendered, so each mutation revalidates the site. That is
 * deliberately broad: this archive is small, and a stale price is a worse
 * outcome than an extra render.
 *
 * The same call tells IndexNow, so Bing and Copilot learn about a change when
 * it happens rather than on their own schedule. `touched` names the specific
 * pages this write created or altered, when the caller knows them; the hubs
 * are always included because every published record moves the counts and the
 * "latest decoded" rails.
 *
 * The ping is not awaited. Revalidation is what the editor is waiting on, and
 * a search engine's availability is not allowed to hold up a save — or to fail
 * one, which is why `pingIndexNow` swallows its own errors and this adds a
 * second catch for the rejection an unawaited promise would otherwise leave
 * unhandled.
 */
function revalidateSite(touched: string[] = []) {
  // The layout alone missed the sitemap, llms.txt and the search index.
  revalidatePublicSite(touched);
  const ping = () => pingIndexNow([...ARCHIVE_HUBS, ...touched]).catch(() => {});
  // after(): on Vercel the function may be frozen the moment the response is
  // sent, and a fire-and-forget fetch can die with it. after() keeps it alive
  // until the ping is out. Outside a request (a script), there is no request
  // to outlive, so the ping simply runs.
  try {
    after(ping);
  } catch {
    void ping();
  }
}

/** Totals are always the sum of the pieces, never typed in by hand. A piece
 *  with no swap yet contributes to the worn total but not the swap total. */
/** The day an editor last had these prices in front of them. The detail page
 *  used to claim "re-checked 2 days ago" on every look, forever. */
const today = () => new Date().toISOString().slice(0, 10);

export const outfitTotals = (items: OutfitItem[]) => ({
  worn: items.filter(hasWornPrice).reduce((sum, item) => sum + (item.worn ?? 0), 0),
  swap: items.filter(hasSwap).reduce((sum, item) => sum + item.swap, 0),
});

/**
 * Removes stored photos once nothing points at them. Failures are swallowed on
 * purpose: an orphaned file is untidy, but a failed delete must never stop the
 * content change the editor actually asked for.
 */
async function forgetImages(paths: (string | undefined)[]) {
  // Development shares the production bucket and may only delete its own
  // dev/ uploads; see lib/db-guard.ts.
  paths = paths.filter((path) => path && storageDeleteAllowed(path));
  await Promise.all(
    paths.filter(Boolean).map(async (path) => {
      try {
        await deleteObject(ref(await uploaderStorage(), path as string));
      } catch {
        // Already gone, or the uploader could not sign in. Nothing to do.
      }
    }),
  );
}

async function nextId(collection: string) {
  const db = await getDb();
  const [highest] = await db
    .collection(collection)
    .find({}, { projection: { id: 1 }, sort: { id: -1 }, limit: 1 })
    .toArray();
  return ((highest?.id as number) ?? 0) + 1;
}

/* ------------------------------------------------------------------- hubs */

/**
 * The update for a hub record's editorial save: what was posted, stamped with
 * the time for the sitemap, and every optional field the editor emptied
 * removed — or the page would keep serving the old title.
 */
function hubWrite<T extends HubSeo & { intro?: string[]; bio?: string[] }>(input: T) {
  const cleared = (["seoTitle", "seoDescription", "primaryKeyword"] as const).filter((key) => !input[key]);
  // An emptied optional arrives as `undefined`; left in $set it would be
  // written as null, and MongoDB refuses to $set and $unset one path at once.
  const present = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as T;
  return {
    $set: { ...present, updatedAt: new Date().toISOString() },
    ...(cleared.length
      ? { $unset: Object.fromEntries(cleared.map((key) => [key, "" as const])) as Record<string, ""> }
      : {}),
  };
}

/** A brand page's intro and search fields. The record itself is created when
 *  a look first names the label. */
export async function updateBrand(id: number, input: Omit<Brand, "id" | "name">) {
  const db = await getDb();
  await db.collection<Brand>("brands").updateOne({ id }, hubWrite(input));
  revalidateSite();
}

/** One budget page's intro and search fields, created on first save. */
export async function saveBudgetPage(cap: number, input: Omit<BudgetPage, "cap">) {
  const db = await getDb();
  const write = hubWrite(input);
  await db.collection<BudgetPage>("budgetPages").updateOne(
    { cap },
    { ...write, $set: { ...write.$set, cap } },
    { upsert: true },
  );
  revalidateSite();
}

/* ---------------------------------------------------------------- outfits */

/**
 * Creates a record for any celebrity or occasion this look names that has
 * none, so every name the archive uses has a document to hold an intro and
 * its search fields. The virtual rows in `celebrityViews`/`occasionViews`
 * stay as a safety net for data written outside the panel.
 */
async function ensureArchiveRecords(outfit: Pick<Outfit, "celebrity" | "occasion" | "occasions" | "items">) {
  const db = await getDb();
  const celebrities = db.collection<Celebrity>("celebrities");
  const occasions = db.collection<Occasion>("occasions");
  const brands = db.collection<Brand>("brands");
  const noId = { projection: { _id: 0, name: 1 } } as const;
  const missing = missingRecords(
    {
      celebrities: await celebrities.find({}, noId).toArray(),
      occasions: await occasions.find({}, noId).toArray(),
      brands: await brands.find({}, noId).toArray(),
    },
    [outfit],
  );

  for (const name of missing.celebrities) {
    await celebrities.insertOne(blankCelebrity(await nextId("celebrities"), name));
  }
  for (const name of missing.occasions) {
    await occasions.insertOne(blankOccasion(await nextId("occasions"), name));
  }
  for (const name of missing.brands) {
    await brands.insertOne(blankBrand(await nextId("brands"), name));
  }
}

export async function createOutfit(input: Omit<Outfit, "id" | "worn" | "swap">) {
  const db = await getDb();
  // A new look never reuses a piece id another look already has.
  const taken = await pieceIdsElsewhere(input.items.map((item) => item.id ?? ""), null);
  input = withUniquePieceIds(input, taken, randomUUID).look;
  const id = await nextId("outfits");
  await db.collection<Outfit>("outfits").insertOne({
    ...input,
    ...outfitTotals(input.items),
    pricesCheckedAt: today(),
    // The day this look joined the archive, and the day its address became a
    // promise. `isNewLook` counts the New badge from `publishedAt`, and an
    // edit never moves it. A draft has neither until it is first published.
    ...(input.status === "published" ? { publishedAt: today(), slugLockedAt: today() } : {}),
    id,
  });
  await ensureArchiveRecords(input);
  // A new look is the whole reason IndexNow is worth having: name the page
  // itself, and the two archives it has just joined. A draft has no page to
  // name, so nothing is announced for one.
  const created = { ...input, id } as Outfit;
  revalidateSite(isPublished(created) ? outfitTouched(created) : []);
  return id;
}

/** The public pages a single look owns or appears on, for IndexNow. Her
 *  archive and the occasion archive both gain a card, so both changed. */
function outfitTouched(outfit: Outfit): string[] {
  return [
    `/outfits/${outfitSlug(outfit)}`,
    `/celebrities/${nameSlug(outfit.celebrity)}`,
    // Every occasion page it appears on, not only the primary.
    ...outfitOccasions(outfit).map((name) => `/occasions/${nameSlug(name)}`),
    // Every label it names, and the budget page it sits on.
    ...[...new Set(outfit.items.flatMap((item) => [item.wornBrand, item.swapBrand]).filter(Boolean))].map(
      (name) => `/brands/${nameSlug(name as string)}`,
    ),
    ...(budgetBucket(outfit) ? [`/budget/${budgetSlug(budgetBucket(outfit)!)}`] : []),
  ];
}

/**
 * Remembers that a URL moved.
 *
 * Renaming a look's event, or a celebrity, rewrites the slug it is served at —
 * and the old one is what every existing link, share and search result still
 * points at. Kept in a collection of its own so a name no record covers can be
 * redirected too; consulted only when a slug matches nothing live, so a name
 * reused later still wins.
 */
async function rememberSlugMove(kind: SlugRedirect["kind"], from: string, to: string) {
  if (!from || !to || from === to) return;

  const db = await getDb();
  const collection = db.collection<SlugRedirect>("redirects");

  // Anything already pointing at the old slug follows it, so a name renamed
  // twice never leaves a reader on a redirect to a redirect.
  await collection.updateMany({ kind, to: from }, { $set: { to } });
  await collection.deleteMany({ kind, from: to });
  await collection.updateOne(
    { kind, from },
    { $set: { kind, from, to, at: new Date().toISOString() } },
    { upsert: true },
  );
}

/**
 * Moves every look filed under one name to another, and remembers the URLs
 * they answered on before.
 *
 * A look's slug falls back to `celebrity-event-date`, so renaming a celebrity
 * silently rewrites the URL of every look she is in. Without this, a rename
 * split the archive in two — the record under the new name holding nothing,
 * the looks under the old name with no record — and broke their links on the
 * way. Matching is case-insensitive, so a rename also merges the variants.
 */
async function renameAcrossOutfits(
  field: "celebrity" | "occasion",
  from: string,
  to: string,
): Promise<number> {
  if (sameName(from, to)) return 0;

  const db = await getDb();
  const collection = db.collection<Outfit>("outfits");
  // A look can suit an occasion without it being the primary, so the list
  // counts too — otherwise a rename leaves the old name behind in it.
  const affected = (await collection.find({}).toArray()).filter(
    (outfit) =>
      sameName(outfit[field], from) ||
      (field === "occasion" && (outfit.occasions ?? []).some((name) => sameName(name, from))),
  );

  for (const outfit of affected) {
    /**
     * Freeze the URL before touching the name.
     *
     * A look with no stored slug falls back to celebrity-event-date, so this
     * rename used to move its URL as well as the name printed on it — and it
     * recorded a redirect, which made the move survivable but did not make it
     * intended. A published look's address is a promise to everyone who linked
     * to it, and correcting a spelling in somebody's name is not a decision to
     * move ten pages.
     *
     * Writing the slug it already has, in the same update, pins it: the name
     * changes, the address does not, and there is no redirect to record
     * because nothing moved. Changing a slug stays an explicit act in the
     * outfit form, which does record one.
     */
    const renamed = (name: string) => (sameName(name, from) ? to : name);
    await collection.updateOne(
      { id: outfit.id },
      {
        $set: {
          [field]: renamed(outfit[field]),
          slug: outfitSlug(outfit),
          ...(field === "occasion"
            ? {
                occasions: outfitOccasions({
                  occasion: renamed(outfit.occasion),
                  occasions: (outfit.occasions ?? []).map(renamed),
                }),
              }
            : {}),
        },
      },
    );
  }
  return affected.length;
}

export async function updateOutfit(
  id: number,
  input: Omit<Outfit, "id" | "worn" | "swap">,
) {
  const db = await getDb();
  const collection = db.collection<Outfit>("outfits");
  const previous = await collection.findOne({ id });
  input = { ...input, items: keepStockFacts(keepBudgetSwapStatus(input.items, previous?.items ?? []), previous?.items ?? []) };
  // An id shared with an OLDER look is given up here (the older look keeps it and its clicks).
  const takenByOlder = await pieceIdsElsewhere(input.items.map((item) => item.id ?? ""), id, id);
  input = withUniquePieceIds(input, takenByOlder, randomUUID).look;

  /**
   * A slug only moves when an editor types a different one.
   *
   * The form always posts a slug, prefilled with the address the look already
   * has, so an ordinary edit re-writes the same value and the URL stays put —
   * which also freezes a look that had no stored slug of its own at the
   * address it is already being served on. A genuinely different value is an
   * explicit act, and that is the one case that records a 301.
   */
  // Only an address that was ever served needs a 301. A draft's slug is
  // free to change: nobody can have linked to a page that never existed.
  const wasLive = previous ? isPublished(previous) || Boolean(previous.slugLockedAt) : false;
  if (previous && wasLive) {
    await rememberSlugMove("outfit", outfitSlug(previous), outfitSlug({ ...previous, ...input }));
  }

  // A draft going live for the first time: it joins the archive today.
  const firstPublish =
    previous?.status === "draft" && input.status === "published"
      ? {
          publishedAt: previous.publishedAt ?? today(),
          slugLockedAt: previous.slugLockedAt ?? today(),
        }
      : {};

  // `image` is the single-photo field older documents were saved with. Always
  // clearing it keeps one look from carrying two competing photo fields. The
  // search overrides are cleared the same way: a field the editor emptied has
  // to leave the document, or the page would keep serving the old title.
  await collection.updateOne(
    { id },
    {
      $set: {
        ...input,
        images: input.images ?? [],
        ...outfitTotals(input.items),
        ...firstPublish,
        pricesCheckedAt: today(),
      },
      $unset: {
        image: "",
        // The badge is derived from `publishedAt` now. Clearing the old
        // hand-ticked flag as each look is edited keeps one look from
        // carrying two competing answers to "is this new".
        isNew: "",
        ...(input.seoTitle ? {} : { seoTitle: "" }),
        ...(input.seoDescription ? {} : { seoDescription: "" }),
        ...(input.primaryKeyword ? {} : { primaryKeyword: "" }),
        ...(input.secondaryKeywords?.length ? {} : { secondaryKeywords: "" }),
        ...(input.faqs?.length ? {} : { faqs: "" }),
        ...(input.leadPieceId ? {} : { leadPieceId: "" }),
        ...(input.editorTake ? {} : { editorTake: "" }),
      },
    },
  );

  await ensureArchiveRecords(input);

  // Photos dropped from the look have no owner left.
  const kept = new Set((input.images ?? []).map((image) => image.path));
  await forgetImages(
    previous
      ? outfitPhotos(previous).map((image) => image.path).filter((path) => !kept.has(path))
      : [],
  );

  // Both URLs when the edit moved the look: the old one so the engines see the
  // redirect, the new one so they find where it went.
  // Drafts on both sides of the edit have no public URL to announce.
  const next = { ...previous, ...input, id } as Outfit;
  revalidateSite([
    ...(previous && isPublished(previous) ? outfitTouched(previous) : []),
    ...(isPublished(next) ? outfitTouched(next) : []),
  ]);
}

export async function deleteOutfit(id: number) {
  const db = await getDb();
  const collection = db.collection<Outfit>("outfits");
  const doomed = await collection.findOne(
    { id },
    { projection: { image: 1, images: 1 } },
  );
  await collection.deleteOne({ id });
  await forgetImages(doomed ? outfitPhotos(doomed).map((image) => image.path) : []);
  revalidateSite();
}

/* ------------------------------------------------------------ celebrities */

export async function createCelebrity(input: Omit<Celebrity, "id">) {
  const db = await getDb();
  const id = await nextId("celebrities");
  await db.collection<Celebrity>("celebrities").insertOne({ ...input, id, updatedAt: new Date().toISOString() });
  revalidateSite();
  return id;
}

export async function updateCelebrity(id: number, input: Omit<Celebrity, "id">) {
  const db = await getDb();
  const collection = db.collection<Celebrity>("celebrities");
  const previous = await collection.findOne({ id });

  if (previous) {
    await rememberSlugMove("celebrity", celebritySlug(previous), celebritySlug({ ...previous, ...input }));
  }

  await collection.updateOne({ id }, hubWrite(input));

  // Her looks are filed under her name, so they have to move with it.
  if (previous) await renameAcrossOutfits("celebrity", previous.name, input.name);

  revalidateSite();
}

/**
 * Renames a celebrity everywhere the archive mentions her, record or not.
 *
 * The panel lists names the outfits mention that no record covers, so the
 * thing most in need of correcting is usually the one thing no form can edit.
 * Renaming onto a name that already exists merges the two: the looks join it,
 * and the now-duplicate record is removed rather than left orphaned under a
 * name nothing points at.
 */
export async function renameCelebrityEverywhere(from: string, to: string) {
  const db = await getDb();
  const collection = db.collection<Celebrity>("celebrities");
  const records = await collection.find({}).toArray();
  const source = records.find((record) => sameName(record.name, from));
  const target = records.find((record) => sameName(record.name, to));

  if (source && target && source.id !== target.id) {
    await collection.deleteOne({ id: source.id });
  } else if (source) {
    await collection.updateOne({ id: source.id }, { $set: { name: to } });
  }

  // The archive page is served at a slug built from the name, whether or not a
  // record backs it — which is exactly the case that had nowhere to record it.
  await rememberSlugMove("celebrity", nameSlug(from), nameSlug(to));

  const looks = await renameAcrossOutfits("celebrity", from, to);
  revalidateSite();
  return { looks, merged: Boolean(source && target && source.id !== target.id) };
}

/** The same, for an occasion. */
export async function renameOccasionEverywhere(from: string, to: string) {
  const db = await getDb();
  const collection = db.collection<Occasion>("occasions");
  const records = await collection.find({}).toArray();
  const source = records.find((record) => sameName(record.name, from));
  const target = records.find((record) => sameName(record.name, to));

  if (source && target && source.id !== target.id) {
    await collection.deleteOne({ id: source.id });
  } else if (source) {
    await collection.updateOne({ id: source.id }, { $set: { name: to } });
  }

  // The archive page is served at a slug built from the name, whether or not a
  // record backs it — which is exactly the case that had nowhere to record it.
  await rememberSlugMove("occasion", nameSlug(from), nameSlug(to));

  const looks = await renameAcrossOutfits("occasion", from, to);
  revalidateSite();
  return { looks, merged: Boolean(source && target && source.id !== target.id) };
}

export async function deleteCelebrity(id: number) {
  const db = await getDb();
  await db.collection<Celebrity>("celebrities").deleteOne({ id });
  revalidateSite();
}

/* -------------------------------------------------------------- occasions */

export async function createOccasion(input: Omit<Occasion, "id">) {
  const db = await getDb();
  const id = await nextId("occasions");
  await db.collection<Occasion>("occasions").insertOne({ ...input, id, updatedAt: new Date().toISOString() });
  revalidateSite();
  return id;
}

export async function updateOccasion(id: number, input: Omit<Occasion, "id">) {
  const db = await getDb();
  const collection = db.collection<Occasion>("occasions");
  const previous = await collection.findOne({ id });

  if (previous) {
    await rememberSlugMove("occasion", occasionSlug(previous), occasionSlug({ ...previous, ...input }));
  }

  await collection.updateOne({ id }, hubWrite(input));

  // The looks carry the occasion's name, so renaming it has to move them too.
  if (previous) await renameAcrossOutfits("occasion", previous.name, input.name);

  revalidateSite();
}

export async function deleteOccasion(id: number) {
  const db = await getDb();
  await db.collection<Occasion>("occasions").deleteOne({ id });
  revalidateSite();
}

/* ------------------------------------------------------- trending searches */

export async function upsertTrendingSearch(
  original: string | null,
  input: TrendingSearch,
) {
  const db = await getDb();
  await db
    .collection<TrendingSearch>("trendingSearches")
    .updateOne({ term: original ?? input.term }, { $set: input }, { upsert: true });
  revalidateSite();
}

export async function deleteTrendingSearch(term: string) {
  const db = await getDb();
  await db.collection<TrendingSearch>("trendingSearches").deleteOne({ term });
  revalidateSite();
}

/* ---------------------------------------------------------- price reports */

/**
 * A reader's report. Written straight to the collection the panel reads, so a
 * correction lands in the inbox rather than in an email nobody triages. The id
 * is generated here so the action never has to trust the client for one.
 */
export async function createPriceReport(
  input: Omit<PriceReport, "id" | "receivedAt" | "status">,
) {
  const db = await getDb();
  // The driver writes an absent optional as null, which then reads back as a
  // value the type says cannot be there. Drop them instead.
  const given = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== ""),
  ) as typeof input;
  const report: PriceReport = {
    ...given,
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    status: "New",
  };
  await db.collection<PriceReport>("priceReports").insertOne(report);
  // Only the panel changes; no public page renders reports.
  revalidatePath("/admin/reports");
  return report.id;
}

export async function setPriceReportStatus(
  id: string,
  status: PriceReport["status"],
  note?: string,
) {
  const db = await getDb();
  await db
    .collection<PriceReport>("priceReports")
    .updateOne(
      { id },
      note === undefined ? { $set: { status } } : { $set: { status, note } },
    );
  revalidatePath("/admin/reports");
}

export async function deletePriceReport(id: string) {
  const db = await getDb();
  await db.collection<PriceReport>("priceReports").deleteOne({ id });
  revalidatePath("/admin/reports");
}

/* ------------------------------------------------------------- link clicks */

/**
 * Counts one outbound click.
 *
 * Never throws at the caller. A click is a redirect the reader is waiting on,
 * and losing a row from an analytics table is not a reason to make somebody
 * stare at an error instead of arriving at the shop. The insert is not
 * awaited for correctness, only for ordering.
 *
 * No page is revalidated: the admin revenue screen reads these fresh, and
 * nothing public renders them.
 */
export async function recordLinkClick(click: Omit<LinkClick, "id">) {
  try {
    const db = await getDb();
    const collection = db.collection<LinkClick>("linkClicks");
    // A double-click, or a reader coming back from the shop tab and pressing
    // the same button again, is one click. Nothing identifies the reader, so
    // "the same" is the same link from the same kind of device.
    const since = new Date(Date.parse(click.at) - REPEAT_CLICK_MS).toISOString();
    const repeat = await collection.findOne(
      {
        at: { $gte: since },
        pieceId: click.pieceId,
        side: click.side,
        budget: click.budget ?? { $exists: false },
        device: click.device ?? { $exists: false },
        env: click.env ?? { $exists: false },
      },
      { projection: { _id: 1 } },
    );
    if (repeat) return;
    await collection.insertOne({ ...click, id: randomUUID() });
  } catch (error) {
    console.error("Link click was not recorded", error instanceof Error ? error.name : "Unknown");
  }
}

/* ------------------------------------------------- requests & subscribers */

/**
 * Asking for someone already in the queue adds a vote instead of a row, so the
 * panel can rank by demand — which is what the public page promises.
 */
export async function recordCelebrityRequest(name: string) {
  const db = await getDb();
  const now = new Date().toISOString();
  // Matched case-insensitively on the whole string; "alia bhatt" and "Alia
  // Bhatt" are one request, not two.
  const key = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  await db.collection<CelebrityRequest>("celebrityRequests").updateOne(
    { name: key },
    {
      $inc: { votes: 1 },
      $set: { lastAskedAt: now },
      $setOnInsert: { id: randomUUID(), name, firstAskedAt: now, status: "New" },
    },
    { upsert: true },
  );
  revalidatePath("/admin/requests");
}

export async function setCelebrityRequestStatus(id: string, status: RequestStatus) {
  const db = await getDb();
  await db.collection<CelebrityRequest>("celebrityRequests").updateOne({ id }, { $set: { status } });
  revalidatePath("/admin/requests");
}

export async function deleteCelebrityRequest(id: string) {
  const db = await getDb();
  await db.collection<CelebrityRequest>("celebrityRequests").deleteOne({ id });
  revalidatePath("/admin/requests");
}

/**
 * Someone asked for the new looks. Nothing is mailed to them yet.
 *
 * The address starts `Pending` and stays there until the link is clicked,
 * because anybody can type anybody else's address into a form. Returning to an
 * address we already hold reuses the row — the email is the key — so signing
 * up five times never makes five rows, and never mails five confirmations.
 */
export async function recordSubscriber(
  email: string,
  optIn: OptInRecord,
): Promise<{ outcome: "confirm-sent" | "already-active" | "throttled"; token?: string }> {
  const db = await getDb();
  const collection = db.collection<Subscriber>("subscribers");
  const existing = await collection.findOne({ email });
  const now = new Date().toISOString();

  // Already on the list: say so, and do not send anything.
  if (existing?.status === "Active") return { outcome: "already-active" };

  // A confirmation was sent moments ago. Resending on every submit is how a
  // form becomes a way to flood somebody else's inbox.
  if (existing?.confirmSentAt && Date.now() - Date.parse(existing.confirmSentAt) < 5 * 60_000) {
    return { outcome: "throttled" };
  }

  const confirmToken = randomUUID();
  await collection.updateOne(
    { email },
    {
      $set: {
        status: "Pending",
        confirmToken,
        confirmSentAt: now,
        optIn,
      },
      $setOnInsert: {
        id: randomUUID(),
        email,
        joinedAt: now,
        // Minted once and never rotated: it has to keep working from a mail
        // sent a year ago.
        unsubscribeToken: randomUUID(),
      },
      // A previous ending no longer applies to an address asking again.
      $unset: { unsubscribedAt: "", stoppedReason: "", confirmedAt: "" },
    },
    { upsert: true },
  );

  revalidatePath("/admin/subscribers");
  return { outcome: "confirm-sent", token: confirmToken };
}

/** How long a confirmation link stays good. Long enough for a mail read the
 *  next evening, short enough that a leaked link is worthless. */
const CONFIRM_WINDOW_MS = 48 * 60 * 60 * 1000;

export type ConfirmResult = "confirmed" | "already" | "expired" | "unknown";

/**
 * The click that turns an address into a subscriber. Idempotent: a mail client
 * that prefetches the link, or a reader who taps it twice, must not see an
 * error the second time.
 */
export async function confirmSubscriber(token: string): Promise<ConfirmResult> {
  const db = await getDb();
  const collection = db.collection<Subscriber>("subscribers");
  const subscriber = await collection.findOne({ confirmToken: token });

  if (!subscriber) {
    // Either never existed, or was confirmed already and the token cleared.
    return "unknown";
  }
  if (subscriber.status === "Active") return "already";
  if (
    subscriber.confirmSentAt &&
    Date.now() - Date.parse(subscriber.confirmSentAt) > CONFIRM_WINDOW_MS
  ) {
    return "expired";
  }

  await collection.updateOne(
    { email: subscriber.email },
    {
      // The token is left in place rather than spent. Mail clients prefetch
      // links to scan them, so the first "click" is often a machine — and the
      // human who clicks a moment later must not be told their link is dead.
      // Status is what confirms; a second click simply finds it already done.
      $set: { status: "Active", confirmedAt: new Date().toISOString() },
    },
  );
  revalidatePath("/admin/subscribers");
  return "confirmed";
}

/**
 * Leaving. Deliberately forgiving: an unknown token still reports success,
 * because the alternative is telling a stranger whether an address is on the
 * list, and because a reader who wants out should never meet an error.
 */
export async function unsubscribeByToken(token: string, reason = "Asked to stop") {
  const db = await getDb();
  await db.collection<Subscriber>("subscribers").updateOne(
    { unsubscribeToken: token },
    {
      $set: {
        status: "Unsubscribed",
        unsubscribedAt: new Date().toISOString(),
        stoppedReason: reason,
      },
      $unset: { confirmToken: "" },
    },
  );
  revalidatePath("/admin/subscribers");
}

/**
 * The mailbox refused us, or the reader pressed "spam". Both are terminal.
 * Continuing to write to either is precisely what ruins a sending reputation,
 * so the address is closed rather than retried.
 */
export async function stopSubscriber(
  email: string,
  status: "Bounced" | "Complained",
  detail: string,
) {
  const db = await getDb();
  await db.collection<Subscriber>("subscribers").updateOne(
    { email },
    { $set: { status, stoppedReason: detail, unsubscribedAt: new Date().toISOString() } },
  );
  revalidatePath("/admin/subscribers");
}

export async function setSubscriberStatus(id: string, status: SubscriberStatus) {
  const db = await getDb();
  await db.collection<Subscriber>("subscribers").updateOne({ id }, { $set: { status } });
  revalidatePath("/admin/subscribers");
}

export async function deleteSubscriber(id: string) {
  const db = await getDb();
  await db.collection<Subscriber>("subscribers").deleteOne({ id });
  revalidatePath("/admin/subscribers");
}

/* --------------------------------------------------------------- the post */

/**
 * Announcing a look is a separate act from publishing it.
 *
 * Publishing writes a row and stops. Announcing copies the look into a job and
 * stops. A cron drains the job in batches. Nothing sends inside an admin
 * request, which is what makes a mistake recoverable: between pressing the
 * button and the first mail leaving there is a queue that can be cancelled.
 */
export async function queueLookAnnouncement(job: Omit<MailJob, "sent" | "failed" | "status" | "createdAt">) {
  const db = await getDb();
  const jobs = db.collection<MailJob>("mailJobs");

  // One job per look. A double-click, or a retried form post, must not make a
  // second announcement of the same thing.
  const existing = await jobs.findOne({ outfitId: job.outfitId });
  if (existing) return { queued: false as const, reason: "already" as const, job: existing };

  const record: MailJob = {
    ...job,
    status: "Queued",
    createdAt: new Date().toISOString(),
    sent: 0,
    failed: 0,
  };
  await jobs.insertOne(record);
  revalidatePath("/admin/broadcasts");
  return { queued: true as const, job: record };
}

/** Queues a weekly digest. One per week, for the same reason as one announcement per look. */
export async function queueDigest(job: Omit<MailJob, "sent" | "failed" | "status" | "createdAt"> & { digest: NonNullable<MailJob["digest"]> }) {
  const db = await getDb();
  const jobs = db.collection<MailJob>("mailJobs");
  const existing = await jobs.findOne({ "digest.week": job.digest.week });
  if (existing) return { queued: false as const, reason: "already" as const, job: existing };
  const record: MailJob = { ...job, status: "Queued", createdAt: new Date().toISOString(), sent: 0, failed: 0 };
  await jobs.insertOne({ ...record });
  revalidatePath("/admin/broadcasts");
  return { queued: true as const, job: record };
}

/** Stops a job that has not finished. Anything already delivered is gone —
 *  this only prevents the rest. */
export async function cancelMailJob(id: string) {
  const db = await getDb();
  await db.collection<MailJob>("mailJobs").updateOne(
    { id, status: { $in: ["Queued", "Sending"] } },
    { $set: { status: "Cancelled", finishedAt: new Date().toISOString() } },
  );
  revalidatePath("/admin/broadcasts");
}

/** The next job waiting for the sender, oldest first. */
export async function claimMailJob(): Promise<MailJob | null> {
  const db = await getDb();
  return db.collection<MailJob>("mailJobs").findOne(
    { status: { $in: ["Queued", "Sending"] } },
    { projection: { _id: 0 }, sort: { createdAt: 1 } },
  );
}

/**
 * Who this job has not written to yet.
 *
 * Status is re-read here rather than frozen when the job was made, so an
 * address that unsubscribed, bounced or complained in the meantime is dropped
 * even mid-send. The delivery ledger supplies the rest: anyone already written
 * to is excluded, which is what makes a re-run of a half-finished batch safe.
 */
export async function nextRecipients(jobId: string, limit: number): Promise<string[]> {
  const db = await getDb();
  const done = await db
    .collection<MailDelivery>("mailDeliveries")
    .find({ jobId }, { projection: { email: 1, _id: 0 } })
    .toArray();
  const seen = new Set(done.map((row) => row.email));

  const active = await db
    .collection<Subscriber>("subscribers")
    // An address is required, not merely a status. Rows carried over from the
    // WhatsApp list are Active and have no email; without this they would
    // arrive here as `undefined` and be handed to the mail server.
    .find(
      { status: { $in: [...MAILABLE] }, email: { $type: "string", $ne: "" } },
      { projection: { email: 1, _id: 0 } },
    )
    .toArray();

  return active
    .map((row) => row.email)
    .filter((email) => !seen.has(email))
    .slice(0, limit);
}

/** Writes one attempt to the ledger. The unique index on (jobId, email) is
 *  what makes a retry harmless. */
export async function recordDelivery(delivery: MailDelivery) {
  const db = await getDb();
  const deliveries = db.collection<MailDelivery>("mailDeliveries");
  await deliveries.createIndex({ jobId: 1, email: 1 }, { unique: true }).catch(() => {});
  await deliveries.updateOne(
    { jobId: delivery.jobId, email: delivery.email },
    { $setOnInsert: delivery },
    { upsert: true },
  );
  const db2 = await getDb();
  await db2.collection<MailJob>("mailJobs").updateOne(
    { id: delivery.jobId },
    {
      $inc: delivery.status === "Sent" ? { sent: 1 } : { failed: 1 },
      $set: { status: "Sending", startedAt: delivery.at },
    },
  );
  if (delivery.status === "Sent") {
    await db2
      .collection<Subscriber>("subscribers")
      .updateOne({ email: delivery.email }, { $set: { lastSentAt: delivery.at } });
  }
}

/** No recipients left, or the sender gave up. */
export async function finishMailJob(id: string, status: MailJobStatus, error?: string) {
  const db = await getDb();
  await db.collection<MailJob>("mailJobs").updateOne(
    { id },
    {
      $set: {
        status,
        finishedAt: new Date().toISOString(),
        ...(error ? { error } : {}),
      },
    },
  );
  revalidatePath("/admin/broadcasts");
}

/* ------------------------------------------------------------ home content */

/**
 * Replaces the mirrored reel list wholesale.
 *
 * Written by `npm run instagram:mirror`, never by the panel: it is a snapshot
 * of the account, not editorial copy, and an editor typing into it would be
 * describing reels rather than reporting them.
 */
export async function saveMirroredReels(value: InstagramReel[]) {
  const db = await getDb();
  await db
    .collection("siteContent")
    .updateOne({ key: "reels" }, { $set: { key: "reels", value } }, { upsert: true });
  revalidateSite();
}

export async function saveHomeContent(value: HomeContent) {
  const db = await getDb();
  await db
    .collection("siteContent")
    .updateOne({ key: "home" }, { $set: { key: "home", value } }, { upsert: true });
  revalidateSite();
}

/**
 * Moves a look between draft and published without touching anything else,
 * through `updateOutfit`, so going live stamps `publishedAt` and locks the slug
 * exactly as a save from the editor does. Returns the stored look, or null.
 */
export async function setOutfitStatus(id: number, status: "draft" | "published"): Promise<Outfit | null> {
  const db = await getDb();
  const stored = await db.collection<Outfit>("outfits").findOne({ id }, { projection: { _id: 0 } });
  if (!stored) return null;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, worn, swap, ...rest } = stored;
  await updateOutfit(id, { ...rest, status });
  return stored;
}

