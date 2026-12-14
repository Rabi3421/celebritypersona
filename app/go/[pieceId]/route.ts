import { NextResponse } from "next/server";
import { clickEnvironment } from "@/lib/click-environment";
import { getOutfitByPieceId } from "@/lib/db/content";
import { recordLinkClick } from "@/lib/db/mutations";
import { isStaffRequest } from "@/lib/staff";
import { outfitSlug } from "@/lib/slugs";
import { budgetSwapsOf, budgetTier, isBuyable, isMonetised, linkTarget, pieceLink, type PieceSide } from "@/lib/types";
import { clickDevice } from "@/lib/click-device";
import { isPersonClick } from "@/lib/click-filter";

/**
 * Every outbound click on a retailer link.
 *
 * Going through here rather than linking straight out buys three things: the
 * affiliate form of a URL can be swapped in without editing the page, a click
 * can be counted, and a link that has gone dead stops being offered in one
 * place rather than in every component that renders one.
 *
 * The destination is read from the stored piece and from nothing else. There
 * is deliberately no `url` parameter and no encoded target: a redirector that
 * takes its destination from the query string is an open redirect, and an open
 * redirect on a domain readers are learning to trust is worth more to somebody
 * phishing them than it is to us. The only inputs are which piece and which
 * side, and both are looked up.
 */

/** Read to skip logging, never stored. Counting crawlers as readers would
 *  make the revenue screen describe traffic that cannot buy anything. */
const BOT = /bot|crawl|spider|slurp|bingpreview|headless|python-requests|curl|wget|facebookexternalhit|embedly|preview/i;

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ pieceId: string }> };

/** A path on this site, or null. Never an absolute URL, so the value cannot
 *  be steered into naming somebody else's site as the source. */
function samePath(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value.split(/[?#]/)[0];
  return null;
}

export async function GET(request: Request, { params }: Params) {
  const { pieceId } = await params;
  const url = new URL(request.url);
  const home = new URL("/", url).toString();

  const side: PieceSide = url.searchParams.get("side") === "original" ? "original" : "swap";

  // One indexed lookup for the look that holds this piece; this route used to
  // read every look in full on every click.
  const outfit = await getOutfitByPieceId(pieceId);
  const piece = outfit?.items.find((item) => item.id === pieceId);

  if (!outfit || !piece) {
    // A piece that has been deleted or renumbered. Nothing to send anybody to.
    return NextResponse.redirect(home, 302);
  }

  const slug = outfitSlug(outfit);
  const look = new URL(`/outfits/${slug}`, url).toString();
  // ?budget=<n>: the nth swap at another budget, in the order the page lists them.
  const budgetIndex = url.searchParams.has("budget") ? Number(url.searchParams.get("budget")) : null;
  const budgetSwap = budgetIndex !== null && Number.isInteger(budgetIndex) ? budgetSwapsOf(piece)[budgetIndex] : undefined;
  if (budgetIndex !== null && !budgetSwap) return NextResponse.redirect(look, 302);
  const link = budgetSwap ? budgetSwap.link : pieceLink(piece, side);

  // Not buyable covers pending, sold out and dead. Pending and dead get no
  // link on the page, so this is a stale tab or a guessed URL: send the
  // reader to the look, where the current state is shown honestly. A sold-out
  // original keeps a quiet "View at the shop" link (shops restock), so that
  // one is followed.
  const followable = Boolean(link) && (isBuyable(link) || link!.status === "sold_out");
  if (!link || !followable) return NextResponse.redirect(look, 302);

  const target = linkTarget(link);

  /**
   * The stored value still has to be a web URL. An editor can paste anything
   * into the affiliate box, and `javascript:` or `data:` in a Location header
   * is not something to find out about later.
   */
  let destination: URL;
  try {
    destination = new URL(target);
    if (destination.protocol !== "https:" && destination.protocol !== "http:") {
      return NextResponse.redirect(look, 302);
    }
  } catch {
    return NextResponse.redirect(look, 302);
  }

  const agent = request.headers.get("user-agent") ?? "";
  // A team browser (lib/staff.ts) still goes to the shop, but is not counted;
  // nor is a request no person made from a page or the app (lib/click-filter.ts).
  const counted =
    !BOT.test(agent) &&
    !isStaffRequest(request.headers.get("cookie")) &&
    isPersonClick(request.headers, url.searchParams.get("from"), url.host);
  if (counted) {
    const device = clickDevice(agent);
    await recordLinkClick({
      at: new Date().toISOString(),
      outfitId: outfit.id,
      outfitSlug: slug,
      pieceId,
      piece: piece.name,
      side: budgetSwap ? "swap" : side,
      ...(budgetSwap ? { budget: budgetTier(budgetSwap.price) ?? undefined } : {}),
      retailer: link.retailer,
      network: link.network,
      sourcePage:
        samePath(url.searchParams.get("from")) ??
        samePath(samePath(request.headers.get("referer")) ?? refererPath(request)) ??
        `/outfits/${slug}`,
      affiliate: isMonetised(link),
      // Previews and local builds share this database; the daily report counts production only.
      env: clickEnvironment(),
      // Phone, tablet or computer: a category from the user agent, which is not stored.
      ...(device ? { device } : {}),
    });
  }

  const response = NextResponse.redirect(destination.toString(), 302);
  // Nothing about an outbound click should be cached: the affiliate URL can
  // change under it, and a cached 302 would keep sending people to the old one.
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}

/** The path part of a same-origin Referer, when the browser sent a full URL. */
function refererPath(request: Request): string | null {
  const referer = request.headers.get("referer");
  if (!referer) return null;
  try {
    const url = new URL(referer);
    const self = new URL(request.url);
    return url.origin === self.origin ? url.pathname : null;
  } catch {
    return null;
  }
}
