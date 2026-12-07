/**
 * Production shop clicks in an arbitrary time window, for the hourly report
 * (monitor/src/hourly.js): GET /api/internal/report/clicks-window.
 *
 * The daily summary (click-summary.ts) works in whole IST days; the hourly
 * report needs "the last hour" and "today so far", so this takes two
 * instants instead. Same rules: production-tagged clicks only, counts only,
 * nothing that identifies a click. `at` is stored as an ISO string, so the
 * range compares as text and uses the `at` index.
 *
 * Pure: no database, so it runs under the tests.
 */

/** Long enough for "today so far" with room to spare; short enough to stay a small query. */
export const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;
export const TOP_OUTFITS = 3;

export type ClickWindow = { from: string; to: string };

/** Both bounds as ISO instants, `from` before `to`, at most 48 hours apart. */
export function parseWindow(params: URLSearchParams): { ok: true; value: ClickWindow } | { ok: false; error: string } {
  const fromMs = Date.parse(params.get("from") ?? "");
  const toMs = Date.parse(params.get("to") ?? "");
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { ok: false, error: "from and to must be ISO timestamps" };
  if (toMs <= fromMs) return { ok: false, error: "to must be after from" };
  if (toMs - fromMs > MAX_WINDOW_MS) return { ok: false, error: "window is longer than 48 hours" };
  return { ok: true, value: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() } };
}

/** One aggregation: the production total, and the most-clicked outfits. */
export function windowPipeline({ from, to }: ClickWindow) {
  return [
    { $match: { at: { $gte: from, $lt: to }, env: "production" } },
    {
      $facet: {
        total: [{ $count: "clicks" }],
        outfits: [
          { $group: { _id: "$outfitSlug", clicks: { $sum: 1 } } },
          { $sort: { clicks: -1, _id: 1 } },
          { $limit: TOP_OUTFITS },
        ],
        // Where the click came from: the app (its links carry from=/app/...),
        // else the device category the click route recorded.
        channels: [
          {
            $group: {
              _id: {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ["$sourcePage", ""] }, regex: "^/app/" } },
                  "app",
                  { $ifNull: ["$device", "unknown"] },
                ],
              },
              clicks: { $sum: 1 },
            },
          },
        ],
      },
    },
  ];
}

type Facets = {
  total?: { clicks?: unknown }[];
  outfits?: { _id?: unknown; clicks?: unknown }[];
  channels?: { _id?: unknown; clicks?: unknown }[];
};

export const CHANNELS = ["app", "mobile", "tablet", "desktop", "unknown"] as const;
export type Channel = (typeof CHANNELS)[number];

const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);

/** The response body: v1, the window as asked, the total, the top outfits and clicks by channel. */
export function summariseWindow(facets: Facets | undefined, window: ClickWindow) {
  return {
    version: 1 as const,
    ...window,
    production: count(facets?.total?.[0]?.clicks),
    outfits: (facets?.outfits ?? [])
      .filter((row) => typeof row._id === "string" && row._id)
      .map((row) => ({ slug: row._id as string, clicks: count(row.clicks) })),
    // app · mobile / tablet / desktop browser · unknown (clicks from before devices were recorded).
    channels: Object.fromEntries(
      CHANNELS.map((channel) => [channel, (facets?.channels ?? []).filter((row) => row._id === channel).reduce((sum, row) => sum + count(row.clicks), 0)]),
    ) as Record<Channel, number>,
  };
}
