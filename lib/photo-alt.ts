import { leadPiece, type Outfit } from "@/lib/types";

/** Screen readers and image search both do best with alt text under this. */
export const ALT_LIMIT = 125;

/**
 * The alt text a photo gets when nobody has written one:
 *
 *     {Celebrity} wearing the {lead piece} by {label}
 *
 * Built only from fields somebody typed. Never a colour, a fabric or a mood the
 * fields do not state — nothing here has seen the picture, and a description
 * invented for a reader who cannot see it is the same failure as a price
 * invented from nothing.
 *
 * Every photo of a look gets the same line. A later photo would earn a word of
 * its own only if the record said something about it (a pose, a detail shot),
 * and it does not; "photo 3 of 5" tells a reader nothing the gallery does not.
 *
 * The label falls back to the swap's when the original was never identified,
 * because that is still a real label on a real piece. "the", because piece
 * names are product names and are as often plural ("… Platform Heels") as not.
 */
export function suggestPhotoAlt(
  outfit: Pick<Outfit, "celebrity" | "event" | "items" | "leadPieceId">,
  /** The photo's place on the look, from 0. Every photo used to get the same
   *  line, so a six-photo look repeated one alt six times (258 of 323 on
   *  14 Dec 2026). Each position now gets its own, saying nothing about the
   *  frame that the suggestion cannot know: no "close-up", no "back view". */
  index = 0,
): string {
  const lead = leadPiece(outfit);
  const label = lead ? (lead.wornBrand ?? lead.swapBrand) : undefined;
  const piece = lead?.name.trim();
  const who = outfit.celebrity;
  const event = outfit.event?.trim();
  const by = label ? ` by ${label}` : "";

  const candidates =
    index === 0
      ? [
          piece && label && `${who} wearing the ${piece} by ${label}`,
          piece && `${who} wearing the ${piece}`,
        ]
      : index === 1
        ? [
            piece && event && `${who} in the ${piece}${by}, ${event}`,
            piece && event && `${who} in the ${piece}, ${event}`,
            piece && `${who} in the ${piece}${by}, another photo`,
          ]
        : [
            piece && `Another view of ${who} in the ${piece}${by} (photo ${index + 1})`,
            piece && `Another view of ${who} in the ${piece} (photo ${index + 1})`,
          ];

  const lines = [
    ...candidates,
    // A look with no pieces yet still says who and where.
    `${who} at ${event}${index ? ` (photo ${index + 1})` : ""}`,
  ].filter((value): value is string => Boolean(value));

  const fits = lines.find((line) => line.length <= ALT_LIMIT);
  return fits ?? lines[lines.length - 1].slice(0, ALT_LIMIT);
}
