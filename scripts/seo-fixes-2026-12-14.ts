/**
 * One-off content fixes from the 14 Dec 2026 SEO audit.
 *
 *     npx tsx --env-file=.env scripts/seo-fixes-2026-12-14.ts                                  # dry run
 *     npx tsx --env-file=.env scripts/seo-fixes-2026-12-14.ts --apply --i-know-this-is-prod
 *
 * Every change is an exact-string replacement: if the expected text is not
 * there, the script stops before writing anything.
 */

import { MongoClient, type ObjectId } from "mongodb";
import { assertWritable } from "@/lib/prod-guard";
import { revalidateSite } from "./revalidate";
import { backupDocuments } from "./backup";

const apply = process.argv.includes("--apply");

type Edit = { collection: string; filter: Record<string, unknown>; label: string; replace: [string, string][] };

const EDITS: Edit[] = [
  {
    collection: "siteContent",
    filter: { key: "home" },
    label: "homepage trust point",
    replace: [
      [`"title":"A person, not a scraper"`, `"title":"Checked by a person"`],
      [
        `"body":"Every piece is identified by hand. If we can't confirm a brand, we mark it unidentified rather than guess."`,
        `"body":"AI helps with the research on most looks, and an editor reviews every one. If we can't confirm a brand, we mark it unidentified rather than guess."`,
      ],
    ],
  },
  {
    collection: "outfits",
    filter: { id: 53 },
    label: "Ayesha Khan editor note",
    replace: [
      [
        "Her Aza Fashions link is for the same light beige mirror-work pencil skirt from the label; the Aza page could not be opened to read its price, so the editor should confirm the INR figure on the Aza listing.",
        "Aza Fashions also stocks the same light beige mirror-work pencil skirt from the label; its price there is unconfirmed.",
      ],
    ],
  },
  { collection: "celebrities", filter: { id: 40 }, label: "celebrity rename", replace: [["Anita H Reddy", "Anita Hassanandani"]] },
  {
    collection: "outfits",
    filter: { id: 51 },
    label: "Anita look rename",
    replace: [
      // The aside explained the old name; once the name is fixed it would read
      // "Anita Hassanandani (credited on the site as Anita Hassanandani)".
      ["Anita Hassanandani (credited on the site as Anita H Reddy)", "Anita Hassanandani"],
      ["Anita H Reddy", "Anita Hassanandani"],
    ],
  },
  {
    collection: "outfits",
    filter: { id: 52 },
    label: "Mahima title",
    replace: [[`"seoTitle":"Mahima Makwana's multicolour Irrau lehenga, decoded"`, `"seoTitle":"Mahima Makwana Multicolour Irrau Lehenga: Price & Swap"`]],
  },
  {
    collection: "outfits",
    filter: { id: 57 },
    label: "Shriya title",
    replace: [[`"seoTitle":"Shriya Pilgaonkar's Red Tissue Saree, Decoded"`, `"seoTitle":"Shriya Pilgaonkar Red Tissue Saree: Basil Leaf Price & Swap"`]],
  },
  {
    collection: "outfits",
    filter: { id: 60 },
    label: "Kajal title",
    replace: [[`"seoTitle":"Kajal Aggarwal's Sage Green Dress in Dubai, Decoded"`, `"seoTitle":"Kajal Aggarwal & Other Stories Sage Dress: Price & Swap"`]],
  },
];

const REDIRECT = { kind: "celebrity" as const, from: "anita-h-reddy", to: "anita-hassanandani" };

async function main() {
  if (apply) assertWritable("SEO content fixes 2026-12-14");
  const client = new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB);

  const planned: { edit: Edit; before: Record<string, unknown>; after: Record<string, unknown> }[] = [];
  for (const edit of EDITS) {
    const docs = await db.collection(edit.collection).find(edit.filter).toArray();
    if (docs.length !== 1) throw new Error(`${edit.label}: expected 1 document, found ${docs.length}`);
    const before = docs[0];
    const { _id, ...rest } = before;
    let json = JSON.stringify(rest);
    for (const [from, to] of edit.replace) {
      const count = json.split(from).length - 1;
      if (count === 0) throw new Error(`${edit.label}: text not found: ${from.slice(0, 80)}`);
      console.log(`${edit.label}: ${count}× "${from.slice(0, 70)}" → "${to.slice(0, 70)}"`);
      json = json.split(from).join(to);
    }
    planned.push({ edit, before, after: { _id, ...JSON.parse(json) } });
  }
  console.log(`redirect: /celebrities/${REDIRECT.from} → /celebrities/${REDIRECT.to}`);

  if (!apply) {
    console.log("\nDry run. Nothing was written. Re-run with --apply --i-know-this-is-prod to write it.");
    await client.close();
    return;
  }

  const redirects = db.collection("redirects");
  const existingRedirects = await redirects.find({ kind: "celebrity", $or: [{ from: REDIRECT.from }, { to: REDIRECT.from }, { from: REDIRECT.to }] }).toArray();
  await backupDocuments("seo-fixes-2026-12-14", [...planned.map((p) => ({ collection: p.edit.collection, doc: p.before })), ...existingRedirects.map((doc) => ({ collection: "redirects", doc }))]);

  for (const { edit, before, after } of planned) {
    const result = await db.collection(edit.collection).replaceOne({ _id: before._id as ObjectId }, after);
    console.log(`${edit.label}: modified ${result.modifiedCount}`);
  }
  // Same steps as rememberSlugMove in lib/db/mutations.ts.
  await redirects.updateMany({ kind: REDIRECT.kind, to: REDIRECT.from }, { $set: { to: REDIRECT.to } });
  await redirects.deleteMany({ kind: REDIRECT.kind, from: REDIRECT.to });
  await redirects.updateOne({ kind: REDIRECT.kind, from: REDIRECT.from }, { $set: { ...REDIRECT, at: new Date().toISOString() } }, { upsert: true });
  console.log("redirect written");

  await client.close();
  await revalidateSite();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
