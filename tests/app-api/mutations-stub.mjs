// Stand-in for lib/db/mutations.ts: only what app/go/[pieceId] calls.
export const clicks = [];

export async function recordLinkClick(click) {
  clicks.push(click);
}
