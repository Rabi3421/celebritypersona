import { pieceLink, type Outfit, type OutfitItem, type PieceLink, type SizeStock } from "@/lib/types";

/**
 * The morning stock check: what it reads, and the rules for what a reading
 * may change.
 *
 * The runner on the editor's computer reads every product page with Chrome
 * (scripts/shop-reader.ts) and posts what each page said; the site applies it
 * here. The rule is the link checker's: only evidence changes anything.
 *
 *   page gone (404/410)        the link is marked removed
 *   page read, says sold out   sold out (by its stock data, or every size gone)
 *   page read, in stock        buyable again, sizes and made-to-order updated
 *   page not readable          nothing changes — a shop that blocks us is not
 *                              a shop that ran out
 *
 * Prices are never changed by a reading. A different price is held on the
 * link as `priceChange` for an editor to approve or dismiss.
 *
 * No server imports, so the runner and the tests load it too.
 */

export type StockSlot = "original" | "swap" | "budget";

/** One product page to read. */
export type StockTarget = {
  outfitId: number;
  itemId: string;
  slot: StockSlot;
  url: string;
  retailer: string;
  piece: string;
  celebrity: string;
  /** Our price for this link, when we have one. */
  price?: number;
  /** Whether the look is published; drafts are read too, so they arrive with sizes. */
  live: boolean;
};

/** What reading one page found. */
export type StockRead = {
  /** The page answered and had product data on it. */
  readable: boolean;
  /** The shop says the page is gone (404 or 410). */
  gone?: boolean;
  inStock?: boolean;
  sizes?: SizeStock[];
  /** Made to order (with lead time), or null when the page was read and did not say so. */
  madeToOrder?: { leadTime?: string } | null;
  price?: number;
  currency?: string;
  /** Who read it: the code, or Claude for a page the code could not read. */
  by: "code" | "claude";
  problem?: string;
};

export type StockEventKind = "sold_out" | "back_in_stock" | "gone" | "price_change" | "sizes_changed" | "unreadable";

export type StockEvent = {
  kind: StockEventKind;
  outfitId: number;
  itemId: string;
  slot: StockSlot;
  url: string;
  piece: string;
  detail?: string;
};

const BUYABLE_STATUSES = new Set(["ok", "unverified"]);

/** Every link worth reading, on every look (published first). */
export function stockTargets(outfits: Pick<Outfit, "id" | "celebrity" | "status" | "items">[]): StockTarget[] {
  const targets: StockTarget[] = [];
  const ordered = [...outfits].sort((a, b) => Number(a.status === "draft") - Number(b.status === "draft") || b.id - a.id);
  for (const outfit of ordered) {
    const live = outfit.status !== "draft";
    for (const item of outfit.items ?? []) {
      if (!item.id) continue;
      const base = { outfitId: outfit.id, itemId: item.id, piece: item.name, celebrity: outfit.celebrity, live };
      const original = pieceLink(item, "original");
      if (original?.url) targets.push({ ...base, slot: "original", url: original.url, retailer: original.retailer, price: item.worn });
      const swap = pieceLink(item, "swap");
      if (swap?.url) targets.push({ ...base, slot: "swap", url: swap.url, retailer: swap.retailer, price: item.swap });
      for (const budget of item.budgetSwaps ?? []) {
        if (budget.link?.url) targets.push({ ...base, slot: "budget", url: budget.link.url, retailer: budget.link.retailer, price: budget.price });
      }
    }
  }
  return targets;
}

