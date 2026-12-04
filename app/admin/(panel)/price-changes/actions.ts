"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import { decidePendingPrice } from "@/lib/db/stock";
import { text } from "@/lib/form-data";

const decisionSchema = z.object({
  outfitId: z.coerce.number().int().positive(),
  itemId: z.string().min(1).max(100),
  slot: z.enum(["original", "swap", "budget"]),
  url: z.string().url().max(2000),
  decision: z.enum(["approve", "dismiss"]),
});

/** Takes the shop's new price onto the look, or keeps ours and stops asking about that price. */
export async function decidePriceChange(form: FormData) {
  await requireAdmin();
  const parsed = decisionSchema.safeParse({
    outfitId: text(form, "outfitId"),
    itemId: text(form, "itemId"),
    slot: text(form, "slot"),
    url: text(form, "url"),
    decision: text(form, "decision"),
  });
  if (!parsed.success) return;
  const { outfitId, itemId, slot, url, decision } = parsed.data;
  await decidePendingPrice(outfitId, itemId, slot, url, decision);
  revalidatePath("/admin/price-changes");
}
