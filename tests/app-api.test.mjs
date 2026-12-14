// The mobile app's catalog API (app/api/app/v1/outfits) and its shop links,
// against an in-memory fixture archive. No database is reachable from here:
// tests/app-api/hooks.mjs replaces lib/db/content, lib/db/mutations and
// next/cache before any route is loaded. See tests/app-api/ for each stub.
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

register("./app-api/hooks.mjs", import.meta.url);

const { archive } = await import("./app-api/content-stub.mjs");
const { clicks } = await import("./app-api/mutations-stub.mjs");
const cache = await import("./app-api/next-cache-stub.mjs");
const fixtures = await import("./app-api/fixtures.mjs");
const listRoute = await import("../app/api/app/v1/outfits/route.ts");
const detailRoute = await import("../app/api/app/v1/outfits/[slug]/route.ts");
const searchRoute = await import("../app/api/app/v1/search/route.ts");
const goRoute = await import("../app/go/[pieceId]/route.ts");
const { revalidatePublicSite } = await import("../lib/revalidation.ts");
const { tagFor } = await import("../lib/link-display.ts");

const BASE = "https://app-api.test";
const { ADITI, KAYADU, DRAFT, EMPTY, AFFILIATE_URL, PUBLISHED_COUNT } = fixtures;

beforeEach(() => {
  Object.assign(archive, fixtures.makeArchive(), { reads: 0 });
  cache.resetCache();
  clicks.length = 0;
});

async function list(query = "") {
  const res = await listRoute.GET(new Request(`${BASE}/api/app/v1/outfits${query}`));
  return { status: res.status, headers: res.headers, body: await res.json() };
}

