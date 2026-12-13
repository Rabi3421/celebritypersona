import test from "node:test";
import assert from "node:assert/strict";
import { bandComposition, garmentOf, garmentsIn } from "@/lib/archive";

test("the category an editor picked wins over the product name", () => {
  assert.equal(garmentOf({ name: "Embroidered Suit | E1224/104/620", category: "kurta set" }), "Kurta set");
  assert.equal(garmentOf({ name: "Meadowfern Embroidered Co-ord - Ivory", category: "co-ord" }), "Co-ord");
});

test("without a category, real product names still give a garment", () => {
  for (const [name, expected] of [
    ["Printed Red Tissue Saree (SRE 9305)", "Saree"],
    ["Morrang Sharara Set of 3", "Kurta set"],
    ["Styled by Tejasswi Prakash | Champagne Gold Metallic Saree by Aliyana", "Saree"],
    ["Ruby Red One Shoulder Draped Cocktail Gown Abstract Work", "Gown"],
    ["Naimat Lahoo Red Saree With Velvet Blouse", "Saree"],
    ["Red Organza Lehenga with Blouse and Dupatta", "Lehenga"],
    ["Franchesca Ice Blue Mirror-Work Co-ord Set", "Co-ord"],
    ["Felix Skirt - White", "Skirt"],
    ["Knot Saree Set", "Saree"],
    ["Fine jewellery", "Jewellery"],
    ["Matching sage belt with rectangular buckle", "Belt"],
    ["Stacked slim gold-tone bangles", "Bangles"],
    ["Ivory cotton kurta", "Kurta set"],
  ]) assert.equal(garmentOf({ name }), expected, name);
  assert.equal(garmentOf({ name: "Fine jewellery", category: "other" }), "Jewellery");
});

test("a name with no garment in it is left out, never guessed", () => {
  assert.equal(garmentOf({ name: "Style 9305" }), "");
  assert.equal(garmentOf({ name: "Stopover in Spring" }), "", "top and ring inside other words do not count");
  const look = { items: [{ name: "Style 9305", swap: 900, swapBrand: "X" }, { name: "Tissue Saree (SRE 9305)", swap: 2800, swapBrand: "Y" }] };
  assert.deepEqual(garmentsIn([look]), [{ name: "Saree", count: 1 }]);
  assert.deepEqual(bandComposition([look], 5000).map((piece) => piece.name), ["Saree"]);
});
