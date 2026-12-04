import { NextResponse } from "next/server";
import { z } from "zod";
import { saveStockResults } from "@/lib/db/stock";
import { reportTokenValid } from "@/lib/report/report-auth";

/**
 * POST /api/runner/stock/results — what the morning stock check read.
 *
 *   Authorization: Bearer <LOOKS_RUNNER_TOKEN>
 *   { results: [{ outfitId, itemId, slot, url, read }] }
 *
 * The readings are untrusted input: checked here, then applied by the rules in
 * lib/stock-check.ts (only evidence changes a link; prices are never written,
 * only held for an editor). Answers with what changed. Without a valid token
 * it answers 404, as if it did not exist.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

const sizeSchema = z.object({ label: z.string().trim().min(1).max(40), available: z.boolean() });
const readSchema = z.object({
  readable: z.boolean(),
  gone: z.boolean().optional(),
  inStock: z.boolean().optional(),
  sizes: z.array(sizeSchema).max(40).optional(),
  madeToOrder: z.object({ leadTime: z.string().trim().max(60).optional() }).nullable().optional(),
  price: z.number().int().positive().max(10_000_000).optional(),
  currency: z.string().trim().max(8).optional(),
  by: z.enum(["code", "claude"]),
  problem: z.string().max(300).optional(),
});
const bodySchema = z.object({
  results: z
    .array(
      z.object({
        outfitId: z.number().int().positive(),
        itemId: z.string().min(1).max(100),
        slot: z.enum(["original", "swap", "budget"]),
        url: z.string().url().max(2000),
        read: readSchema,
      }),
    )
    .max(500),
});

export async function POST(request: Request) {
  if (!reportTokenValid(request.headers.get("authorization"), process.env.LOOKS_RUNNER_TOKEN)) {
    return new NextResponse("Not found", { status: 404, headers: HEADERS });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`) }, { status: 422, headers: HEADERS });
  }
  return NextResponse.json(await saveStockResults(parsed.data.results), { headers: HEADERS });
}
