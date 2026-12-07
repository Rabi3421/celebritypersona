import { initBotId } from "botid/client/core";
import { startPostHog } from "@/lib/posthog/client";

/**
 * Runs before the app is interactive, so it only schedules work: PostHog is
 * downloaded and started after the window `load` event and an idle moment
 * (see lib/posthog/client.ts). On preview deployments, `next dev`, and any
 * /admin page load it does nothing at all.
 */
try {
  startPostHog();
} catch {
  // Analytics must never stop the app from starting.
}

/**
 * Vercel BotID on the newsletter signup. The form is a server action on the
 * homepage, so its submission is a POST to "/" — that is the route the client
 * attaches BotID's challenge headers to, and `subscribe` (app/actions/
 * audience.ts) checks them. Nothing else is listed: a route that calls
 * checkBotId() without being here would read every visitor as a bot.
 * Its script is served from this site's own origin, so the CSP is unchanged.
 */
try {
  initBotId({ protect: [{ path: "/", method: "POST" }] });
} catch {
  // Bot protection must never stop the app from starting either.
}
