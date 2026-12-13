import type { Metadata } from "next";
import { site } from "@/lib/site-config";
import { photoSrc } from "@/lib/stored-photo";

/**
 * One place that builds the head of every public page.
 *
 * Canonical, Open Graph and Twitter used to be written per route, which meant
 * most routes simply had none: only the outfit pages carried a canonical, so
 * every directory, archive and occasion page shipped without one and without a
 * share card. Google then had to pick a preferred URL for each of them on its
 * own, across two hostnames.
 *
 * Pass a path and this returns the whole set, resolved against `metadataBase`.
 */

/** The share card used when a page has no photo of its own. */
export const DEFAULT_OG_IMAGE = {
  url: "/images/home/celebritypersona-hero-v2.png",
  width: 1672,
  height: 941,
  alt: "CelebrityPersona — Indian celebrity outfits decoded piece by piece",
};

export type SeoInput = {
  /** Shown in the blue link. Kept as given; the site name is appended by the
   *  root template unless `absoluteTitle` is set. */
  title: string;
  description: string;
  /** Site-root-relative, always with a leading slash and never a query. */
  path: string;
  /** Skip the "· CelebrityPersona" suffix, for titles already at full width. */
  absoluteTitle?: boolean;
  /** Photos of the thing this page is about, best first. */
  images?: { url: string; alt?: string }[];
  /** A different image for X and chat-app previews (twitter:image); defaults to `images`. */
  socialImage?: string;
  type?: "website" | "article" | "profile";
  /** Set false for pages that exist for readers but not for the index. */
  index?: boolean;
  publishedTime?: string;
  modifiedTime?: string;
};

/**
 * A description Google will print in full.
 *
 * Roughly 155–160 characters survive in a result; past that the snippet is
 * cut mid-thought, and the sentence that would have earned the click is the half
 * that goes. Descriptions here are built from counted facts and vary in length
 * with the archive, so rather than asking every caller to keep an eye on it,
 * the trim happens once — at the last sentence that fits, falling back to a
 * word boundary so nothing is ever cut mid-word.
 *
 * 160, the same cap the admin form puts on a hand-written description: at 155
 * a description the form had accepted was cut on the page with an ellipsis.
 */
export const MAX_DESCRIPTION = 160;

export function clampDescription(text: string, max = MAX_DESCRIPTION): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;

  const window = clean.slice(0, max + 1);
  const sentence = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("? "),
    window.lastIndexOf("! "),
  );
  // Only end on a sentence if doing so keeps most of the snippet.
  if (sentence > max * 0.55) return clean.slice(0, sentence + 1);

  const space = window.lastIndexOf(" ");
  return `${clean.slice(0, space > 0 ? space : max).replace(/[\s,;:—–-]+$/, "")}…`;
}

/**
 * Share-card images for a hub, taken from the archive it lists.
 *
 * Every listing page shared the same brand hero, so /outfits, /celebrities,
 * /occasions, /budget and /trending all posted the same picture — five
 * different pages presenting themselves identically in a feed. A hub that
 * lists looks should show one.
 *
 * Newest first, and only photographs that exist; an empty archive falls back
 * to the brand card rather than to nothing.
 */
export function archiveCards(
  outfits: { date: string; celebrity: string; event: string; image?: { url: string; alt?: string }; images?: { url: string; alt?: string }[] }[],
  limit = 4,
) {
  return [...outfits]
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((outfit) => {
      const photo = outfit.images?.length ? outfit.images[0] : outfit.image;
      return photo
        ? [{ url: photo.url, alt: photo.alt?.trim() || `${outfit.celebrity} at ${outfit.event}` }]
        : [];
    })
    .slice(0, limit);
}

