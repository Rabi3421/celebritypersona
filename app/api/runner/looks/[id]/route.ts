import { NextResponse } from "next/server";
import { draftedLookJob, failLookJob, revisedLookJob, runningLookJob } from "@/lib/db/look-jobs";
import { createDraftFromResearch, DraftGone, DraftRefused, reviseDraftFromResearch } from "@/lib/look-drafts";
import { researchProblems, researchSchema } from "@/lib/look-research";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * POST /api/runner/looks/<job id> — the runner reports how a job ended.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *   { "failed": "why" }                         → the job is marked failed
 *   { "research": {…}, "by": ["claude"] }       → checked, saved as a DRAFT outfit
 *
 * The research is untrusted: it is validated here, then again by the editor's
 * own outfit validation. A refusal comes back as 422 with every problem named,
 * and the job stays running so the runner can correct and resend. A "Research
 * again" job rewrites its existing draft instead of making a new one. Nothing this
 * route does can publish a look.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const reply = (status: number, body: unknown) => NextResponse.json(body, { status, headers: HEADERS });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  const { id } = await params;
  const job = await runningLookJob(id);
  // Cancelled by the editor, already finished, or never existed.
  if (!job) return reply(409, { error: "This job is not running any more." });

  let body: { failed?: unknown; research?: unknown; by?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "Send JSON." });
  }

  if (typeof body.failed === "string") {
    await failLookJob(id, body.failed);
    return reply(200, { status: "failed" });
  }

  const parsed = researchSchema.safeParse(body.research);
  if (!parsed.success) return reply(422, { problems: researchProblems(parsed.error) });

  const by = Array.isArray(body.by) ? body.by.filter((name): name is string => typeof name === "string").slice(0, 4) : [];
  const findings = { evidence: parsed.data.evidence, checks: parsed.data.checks, by };
  try {
    if (job.revise) {
      const outfitId = await reviseDraftFromResearch(job, parsed.data);
      await revisedLookJob(job, findings);
      return reply(200, { status: "drafted", outfitId });
    }
    const { id: outfitId, photo } = await createDraftFromResearch(job, parsed.data);
    await draftedLookJob(id, outfitId, findings, photo);
    return reply(200, { status: "drafted", outfitId });
  } catch (error) {
    if (error instanceof DraftRefused) return reply(422, { problems: [error.message] });
    if (error instanceof DraftGone) {
      // Ends the round here: the runner has nothing to correct.
      await failLookJob(id, error.message);
      return reply(409, { error: error.message });
    }
    throw error;
  }
}
