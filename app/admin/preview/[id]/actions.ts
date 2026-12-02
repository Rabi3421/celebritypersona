"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/admin";
import { cancelLookJob, lookJobForOutfit, requestRevision, setCheckCleared } from "@/lib/db/look-jobs";
import { setOutfitStatus } from "@/lib/db/mutations";
import { text } from "@/lib/form-data";
import { revisionSchema } from "@/lib/look-jobs";
import { publishReadiness } from "@/lib/publish-readiness";

/**
 * Confirms one research check on a draft (or opens it again). Called from the
 * review panel without leaving the page: the panel shows the change at once,
 * and the refreshed page confirms it.
 */
export async function toggleResearchCheck(form: FormData) {
  const session = await requireAdmin();
  const outfitId = Number(form.get("outfitId"));
  await setCheckCleared(text(form, "jobId"), text(form, "check"), text(form, "cleared") === "1", session.email);
  revalidatePath(`/admin/preview/${outfitId}`);
}

/**
 * Publishes the draft from its preview, under exactly the rules the editor
 * and the list apply: every research check confirmed, every critical SEO
 * check passing. Anything still missing is named back on the preview.
 */
export async function publishFromPreview(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("id"));
  const page = `/admin/preview/${Number.isFinite(id) ? id : ""}`;
  const readiness = Number.isFinite(id) ? await publishReadiness(id) : null;
  if (!readiness) redirect("/admin/outfits");
  if (!readiness.ready) redirect(`${page}?notPublished=1`);
  if (!readiness.live) await setOutfitStatus(id, "published");
  revalidatePath(page);
  redirect(`${page}?published=1`);
}

/**
 * "Research again": sends the draft back to Claude with the editor's
 * directions. The runner picks it up within a minute and rewrites this same
 * draft; the preview says so meanwhile, and publishing waits for it.
 */
export async function researchAgain(form: FormData) {
  const session = await requireAdmin();
  const id = Number(form.get("outfitId"));
  const page = `/admin/preview/${Number.isFinite(id) ? id : ""}`;
  const job = Number.isFinite(id) ? await lookJobForOutfit(id) : null;
  const instructions = revisionSchema.safeParse(text(form, "instructions"));
  if (!job) redirect("/admin/outfits");
  if (!instructions.success) redirect(`${page}?revision=${encodeURIComponent(instructions.error.issues[0].message)}#research-again`);
  const readiness = await publishReadiness(id);
  if (readiness?.live) redirect(`${page}?revision=${encodeURIComponent("This look is live. Research again works on drafts only.")}#research-again`);
  const sent = await requestRevision(job.id, instructions.data, session.email);
  revalidatePath(page);
  revalidatePath("/admin/outfits/from-links");
  redirect(sent ? page : `${page}?revision=${encodeURIComponent("Claude is already working on this draft.")}#research-again`);
}

/** Stops a "Research again" round; the draft stays as it is. */
export async function cancelResearchAgain(form: FormData) {
  await requireAdmin();
  const id = Number(form.get("outfitId"));
  const job = Number.isFinite(id) ? await lookJobForOutfit(id) : null;
  if (job?.revise) await cancelLookJob(job.id);
  revalidatePath(`/admin/preview/${id}`);
  redirect(`/admin/preview/${id}`);
}
