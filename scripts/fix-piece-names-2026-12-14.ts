/**
 * Cleans four piece names that were copied from shop page titles.
 *
 *     npx tsx --env-file=.env scripts/fix-piece-names-2026-12-14.ts                                  # dry run
 *     npx tsx --env-file=.env scripts/fix-piece-names-2026-12-14.ts --apply --i-know-this-is-prod
 *
 * Changes the piece's name and the same text in the look's photo alt text.
 * Nothing else: piece ids, links and click history are untouched.
 */

import { MongoClient, type ObjectId } from "mongodb";
import { assertWritable } from "@/lib/prod-guard";
import type { Outfit } from "@/lib/types";
import { revalidateSite } from "./revalidate";
import { backupDocuments } from "./backup";

const apply = process.argv.includes("--apply");

const RENAMES: { id: number; from: string; to: string }[] = [
  { id: 41, from: "Styled by Tejasswi Prakash | Champagne Gold Metallic Saree by Aliyana", to: "Champagne Gold Metallic Saree" },
  { id: 42, from: "Meadowfern Embroidered Co-ord - Ivory", to: "Ivory Meadowfern Embroidered Co-ord" },
  { id: 44, from: "Felix Skirt - White", to: "White Felix Skirt" },
  { id: 62, from: "Embroidered Suit | E1224/104/620", to: "Embroidered Suit (E1224/104/620)" },
];

async function main() {
  if (apply) assertWritable("clean four piece names");
  const client = new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const collection = client.db(process.env.MONGODB_DB).collection<Outfit & { _id: ObjectId }>("outfits");

  const planned = [];
  for (const { id, from, to } of RENAMES) {
    const outfit = await collection.findOne({ id });
    if (!outfit) throw new Error(`No outfit ${id}`);
    const hits = outfit.items.filter((item) => item.name === from).length;
    if (hits !== 1) throw new Error(`#${id}: expected one piece named "${from}", found ${hits}`);
    const items = outfit.items.map((item) => (item.name === from ? { ...item, name: to } : item));
    const images = (outfit.images ?? []).map((photo) => (photo.alt?.includes(from) ? { ...photo, alt: photo.alt.split(from).join(to) } : photo));
    const alts = (outfit.images ?? []).filter((photo) => photo.alt?.includes(from)).length;
    console.log(`#${id}: "${from}" → "${to}" (piece + ${alts} photo alts)`);
    planned.push({ before: outfit, items, images });
  }

  if (!apply) {
    console.log("\nDry run. Nothing was written. Re-run with --apply --i-know-this-is-prod to write it.");
    await client.close();
    return;
  }
  await backupDocuments("fix-piece-names-2026-12-14", planned.map((p) => p.before));
  for (const { before, items, images } of planned) {
    await collection.updateOne({ _id: before._id }, { $set: { items, ...(before.images ? { images } : {}) } });
  }
  console.log("Written.");
  await client.close();
  await revalidateSite();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
