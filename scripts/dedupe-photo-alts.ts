/**
 * Gives each photo of a look its own alt text where several share one.
 *
 *     npx tsx --env-file=.env scripts/dedupe-photo-alts.ts                                  # dry run
 *     npx tsx --env-file=.env scripts/dedupe-photo-alts.ts --apply --i-know-this-is-prod
 *
 * Every photo used to be saved with the same suggested line, so most looks
 * repeated one alt on every photo. Only an alt that repeats an earlier photo's
 * on the same look is replaced, with suggestPhotoAlt(outfit, index); an alt an
 * editor wrote that is unique on its look is never touched.
 */

import { MongoClient, type ObjectId } from "mongodb";
import { assertWritable } from "@/lib/prod-guard";
import { suggestPhotoAlt } from "@/lib/photo-alt";
import type { Outfit } from "@/lib/types";
import { revalidateSite } from "./revalidate";
import { backupDocuments } from "./backup";

const apply = process.argv.includes("--apply");

async function main() {
  if (apply) assertWritable("give each photo its own alt text");
  const client = new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const collection = client.db(process.env.MONGODB_DB).collection<Outfit & { _id: ObjectId }>("outfits");
  const outfits = await collection.find({ "images.1": { $exists: true } }).toArray();

  const changes: { before: Outfit & { _id: ObjectId }; images: NonNullable<Outfit["images"]>; replaced: number }[] = [];
  for (const outfit of outfits) {
    const seen = new Set<string>();
    let replaced = 0;
    const images = outfit.images!.map((photo, index) => {
      const alt = photo.alt?.trim() ?? "";
      if (alt && !seen.has(alt)) {
        seen.add(alt);
        return photo;
      }
      const fresh = suggestPhotoAlt(outfit, index);
      seen.add(fresh);
      replaced++;
      return { ...photo, alt: fresh };
    });
    if (replaced) changes.push({ before: outfit, images, replaced });
  }

  const total = changes.reduce((sum, change) => sum + change.replaced, 0);
  console.log(`${changes.length} looks, ${total} photo alts to replace.`);
  for (const { before, images } of changes.slice(0, 2)) {
    console.log(`\n#${before.id} ${before.celebrity}`);
    images.forEach((photo, i) => console.log(`  ${i + 1}. ${photo.alt}`));
  }

  if (!apply) {
    console.log("\nDry run. Nothing was written. Re-run with --apply --i-know-this-is-prod to write it.");
    await client.close();
    return;
  }
  await backupDocuments("dedupe-photo-alts", changes.map((change) => change.before));
  for (const { before, images } of changes) {
    await collection.updateOne({ _id: before._id }, { $set: { images } });
  }
  console.log(`Written: ${changes.length} looks.`);
  await client.close();
  await revalidateSite();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
