import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { parseWindow, summariseWindow, windowPipeline } from "@/lib/report/click-window";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * Production shop clicks between two instants, for the hourly report.
 *
 *   GET /api/internal/report/clicks-window?from=<ISO>&to=<ISO>
 *   Authorization: Bearer <REPORT_API_TOKEN>
 *
 * Read only, counts only; the same token and the same plain 404 as the daily
 * click summary (../clicks/route.ts). See lib/report/click-window.ts.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store, max-age=0", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.REPORT_API_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }

  const parsed = parseWindow(new URL(request.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: HEADERS });

  try {
    const db = await getDb();
    const [facets] = await db.collection("linkClicks").aggregate(windowPipeline(parsed.value), { maxTimeMS: 8_000 }).toArray();
    return NextResponse.json(summariseWindow(facets, parsed.value), { headers: HEADERS });
  } catch (error) {
    console.error("Click window failed", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "click window unavailable" }, { status: 503, headers: HEADERS });
  }
}
