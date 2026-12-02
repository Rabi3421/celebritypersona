import { NextResponse } from "next/server";
import { getAllOutfits, getCelebrityViews, getOccasionViews } from "@/lib/db/content";
import { claimLookJob, failLookJob, noteRunnerSeen } from "@/lib/db/look-jobs";
import { keywordOwners } from "@/lib/keyword-owners";
import { openChecks } from "@/lib/look-jobs";
import { outfitToResearch } from "@/lib/look-research";
import { reportTokenValid } from "@/lib/report/report-auth";
import { seoChecks } from "@/lib/seo-checks";
import { outfitSlug } from "@/lib/slugs";
import { outfitPhotos } from "@/lib/types";

/**
 * POST /api/runner/looks/claim — for the research runner on the editor's computer.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *
 * Takes the oldest waiting "look from links" job, marks it running and returns
 * it with what the research needs to fit the archive: the names already in use
 * (so a celebrity is not filed twice under two spellings), the slugs taken, and
 * the keywords other looks already target. 204 when nothing is waiting.
 *
 * A "Research again" job also carries `revision`: the editor's directions, the
 * draft as it stands now (with the last round's evidence and its still-open
 * checks), what the editor's checklist still fails, and the draft's photo.
 *
 * Without a valid token, or when LOOKS_RUNNER_TOKEN is not set (previews), it
 * answers 404, as if it did not exist.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function POST(request: Request) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  // The runner is on: the queue page shows that waiting looks will start soon.
  await noteRunnerSeen().catch(() => {});
  const job = await claimLookJob();
  if (!job) return new NextResponse(null, { status: 204, headers: HEADERS });

  const [outfits, celebrities, occasions] = await Promise.all([getAllOutfits(), getCelebrityViews(), getOccasionViews()]);

  let revision: Record<string, unknown> | undefined;
  if (job.revise) {
    const outfit = outfits.find((item) => item.id === job.outfitId);
    if (!outfit || outfit.status !== "draft") {
      // Nothing left to improve; the runner simply asks again in a minute.
      await failLookJob(job.id, outfit ? "The look was published before Claude started, so it was left as it is." : "The draft no longer exists.");
      return new NextResponse(null, { status: 204, headers: HEADERS });
    }
    const slug = outfitSlug(outfit);
    const photos = outfitPhotos(outfit);
    const failing = seoChecks(
      { ...outfit, slug, images: photos, leadChosen: Boolean(outfit.leadPieceId) },
      { id: outfit.id, owners: keywordOwners(outfits) },
    )
      // The photo, its alt text and its credit are the editor's to add.
      .filter((check) => !check.ok && !["photos", "alt", "credit"].includes(check.id))
      .map((check) => (check.detail ? `${check.label} — ${check.detail}` : check.label));
    revision = {
      instructions: job.revise.instructions,
      draft: outfitToResearch({ ...outfit, slug }, { evidence: job.findings?.evidence ?? [], checks: openChecks(job) }),
      failing,
      photo: photos[0] ? { url: photos[0].url, path: photos[0].path } : job.photo,
    };
  }

  return NextResponse.json(
    {
      job,
      ...(revision ? { revision } : {}),
      context: {
        celebrities: celebrities.map((celebrity) => celebrity.name),
        occasions: occasions.map((occasion) => occasion.name),
        takenSlugs: outfits.map(outfitSlug),
        keywordsInUse: outfits.map((outfit) => outfit.primaryKeyword).filter(Boolean),
      },
    },
    { headers: HEADERS },
  );
}
