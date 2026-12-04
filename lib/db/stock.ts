import "server-only";
import { getDb } from "@/lib/mongodb";
import { revalidatePublicSite } from "@/lib/revalidation";
import {
  applyReads,
  decidePrice,
  pendingPrices,
  stockTargets,
  type PendingPrice,
  type StockEvent,
  type StockRead,
  type StockSlot,
  type StockTarget,
} from "@/lib/stock-check";
import type { Outfit } from "@/lib/types";

/** The morning stock check's reads and writes. The rules live in lib/stock-check.ts. */

const outfits = async () => (await getDb()).collection<Outfit>("outfits");
const today = () => new Date().toISOString().slice(0, 10);
const PROJECTION = { _id: 0, id: 1, celebrity: 1, event: 1, status: 1, items: 1 } as const;

/** Every link to read, or one look's (a draft the runner just saved). */
export async function getStockTargets(outfitId?: number): Promise<StockTarget[]> {
  const docs = await (await outfits()).find(outfitId === undefined ? {} : { id: outfitId }, { projection: PROJECTION }).toArray();
  return stockTargets(docs);
}

export type StockResult = { outfitId: number; itemId: string; slot: StockSlot; url: string; read: StockRead };

export type StockSummary = {
  read: number;
  looksChanged: number;
  events: StockEvent[];
};

/**
 * Writes a batch of readings. Only `items` moves, and `contentChangedAt` only
 * where a reader would see the difference; the public pages refresh once if
 * anything visible on a published look changed.
 */
export async function saveStockResults(results: StockResult[]): Promise<StockSummary> {
  const collection = await outfits();
  const ids = [...new Set(results.map((result) => result.outfitId))];
  const docs = await collection.find({ id: { $in: ids } }, { projection: PROJECTION }).toArray();
  const day = today();
  const events: StockEvent[] = [];
  let looksChanged = 0;
  let refresh = false;
  for (const outfit of docs) {
    const applied = applyReads(outfit, results.filter((result) => result.outfitId === outfit.id), day);
    events.push(...applied.events);
    if (!applied.changed) continue;
    await collection.updateOne(
      { id: outfit.id },
      { $set: { items: applied.items, ...(applied.visible ? { contentChangedAt: day } : {}) } },
    );
    if (applied.visible) {
      looksChanged++;
      if (outfit.status !== "draft") refresh = true;
    }
  }
  if (refresh) revalidatePublicSite();
  return { read: results.length, looksChanged, events };
}

export async function getPendingPrices(): Promise<PendingPrice[]> {
  const docs = await (await outfits())
    .find(
      {
        $or: [
          { "items.wornLink.priceChange": { $exists: true } },
          { "items.swapLink.priceChange": { $exists: true } },
          { "items.budgetSwaps.link.priceChange": { $exists: true } },
        ],
      },
      { projection: PROJECTION },
    )
    .toArray();
  return pendingPrices(docs);
}

/** Takes the shop's price (and refreshes the site), or keeps ours. False if the change is gone. */
export async function decidePendingPrice(
  outfitId: number,
  itemId: string,
  slot: StockSlot,
  url: string,
  decision: "approve" | "dismiss",
): Promise<boolean> {
  const collection = await outfits();
  const outfit = await collection.findOne({ id: outfitId }, { projection: PROJECTION });
  if (!outfit) return false;
  const items = decidePrice(outfit, itemId, slot, url, decision);
  if (!items) return false;
  const day = today();
  await collection.updateOne(
    { id: outfitId },
    { $set: { items, ...(decision === "approve" ? { pricesCheckedAt: day, contentChangedAt: day } : {}) } },
  );
  if (decision === "approve" && outfit.status !== "draft") revalidatePublicSite();
  return true;
}
