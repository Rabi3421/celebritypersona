import test from "node:test";
import assert from "node:assert/strict";
import { leakedResearchNotes } from "@/lib/research-notes";
import { blockingChecks, seoChecks } from "@/lib/seo-checks";

const LEAKED = [
  "The Aza page could not be opened to read its price, so the editor should confirm the INR figure on the Aza listing.",
  "Myntra and Ajio pages blocked automated reading, so a human check on their beige mirror co-ord sets is worth doing.",
];
const draft = (over) => ({ celebrity: "A", event: "B", occasion: "Party", slug: "a-b", notes: [], items: [], images: [], leadChosen: true, ...over });
const blocked = (over) => blockingChecks(seoChecks(draft(over), { owners: [] })).find((c) => c.id === "research-notes");

test("the notes that reached a live page are caught", () => {
  for (const sentence of LEAKED) assert.deepEqual(leakedResearchNotes([`She wore beige. ${sentence} It suits a party.`]), [sentence]);
});

test("curly apostrophes do not hide a note", () => {
  assert.equal(leakedResearchNotes(["The listing couldn’t be opened."]).length, 1);
});

test("honest gaps written for the reader pass", () => {
  assert.deepEqual(leakedResearchNotes([
    "We could not confirm the brand of her sandals.",
    "We haven't found a cheaper set that matches this one closely enough to recommend yet.",
    "Returns cannot be accepted on made-to-order pieces, so check the size chart.",
    "The magazine's fashion editor styled the shoot.",
    undefined,
  ]), []);
});

test("a note blocks publishing wherever a reader would see it", () => {
  const note = LEAKED[0];
  for (const over of [
    { notes: [note] },
    { seoDescription: note },
    { faqs: [{ question: "How much?", answer: note }] },
    { items: [{ name: "Skirt", note }] },
    { images: [{ url: "x", alt: note }] },
  ]) assert.match(blocked(over)?.detail ?? "", /editor should confirm/);
  assert.equal(blocked({ notes: ["She wore a beige skirt."] }), undefined);
});
