"use client";
import { useHydrated } from "@/lib/use-hydrated";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CelebrityThumb, OutfitThumb } from "@/components/site/Thumb";
import { plural } from "@/lib/format";
import { celebrityBio } from "@/lib/celebrity-bio";
import { celebritySlug, outfitSlug } from "@/lib/slugs";
import { useSavedList } from "@/lib/saved";
import {
  pricing,
  savingPercent,
  savingSortKey,
  swapSortKey,
  wornSortKey,
} from "@/lib/types";
import type { Outfit } from "@/lib/types";
import type { CelebrityView } from "@/lib/archive";
import styles from "@/app/celebrities/[slug]/celebrity-profile.module.css";
import { byNewest, hasOccasion, publishedDay } from "@/lib/archive";
import { trackEvent } from "@/lib/analytics";
import { CardPrice, cardPriceValues } from "@/components/site/CardPrice";

type SortMode = "new" | "saving" | "cheap" | "lux";
const inr = new Intl.NumberFormat("en-IN", { style:"currency", currency:"INR", maximumFractionDigits:0 });
const shortDate = new Intl.DateTimeFormat("en-IN", { day:"numeric", month:"short", year:"2-digit" });
const longDate = new Intl.DateTimeFormat("en-IN", { day:"numeric", month:"short", year:"numeric" });

function formatDay(value: string | null) { return value ? longDate.format(new Date(`${value}T00:00:00`)) : null; }

/** "3 days ago" only once there is a day to count from, and only in the
 *  browser: the cached page was rendered on another day (see useHydrated). */
function agoLabel(value: string | null, hydrated = true) {
  if (!value) return "No looks yet";
  if (!hydrated) return `Updated ${formatDay(value)}`;
  const days = Math.round((Date.now() - Date.parse(`${value}T00:00:00`)) / 86_400_000);
  if (days <= 0) return "Updated today";
  if (days === 1) return "Updated yesterday";
  return `Updated ${days} days ago`;
}

