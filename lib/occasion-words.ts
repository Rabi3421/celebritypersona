/**
 * How an occasion reads inside a sentence.
 *
 * Shared by the occasion page and the generated search descriptions. The rules
 * used to live in the page alone, so its heading said "wear to Diwali" while
 * its description in Google said "wear to a diwali".
 */

/** "an airport look", not "a airport look". */
const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/**
 * Most occasions are common nouns and take an article: "wear to a sangeet".
 * Festivals are proper nouns and take neither an article nor a lowercase
 * letter. This is a fact about the language rather than about the data, which
 * is why it is a list here and not a field on the record.
 */
const PROPER_NOUN_OCCASIONS = new Set(["diwali", "navratri", "karwa chauth", "holi", "eid"]);

/** The name mid-sentence: "Diwali", but "sangeet". */
export const occasionInline = (name: string) =>
  PROPER_NOUN_OCCASIONS.has(name.toLowerCase()) ? name : name.toLowerCase();

/** With its article: "Diwali", "a sangeet", "an airport" (look). */
export const occasionPhrase = (name: string) =>
  PROPER_NOUN_OCCASIONS.has(name.toLowerCase()) ? name : `${article(name)} ${name.toLowerCase()}`;

/** A few occasions are named with an adjective, which reads fine before
 *  "look" ("a festive look") but not where the sentence wants the event
 *  itself: "What to actually wear to a festive", "When is your Casual?". */
const OCCASION_NOUNS: Record<string, string> = { festive: "festive occasion", casual: "casual day out" };

export const occasionNoun = (name: string) => OCCASION_NOUNS[name.toLowerCase()] ?? name;

/** What follows "wear to": "Diwali", "a sangeet", "a casual day out", "the airport". */
export function wearToPhrase(name: string) {
  if (name.toLowerCase() === "airport") return "the airport";
  const noun = OCCASION_NOUNS[name.toLowerCase()];
  return noun ? `${article(noun)} ${noun}` : occasionPhrase(name);
}
