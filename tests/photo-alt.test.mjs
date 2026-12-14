// Run with: npm test   (node --test tests/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALT_LIMIT, suggestPhotoAlt } from "../lib/photo-alt.ts";

const look = {
  celebrity: "Ishita Dutta",
  event: "Instagram photoshoot",
  leadPieceId: "p1",
  items: [{ id: "p1", name: "Ruby Red One Shoulder Gown", wornBrand: "Label Kaleido" }],
};

test("photo alt: each photo of a look gets its own line", () => {
  const alts = [0, 1, 2, 3, 4, 5].map((index) => suggestPhotoAlt(look, index));
  assert.equal(new Set(alts).size, alts.length);
  assert.equal(alts[0], "Ishita Dutta wearing the Ruby Red One Shoulder Gown by Label Kaleido");
  assert.equal(alts[1], "Ishita Dutta in the Ruby Red One Shoulder Gown by Label Kaleido, Instagram photoshoot");
  assert.equal(alts[2], "Another view of Ishita Dutta in the Ruby Red One Shoulder Gown by Label Kaleido (photo 3)");
  for (const alt of alts) assert.ok(alt.length <= ALT_LIMIT, alt);
});

test("photo alt: the first photo keeps the line it always had", () => {
  assert.equal(suggestPhotoAlt(look), suggestPhotoAlt(look, 0));
});

test("photo alt: a look with no pieces still says who and where, and stays unique", () => {
  const bare = { celebrity: "Kiara Advani", event: "Airport", items: [] };
  assert.equal(suggestPhotoAlt(bare, 0), "Kiara Advani at Airport");
  assert.notEqual(suggestPhotoAlt(bare, 1), suggestPhotoAlt(bare, 2));
});

test("photo alt: a long name falls back to a line that fits", () => {
  const long = { ...look, items: [{ id: "p1", name: "Hand Embroidered Multi-Coloured Dupion Silk Lehenga Set With Mirror Work Blouse And Organza Dupatta", wornBrand: "Atelier Irrau" }] };
  for (const index of [0, 1, 2]) assert.ok(suggestPhotoAlt(long, index).length <= ALT_LIMIT);
});
