import type { ClickDevice } from "@/lib/types";

/**
 * Phone, tablet or computer, from a user agent, for the click log. Only the
 * category is kept; the user agent itself is never stored.
 *
 * iPads that ask for the desktop site send a Mac user agent and count as a
 * computer; that is accepted rather than guessed at.
 */
export function clickDevice(userAgent: string): ClickDevice | undefined {
  const ua = userAgent.trim();
  if (!ua) return undefined;
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return "tablet";
  if (/mobi|iphone|ipod|android|windows phone|opera mini/i.test(ua)) return "mobile";
  return "desktop";
}