async function detail(slug) {
  const res = await detailRoute.GET(new Request(`${BASE}/api/app/v1/outfits/${slug}`), {
    params: Promise.resolve({ slug }),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function search(query = "") {
  const res = await searchRoute.GET(new Request(`${BASE}/api/app/v1/search${query}`));
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const found = (body) => body.looks.length + body.celebrities.length + body.occasions.length;

// What the phone's browser sends when the app opens a shop link (Linking.openURL):
// a navigation the person started, from outside any page.
const APP_OPEN = { "user-agent": "Mozilla/5.0 (iPhone) Mobile", "sec-fetch-site": "none", "sec-fetch-user": "?1" };

async function shop(path, headers = APP_OPEN) {
  return goRoute.GET(new Request(`${BASE}${path}`, { headers }), {
    params: Promise.resolve({ pieceId: decodeURIComponent(path.split("?")[0].slice("/go/".length)) }),
  });
}

async function allPages(query, limit) {
  const seen = [];
  let page = 1;
  for (;;) {
    const { body } = await list(`?${query}${query ? "&" : ""}limit=${limit}&page=${page}`);
    seen.push(...body.items.map((item) => item.slug));
    if (body.nextPage === null) return { slugs: seen, total: body.total };
    assert.equal(body.nextPage, page + 1);
    page = body.nextPage;
  }
}

const sorted = (object) => Object.keys(object).sort();
const SUMMARY_KEYS = ["celebrity", "date", "event", "image", "isNew", "occasions", "pricing", "slug", "title"];
const DETAIL_KEYS = [...SUMMARY_KEYS, "hasAffiliate", "notes", "photos", "pieces", "related", "webPath"].sort();
const PIECE_KEYS = ["budgetSwaps", "category", "hotspot", "id", "name", "note", "original", "swap"];
const SIDE_KEYS = ["affiliate", "brand", "buyPath", "match", "price", "priceText", "retailer", "tag"];

/* ------------------------------------------------------------------ list */

test("list: published looks only, newest first, with headers and facets", async () => {
  const { status, headers, body } = await list();
  assert.equal(status, 200);
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(body.total, PUBLISHED_COUNT);
  const slugs = body.items.map((item) => item.slug);
  assert.ok(!slugs.includes(DRAFT), "a draft is never listed");
  assert.ok(!slugs.includes(EMPTY), "a look with nothing priced is not published");
  assert.deepEqual(slugs.slice(0, 2), [ADITI, KAYADU]);
  const dates = body.items.map((item) => item.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.equal(body.page, 1);
  assert.equal(body.limit, 20);
  assert.equal(body.nextPage, 2);
  assert.ok(body.facets.occasions.some((o) => o.name === "Wedding guest" && o.count === 10), "secondary occasions count");
  assert.ok(!body.facets.celebrities.some((c) => c.name === "Draft Person"));
  assert.equal(body.facets.celebrities.find((c) => c.name === "Aditi Rao Hydari").image, archive.outfits[0].images[0].url);
});

test("list: summaries carry exactly the public fields", async () => {
  const { body } = await list("?limit=50");
  for (const item of body.items) {
    assert.deepEqual(sorted(item), SUMMARY_KEYS, item.slug);
    assert.deepEqual(sorted(item.pricing), ["allSwapped", "pieces", "savingPct", "swap", "swapped", "worn"]);
  }
  const aditi = body.items.find((item) => item.slug === ADITI);
  assert.deepEqual(aditi.pricing, { worn: 32000, swap: 4498, savingPct: 90, pieces: 2, swapped: 2, allSwapped: true });
  assert.deepEqual(aditi.occasions, ["Red carpet", "Wedding guest"]);
  const kayadu = body.items.find((item) => item.slug === KAYADU);
  assert.equal(kayadu.image, null, "a look without a photo says so");
  assert.equal(kayadu.pricing.swap, null, "no swap is null, not ₹0");
});

test("list: pages cover every look once, and past the end is empty", async () => {
  const { slugs, total } = await allPages("", 10);
  assert.equal(total, PUBLISHED_COUNT);
  assert.equal(slugs.length, PUBLISHED_COUNT);
  assert.equal(new Set(slugs).size, PUBLISHED_COUNT);
  const past = await list("?limit=10&page=99");
  assert.deepEqual(past.body.items, []);
  assert.equal(past.body.nextPage, null);
  assert.equal((await list("?limit=500")).body.limit, 50, "limit is capped");
});

test("list: every supported filter, alone and with paging", async () => {
  const wedding = await allPages("occasion=Wedding%20guest", 4);
  assert.equal(wedding.total, 10, "9 generated + Aditi through her secondary occasion");
  assert.ok(wedding.slugs.includes(ADITI));

  const two = await list("?occasion=Airport&occasion=Festival&limit=50");
  assert.equal(two.body.total, 9, "occasions are any-of");
  assert.deepEqual(two.body.filters.occasion, ["Airport", "Festival"]);

  const person = await list("?celebrity=ishita%20dutta&limit=50");
  assert.equal(person.body.total, 8, "celebrity matches ignoring case");
  assert.ok(person.body.items.every((item) => item.celebrity === "Ishita Dutta"));

  const cheap = await list("?maxSwap=1500&limit=50");
  assert.ok(cheap.body.items.every((item) => item.pricing.swap !== null && item.pricing.swap <= 1500));
  assert.ok(!cheap.body.items.some((item) => item.slug === KAYADU), "no swap means no swap total to cap");

  const saving = await list("?minSaving=90&limit=50");
  assert.ok(saving.body.items.length > 0);
  assert.ok(saving.body.items.every((item) => item.pricing.savingPct >= 90));

  const saved = await list(`?slugs=${KAYADU},${DRAFT},gen-look-3,nope`);
  assert.deepEqual(saved.body.items.map((item) => item.slug).sort(), [KAYADU, "gen-look-3"].sort(), "Saved: drafts and unknown slugs drop out");
});

test("list: sorts match the website's", async () => {
  const cheap = (await list("?sort=cheap&limit=50")).body.items.map((item) => item.pricing.swap ?? Infinity);
  assert.deepEqual(cheap, [...cheap].sort((a, b) => a - b));
  assert.equal(cheap.at(-1), Infinity, "looks without a swap sink");
  const lux = (await list("?sort=lux&limit=50")).body.items.map((item) => item.pricing.worn ?? 0);
  assert.deepEqual(lux, [...lux].sort((a, b) => b - a));
  const saving = (await list("?sort=saving&limit=50")).body.items;
  assert.equal(saving[0].slug, "gen-look-25", "largest rupee saving first");
});

test("list: bad parameters answer 400", async () => {
  for (const query of ["?page=0", "?limit=abc", "?sort=random", "?maxSwap=-1", "?minSaving=1.5", `?slugs=${Array.from({ length: 101 }, (_, i) => `s${i}`).join(",")}`]) {
    const { status, body } = await list(query);
    assert.equal(status, 400, query);
    assert.equal(body.error, "bad_request");
  }
});

/* ---------------------------------------------------------------- detail */

test("detail: the decoded look, field by field", async () => {
  const { status, body } = await detail(ADITI);
  assert.equal(status, 200);
  const outfit = body.outfit;
  assert.deepEqual(sorted(outfit), DETAIL_KEYS);
  assert.equal(outfit.title, "Aditi Rao Hydari Ivory Co-ord by Anita Dongre", "the page's own headline");
  assert.equal(outfit.webPath, `/outfits/${ADITI}`);
  assert.deepEqual(outfit.notes, ["Ivory chanderi, worn loose."]);
  assert.equal(outfit.hasAffiliate, true);

  // Photos and credits: own credit, then the look's, as the page prints them.
  assert.equal(outfit.photos.length, 2);
  assert.deepEqual(outfit.photos.map((p) => p.credit), ["Instagram / @aditiraohydari", "Instagram / @aditiraohydari"]);
  assert.equal(outfit.photos[0].alt, "Aditi Rao Hydari in an ivory co-ord");
  assert.ok(outfit.photos[1].alt.length > 0, "a photo without alt text gets the site's generated line");

  const [coord, heels] = outfit.pieces;
  for (const piece of outfit.pieces) {
    assert.deepEqual(sorted(piece), PIECE_KEYS);
    assert.deepEqual(sorted(piece.original), SIDE_KEYS);
    assert.deepEqual(sorted(piece.swap), SIDE_KEYS);
  }

  // Exact vs alternative, with the site's own words.
  const source = archive.outfits[0].items;
  assert.equal(coord.original.match, "Exact");
  assert.deepEqual(coord.original.tag, tagFor(source[0], "worn"));
  assert.equal(coord.original.tag.text, "Exact · buy it · affiliate");
  assert.equal(coord.swap.match, "Similar");
  assert.equal(coord.swap.tag.text, "Similar · buy it");
  assert.equal(coord.original.priceText, "₹32,000");
  assert.equal(heels.original.match, "Unidentified");
  assert.equal(heels.original.priceText, "Price unconfirmed");
  assert.deepEqual(heels.original.tag, tagFor(source[1], "worn"), "whatever the page prints, the app prints");
  assert.deepEqual(heels.swap.tag, { text: "Similar · sold out", archived: true });
  assert.equal(heels.swap.buyPath, null, "sold out draws no Buy button");

  // Budget swaps: cheapest first; the dead one is listed without a link.
  assert.deepEqual(coord.budgetSwaps.map((s) => [s.tier, s.brand, s.buyPath === null]), [[1000, "Max", true], [2500, "Fabindia", false]]);
  assert.deepEqual(coord.hotspot, { x: 40, y: 55 });
  assert.equal(coord.category, "co-ord");

  // Related: other looks under the same primary occasion, as on the page. The
  // only other "Red carpet" look is the draft, so there are none.
  assert.deepEqual(outfit.related, []);
});

test("detail: related looks share the primary occasion, at most four", async () => {
  const { body } = await detail("gen-look-1"); // Wedding guest
  assert.equal(body.outfit.related.length, 4);
  for (const related of body.outfit.related) {
    assert.deepEqual(sorted(related), SUMMARY_KEYS);
    assert.ok(related.occasions.includes("Wedding guest"));
    assert.notEqual(related.slug, "gen-look-1");
  }
});

test("detail: no editorial, SEO or raw link data leaks", async () => {
  const text = JSON.stringify((await detail(ADITI)).body);
  // Storage paths, raw shop URLs and affiliate URLs stay server-side: the app only gets /go paths.
  for (const secret of ["primaryKeyword", "secondaryKeywords", "seoDescription", "slugLockedAt", "faqs", "contentChangedAt", "status", "affiliateUrl", "network", "\"path\"", AFFILIATE_URL, "anitadongre.example", "myntra.example"]) {
    assert.ok(!text.includes(secret), `response contains ${secret}`);
  }
});

test("detail: drafts, unpublished and unknown slugs are 404; renamed slugs 308", async () => {
  for (const slug of [DRAFT, EMPTY, "no-such-look", "old-draft-slug"]) {
    const { status, body } = await detail(slug);
    assert.equal(status, 404, slug);
    assert.equal(body.error, "not_found");
  }
  const moved = await detail("old-aditi-slug");
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get("location"), `${BASE}/api/app/v1/outfits/${ADITI}`);
});

test("detail: a legacy look without piece ids or photos", async () => {
  const { body } = await detail(KAYADU);
  assert.deepEqual(body.outfit.photos, []);
  assert.equal(body.outfit.image, null);
  const [saree] = body.outfit.pieces;
  assert.equal(saree.id, null);
  assert.equal(saree.original.buyPath, null, "no piece id, no counted route to the shop");
  assert.equal(saree.original.tag.text, "Exact · buy it", "the legacy URL still reads as buyable, as on the page");
  assert.equal(saree.swap.tag.text, "Still looking");
  assert.equal(body.outfit.hasAffiliate, false);
});

/* ------------------------------------------------------------------ shop */

test("shop: every buyPath redirects through /go to its shop and counts an app click", async () => {
  const { body } = await detail(ADITI);
  const paths = body.outfit.pieces
    .flatMap((piece) => [piece.original.buyPath, piece.swap.buyPath, ...piece.budgetSwaps.map((s) => s.buyPath)])
    .filter(Boolean);
  assert.equal(paths.length, 3, "Exact coord, its swap, one live budget swap");

  const destinations = [];
  for (const path of paths) {
    const res = await shop(path);
    assert.equal(res.status, 302, path);
    destinations.push(res.headers.get("location"));
  }
  assert.deepEqual(destinations, [AFFILIATE_URL, "https://myntra.example/libas", "https://fabindia.example/set"], "affiliate form is used when present");

  assert.equal(clicks.length, 3);
  for (const click of clicks) assert.equal(click.sourcePage, `/app/outfits/${ADITI}`, "the app's clicks are attributable");
  assert.deepEqual(clicks.map((c) => [c.pieceId, c.side, c.budget ?? null]), [
    ["p-aditi-coord", "original", null],
    ["p-aditi-coord", "swap", null],
    ["p-aditi-coord", "swap", 2500],
  ]);
});

test("shop: a request no browser made still reaches the shop, but is not counted", async () => {
  const { body } = await detail(ADITI);
  const before = clicks.length;
  const res = await shop(body.outfit.pieces[0].swap.buyPath, { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://myntra.example/libas");
  assert.equal(clicks.length, before, "a script fetching /go directly is not a shopper");
});

/* ---------------------------------------------------------------- search */

test("search: a name finds the person and their looks, in the list's shapes", async () => {
  const { status, headers, body } = await search("?q=aditi");
  assert.equal(status, 200);
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(body.query, "aditi");
  assert.deepEqual(body.celebrities, [
    { name: "Aditi Rao Hydari", count: 1, image: body.celebrities[0].image },
  ]);
  assert.match(body.celebrities[0].image, /^https:\/\/firebasestorage/);
  assert.deepEqual(body.looks.map((look) => look.slug), [ADITI]);
  assert.deepEqual(sorted(body.looks[0]), SUMMARY_KEYS);
  assert.deepEqual(body.looks[0], (await list(`?slugs=${ADITI}`)).body.items[0], "same summary as the list");
  assert.equal(body.partial, false);
  assert.deepEqual(body.suggestions, []);
});

test("search: brands and piece names find the looks carrying them", async () => {
  assert.deepEqual((await search("?q=Libas")).body.looks.map((l) => l.slug), [ADITI]);
  assert.deepEqual((await search("?q=ritu%20kumar")).body.looks.map((l) => l.slug), [KAYADU]);
  assert.deepEqual((await search("?q=co-ord")).body.looks.map((l) => l.slug), [ADITI]);
});

test("search: an occasion answers with the count the filtered list shows", async () => {
  const { body } = await search("?q=airport");
  assert.deepEqual(body.occasions.map((o) => o.name), ["Airport"]);
  const listed = await list("?occasion=Airport");
  assert.equal(body.occasions[0].count, listed.body.total);
  assert.ok(!body.looks.some((look) => look.slug === EMPTY), "an unpublished look is never found");
});

test("search: drafts are never found", async () => {
  for (const q of ["draft", "secret", "Draft%20Person"]) {
    const { body } = await search(`?q=${q}`);
    assert.ok(!JSON.stringify(body.looks).includes(DRAFT), q);
    assert.ok(!body.celebrities.some((c) => c.name === "Draft Person"), q);
  }
});

test("search: no look matches every word, so it says the matches are partial", async () => {
  const { body } = await search("?q=aditi%20zzqx");
  assert.equal(body.partial, true);
  assert.equal(body.words, 2);
  assert.equal(body.matched, 1);
  assert.ok(body.looks.some((look) => look.slug === ADITI));
});

test("search: empty and failed queries offer suggestions that each find something", async () => {
  const empty = (await search("?q=%20%20")).body;
  assert.equal(empty.query, "");
  assert.equal(found(empty), 0);
  assert.ok(empty.suggestions.length > 0);

  const failed = (await search("?q=zzqx")).body;
  assert.equal(found(failed), 0);
  assert.equal(failed.partial, false);
  assert.ok(!failed.suggestions.some((s) => s.toLowerCase() === "zzqx"));
  for (const idea of failed.suggestions) {
    assert.ok(found((await search(`?q=${encodeURIComponent(idea)}`)).body) > 0, idea);
  }
});

test("search: limit caps the results, bad limits answer 400, long queries are trimmed", async () => {
  assert.ok((await search("?q=dress&limit=3")).body.looks.length <= 3);
  assert.equal((await search("?q=dress&limit=0")).status, 400);
  assert.equal((await search("?q=dress&limit=x")).body.error, "bad_request");
  assert.equal((await search(`?q=${"a".repeat(300)}`)).body.query.length, 120);
});

test("search: refreshed with the catalog after an admin save", async () => {
  assert.equal((await search("?q=Draft%20Person")).body.celebrities.length, 0);
  archive.outfits.find((o) => o.slug === DRAFT).status = "published";
  assert.equal((await search("?q=Draft%20Person")).body.celebrities.length, 0, "served from cache");
  revalidatePublicSite();
  const { body } = await search("?q=Draft%20Person");
  assert.deepEqual(body.celebrities.map((c) => c.name), ["Draft Person"]);
  assert.ok(body.looks.some((look) => look.slug === DRAFT));
});

/* ---------------------------------------------------------- revalidation */

test("revalidation: cached between edits, rebuilt on the first request after an admin save", async () => {
  await list();
  await detail(ADITI);
  const reads = archive.reads;
  assert.equal(reads, 1, "list and detail share one cached build");

  // An editor publishes the draft. Until the site is revalidated, the app does not see it.
  archive.outfits.find((o) => o.slug === DRAFT).status = "published";
  assert.equal((await detail(DRAFT)).status, 404);
  assert.equal(archive.reads, reads, "served from cache");

  revalidatePublicSite(); // what every panel save calls (lib/db/mutations.ts revalidateSite)
  assert.deepEqual(cache.calls.revalidateTag, [["app-catalog", { expire: 0 }]]);
  assert.deepEqual(cache.calls.revalidatePath[0], ["/", "layout"], "the site's own refresh is unchanged");
  assert.deepEqual(cache.calls.revalidatePath.slice(1).map(([p]) => p), ["/sitemap.xml", "/llms.txt", "/api/search-index"]);

  assert.equal((await detail(DRAFT)).status, 200, "visible on the very next request");
  assert.equal((await list()).body.total, PUBLISHED_COUNT + 1);
  assert.equal(archive.reads, reads + 1);

  // Unpublishing works the same way: a saved slug drops out of the Saved query.
  archive.outfits.find((o) => o.slug === KAYADU).status = "draft";
  revalidatePublicSite();
  assert.deepEqual((await list(`?slugs=${KAYADU}`)).body.items, []);
  assert.equal((await detail(KAYADU)).status, 404);
});