export function CelebrityProfile({ celebrity, outfits, similar }: { celebrity: CelebrityView; outfits: Outfit[]; similar: CelebrityView[] }) {
  // Both lists live in the browser, shared with the header badge and /saved.
  const hydrated = useHydrated();
  const saved = useSavedList("looks");
  const followed = useSavedList("people");
  const [occasion, setOccasion] = useState<string | null>(null);
  const [sort, setSort] = useState<SortMode>("new");
  const bio = celebrityBio(celebrity);
  const stats = celebrity.stats;
  const checked = formatDay(stats.lastChecked);
  const isFollowed = followed.has(celebritySlug(celebrity));
  const viewTracked = useRef(false);

  useEffect(() => {
    if (viewTracked.current) return;
    viewTracked.current = true;
    trackEvent("celebrity_view", {
      celebrity_id: celebrity.id,
      celebrity_name: celebrity.name,
      source_page: `/celebrities/${celebritySlug(celebrity)}`,
    });
  }, [celebrity]);

  const results = useMemo(() => {
    const filtered = outfits.filter((outfit) => !occasion || hasOccasion(outfit, occasion));
    return filtered.sort((a, b) => {
      if (sort === "saving") return savingSortKey(b) - savingSortKey(a);
      if (sort === "cheap") return swapSortKey(a) - swapSortKey(b);
      if (sort === "lux") return wornSortKey(b) - wornSortKey(a);
      return byNewest(a, b);
    });
  }, [occasion, outfits, sort]);

  // Her cheapest and priciest look, taken from the looks themselves rather
  // than from two figures typed into the record.
  const priced = outfits.filter((outfit) => pricing(outfit).anyPriced);
  const affordable = priced.length ? [...priced].sort((a,b) => wornSortKey(a) - wornSortKey(b))[0] : null;
  const expensive = priced.length ? [...priced].sort((a,b) => wornSortKey(b) - wornSortKey(a))[0] : null;
  // Real counts: how often each label actually appears across her pieces.
  // What this section is allowed to claim depends on how much of her is in
  // the archive. One decoded look cannot show a "palette she returns to", and
  // saying so about a real person on the strength of a single outfit is the
  // kind of confident wrongness a reader spots immediately.
  const pattern = patternLanguage(stats.looks);
  const brandCounts = stats.brands.slice(0, 4);
  const topBrandCount = brandCounts[0]?.count ?? 1;

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.shell}>
          <nav className={styles.crumb} aria-label="Breadcrumb"><Link href="/">Home</Link><i>›</i><Link href="/celebrities">Celebrities</Link><i>›</i><span>{celebrity.name}</span></nav>
          <div className={styles.heroInner}>
            <figure className={styles.portrait}>
              <CelebrityThumb celebrity={celebrity} preload sizes="(max-width:1023px) 220px, 340px" />
              <span>{plural(stats.looks, "look")}</span>
            </figure>
            <div className={styles.heroCopy}>
              {/* "Updated 3 days ago" is the right thing to read and the wrong
                  thing to parse, so the day it counts from rides along in the
                  `datetime` attribute. Same for the re-check date below. */}
              <h1>{celebrity.name} outfits</h1><p className={styles.subtitle}>Style archive · {stats.lastDecoded ? <time dateTime={stats.lastDecoded}>{agoLabel(stats.lastDecoded, hydrated)}</time> : agoLabel(stats.lastDecoded)}</p>
              {bio.map((paragraph) => <p className={styles.bio} key={paragraph}>{paragraph}</p>)}
              <p className={styles.byline}>Written by <Link href="/authors/rabi"><b>Rabi</b></Link>{checked ? <> · Prices re-checked <b><time dateTime={stats.lastChecked ?? undefined}>{checked}</time></b></> : null} · <Link href={`/report-a-price?piece=${encodeURIComponent(celebrity.name)}`} rel="nofollow">Report a correction</Link></p>
              <div className={styles.heroStats}>
                <div><b>{stats.looks}</b><span>{stats.looks === 1 ? "Look decoded" : "Looks decoded"}</span></div><div><b>{stats.pieces}</b><span>{stats.pieces === 1 ? "Piece identified" : "Pieces identified"}</span></div>
                {stats.averageSaving === null ? null : <div><b className={styles.green}>{stats.averageSaving}%</b><span>Avg saving</span></div>}
                {stats.low === null || stats.high === null || stats.low === stats.high ? null : <div><b>{compactPrice(stats.low)}–{compactPrice(stats.high)}</b><span>Typical range</span></div>}
              </div>
              <div className={styles.actions}>
                <button type="button" aria-pressed={isFollowed} onClick={() => followed.toggle(celebritySlug(celebrity))}>{isFollowed ? `✓ Following ${firstName(celebrity.name)}` : `♡ Follow ${firstName(celebrity.name)}`}</button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {stats.looks === 0 ? null : (
      <section className={styles.signature}>
        <div className={styles.shell}>
          <SectionHeading eyebrow={pattern.eyebrow} title={pattern.title} body={pattern.body} />
          <div className={styles.signatureGrid}>
            <div className={styles.bars}>{brandCounts.length===0?null:<h3>{pattern.labelsHeading}</h3>}{brandCounts.map((item) => <div className={styles.bar} key={item.name}><p><span>{item.name}<em>{item.highStreet ? "High street" : "Designer"}</em></span><b>{item.count}×</b></p><i><b style={{ width:`${Math.round(item.count / topBrandCount * 100)}%` }} /></i></div>)}</div>
            <div className={styles.patternPanel}>
              {stats.palette.length === 0 ? null : <div><h3>{pattern.paletteHeading}</h3><div className={styles.palette}>{stats.palette.map((colour) => <span key={colour.name}><i style={{background:colour.value}} /><small>{colour.name}</small></span>)}</div></div>}
              {stats.garments.length === 0 ? null : <div><h3>{pattern.garmentHeading}</h3><p className={styles.tags}>{stats.garments.map((garment) => <span key={garment.name}>{garment.name}</span>)}</p></div>}
              {stats.low === null || stats.high === null ? null : stats.low === stats.high ? <div><h3>What this look cost</h3><p className={styles.tags}><span>{inr.format(stats.low)} as worn</span></p></div> : <div><h3>What her looks cost</h3><div className={styles.range}><span>Cheapest</span><span>Priciest</span><i><b /></i><strong>{inr.format(stats.low)}</strong><strong>{inr.format(stats.high)}</strong></div></div>}
            </div>
          </div>
        </div>
      </section>
      )}

      {affordable && expensive && affordable.id !== expensive.id ? (
      <section className={styles.extremes}>
        <div className={styles.shell}><SectionHeading eyebrow="The range" title="Her cheapest look, and her priciest" />
          <div className={styles.extremeGrid}>
            <ExtremeCard outfit={affordable} label="Most affordable" />
            <span>VS</span>
            <ExtremeCard outfit={expensive} label="Most expensive" />
          </div>
        </div>
      </section>
      ) : null}

      <section className={styles.archive}>
        <div className={styles.shell}><SectionHeading eyebrow="The archive" title="Every look, newest first" />
          <div className={styles.archiveBar}>
            <div><button type="button" aria-pressed={!occasion} onClick={() => setOccasion(null)}>All <b>{outfits.length}</b></button>{stats.occasions.map((entry) => <button type="button" aria-pressed={occasion === entry.name} onClick={() => setOccasion(entry.name)} key={entry.name}>{entry.name} <b>{entry.count}</b></button>)}</div>
            <select value={sort} onChange={(event) => setSort(event.target.value as SortMode)} aria-label="Sort looks"><option value="new">Newest</option><option value="saving">Biggest saving</option><option value="cheap">Cheapest swap</option><option value="lux">Priciest worn</option></select>
          </div>
          {results.length ? <div className={styles.outfitGrid}>{results.map((outfit) => <ProfileOutfitCard outfit={outfit} saved={saved.has(outfitSlug(outfit))} onSave={() => saved.toggle(outfitSlug(outfit))} key={outfit.id} />)}</div> : <div className={styles.empty}><h3>{occasion ? `No ${occasion.toLowerCase()} looks in this archive yet` : "Nothing decoded here yet"}</h3><p>New looks appear here as soon as they are decoded.</p>{occasion && <button type="button" onClick={() => setOccasion(null)}>Show all</button>}</div>}
        </div>
      </section>

      {similar.length ? <section className={styles.similar}><div className={styles.shell}><SectionHeading eyebrow="Nearby" title="Similar style archives" /><div className={styles.similarGrid}>{similar.map((item) => <Link href={`/celebrities/${celebritySlug(item)}`} key={item.id}><span className={styles.similarThumb}><CelebrityThumb celebrity={item} decorative sizes="78px" /></span><b>{item.name}</b><span>{plural(item.stats.looks, "look")}</span></Link>)}</div></div></section> : null}
    </main>
  );
}

