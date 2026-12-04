import test from "node:test";
import assert from "node:assert/strict";
import { applyRead, applyReads, decidePrice, keepStockFacts, pendingPrices, stockLine, stockTargets } from "@/lib/stock-check";

const TODAY = "2026-12-05";
const link = (extra = {}) => ({ retailer: "shop.test", url: "https://shop.test/p", network: "none", status: "unverified", ...extra });
const read = (extra = {}) => ({ readable: true, by: "code", ...extra });

test("a page that cannot be read changes nothing", () => {
  const before = link({ status: "ok", checkedAt: "2026-12-01", sizes: [{ label: "M", available: true }] });
  const result = applyRead(before, 1000, { readable: false, by: "code", problem: "blocked" }, TODAY);
  assert.equal(result.link, before);
  assert.deepEqual(result.events, ["unreadable"]);
  assert.equal(result.visible, false);
});

test("a gone page is marked removed", () => {
  const result = applyRead(link({ status: "ok" }), 1000, { readable: false, gone: true, by: "code" }, TODAY);
  assert.equal(result.link.status, "dead");
  assert.deepEqual(result.events, ["gone"]);
  assert.equal(result.visible, true);
});

test("sold out by the page's stock data, or when every size is gone", () => {
  assert.equal(applyRead(link({ status: "ok" }), 1000, read({ inStock: false }), TODAY).link.status, "sold_out");
  const allGone = applyRead(link({ status: "ok" }), 1000, read({ sizes: [{ label: "S", available: false }, { label: "M", available: false }] }), TODAY);
  assert.equal(allGone.link.status, "sold_out");
  assert.ok(allGone.events.includes("sold_out"));
  // Some sizes left is still in stock.
  const some = applyRead(link({ status: "ok" }), 1000, read({ sizes: [{ label: "S", available: false }, { label: "M", available: true }] }), TODAY);
  assert.equal(some.link.status, "ok");
});

test("back in stock is reported, and an editor's pending hold is kept", () => {
  const back = applyRead(link({ status: "sold_out" }), 1000, read({ inStock: true }), TODAY);
  assert.equal(back.link.status, "ok");
  assert.deepEqual(back.events, ["back_in_stock"]);
  assert.equal(applyRead(link({ status: "pending" }), 1000, read({ inStock: true }), TODAY).link.status, "pending");
});

test("a different price is held for the editor, never written", () => {
  const first = applyRead(link(), 1000, read({ price: 1200, currency: "INR" }), TODAY);
  assert.deepEqual(first.link.priceChange, { price: 1200, seenAt: TODAY });
  assert.deepEqual(first.events, ["price_change"]);
  // Seen again the next day: same change, not raised again.
  const again = applyRead(first.link, 1000, read({ price: 1200 }), "2026-12-06");
  assert.deepEqual(again.link.priceChange, { price: 1200, seenAt: TODAY });
  assert.deepEqual(again.events, []);
  // A price the editor dismissed is not raised again.
  assert.equal(applyRead(link({ priceDismissed: 1200 }), 1000, read({ price: 1200 }), TODAY).link.priceChange, undefined);
  // Back to our price clears it.
  assert.equal(applyRead(first.link, 1000, read({ price: 1000 }), TODAY).link.priceChange, undefined);
  // Another currency is not compared.
  assert.equal(applyRead(link(), 1000, read({ price: 15, currency: "USD" }), TODAY).link.priceChange, undefined);
});

test("sizes and made to order are recorded; a re-read with nothing new is not a visible change", () => {
  const sizes = [{ label: "S", available: true }, { label: "M", available: false }];
  const first = applyRead(link({ status: "ok" }), 1000, read({ inStock: true, sizes, madeToOrder: { leadTime: "4–6 weeks" } }), TODAY);
  assert.deepEqual(first.link.sizes, sizes);
  assert.deepEqual(first.link.madeToOrder, { leadTime: "4–6 weeks" });
  assert.equal(first.visible, true);
  const again = applyRead(first.link, 1000, read({ inStock: true, sizes, madeToOrder: { leadTime: "4–6 weeks" } }), "2026-12-06");
  assert.equal(again.visible, false);
  assert.equal(again.link.checkedAt, "2026-12-06");
  // Read and not made to order any more.
  assert.equal(applyRead(first.link, 1000, read({ inStock: true, madeToOrder: null }), TODAY).link.madeToOrder, undefined);
});