const sameSizes = (a: SizeStock[] | undefined, b: SizeStock[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * Applies one reading to one link. Returns the new link, what happened, and
 * whether a reader would see the difference (status, sizes, made to order).
 */
export function applyRead(
  link: PieceLink,
  ourPrice: number | undefined,
  read: StockRead,
  today: string,
): { link: PieceLink; events: StockEventKind[]; visible: boolean } {
  if (read.gone) {
    const events: StockEventKind[] = link.status === "dead" ? [] : ["gone"];
    return { link: { ...link, status: "dead", checkedAt: today }, events, visible: link.status !== "dead" };
  }
  if (!read.readable) return { link, events: ["unreadable"], visible: false };

  const events: StockEventKind[] = [];
  const next: PieceLink = { ...link, checkedAt: today };

  // Stock: the page's own stock data, or every listed size gone.
  const sizes = read.sizes?.length ? read.sizes : undefined;
  const everySizeGone = Boolean(sizes) && sizes!.every((size) => !size.available);
  const soldOut = read.inStock === false || (read.inStock === undefined && everySizeGone);
  // "pending" is an editor's hold on a link; a reading does not lift it.
  if (link.status !== "pending") {
    next.status = soldOut ? "sold_out" : "ok";
    if (soldOut && link.status !== "sold_out") events.push("sold_out");
    if (!soldOut && (link.status === "sold_out" || link.status === "dead")) events.push("back_in_stock");
  }

  if (sizes) {
    if (!sameSizes(link.sizes, sizes)) events.push("sizes_changed");
    next.sizes = sizes;
  }
  if (read.madeToOrder === null) delete next.madeToOrder;
  else if (read.madeToOrder) next.madeToOrder = read.madeToOrder.leadTime ? { leadTime: read.madeToOrder.leadTime } : {};

  // Price: held for an editor, never written.
  const inRupees = !read.currency || read.currency === "INR";
  if (read.price && inRupees && ourPrice !== undefined) {
    if (read.price === ourPrice) {
      delete next.priceChange;
      delete next.priceDismissed;
    } else if (read.price !== link.priceDismissed) {
      const already = link.priceChange?.price === read.price;
      next.priceChange = { price: read.price, seenAt: already ? link.priceChange!.seenAt : today };
      if (!already) events.push("price_change");
    }
  }

  const visible =
    next.status !== link.status || !sameSizes(link.sizes, next.sizes) || JSON.stringify(link.madeToOrder) !== JSON.stringify(next.madeToOrder);
  return { link: next, events, visible };
}

/** The link in `item` for `slot` and `url`, with a setter that writes a new one back. */
function slotOf(item: OutfitItem, slot: StockSlot, url: string): { link: PieceLink; price?: number; set: (link: PieceLink) => OutfitItem } | null {
  if (slot === "budget") {
    const index = (item.budgetSwaps ?? []).findIndex((swap) => swap.link?.url === url);
    if (index < 0) return null;
    const swap = item.budgetSwaps![index];
    return {
      link: swap.link,
      price: swap.price,
      set: (link) => ({ ...item, budgetSwaps: item.budgetSwaps!.map((s, i) => (i === index ? { ...s, link } : s)) }),
    };
  }
  // A document written before link records existed only has the URL; the
  // first reading writes the record (pieceLink derives it the same way).
  const link = pieceLink(item, slot);
  if (!link || link.url !== url) return null;
  return {
    link,
    price: slot === "original" ? item.worn : item.swap,
    set: (next) => (slot === "original" ? { ...item, wornLink: next } : { ...item, swapLink: next }),
  };
}

/** Applies a morning's readings to one look. */
export function applyReads(
  outfit: Pick<Outfit, "id" | "items">,
  reads: { itemId: string; slot: StockSlot; url: string; read: StockRead }[],
  today: string,
): { items: OutfitItem[]; events: StockEvent[]; visible: boolean; changed: boolean } {
  let visible = false;
  let changed = false;
  const events: StockEvent[] = [];
  const items = outfit.items.map((original) => {
    let item = original;
    for (const entry of reads.filter((r) => r.itemId === original.id)) {
      const found = slotOf(item, entry.slot, entry.url);
      if (!found) continue;
      const result = applyRead(found.link, found.price, entry.read, today);
      for (const kind of result.events) {
        const detail = kind === "price_change" ? `₹${found.price} → ₹${result.link.priceChange?.price}` : entry.read.problem;
        events.push({ kind, outfitId: outfit.id, itemId: original.id!, slot: entry.slot, url: entry.url, piece: original.name, ...(detail ? { detail } : {}) });
      }
      if (result.link !== found.link) {
        item = found.set(result.link);
        changed = true;
      }
      visible ||= result.visible;
    }
    return item;
  });
  return { items, events, visible, changed };
}

/** The facts a reading put on a link, which a form save must not wipe. */
const FACTS = ["checkedAt", "sizes", "madeToOrder", "priceChange", "priceDismissed"] as const;

function carryFacts(next: PieceLink | undefined, before: PieceLink | undefined, priceMoved: boolean): PieceLink | undefined {
  if (!next || !before || next.url !== before.url) return next;
  const kept: PieceLink = { ...next };
  for (const key of FACTS) {
    if (before[key] !== undefined && kept[key] === undefined) (kept as Record<string, unknown>)[key] = before[key];
  }
  // An editor who typed a new price has dealt with the change.
  if (priceMoved) {
    delete kept.priceChange;
    delete kept.priceDismissed;
  }
  return kept;
}

/**
 * The admin form posts links without what the stock check learned (sizes,
 * made to order, the checked date, a pending price). A link whose URL did not
 * change keeps them.
 */
export function keepStockFacts(items: OutfitItem[], before: OutfitItem[]): OutfitItem[] {
  return items.map((item) => {
    const old = before.find((candidate) => candidate.id && candidate.id === item.id);
    if (!old) return item;
    const wornLink = carryFacts(item.wornLink, old.wornLink, item.worn !== old.worn);
    const swapLink = carryFacts(item.swapLink, old.swapLink, item.swap !== old.swap);
    const budgetSwaps = item.budgetSwaps?.map((swap) => {
      const match = old.budgetSwaps?.find((candidate) => candidate.link?.url === swap.link.url);
      return match ? { ...swap, link: carryFacts(swap.link, match.link, swap.price !== match.price)! } : swap;
    });
    return {
      ...item,
      ...(wornLink ? { wornLink } : {}),
      ...(swapLink ? { swapLink } : {}),
      ...(budgetSwaps ? { budgetSwaps } : {}),
    };
  });
}

/** A price the stock check found that differs from ours. */
export type PendingPrice = {
  outfitId: number;
  celebrity: string;
  event: string;
  live: boolean;
  itemId: string;
  piece: string;
  slot: StockSlot;
  retailer: string;
  url: string;
  ours: number;
  theirs: number;
  seenAt: string;
};

export function pendingPrices(outfits: Pick<Outfit, "id" | "celebrity" | "event" | "status" | "items">[]): PendingPrice[] {
  const out: PendingPrice[] = [];
  for (const outfit of outfits) {
    for (const item of outfit.items ?? []) {
      if (!item.id) continue;
      const slots: { slot: StockSlot; link?: PieceLink; ours?: number }[] = [
        { slot: "original", link: item.wornLink, ours: item.worn },
        { slot: "swap", link: item.swapLink, ours: item.swap },
        ...(item.budgetSwaps ?? []).map((swap) => ({ slot: "budget" as const, link: swap.link, ours: swap.price })),
      ];
      for (const { slot, link, ours } of slots) {
        if (!link?.priceChange || ours === undefined) continue;
        out.push({
          outfitId: outfit.id,
          celebrity: outfit.celebrity,
          event: outfit.event,
          live: outfit.status !== "draft",
          itemId: item.id,
          piece: item.name,
          slot,
          retailer: link.retailer,
          url: link.url,
          ours,
          theirs: link.priceChange.price,
          seenAt: link.priceChange.seenAt,
        });
      }
    }
  }
  return out.sort((a, b) => b.seenAt.localeCompare(a.seenAt) || a.outfitId - b.outfitId);
}

/**
 * An editor's answer to a pending price: take the shop's price, or keep ours
 * (and do not raise that price again). Returns the new items, or null if the
 * change is no longer there.
 */
export function decidePrice(
  outfit: Pick<Outfit, "items">,
  itemId: string,
  slot: StockSlot,
  url: string,
  decision: "approve" | "dismiss",
): OutfitItem[] | null {
  let done = false;
  const items = outfit.items.map((item) => {
    if (item.id !== itemId) return item;
    const found = slotOf(item, slot, url);
    if (!found?.link.priceChange) return item;
    const theirs = found.link.priceChange.price;
    const link: PieceLink = { ...found.link };
    delete link.priceChange;
    if (decision === "dismiss") link.priceDismissed = theirs;
    else delete link.priceDismissed;
    let next = found.set(link);
    if (decision === "approve") {
      if (slot === "original") next = { ...next, worn: theirs };
      else if (slot === "swap") next = { ...next, swap: theirs };
      else next = { ...next, budgetSwaps: next.budgetSwaps!.map((swap) => (swap.link.url === url ? { ...swap, price: theirs } : swap)) };
    }
    done = true;
    return next;
  });
  return done ? items : null;
}

/** "In stock", "Sold out", "Made to order · 4–6 weeks", for the reader. */
export function stockLine(link: PieceLink | undefined): { text: string; tone: "ok" | "out" | "info" } | null {
  if (!link?.checkedAt) return null;
  if (link.status === "sold_out") return { text: "Sold out at the shop", tone: "out" };
  if (link.status === "dead") return null;
  if (!BUYABLE_STATUSES.has(link.status)) return null;
  if (link.madeToOrder) return { text: `Made to order${link.madeToOrder.leadTime ? ` · ${link.madeToOrder.leadTime}` : ""}`, tone: "info" };
  return { text: "In stock", tone: "ok" };
}