/** Four looks is where recurrence starts meaning something. Below it, the
 *  headings describe the archive rather than the person. */
function patternLanguage(looks: number) {
  if (looks >= 4) {
    return {
      eyebrow: "The pattern",
      title: "What she actually wears",
      body: `Counted across all ${looks} decoded looks — not an impression, the actual tally.`,
      labelsHeading: "Most repeated labels",
      paletteHeading: "Palette she returns to",
      garmentHeading: "Silhouettes she goes to",
    };
  }
  return {
    eyebrow: "In the archive",
    title: looks === 1 ? "What this look contains" : `What these ${looks} looks contain`,
    body:
      looks === 1
        ? "One decoded look. Too few to describe how she dresses, so this is simply what is in it."
        : `Counted across the ${looks} looks decoded so far — an observation from the archive, not yet a pattern.`,
    labelsHeading: "Labels worn",
    paletteHeading: looks === 1 ? "Colours in this look" : "Colours in these looks",
    garmentHeading: looks === 1 ? "Pieces decoded" : "Garments decoded",
  };
}

function SectionHeading({ eyebrow, title, body }: { eyebrow:string; title:string; body?:string }) { return <div className={styles.sectionHeading}><p>{eyebrow}</p><h2>{title}</h2>{body && <span>{body}</span>}</div>; }
function firstName(name:string){ return name.split(" ")[0]; }
function compactPrice(value:number){ return value >= 100000 ? `₹${(value/100000).toFixed(1).replace(/\.0$/,"")}L` : `₹${Math.round(value/1000)}k`; }

/** Both ends of the range are real looks now, so the card always links
 *  somewhere and never quotes a price the archive cannot show you. */
function ExtremeCard({ outfit, label }: { outfit:Outfit; label:string }) {
  return <Link className={styles.extremeCard} href={`/outfits/${outfitSlug(outfit)}`}><div><OutfitThumb outfit={outfit} decorative sizes="(max-width:1023px) 100vw, 45vw" /></div><section><p>{label} · {outfit.event}</p><h3>{outfit.items.map((item)=>item.name).slice(0,2).join(" and ")}</h3><span><CardPrice {...cardPriceValues(outfit)} /></span></section></Link>;
}

/** A look with nothing to compare gets no saving badge and no swap figure,
 *  rather than "−100%" beside "₹0". */
function ProfileOutfitCard({ outfit, saved, onSave }: { outfit:Outfit; saved:boolean; onSave:()=>void }) {
  const cut = savingPercent(outfit);
  return <article className={styles.outfitCard}><Link href={`/outfits/${outfitSlug(outfit)}`}><div><OutfitThumb outfit={outfit} sizes="(max-width:560px) 50vw, 25vw" /><span>{shortDate.format(new Date(`${publishedDay(outfit)}T00:00:00`))}</span><em>{outfit.occasion}</em>{cut === null ? null : <b>−{cut}%</b>}</div><section><h3>{outfit.event}</h3><p>{outfit.occasion}</p><span><CardPrice {...cardPriceValues(outfit)} /></span></section></Link><button type="button" aria-pressed={saved} onClick={onSave}>{saved?"♥":"♡"}</button></article>;
}
