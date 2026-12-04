import { NextResponse } from "next/server";
import { appendLookJobProgress } from "@/lib/db/look-jobs";
import { PROGRESS_LINES } from "@/lib/look-jobs";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * POST /api/runner/looks/<job id>/progress — the runner mirrors its terminal.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *   { "lines": [{ "at": ISO time, "text": "…" }], "status": "step 12 · search …" }
 *
 * Sent every few seconds while a job runs, so the admin panel shows the same
 * steps as the terminal. 409 means the job is not running any more (the
 * editor cancelled it): the runner stops sending.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const reply = (status: number, body: unknown) => NextResponse.json(body, { status, headers: HEADERS });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  const { id } = await params;
  let body: { lines?: unknown; status?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "Send JSON." });
  }
  const lines = (Array.isArray(body.lines) ? body.lines : [])
    .slice(-PROGRESS_LINES)
    .filter((line): line is { at: string; text: string } => typeof line?.text === "string" && typeof line?.at === "string")
    .map((line) => ({ at: Number.isNaN(Date.parse(line.at)) ? new Date().toISOString() : line.at, text: line.text.slice(0, 400) }));
  const status = typeof body.status === "string" ? body.status.slice(0, 300) : undefined;
  const running = await appendLookJobProgress(id, lines, status);
  return running ? reply(200, { ok: true }) : reply(409, { error: "This job is not running any more." });
}
