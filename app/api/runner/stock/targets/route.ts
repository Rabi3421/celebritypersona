import { NextResponse } from "next/server";
import { z } from "zod";
import { getStockTargets } from "@/lib/db/stock";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * POST /api/runner/stock/targets — for the morning stock check on the editor's computer.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *   { outfitId?: number }   one look only (a draft the runner just saved)
 *
 * Every product link to read: originals, swaps and budget swaps. Read-only.
 * Without a valid token it answers 404, as if it did not exist.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const bodySchema = z.object({ outfitId: z.number().int().positive().optional() });

export async function POST(request: Request) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400, headers: HEADERS });
  return NextResponse.json({ targets: await getStockTargets(parsed.data.outfitId) }, { headers: HEADERS });
}
