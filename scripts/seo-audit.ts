/**
 * Read-only SEO audit of every outfit. Writes nothing to the database.
 *
 *   npx tsx --env-file=.env.local scripts/seo-audit.ts
 *
 * 1. Backs up every outfit document, as stored, to backups/outfits-<date>.json.
 * 2. Runs the admin checklist (`seoChecks`, lib/seo-checks.ts) on each one,
 *    built from the stored record exactly as `changeOutfitStatus` builds it,
 *    so a pass here is a pass in the admin panel.
 * 3. Writes the result table to backups/seo-audit-<date>.md and prints it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { MongoClient } from "mongodb";
import { keywordOwners } from "@/lib/keyword-owners";
import { seoChecks } from "@/lib/seo-checks";
import { outfitSlug } from "@/lib/slugs";
import {
  hasSwap,
  hasWornPrice,
  isPublished,
  outfitOccasions,
  outfitPhotos,
  type Outfit,
} from "@/lib/types";

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is not set.");
const date = new Date().toISOString().slice(0, 10);

async function main() {
  const client = new MongoClient(uri!);
  await client.connect();
  try {
    const db = client.db(process.env.MONGODB_DB ?? "celebritypersona");
    const raw = await db
      .collection("outfits")
      .find({})
      .sort({ id: 1 })
      .toArray();

    mkdirSync("backups", { recursive: true });
    const backupPath = `backups/outfits-${date}.json`;
    writeFileSync(backupPath, JSON.stringify(raw, null, 2));

    const outfits = raw.map(({ _id, ...rest }) => rest as unknown as Outfit);
    const owners = keywordOwners(outfits);

    const rows = outfits.map((outfit) => {
      const photos = outfitPhotos(outfit);
      const checks = seoChecks(
        {
          ...outfit,
          slug: outfitSlug(outfit),
          images: photos,
          leadChosen: Boolean(outfit.leadPieceId),
        },
        { id: outfit.id, owners },
      );
      const critical = checks
        .filter((c) => c.level === "critical" && !c.ok)
        .map((c) => c.id);
      const warnings = checks
        .filter((c) => c.level === "warning" && !c.ok)
        .map((c) => c.id);
      const gaps = [
        !outfit.items.some(hasSwap) && "no swap",
        !outfit.items.some(hasWornPrice) && "no original price",
        photos.filter((p) => !p.alt?.trim()).length &&
          `${photos.filter((p) => !p.alt?.trim()).length}/${photos.length} photos no alt`,
        !photos.length && "no photos",
        !outfit.faqs?.length && "no FAQs",
        outfitOccasions(outfit).length < 2 &&
          `${outfitOccasions(outfit).length} occasion(s)`,
      ].filter(Boolean) as string[];
      return {
        id: outfit.id,
        slug: outfitSlug(outfit),
        live: isPublished(outfit),
        keyword: outfit.primaryKeyword ?? "",
        critical,
        warnings,
        gaps,
        checks,
      };
    });

    const table = [
      `# SEO audit, ${date}`,
      "",
      `${rows.length} outfits, ${rows.filter((r) => r.live).length} live. ${rows.filter((r) => !r.critical.length).length} pass every critical check.`,
      "",
      "| id | slug | live | keyword | critical fails | warnings | missing data |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map(
        (r) =>
          `| ${r.id} | ${r.slug} | ${r.live ? "yes" : "no"} | ${r.keyword || "—"} | ${r.critical.join(", ") || "—"} | ${r.warnings.join(", ") || "—"} | ${r.gaps.join("; ") || "—"} |`,
      ),
      "",
      "## Details of failing checks",
      "",
      ...rows.flatMap((r) => {
        const bad = r.checks.filter((c) => !c.ok);
        return bad.length
          ? [
              `### ${r.slug}`,
              ...bad.map(
                (c) =>
                  `- ${c.level === "critical" ? "✕" : "!"} ${c.label}${c.detail ? ` — ${c.detail}` : ""}`,
              ),
              "",
            ]
          : [];
      }),
    ].join("\n");

    writeFileSync(`backups/seo-audit-${date}.md`, table);
    console.log(`Backed up ${raw.length} outfits to ${backupPath}\n`);
    console.log(table);
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
