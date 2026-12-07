// Stand-in for lib/db/content.ts: the same three reads the app API and /go
// make, over an in-memory archive the test controls. Published filtering is
// the real `isPublished`, exactly as getPublishedOutfits applies it.
import { isPublished } from "../../lib/types.ts";

export const archive = {
  outfits: [],
  /** Retired slug → current slug (the `redirects` collection). */
  redirects: {},
  /** How many times the archive was read: shows whether the cache served. */
  reads: 0,
};

export async function getAllOutfits() {
  archive.reads += 1;
  return structuredClone(archive.outfits).sort((a, b) => a.id - b.id);
}

export async function getPublishedOutfits() {
  return (await getAllOutfits()).filter(isPublished);
}

/** /go's lookup: the look holding a piece, drafts included, as the real indexed findOne returns it. */
export async function getOutfitByPieceId(pieceId) {
  archive.reads += 1;
  return structuredClone(archive.outfits.find((o) => (o.items ?? []).some((item) => item.id === pieceId)) ?? null);
}

export async function movedOutfitSlug(slug) {
  return archive.redirects[slug] ?? null;
}

// For /api/search-index: one record per name the published looks mention,
// which is what the real merged views produce for an archive with no
// hand-written celebrity or occasion records.
const names = (outfits, pick) => [...new Set(outfits.flatMap(pick))];

export async function getCelebrityViews() {
  const outfits = await getPublishedOutfits();
  return names(outfits, (o) => [o.celebrity]).map((name, i) => ({ id: i + 1, name }));
}

export async function getOccasionViews() {
  const outfits = await getPublishedOutfits();
  return names(outfits, (o) => [o.occasion, ...(o.occasions ?? [])]).map((name, i) => ({
    id: i + 1,
    name,
    group: "Everyday",
    peak: "",
    description: "",
    colours: [],
  }));
}