export function pageMetadata({
  title,
  description,
  path,
  absoluteTitle,
  images,
  socialImage,
  type = "website",
  index = true,
  publishedTime,
  modifiedTime,
}: SeoInput): Metadata {
  const snippet = clampDescription(description);

  const cards = images?.length
    ? images.slice(0, 4).map((image) => ({ url: photoSrc(image.url), alt: image.alt ?? title }))
    : [DEFAULT_OG_IMAGE];

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description: snippet,
    /**
     * `languages` alongside the canonical.
     *
     * The site is published once, in Indian English, and says so in
     * `<html lang="en-IN">` — but a lang attribute is a statement about the
     * document, not about who the page is for. hreflang is the one that tells
     * Google this URL is the Indian-English version, and `x-default` says it
     * is also the fallback for everyone else, which is true here: there is no
     * other version to send them to.
     *
     * Both point at the same path as the canonical. A single-locale site
     * declaring hreflang to itself is valid and is the documented way to make
     * the targeting explicit rather than inferred.
     */
    alternates: {
      canonical: path,
      languages: { "en-IN": path, "x-default": path },
    },
    /**
     * Indexable pages ask for the large image preview Discover needs, and put
     * no cap on the snippet or video preview. A page that declines the index
     * still passes its links on: "noindex, follow", never "nofollow".
     */
    robots: index
      ? { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 }
      : { index: false, follow: true },
    openGraph: {
      type,
      siteName: site.name,
      locale: "en_IN",
      title,
      description: snippet,
      url: path,
      images: cards,
      ...(publishedTime ? { publishedTime } : {}),
      ...(modifiedTime ? { modifiedTime } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: snippet,
      images: socialImage ? [socialImage] : cards.map((card) => card.url),
    },
  };
}

/** Absolute URL for anything that has to be spelled out, such as JSON-LD. */
export const absolute = (path: string) => `${site.url}${path}`;

/**
 * A photograph as an `ImageObject`, with its caption and credit.
 *
 * No `license` or `acquireLicensePage`. Those make Google Images show a
 * "Licensable" badge that offers the photograph for licensing through this
 * site, and these photographs are not ours to license: most come from public
 * social posts and the site holds no licence it could pass on (see
 * /photo-credits). Add them back only for a photograph whose licence allows it.
 *
 * `creator` is deliberately absent. The credit line names "the photographer or
 * agency", and the archive stores it as one free-text string, so emitting it
 * as a typed Person or Organization would be picking one at random. It travels
 * as `creditText`, which is the property Google actually renders, and which
 * asserts nothing about which of the two it is.
 */
export function imageObject(photo: { url: string; alt?: string; credit?: string }) {
  return {
    "@type": "ImageObject",
    // The address the page itself shows the photo at.
    url: new URL(photoSrc(photo.url), site.url).href,
    ...(photo.alt?.trim() ? { caption: photo.alt.trim() } : {}),
    ...(photo.credit?.trim() ? { creditText: photo.credit.trim() } : {}),
  };
}

/**
 * A BreadcrumbList matching the breadcrumb the page actually renders. Google
 * wants the trail visible as well as marked up, so the crumbs passed here are
 * the same ones the header draws.
 */
export function breadcrumbs(id: string, trail: { name: string; path: string }[]) {
  return {
    "@type": "BreadcrumbList",
    "@id": `${id}#breadcrumbs`,
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absolute(crumb.path),
    })),
  };
}

/**
 * JSON for the inside of a <script> element (the usual safe-JSON-in-HTML
 * encoding). The value is unchanged: `<`, `>`, `&`, U+2028 and U+2029 are
 * written as \u escapes, which JSON parsers read back as the same characters.
 * Every <script> with data in it on this site goes through here.
 */
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

export function scriptJson(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .split(LINE_SEPARATOR).join("\\u2028")
    .split(PARAGRAPH_SEPARATOR).join("\\u2029");
}

/** Serialises a graph for a single <script type="application/ld+json">. */
export const jsonLd = (graph: object[]) => scriptJson({ "@context": "https://schema.org", "@graph": graph });
