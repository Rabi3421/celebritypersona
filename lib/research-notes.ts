/**
 * Research notes that reached the reader's copy.
 *
 * Looks are drafted by an AI researcher whose brief is to put anything the
 * editor must look at in `checks`. Sometimes it writes one into the article
 * instead: a live page told readers that "the editor should confirm the INR
 * figure" and that shop pages "blocked automated reading". Those sentences are
 * addressed to us, so `seoChecks` refuses to publish a look that has one.
 *
 * Kept narrow on purpose. "We could not confirm the brand" is written for the
 * reader and is exactly what the site promises to say, so it must pass.
 */
const PATTERNS: RegExp[] = [
  /\b(?:the|an|our|your) editors? (?:should|must|needs? to|has to|have to|will need to|can confirm|to confirm|to check)\b/i,
  /\b(?:human|manual|editor(?:'s|ial)?) (?:check|review|verification)\b[^.!?]*\b(?:needed|required|recommended|worth)\b/i,
  /\bneeds? (?:a |an )?(?:human|manual|editor(?:'s|ial)?) (?:check|review|verification|confirmation)\b/i,
  /\bautomated (?:reading|access|fetch(?:ing)?|requests?|tools?)\b/i,
  /\b(?:page|pages|site|listing|link|url)s? (?:could not|couldn't|cannot|can't) be (?:opened|read|fetched|loaded|accessed)\b/i,
  /\b(?:context|products)\.json\b/i,
  /\bas an ai\b|\bAI (?:language )?model\b/i,
  /\b(?:TODO|FIXME|TBC)\b/,
];

/** The sentences that carry a research note, in order, each once. */
export function leakedResearchNotes(texts: readonly (string | undefined)[]): string[] {
  const sentences = texts.flatMap((text) =>
    (text ?? "").replace(/[\u2018\u2019]/g, "'").split(/(?<=[.!?])\s+/),
  );
  return [...new Set(sentences.map((s) => s.trim()).filter((s) => s && PATTERNS.some((pattern) => pattern.test(s))))];
}
