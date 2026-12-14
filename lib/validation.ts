import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  outfitOccasions,
  LINK_NETWORKS,
  LINK_STATUSES,
  retailerFromUrl,
  budgetTier,
  type BudgetSwap,
  type LinkNetwork,
  type LinkStatus,
  type PieceLink,
  type PieceSide,
  PRICE_REPORT_ISSUES,
  PRICE_REPORT_STATUSES,
  REQUEST_STATUSES,
  SUBSCRIBER_STATUSES,
} from "@/lib/types";
import { isPieceCategory, isPieceColour, PIECE_COLOUR_NAMES } from "@/lib/taxonomy";

/** Shapes the admin forms are allowed to submit. Numbers arrive as strings. */

const required = (label: string) => z.string().trim().min(1, `${label} is required`);

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Numbers arrive as strings. An empty box must be an error, not a silent zero:
 * coercing "" to 0 was creating outfits priced at ₹0.
 */
const wholeNumber = (label: string) =>
  required(label)
    .transform((value) => Number(value))
    .pipe(
      z
        .number(`${label} must be a number`)
        .int(`${label} must be a whole number`)
        .min(0, `${label} cannot be negative`),
    );

/**
 * Folds one side's flat form fields into the stored `PieceLink`.
 *
 * No URL means no link record at all, rather than a record with an empty
 * string in it: "we have not found this yet" and "we found nothing" are the
 * same state here, and the page reads the absence.
 *
 * A link an editor has just typed or edited is `unverified` unless they said
 * otherwise. Only `npm run check:links` promotes anything to `ok`, so the
 * status always means something was actually checked.
 */
function buildLink(side: PieceSide, item: Record<string, unknown>) {
  const key = side === "original" ? "worn" : "swap";
  // Only the flat string fields are read here; a piece also carries arrays.
  const field = (name: string) => {
    const value = item[`${key}${name}`];
    return typeof value === "string" && value ? value : undefined;
  };
  const url = field("Url");
  if (!url) return {};

  const network = (LINK_NETWORKS as readonly string[]).includes(field("Network") ?? "")
    ? (field("Network") as LinkNetwork)
    : "none";
  const status = (LINK_STATUSES as readonly string[]).includes(field("Status") ?? "")
    ? (field("Status") as LinkStatus)
    : "unverified";
  const affiliateUrl = field("AffiliateUrl");

  const link: PieceLink = {
    retailer: field("Retailer") || retailerFromUrl(url) || field("Brand") || "Retailer",
    url,
    network,
    // `soldOut` is the old field and still the one the stock checkbox posts.
    status: side === "original" && item.soldOut ? "sold_out" : status,
    ...(affiliateUrl ? { affiliateUrl } : {}),
  };
  return { [side === "original" ? "wornLink" : "swapLink"]: link };
}

/**
 * The editor's "Swaps at other budgets" box: one swap per line,
 * `Brand | price | link`, e.g. `Libas | 1,299 | https://…`. A price may carry
 * ₹ or commas. Links start unverified; the weekly check sets their status.
 */
