import { readUpdatePolicy } from "@/lib/app-update-policy";

/**
 * GET /api/app/v1/update-policy: the mobile app's update policy per platform.
 * Public, no account, no database: it is read from environment variables
 * (the variables and how to change them: lib/app-update-policy.ts).
 *
 * Read on every request so a new deployment's values apply at once. The CDN
 * may hold an answer for 60 seconds and the app none, so reverting a mistaken
 * required update reaches phones within about a minute of the redeploy.
 */
export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "public, max-age=0, s-maxage=60",
  "X-Robots-Tag": "noindex",
} as const;

/** Logs a configuration problem once per server instance, not on every request. */
let lastLogged = "";

export function GET() {
  const { response, problems } = readUpdatePolicy();
  const report = problems.join("; ");
  if (report && report !== lastLogged) {
    lastLogged = report;
    console.error(`[update-policy] switched off by invalid configuration: ${report}`);
  }
  return Response.json(response, { headers: HEADERS });
}
