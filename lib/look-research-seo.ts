import { researchToOutfitInput, type LookResearch } from "@/lib/look-research";
import { seoChecks, type SeoCheck } from "@/lib/seo-checks";
import { outfitSchema } from "@/lib/validation";

/**
 * The editor's SEO checklist, run on research before it becomes a draft.
 *
 * The draft is graded by `seoChecks` the moment it is opened, so research
 * that misses the keyword in the slug, or mentions sandals it never decoded,
 * arrives half done. Running the same checks in the runner lets Claude fix
 * them while it still has the sources open.
 *
 * Only what the research itself writes is reported. The photo, its alt text
 * and credit are the editor's; whether another live look owns the keyword is
 * settled by the site; a missing price or swap is a research gap, never
 * something to reword away.
 */

/** Checks research is responsible for, and how to say each one to Claude. */
const FIXABLE: Record<string, (detail: string) => string> = {
  "keyword-title": (detail) => `seoTitle must contain every word of primaryKeyword (${detail}).`,
  "keyword-slug": (detail) => `slug must contain every word of primaryKeyword (${detail}).`,
  "keyword-intro": (detail) => `notes[0], the first paragraph, must contain every word of primaryKeyword (${detail}).`,
  "keyword-description": (detail) => `seoDescription must contain every word of primaryKeyword (${detail}).`,
  about: (detail) => `notes must add up to at least 150 words of real substance, not filler (${detail}).`,
  "research-notes": (detail) =>
    `Text the reader sees must not contain notes to the editor or say which pages could not be read. Move each one to checks and rewrite or remove the sentence. ${detail}`,
  rupees: (detail) => `Prices must be in ₹ (${detail}).`,
  accessories: (detail) =>
    `${detail} Either add each of those pieces to items (with null for anything you cannot confirm, plus a check), or stop mentioning them in notes.`,
  occasions: (detail) =>
    `Only ${detail.replace(/ selected\.?$/, "")} occasion. Add at least one more to occasions, copied exactly from context.json → occasions, if the look genuinely suits it; if none does, say so in checks instead.`,
};

/** The failing checks a round of research should fix, as instructions to Claude. */
export function researchSeoProblems(research: LookResearch): string[] {
  return failingResearchChecks(research).map((check) => FIXABLE[check.id](check.detail ?? ""));
}

/** The checklist items research could fix that fail on this research. */
export function failingResearchChecks(research: LookResearch): SeoCheck[] {
  // A stand-in photo, so the photo checks pass and only the research is graded.
  const parsed = outfitSchema.safeParse(
    researchToOutfitInput(research, { url: "https://example.com/photo.webp", path: "check/photo.webp" }),
  );
  // Shape problems are the schema's to report; there is nothing to grade yet.
  if (!parsed.success) return [];
  const checks = seoChecks(
    { ...parsed.data, slug: research.slug, images: parsed.data.images, leadChosen: true },
    { owners: [] },
  );
  return checks.filter((check) => !check.ok && check.id in FIXABLE);
}
