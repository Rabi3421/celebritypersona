// Run with: npm test   (node --test tests/*.test.mjs)
// Pure module only: nothing here touches MongoDB.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_WINDOW_MS, parseWindow, summariseWindow, windowPipeline } from "../lib/report/click-window.ts";

const params = (from, to) => new URLSearchParams({ from, to });

test("click window: accepts two ISO instants up to 48 hours apart, normalised", () => {
  const ok = parseWindow(params("2026-12-07T08:30:00+05:30", "2026-12-07T09:30:00+05:30"));
  assert.deepEqual(ok, { ok: true, value: { from: "2026-12-07T03:00:00.000Z", to: "2026-12-07T04:00:00.000Z" } });
  const from = Date.UTC(2026, 11, 7);
  assert.equal(parseWindow(params(new Date(from).toISOString(), new Date(from + MAX_WINDOW_MS).toISOString())).ok, true);
});

test("click window: refuses missing, reversed, empty and over-long windows", () => {
  assert.equal(parseWindow(new URLSearchParams()).ok, false);
  assert.equal(parseWindow(params("yesterday", "2026-12-07T04:00:00Z")).ok, false);
  assert.match(parseWindow(params("2026-12-07T04:00:00Z", "2026-12-07T03:00:00Z")).error, /after/);
  assert.match(parseWindow(params("2026-12-07T04:00:00Z", "2026-12-07T04:00:00Z")).error, /after/);
  assert.match(parseWindow(params("2026-12-01T00:00:00Z", "2026-12-07T00:00:00Z")).error, /48 hours/);
});

test("click window: production only, half-open range on the indexed `at` field", () => {
  const [match] = windowPipeline({ from: "a", to: "b" });
  assert.deepEqual(match, { $match: { at: { $gte: "a", $lt: "b" }, env: "production" } });
});

test("click window: totals and top outfits; an empty window is a real 0", () => {
  const window = { from: "2026-12-07T03:00:00.000Z", to: "2026-12-07T04:00:00.000Z" };
  assert.deepEqual(summariseWindow({ total: [{ clicks: 5 }], outfits: [{ _id: "look-a", clicks: 3 }, { _id: "look-b", clicks: 2 }, { _id: null, clicks: 9 }] }, window), {
    version: 1,
    ...window,
    production: 5,
    outfits: [{ slug: "look-a", clicks: 3 }, { slug: "look-b", clicks: 2 }],
    channels: { app: 0, mobile: 0, tablet: 0, desktop: 0, unknown: 0 },
  });
  assert.deepEqual(summariseWindow({ total: [], outfits: [] }, window), {
    version: 1,
    ...window,
    production: 0,
    outfits: [],
    channels: { app: 0, mobile: 0, tablet: 0, desktop: 0, unknown: 0 },
  });
});

test("click window: clicks by channel — app first (from=/app/...), else the recorded device", () => {
  const [, facet] = windowPipeline({ from: "a", to: "b" });
  const group = facet.$facet.channels[0].$group._id.$cond;
  assert.deepEqual(group[0], { $regexMatch: { input: { $ifNull: ["$sourcePage", ""] }, regex: "^/app/" } });
  assert.deepEqual(group.slice(1), ["app", { $ifNull: ["$device", "unknown"] }]);
  const summary = summariseWindow(
    { total: [{ clicks: 6 }], outfits: [], channels: [{ _id: "app", clicks: 3 }, { _id: "mobile", clicks: 2 }, { _id: "unknown", clicks: 1 }, { _id: "toaster", clicks: 4 }] },
    { from: "a", to: "b" },
  );
  assert.deepEqual(summary.channels, { app: 3, mobile: 2, tablet: 0, desktop: 0, unknown: 1 });
});
