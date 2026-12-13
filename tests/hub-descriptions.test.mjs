import test from "node:test";
import assert from "node:assert/strict";
import { celebrityBio } from "@/lib/celebrity-bio";
import { celebrityDescription, occasionDescription } from "@/lib/hub-pages";
import { pageMetadata } from "@/lib/seo";

const occasion = (name, looks = 2) => ({ name, stats: { looks, swapFrom: null, averageWorn: null } });

test("occasion descriptions read as English", () => {
  for (const [name, phrase] of [
    ["Diwali", "Diwali"],
    ["Karwa Chauth", "Karwa Chauth"],
    ["Casual", "a casual day out"],
    ["Festive", "a festive occasion"],
    ["Sangeet", "a sangeet"],
    ["Engagement", "an engagement"],
    ["Airport", "the airport"],
  ]) assert.ok(occasionDescription(occasion(name)).startsWith(`What to wear to ${phrase}, taken from 2 `), name);
  assert.match(occasionDescription(occasion("Eid", 0)), /No Eid look is decoded yet/);
  assert.match(occasionDescription(occasion("Haldi", 0)), /No haldi look is decoded yet/);
});

test("celebrity text counts her looks and keeps festival names capitalised", () => {
  const celebrity = {
    name: "Ishita Dutta",
    stats: { looks: 3, pieces: 3, brands: [], garments: [], palette: [], occasions: [{ name: "Party" }, { name: "Diwali" }] },
  };
  assert.ok(celebrityDescription(celebrity).startsWith("3 Ishita Dutta looks decoded piece by piece"));
  assert.match(celebrityDescription(celebrity), /Covering party, Diwali looks/);
  assert.ok(celebrityBio(celebrity)[0].startsWith("3 Ishita Dutta looks are decoded here, covering party and Diwali."));
});

test("share images use the address the page shows the photo at", () => {
  const stored =
    "https://firebasestorage.googleapis.com/v0/b/celebritypersona-918fc.firebasestorage.app/o/outfits%2Fa-look%2Fone.webp?alt=media&token=4fc18bae-1577-4f19-8054-000000000000";
  const own = "/photos/4fc18bae-1577-4f19-8054-000000000000/outfits/a-look/one.webp";
  const meta = pageMetadata({ title: "T", description: "D", path: "/x", images: [{ url: stored }, { url: "/outfits/a/cover.jpg?v=1" }] });
  assert.deepEqual(meta.openGraph.images.map((image) => image.url), [own, "/outfits/a/cover.jpg?v=1"]);
  assert.deepEqual(meta.twitter.images, [own, "/outfits/a/cover.jpg?v=1"]);
});
