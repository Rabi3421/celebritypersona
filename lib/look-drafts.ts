import "server-only";
import { randomBytes } from "node:crypto";
import { deleteObject, getBytes, getDownloadURL, getMetadata, ref, uploadBytes } from "firebase/storage";
import { canonicalName } from "@/lib/archive";
import { getAllOutfits, getCelebrityViews, getOccasionViews } from "@/lib/db/content";
import { createOutfit, updateOutfit } from "@/lib/db/mutations";
import { uploaderStorage } from "@/lib/firebase";
import { storagePrefix } from "@/lib/db-guard";
import { freeSlug, researchToOutfitInput, type LookResearch } from "@/lib/look-research";
import { INBOX_PHOTO, type LookJob } from "@/lib/look-jobs";
import { outfitSlug } from "@/lib/slugs";
import { outfitPhotos } from "@/lib/types";
import { fieldErrors, outfitSchema } from "@/lib/validation";

export class DraftRefused extends Error {}

/** The draft can no longer be changed by research: deleted, or published meanwhile. */
export class DraftGone extends Error {}

/** Research lists the lead piece first, so the first piece leads the look. */
const withLead = <T extends { items: { id?: string }[] }>(input: T): T & { leadPieceId?: string } =>
  input.items[0]?.id ? { ...input, leadPieceId: input.items[0].id } : input;

/**
 * Copies the job's inbox photo into the look's own folder, named like every
 * other look photo (outfits/<slug>/<slug>-1-<hex8>.<ext>), so image search and
 * the bucket both read the same as for a hand-made look.
 */
async function filePhoto(job: LookJob, slug: string) {
  const from = job.photo?.path;
  if (!from || !INBOX_PHOTO.test(from)) return undefined;
  const storage = await uploaderStorage();
  const source = ref(storage, from);
  const [bytes, meta] = await Promise.all([getBytes(source), getMetadata(source)]);
  const ext = from.split(".").pop();
  const path = `${storagePrefix()}outfits/${slug}/${slug}-1-${randomBytes(4).toString("hex")}.${ext}`;
  const target = ref(storage, path);
  await uploadBytes(target, new Uint8Array(bytes), { contentType: meta.contentType ?? "image/webp" });
  return { path, url: await getDownloadURL(target), from };
}

/**
 * Turns checked research into a DRAFT outfit, through the same validation and
 * the same `createOutfit` as the editor's own form. Returns the new outfit id.
 * Throws DraftRefused (with every problem named) when the result would not be
 * accepted by the editor's form either; nothing is stored in that case.
 * Also returns where the photo now lives, so the job can point at it.
 */
export async function createDraftFromResearch(
  job: LookJob,
  research: LookResearch,
): Promise<{ id: number; photo?: { url: string; path: string } }> {
  const [occasions, celebrities, outfits] = await Promise.all([getOccasionViews(), getCelebrityViews(), getAllOutfits()]);
  const occasionNames = occasions.map((occasion) => occasion.name);

  // Settled against names already in use, exactly as the editor's save does,
  // so "deepika padukone" cannot fork "Deepika Padukone".
  const settled: LookResearch = {
    ...research,
    celebrity: canonicalName(research.celebrity, celebrities.map((celebrity) => celebrity.name)),
    occasion: canonicalName(research.occasion, occasionNames),
    occasions: research.occasions.map((name) => canonicalName(name, occasionNames)),
    slug: freeSlug(research.slug, outfits.map(outfitSlug)),
  };

  // Validate before touching storage, with a stand-in image so the check is real.
  const stand = job.photo ? { url: job.photo.url, path: job.photo.path } : undefined;
  const dry = outfitSchema.safeParse(researchToOutfitInput(settled, stand));
  if (!dry.success) {
    throw new DraftRefused(
      Object.entries(fieldErrors(dry.error))
        .map(([field, message]) => `${field}: ${message}`)
        .join("; "),
    );
  }

  const photo = await filePhoto(job, settled.slug);
  const parsed = withLead(outfitSchema.parse(researchToOutfitInput(settled, photo ?? stand)));
  try {
    const id = await createOutfit(parsed);
    if (photo) {
      try {
        await deleteObject(ref(await uploaderStorage(), photo.from));
      } catch {
        // The inbox copy is untidy if it stays, never harmful.
      }
    }
    return { id, ...(photo ? { photo: { url: photo.url, path: photo.path } } : {}) };
  } catch (error) {
    if (photo) await deleteObject(ref(await uploaderStorage(), photo.path)).catch(() => {});
    throw error;
  }
}

/**
 * "Research again": rewrites the job's existing draft with the new research,
 * through the same validation and the same `updateOutfit` as the editor's own
 * save. The editor's photos stay; a photo without alt text gets the research's.
 * Only a draft can be rewritten: a look published meanwhile is left alone.
 */
export async function reviseDraftFromResearch(job: LookJob, research: LookResearch): Promise<number> {
  const id = job.outfitId;
  const [occasions, celebrities, outfits] = await Promise.all([getOccasionViews(), getCelebrityViews(), getAllOutfits()]);
  const current = outfits.find((outfit) => outfit.id === id);
  if (id === undefined || !current) throw new DraftGone("The draft this research was for no longer exists.");
  if (current.status !== "draft") throw new DraftGone("The look was published while Claude was researching it, so it was left as it is.");
  const occasionNames = occasions.map((occasion) => occasion.name);

  const settled: LookResearch = {
    ...research,
    celebrity: canonicalName(research.celebrity, celebrities.map((celebrity) => celebrity.name)),
    occasion: canonicalName(research.occasion, occasionNames),
    occasions: research.occasions.map((name) => canonicalName(name, occasionNames)),
    // Its own address is not "taken": a draft keeps or changes it freely.
    slug: freeSlug(research.slug, outfits.filter((outfit) => outfit.id !== id).map(outfitSlug)),
  };
  const images = outfitPhotos(current).map((image, index) => ({
    url: image.url,
    path: image.path,
    alt: image.alt?.trim() || (index === 0 ? settled.photoAlt : ""),
    credit: image.credit ?? "",
  }));
  const parsed = outfitSchema.safeParse({ ...researchToOutfitInput(settled, undefined), images });
  if (!parsed.success) {
    throw new DraftRefused(
      Object.entries(fieldErrors(parsed.error))
        .map(([field, message]) => `${field}: ${message}`)
        .join("; "),
    );
  }
  await updateOutfit(id, withLead(parsed.data));
  return id;
}