export function parseBudgetSwaps(text: string | undefined): { swaps: BudgetSwap[]; errors: string[] } {
  const swaps: BudgetSwap[] = [];
  const errors: string[] = [];
  for (const [index, raw] of (text ?? "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split("|").map((part) => part.trim());
    const [brand, priceText, url] = parts;
    const price = Number((priceText ?? "").replace(/[₹,\s]|rs\.?/gi, ""));
    if (parts.length !== 3 || !brand || !url) {
      errors.push(`Line ${index + 1}: write it as Brand | price | link`);
    } else if (!Number.isInteger(price) || price < 1) {
      errors.push(`Line ${index + 1}: the price must be a whole number of rupees`);
    } else if (budgetTier(price) === null) {
      errors.push(`Line ${index + 1}: ₹${price} is above ₹5,000; the main swap covers that`);
    } else if (!/^https?:\/\/\S+$/i.test(url)) {
      errors.push(`Line ${index + 1}: the link must start with http:// or https://`);
    } else {
      swaps.push({ brand, price, link: { retailer: retailerFromUrl(url) || brand, url, network: "none", status: "unverified" } });
    }
  }
  if (swaps.length > 3) errors.push("At most 3 swaps at other budgets, one per band");
  return { swaps, errors };
}

/** Only the piece's own name is asked for. Everything else — the label she
 *  wore, either price, the swap — is filled in as it is confirmed, so a piece
 *  we have only found the high-street version of can still be published. */
export const outfitItemSchema = z
  .object({
    name: required("Piece name"),
    wornBrand: z.string().trim().optional(),
    worn: z.string().trim().optional(),
    wornUrl: z.string().trim().optional(),
    swapBrand: z.string().trim().optional(),
    swap: z.string().trim().optional(),
    swapUrl: z.string().trim().optional(),
    // One set of link fields per side, flat because the form posts them flat;
    // they are folded into wornLink/swapLink by the transform below.
    id: z.string().trim().optional(),
    wornRetailer: z.string().trim().optional(),
    wornAffiliateUrl: z.string().trim().optional(),
    wornNetwork: z.string().trim().optional(),
    wornStatus: z.string().trim().optional(),
    swapRetailer: z.string().trim().optional(),
    swapAffiliateUrl: z.string().trim().optional(),
    swapNetwork: z.string().trim().optional(),
    swapStatus: z.string().trim().optional(),
    note: z.string().trim().optional(),
    budgetSwaps: z.string().trim().optional(),
    soldOut: z.string().trim().optional(),
    hotspotX: z.string().trim().optional(),
    hotspotY: z.string().trim().optional(),
    category: z.string().trim().optional(),
    // Comma-separated as posted, e.g. "black, gold".
    colours: z.string().trim().optional(),
  })
  .transform((item) => ({
    ...item,
    category: item.category || undefined,
    colours: [
      ...new Set(
        (item.colours ?? "")
          .split(",")
          .map((colour) => colour.trim().toLowerCase())
          .filter(Boolean),
      ),
    ],
    wornBrand: item.wornBrand || undefined,
    worn: item.worn || undefined,
    wornUrl: item.wornUrl || undefined,
    swapBrand: item.swapBrand || undefined,
    swap: item.swap || undefined,
    swapUrl: item.swapUrl || undefined,
    id: item.id || undefined,
    wornRetailer: item.wornRetailer || undefined,
    wornAffiliateUrl: item.wornAffiliateUrl || undefined,
    wornNetwork: item.wornNetwork || undefined,
    wornStatus: item.wornStatus || undefined,
    swapRetailer: item.swapRetailer || undefined,
    swapAffiliateUrl: item.swapAffiliateUrl || undefined,
    swapNetwork: item.swapNetwork || undefined,
    swapStatus: item.swapStatus || undefined,
    note: item.note || undefined,
    soldOut: item.soldOut || undefined,
    hotspotX: item.hotspotX || undefined,
    hotspotY: item.hotspotY || undefined,
  }))
  .superRefine((item, ctx) => {
    for (const [key, label] of [["worn", "Worn price"], ["swap", "Swap price"]] as const) {
      const value = item[key];
      if (value && (!/^\d+$/.test(value) || Number(value) < 1)) {
        ctx.addIssue({ code: "custom", path: [key], message: `${label} must be a positive whole number` });
      }
    }
    for (const [key, label] of [
      ["wornUrl", "Worn link"],
      ["swapUrl", "Swap link"],
      ["wornAffiliateUrl", "Worn affiliate link"],
      ["swapAffiliateUrl", "Swap affiliate link"],
    ] as const) {
      const value = item[key];
      if (value && !/^https?:\/\/\S+$/i.test(value)) {
        ctx.addIssue({ code: "custom", path: [key], message: `${label} must start with http:// or https://` });
      }
    }
    for (const message of parseBudgetSwaps(item.budgetSwaps).errors) {
      ctx.addIssue({ code: "custom", path: ["budgetSwaps"], message });
    }
    if (item.category && !isPieceCategory(item.category)) {
      ctx.addIssue({ code: "custom", path: ["category"], message: `"${item.category}" is not a category on the list` });
    }
    const unknown = item.colours.filter((colour) => !isPieceColour(colour));
    if (unknown.length) {
      ctx.addIssue({
        code: "custom",
        path: ["colours"],
        message: `Not on the colour list: ${unknown.join(", ")}. Use: ${PIECE_COLOUR_NAMES.join(", ")}`,
      });
    }
    if (Boolean(item.hotspotX) !== Boolean(item.hotspotY)) {
      ctx.addIssue({ code: "custom", path: ["hotspotX"], message: "Set both hotspot coordinates" });
    }
    for (const [key, label] of [["hotspotX", "Hotspot X"], ["hotspotY", "Hotspot Y"]] as const) {
      const value = item[key];
      if (value && (!/^\d+(?:\.\d+)?$/.test(value) || Number(value) < 0 || Number(value) > 100)) {
        ctx.addIssue({ code: "custom", path: [key], message: `${label} must be between 0 and 100` });
      }
    }
  })
  .transform((item) => ({
    name: item.name,
    // Assigned here so every piece written from now on can be named by an
    // outbound click without depending on its position in the array.
    id: item.id || randomUUID(),
    ...buildLink("original", item),
    ...buildLink("swap", item),
    ...(item.wornBrand ? { wornBrand: item.wornBrand } : {}),
    ...(item.note ? { note: item.note } : {}),
    ...(item.worn ? { worn: Number(item.worn) } : {}),
    ...(item.wornUrl ? { wornUrl: item.wornUrl } : {}),
    ...(item.soldOut ? { soldOut: true } : {}),
    ...(item.hotspotX && item.hotspotY
      ? { hotspot: { x: Number(item.hotspotX), y: Number(item.hotspotY) } }
      : {}),
    ...(item.swapBrand ? { swapBrand: item.swapBrand } : {}),
    ...(item.swap ? { swap: Number(item.swap) } : {}),
    ...(item.swapUrl ? { swapUrl: item.swapUrl } : {}),
    ...(parseBudgetSwaps(item.budgetSwaps).swaps.length ? { budgetSwaps: parseBudgetSwaps(item.budgetSwaps).swaps } : {}),
    ...(item.category && isPieceCategory(item.category) ? { category: item.category } : {}),
    ...(item.colours.length ? { colours: item.colours.filter(isPieceColour) } : {}),
  }));

/** What an editor may override for the search result. Both are optional: the
 *  page builds its own when they are blank, so the caps are a guard against a
 *  title Google will truncate, not a demand for one. */
const seoText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .optional()
    .transform((value) => value || undefined);

export const outfitSchema = z.object({
  celebrity: required("Celebrity"),
  event: required("Event"),
  occasion: required("Occasion"),
  /** The other occasions the look suits. The primary is folded in below. */
  occasions: z.array(z.string().trim()).default([]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(
    isCalendarDate,
    "Use a real calendar date",
  ),
  // The slug is the public URL segment and the storage folder, so it has to be
  // safe in both places: lowercase words joined by single hyphens.
  slug: required("Slug").regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, numbers and single hyphens, e.g. amyra-dastur-savanna-co-ord",
  ),
  seoTitle: seoText("Search title", 60),
  seoDescription: seoText("Search description", 160),
  /** One credit for the whole set of photographs. See lib/photo-credit.ts. */
  photoCredit: seoText("Photo credit", 120),
  editorTake: seoText("Editor's take", 400),
  images: z
    .array(
      z.object({
        url: z.string().trim().regex(/^https?:\/\/\S+$/i, "Image URL must start with http:// or https://"),
        path: z.string().trim().min(1),
        alt: seoText("Alt text", 160),
        credit: z
          .string()
          .trim()
          .max(120, "Photo credit must be 120 characters or fewer")
          .default(""),
      }),
    )
    .default([]),
  notes: z.array(z.string().trim().min(1)).default([]),
  items: z.array(outfitItemSchema).min(1, "Add at least one piece"),
  /**
   * Required rather than defaulted. A tab left open from before the field
   * existed would otherwise post nothing and have a default decide whether a
   * live look comes off the site.
   */
  status: z.enum(["draft", "published"], "Choose Draft or Published"),
  /** Planning and checks only; never rendered. Stored lowercase, single-spaced. */
  primaryKeyword: z
    .string()
    .trim()
    .max(80, "Keep the primary keyword under 80 characters")
    .optional()
    .transform((value) => value?.toLowerCase().replace(/\s+/g, " ") || undefined),
  secondaryKeywords: z
    .array(z.string().trim().max(80, "Keep each secondary keyword under 80 characters"))
    .max(5, "Five secondary keywords at most")
    .default([])
    .transform((list) => [...new Set(list.map((value) => value.toLowerCase().replace(/\s+/g, " ")).filter(Boolean))]),
  faqs: z
    .array(
      z.object({
        question: z.string().trim().max(200, "Keep each question under 200 characters"),
        answer: z.string().trim().max(1200, "Keep each answer under 1200 characters"),
      }),
    )
    .default([])
    .superRefine((faqs, ctx) => {
      faqs.forEach((faq, index) => {
        if (Boolean(faq.question) !== Boolean(faq.answer)) {
          ctx.addIssue({
            code: "custom",
            path: [index, faq.question ? "answer" : "question"],
            message: `Question ${index + 1} needs both a question and an answer`,
          });
        }
      });
    }),
})
  // An empty optional is dropped rather than stored as an empty string, so a
  // cleared field reads the same as one that was never filled in.
  .transform(({ seoTitle, seoDescription, images, photoCredit, editorTake, occasions, primaryKeyword, secondaryKeywords, faqs, ...outfit }) => ({
    ...(photoCredit ? { photoCredit } : {}),
    ...(editorTake ? { editorTake } : {}),
    ...outfit,
    ...(primaryKeyword ? { primaryKeyword } : {}),
    ...(secondaryKeywords.length ? { secondaryKeywords } : {}),
    ...(faqs.some((faq) => faq.question) ? { faqs: faqs.filter((faq) => faq.question) } : {}),
    // The primary always leads the list and is always in it, whatever was
    // posted, so the two fields cannot disagree about what a look is filed as.
    occasions: outfitOccasions({ occasion: outfit.occasion, occasions }),
    images: images.map(({ url, path, alt, credit }) => ({
      url,
      path,
      ...(alt ? { alt } : {}),
      credit,
    })),
    ...(seoTitle ? { seoTitle } : {}),
    ...(seoDescription ? { seoDescription } : {}),
  }));

/**
 * The search fields every hub page carries. All optional; an empty one is
 * dropped, so the page's own generated title and description apply.
 */
const hubSeoFields = {
  seoTitle: seoText("Search title", 60),
  seoDescription: seoText("Search description", 160),
  primaryKeyword: z
    .string()
    .trim()
    .max(80, "Keep the primary keyword under 80 characters")
    .optional()
    .transform((value) => value?.toLowerCase().replace(/\s+/g, " ") || undefined),
};

/** Intro paragraphs, one per line. */
const introField = z.array(z.string().trim().min(1)).default([]);

/** Only what an editor writes. Look counts, savings, price ranges and the
 *  labels she repeats are counted from the outfits, so there is nothing here
 *  to keep in step by hand. */
export const celebritySchema = z.object({
  ...hubSeoFields,
  name: required("Name"),
  bio: z.array(z.string().trim().min(1)).default([]),
  // Her official profiles, one per line. They become `sameAs` on the Person a
  // look page is about, which is what ties the page to the real person.
  sameAs: z
    .array(
      z
        .string()
        .trim()
        .regex(/^https?:\/\/\S+$/i, "Each profile must start with http:// or https://"),
    )
    .default([]),
});

/** Counts, averages and the garment tally now come from the archive. What is
 *  left is editorial, plus the one real-world date the countdown needs. */
export const occasionSchema = z.object({
  ...hubSeoFields,
  intro: introField,
  name: required("Name"),
  group: z.enum(["Wedding", "Festival", "Everyday"]),
  peak: required("Peak"),
  description: required("Description"),
  nextDate: z
    .string()
    .trim()
    .optional()
    .transform((value) => value || undefined)
    .refine(
      (value) => !value || isCalendarDate(value),
      "Use a real date in YYYY-MM-DD",
    ),
  colours: z
    .array(z.object({
      name: required("Colour name"),
      value: required("Hex").regex(/^#[0-9a-f]{6}$/i, "Use a six-digit hex colour, e.g. #AABBCC"),
    }))
    .min(1, "Add at least one colour"),
});

/** A brand page: its intro and search fields. The name is the label as the
 *  outfits spell it, and is not edited here. */
export const brandSchema = z.object({ ...hubSeoFields, intro: introField });

/** One of the four fixed budget pages. */
export const budgetPageSchema = z.object({ ...hubSeoFields, intro: introField });

export const trendingSearchSchema = z.object({
  term: required("Term"),
  volume: wholeNumber("Volume"),
  changePct: required("Change")
    .transform((value) => Number(value))
    .pipe(z.number("Change must be a number").int("Change must be a whole number")),
  intent: z.enum(["Celebrity", "Occasion", "Budget", "Brand", "How to"]),
  href: required("Destination").regex(/^\/(?!\/)/, "Destination must be a site path beginning with /"),
  answer: required("Answer"),
});

export const priceReportStatusSchema = z.object({
  id: required("Report"),
  status: z.enum(PRICE_REPORT_STATUSES),
  note: z.string().trim().max(500, "Keep the note under 500 characters").optional(),
});

/** A link a reader pasted. Anything that is not an http(s) URL is a mistake or
 *  an injection attempt, and neither belongs in the inbox. */
const optionalUrl = (label: string) =>
  z
    .string()
    .trim()
    .max(500, `${label} is too long`)
    .optional()
    .transform((value) => value || undefined)
    .refine(
      (value) => !value || /^https?:\/\/\S+$/i.test(value),
      `${label} must start with http:// or https://`,
    );

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too long`)
    .optional()
    .transform((value) => value || undefined);

/**
 * What the public report form is allowed to post. Everything is capped, so a
 * single submission cannot fill a document, and the only free-form field a
 * reader must give is the one that makes the report worth reading.
 */
export const priceReportSchema = z.object({
  outfitSlug: optionalText("Page", 200),
  issue: z.enum(PRICE_REPORT_ISSUES),
  piece: optionalText("Piece", 120),
  detail: required("A short description")
    .max(1200, "Keep the description under 1200 characters"),
  sourceUrl: optionalUrl("Link"),
  reporterEmail: z
    .string()
    .trim()
    .max(200, "Email is too long")
    .optional()
    .transform((value) => value || undefined)
    .refine(
      (value) => !value || /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(value),
      "That does not look like an email address",
    ),
  /** Hidden field a person never fills in. Bots do. */
  website: z.string().max(0, "Rejected").optional(),
});


/** Everything the homepage still asks a person for. Every figure it used to
 *  ask for — the stats bar, the ticker, the budget tiers, the occasion and
 *  archive tiles, the brand marquee, the dupe pick and the hero pieces — is
 *  now counted from the outfits instead. */
export const homeContentSchema = z.object({
  showStats: z.boolean().default(false),
  swapSteps: z
    .array(z.object({ n: required("Number"), title: required("Title"), body: required("Body") }))
    .min(1, "Add at least one step"),
  trustPoints: z
    .array(z.object({ n: required("Number"), title: required("Title"), body: required("Body") }))
    .min(1, "Add at least one point"),
  campaign: z.object({
    eyebrow: required("Campaign eyebrow"),
    title: required("Campaign title"),
    body: required("Campaign body"),
    cta: required("Campaign button"),
    href: required("Campaign link").regex(/^\/(?!\/)/, "Campaign link must be a site path beginning with /"),
  }),
});

/**
 * A name a reader typed. Capped and stripped of anything that is not part of a
 * person's name, so the requests table stays readable and cannot be used to
 * smuggle markup into the panel.
 */
export const celebrityRequestSchema = z.object({
  name: required("A name")
    .max(80, "Keep the name under 80 characters")
    .transform((value) => value.replace(/\s+/g, " "))
    .refine(
      (value) => /^[\p{L}\p{N}][\p{L}\p{N}\s.'-]*$/u.test(value),
      "Use letters, numbers, spaces, apostrophes and hyphens",
    ),
  website: z.string().max(0, "Rejected").optional(),
});

/**
 * Mail domains people mean but mistype. A bounced address is a lost reader and
 * a mark against our sending reputation, so the likely slips are caught at the
 * form rather than discovered by the mail server.
 */
const DOMAIN_TYPOS: Record<string, string> = {
  "gmail.con": "gmail.com", "gmail.co": "gmail.com", "gmai.com": "gmail.com",
  "gmial.com": "gmail.com", "gamil.com": "gmail.com", "gmail.cm": "gmail.com",
  "yahoo.con": "yahoo.com", "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com",
  "hotmail.con": "hotmail.com", "hotmial.com": "hotmail.com",
  "outlook.con": "outlook.com", "outlok.com": "outlook.com",
  "rediffmail.con": "rediffmail.com",
};

/** The likely intended address, when the domain is an obvious slip. */
export function suggestEmail(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  const fix = DOMAIN_TYPOS[email.slice(at + 1).toLowerCase()];
  return fix ? `${email.slice(0, at)}@${fix}` : null;
}

/**
 * An email address as a person typed it: with stray spaces, with capitals,
 * occasionally wrapped in angle brackets by a paste. Stored lowercased and
 * trimmed so one person cannot join five times by shifting the case.
 *
 * The pattern is deliberately permissive — the confirmation link is what
 * proves an address is real, not a regular expression.
 */
export const subscriberSchema = z.object({
  email: required("Your email address")
    .transform((value) => value.trim().replace(/^<|>$/g, "").toLowerCase())
    .refine((value) => value.length <= 254, "That address is too long")
    .refine(
      (value) => /^[^\s@,;]+@[^\s@,;.]+(?:\.[^\s@,;.]+)+$/.test(value),
      "That does not look like an email address",
    )
    .refine(
      (value) => !/\.(con|cmo|xom)$/.test(value),
      "Check the ending — did you mean .com?",
    ),
  website: z.string().max(0, "Rejected").optional(),
});

export const requestStatusSchema = z.object({
  id: required("Request"),
  status: z.enum(REQUEST_STATUSES),
});

export const subscriberStatusSchema = z.object({
  id: required("Subscriber"),
  status: z.enum(SUBSCRIBER_STATUSES),
});

export type FieldErrors = Record<string, string>;

/** Flattens a Zod failure into one message per field, for the form to show. */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    out[key] ??= issue.message;
  }
  return out;
}
