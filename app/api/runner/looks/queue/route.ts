import { NextResponse } from "next/server";
import { listLookJobs } from "@/lib/db/look-jobs";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * GET /api/runner/looks/queue — for the research runner's dashboard.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *
 * The jobs waiting for the runner, oldest first (the order it will take them
 * in). Read-only: it changes nothing and claims nothing. Without a valid
 * token it answers 404, as if it did not exist.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  const queued = (await listLookJobs(100))
    .filter((job) => job.status === "queued")
    .reverse()
    .map((job) => ({
      id: job.id,
      instagramUrl: job.instagramUrl,
      celebrity: job.celebrity ?? null,
      createdAt: job.createdAt,
      revising: Boolean(job.revise),
    }));
  return NextResponse.json({ queued }, { headers: HEADERS });
}
