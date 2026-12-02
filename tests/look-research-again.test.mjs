import test from "node:test";
import assert from "node:assert/strict";
import { outfitToResearch, researchSchema, researchToOutfitInput } from "@/lib/look-research";
import { failingResearchChecks, researchSeoProblems } from "@/lib/look-research-seo";
import { isRevising, reviewProblem, revisionSchema } from "@/lib/look-jobs";
import { outfitSchema } from "@/lib/validation";

// 150+ words across two paragraphs, the keyword in the first.
const longNotes = [
  "Example Star wore a black midi dress from Label Example to the film's Mumbai promotions on 18 November 2026, and it is the kind of piece that earns its place in a working wardrobe: a square neckline, a fitted bodice and a skirt that stops just below the knee. " +
    "The crepe holds its shape through a long day of interviews, and the colour keeps the attention on the cut rather than on a print.",
  "The dress costs ₹12,999 on the label's own site. For less, High Street Example sells a similar cut at ₹2,499 that keeps the square neck and the midi length; the fabric is lighter, so size up if you are between sizes. " +
    "Gold hoop earrings finish the look without competing with the neckline. Wear it with block heels for an evening out, or with simple sandals for a long lunch, and add a structured bag if you need to carry more than a phone. " +
    "It works for a dinner, a work event or a family function, which is why it is worth the money.",
];

const good = (change = {}) => ({
  celebrity: "Example Star",
  event: "Film promotions in Mumbai",
  occasion: "Promotions",
  occasions: ["Party"],
  date: "2026-11-18",
  slug: "example-star-black-midi-dress-promotions",
  seoTitle: "Example Star's black midi dress: price and swap",
  seoDescription: "The exact black midi dress Example Star wore to promotions, its ₹12,999 price, and a ₹2,499 swap that gives the same look.",
  primaryKeyword: "example star black midi dress",
  secondaryKeywords: ["example star promotions outfit"],
  notes: longNotes,
  faqs: [],
  photoCredit: "Instagram / @examplestar",
  photoAlt: "Example Star in a black square-neck midi dress at film promotions in Mumbai",
  items: [
    { name: "Square-neck midi dress", category: "dress", colours: ["black"], wornBrand: "Label Example", worn: 12999, wornUrl: "https://label.example.com/p/midi", swapBrand: "High Street Example", swap: 2499, swapUrl: "https://shop.example.in/p/midi", note: null },
    { name: "Gold hoop earrings", category: "earrings", colours: [], wornBrand: null, worn: null, wornUrl: null, swapBrand: null, swap: null, swapUrl: null, note: null },
    { name: "Strappy sandals", category: "sandals", colours: [], wornBrand: null, worn: null, wornUrl: null, swapBrand: null, swap: null, swapUrl: null, note: null },
    { name: "Structured bag", category: "bag", colours: [], wornBrand: null, worn: null, wornUrl: null, swapBrand: null, swap: null, swapUrl: null, note: null },
    { name: "Block heels", category: "heels", colours: [], wornBrand: null, worn: null, wornUrl: null, swapBrand: null, swap: null, swapUrl: null, note: null },
  ],
  evidence: [{ claim: "Worn to the Mumbai promotions on 18 Nov 2026", sources: ["https://news.example.com/star"], confidence: "confirmed" }],
  checks: [],
  ...change,
});

const research = (change) => researchSchema.parse(good(change));
const ids = (value) => failingResearchChecks(research(value)).map((check) => check.id);

test("research that meets the editor's checklist has nothing to fix", () => {
  assert.deepEqual(researchSeoProblems(research()), []);
});

test("a keyword word missing from the slug, intro or description is sent back to Claude", () => {
  assert.deepEqual(ids({ slug: "example-star-dress-promotions" }), ["keyword-slug"]);
  assert.match(researchSeoProblems(research({ slug: "example-star-dress-promotions" }))[0], /slug .*black, midi/);
  assert.deepEqual(ids({ seoDescription: "The exact dress Example Star wore to promotions, its ₹12,999 price, and a ₹2,499 swap that gives the same look." }), [
    "keyword-description",
  ]);
  assert.deepEqual(ids({ notes: [`Here is what she wore. ${longNotes[0].slice(2)}`.replace("black midi dress", "dress"), longNotes[1]] }), ["keyword-intro"]);
});

test("a piece the text mentions but the research never decoded is sent back", () => {
  const items = good().items.filter((item) => item.category !== "sandals");
  assert.deepEqual(ids({ items }), ["accessories"]);
  assert.match(researchSeoProblems(research({ items }))[0], /sandals.*add each of those pieces/s);
});

test("one occasion asks for another, without forcing one that does not fit", () => {
  assert.deepEqual(ids({ occasions: [] }), ["occasions"]);
  assert.match(researchSeoProblems(research({ occasions: [] }))[0], /if none does, say so in checks/);
});

test("the photo checks are the editor's, never Claude's", () => {
  // Research says nothing about the real upload; a stand-in keeps those checks out of the list.
  assert.ok(!ids({}).some((id) => ["photos", "alt", "credit", "lead", "unique"].includes(id)));
});

test("a draft goes back to Claude in the research's own shape, lead piece first", () => {
  const stored = outfitSchema.parse(researchToOutfitInput(research(), { url: "https://example.com/p.webp", path: "outfits/a/a-1-0a1b2c3d.webp" }));
  const lead = stored.items[1].id;
  const back = outfitToResearch(
    { ...stored, leadPieceId: lead },
    { evidence: good().evidence, checks: ["Confirm the swap price"] },
  );
  assert.equal(back.items[0].name, "Gold hoop earrings", "the editor's lead comes first, as research lists it");
  assert.equal(back.items.length, 5);
  assert.equal(back.photoAlt, good().photoAlt);
  assert.deepEqual(back.checks, ["Confirm the swap price"]);
  assert.deepEqual(back.occasions, ["Party"], "the main occasion is not repeated in the extras");
  const parsed = researchSchema.safeParse(back);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
});

test("Research again needs real directions", () => {
  assert.equal(revisionSchema.safeParse("   ").success, false);
  assert.equal(revisionSchema.safeParse("ok").success, false);
  assert.equal(revisionSchema.safeParse("x".repeat(1501)).success, false);
  assert.equal(revisionSchema.parse("  Find the sandals she is wearing.  "), "Find the sandals she is wearing.");
});

test("a draft with Claude cannot be published until the round ends", () => {
  const revise = { instructions: "Find the sandals", requestedAt: "2026-12-02T10:00:00Z", by: "e" };
  const findings = { evidence: [], by: ["claude"], checks: [] };
  assert.equal(isRevising({ status: "queued", revise }), true);
  assert.equal(isRevising({ status: "running", revise }), true);
  assert.equal(isRevising({ status: "drafted" }), false);
  assert.equal(isRevising({ status: "queued" }), false, "a first round is not a revision");
  assert.match(reviewProblem({ status: "running", revise, findings }), /researching this draft again/);
  assert.equal(reviewProblem({ status: "drafted", findings }), null);
});
