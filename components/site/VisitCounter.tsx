"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { isExcludedPath } from "@/lib/posthog/privacy";
import { isStaffBrowser } from "@/lib/staff";

/**
 * Vercel Web Analytics: the site's one count of every visitor.
 *
 * GA and PostHog load only after a reader accepts the consent banner, so they
 * see a small share of real traffic: on 6 Dec 2026 they counted 0 visitors
 * while the click log recorded 19 shop clicks. Vercel Web Analytics sets no
 * cookies and stores nothing in the browser — a visitor is a daily hash that
 * Vercel discards — so it runs without the banner and counts everyone. The
 * daily Slack report reads it as "All visitors" (monitor/src/vercel-visits.js).
 *
 * Its script and beacons are served from this site's own origin
 * (/_vercel/insights/*), so the CSP needs no new host.
 *
 * Not counted: the admin panel, team browsers (lib/staff.ts — the same rule
 * as the click log and PostHog), and query strings, which can carry an email
 * or a token and are never needed to count a visit.
 */
function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  if (isStaffBrowser()) return null;
  try {
    const url = new URL(event.url);
    if (isExcludedPath(url.pathname)) return null;
    url.search = "";
    url.hash = "";
    return { ...event, url: url.toString() };
  } catch {
    return null;
  }
}

export function VisitCounter() {
  return <Analytics beforeSend={beforeSend} />;
}