const outfit = {
  id: 7,
  celebrity: "A",
  event: "E",
  status: "published",
  items: [
    {
      id: "p1",
      name: "Saree",
      worn: 45900,
      swap: 5499,
      wornUrl: "https://label.test/saree",
      swapLink: link({ url: "https://swap.test/saree", status: "ok" }),
      budgetSwaps: [{ brand: "B", price: 999, link: link({ url: "https://budget.test/s" }) }],
    },
  ],
};

test("targets cover the original, the swap and budget swaps; an old URL-only original is read too", () => {
  const targets = stockTargets([outfit]);
  assert.deepEqual(targets.map((t) => [t.slot, t.url, t.price]), [
    ["original", "https://label.test/saree", 45900],
    ["swap", "https://swap.test/saree", 5499],
    ["budget", "https://budget.test/s", 999],
  ]);
});

test("applying reads writes the link record, even for a URL-only original", () => {
  const result = applyReads(
    outfit,
    [
      { itemId: "p1", slot: "original", url: "https://label.test/saree", read: read({ inStock: false }) },
      { itemId: "p1", slot: "budget", url: "https://budget.test/s", read: read({ price: 1099 }) },
    ],
    TODAY,
  );
  assert.equal(result.items[0].wornLink.status, "sold_out");
  assert.equal(result.items[0].wornLink.url, "https://label.test/saree");
  assert.deepEqual(result.items[0].budgetSwaps[0].link.priceChange, { price: 1099, seenAt: TODAY });
  assert.equal(result.visible, true);
  assert.deepEqual(result.events.map((e) => e.kind).sort(), ["price_change", "sold_out"]);
});

test("approve takes the shop's price; dismiss keeps ours and remembers", () => {
  const withChange = applyReads(outfit, [{ itemId: "p1", slot: "swap", url: "https://swap.test/saree", read: read({ price: 4999 }) }], TODAY);
  const look = { ...outfit, items: withChange.items };
  assert.equal(pendingPrices([look]).length, 1);
  const approved = decidePrice(look, "p1", "swap", "https://swap.test/saree", "approve");
  assert.equal(approved[0].swap, 4999);
  assert.equal(approved[0].swapLink.priceChange, undefined);
  const dismissed = decidePrice(look, "p1", "swap", "https://swap.test/saree", "dismiss");
  assert.equal(dismissed[0].swap, 5499);
  assert.equal(dismissed[0].swapLink.priceDismissed, 4999);
  assert.equal(pendingPrices([{ ...look, items: dismissed }]).length, 0);
  assert.equal(decidePrice({ items: dismissed }, "p1", "swap", "https://swap.test/saree", "approve"), null);
});

test("an admin save keeps what the stock check learned, unless the URL or price changed", () => {
  const before = [{ id: "p1", name: "Saree", worn: 100, wornLink: link({ checkedAt: TODAY, sizes: [{ label: "M", available: true }], priceChange: { price: 120, seenAt: TODAY } }) }];
  const posted = [{ id: "p1", name: "Saree", worn: 100, wornLink: link() }];
  const kept = keepStockFacts(posted, before);
  assert.equal(kept[0].wornLink.checkedAt, TODAY);
  assert.deepEqual(kept[0].wornLink.sizes, [{ label: "M", available: true }]);
  assert.deepEqual(kept[0].wornLink.priceChange, { price: 120, seenAt: TODAY });
  // The editor typed a new price: the pending change is settled.
  assert.equal(keepStockFacts([{ ...posted[0], worn: 120 }], before)[0].wornLink.priceChange, undefined);
  // A new URL starts fresh.
  assert.equal(keepStockFacts([{ ...posted[0], wornLink: link({ url: "https://other.test/x" }) }], before)[0].wornLink.sizes, undefined);
});

test("the reader's stock line", () => {
  assert.equal(stockLine(link()), null);
  assert.deepEqual(stockLine(link({ status: "ok", checkedAt: TODAY })), { text: "In stock", tone: "ok" });
  assert.deepEqual(stockLine(link({ status: "sold_out", checkedAt: TODAY })), { text: "Sold out at the shop", tone: "out" });
  assert.deepEqual(stockLine(link({ status: "ok", checkedAt: TODAY, madeToOrder: { leadTime: "4–6 weeks" } })), { text: "Made to order · 4–6 weeks", tone: "info" });
  assert.equal(stockLine(link({ status: "dead", checkedAt: TODAY })), null);
});
