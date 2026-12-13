"use client";
import { useHydrated } from "@/lib/use-hydrated";
import Image from "next/image";
import { photoSrc, servedAsIs } from "@/lib/stored-photo";
import Link from "next/link";
import {useMemo,useState} from "react";
import { OutfitThumb } from "@/components/site/Thumb";
import { occasionSlug, outfitSlug } from "@/lib/slugs";
import { useSavedList } from "@/lib/saved";
import { savingPercent, savingSortKey, swapSortKey } from "@/lib/types";
import type { Outfit } from "@/lib/types";
import type { OccasionView } from "@/lib/archive";
import { bandComposition, budgetTiers, byNewest, publishedDay } from "@/lib/archive";
import styles from "@/app/occasions/[slug]/occasion-detail.module.css";
import { dayValue, daysUntilDay, formatDay } from "@/lib/dates";
import { plural } from "@/lib/format";
import { CardPrice, cardPriceValues } from "@/components/site/CardPrice";

type SortMode="new"|"saving"|"cheap";
const inr=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0});
const dateFmt=new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric"});
/** Null when nothing on the look is priced on both sides. */
const saving=(outfit:Outfit)=>savingPercent(outfit);
/** "an airport look", not "a airport look". */
const article=(word:string)=>/^[aeiou]/i.test(word)?"an":"a";

/**
 * How an occasion reads inside a sentence.
 *
 * Most are common nouns and take an article: "wear to a sangeet". Festivals
 * are proper nouns and take neither an article nor a lowercase letter, so the
 * page was asking "What to actually wear to a diwali". This is a fact about
 * the language rather than about the data, which is why it is a list here and
 * not a field on the record.
 */
const PROPER_NOUN_OCCASIONS=new Set(["diwali","navratri","karwa chauth","holi","eid"]);
const occasionPhrase=(name:string)=>
  PROPER_NOUN_OCCASIONS.has(name.toLowerCase())
    ?name
    :`${article(name)} ${name.toLowerCase()}`;

/** A few occasions are named with an adjective, which reads fine before
 *  "look" ("a festive look") but not where the sentence wants the event
 *  itself: "What to actually wear to a festive", "When is your Casual?". */
const OCCASION_NOUNS:Record<string,string>={festive:"festive occasion",casual:"casual day out"};
const occasionNoun=(name:string)=>OCCASION_NOUNS[name.toLowerCase()]??name;
const wearToPhrase=(name:string)=>
  OCCASION_NOUNS[name.toLowerCase()]
    ?`${article(occasionNoun(name))} ${occasionNoun(name)}`
    :occasionPhrase(name);
// formatDay, the day maths and the countdown all come from lib/dates.ts now,
// so this page and the occasions hub can no longer disagree about what day it is.

/** The date box opens on the occasion's own next date when one is set, and
 *  otherwise two months out — never on a day hardcoded in this file. */
function defaultEventDate(nextDate?:string){
  if(nextDate&&daysUntilDay(nextDate)>0)return nextDate;
  return new Date(Date.now()+60*86400000).toISOString().slice(0,10);
}

export function OccasionDetail({occasion,outfits,related}:{occasion:OccasionView;outfits:Outfit[];related:OccasionView[]}){
  const stats=occasion.stats;
  // The default date counts from today, so it is chosen only in the browser
  // (see useHydrated); the server's copy says "Choose a date".
  const hydrated=useHydrated();
  const [picked,setEventDate]=useState<string|null>(null);
  const eventDate=picked??(hydrated?defaultEventDate(occasion.nextDate):"");
  const [budget,setBudget]=useState<number|null>(null);const [sort,setSort]=useState<SortMode>("new");const saved=useSavedList("looks");
  const verdict=useMemo(()=>deliveryVerdict(eventDate),[eventDate]);
  const results=useMemo(()=>outfits.filter((outfit)=>!budget||swapSortKey(outfit)<=budget).sort((a,b)=>sort==="saving"?savingSortKey(b)-savingSortKey(a):sort==="cheap"?swapSortKey(a)-swapSortKey(b):byNewest(a, b)),[budget,outfits,sort]);
  // The bands, their counts and what sits inside each are all read off this
  // occasion's own looks; the page used to quote three fixed caps and three
  // fixed tallies whatever the archive held.
  const bands=useMemo(()=>budgetTiers(outfits).map((tier)=>({...tier,pieces:bandComposition(outfits,tier.cap)})),[outfits]);
  const checked=formatDay(stats.lastChecked);
  // No photograph is better than a random stock one captioned as this
  // occasion; the overlay reads as a deliberate colour field on its own.
  const photo=stats.photos[0];
  const looksLabel=`${stats.looks} ${stats.looks===1?"look":"looks"}`;
  return <main className={styles.page}>
    <header className={styles.hero}>{photo?<Image src={photoSrc(photo)} alt={`A ${occasion.name.toLowerCase()} look decoded on CelebrityPersona`} fill preload sizes="100vw" unoptimized={servedAsIs(photo)}/>:null}<div className={styles.overlay}/><div className={styles.shell}><nav aria-label="Breadcrumb"><Link href="/">Home</Link><i>›</i><Link href="/occasions">Occasions</Link><i>›</i><span>{occasion.name}</span></nav><h1>{["Airport","Red carpet","Promo tour","Casual"].includes(occasion.name)?`Celebrity ${occasion.name.toLowerCase()} looks`:`${occasion.name} outfit ideas`}</h1><p>{occasion.description} {looksLabel} decoded piece by piece — and what each costs without the designer price.</p><div className={styles.heroStats}><div><b>{stats.looks}</b><span>Looks decoded</span></div>{stats.averageWorn!==null?<div><b>{inr.format(stats.averageWorn)}</b><span>Avg as worn</span></div>:null}{stats.averageSwap!==null?<div><b>{inr.format(stats.averageSwap)}</b><span>Avg swap</span></div>:null}{stats.swapFrom!==null?<div><b>{inr.format(stats.swapFrom)}</b><span>Cheapest look</span></div>:null}</div></div></header>
    <div className={styles.shell}>
      <section className={styles.calculator}><div><h2>When is your {occasionNoun(occasion.name)}?</h2><p>Indian delivery runs 4–9 days, and you&apos;ll want time to try it on and swap sizes. Tell us the date and we&apos;ll calculate your real deadline.</p></div><div className={styles.dateForm}><label>Event date<input type="date" value={eventDate} onChange={(event)=>setEventDate(event.target.value)}/></label></div><div className={`${styles.verdict} ${styles[verdict.tone]}`}><strong>{verdict.title}</strong><p>{verdict.body}</p><div><span>Event in<b>{verdict.days} days</b></span><span>Order by<b>{verdict.orderBy}</b></span><span>Typical delivery<b>4–9 days</b></span></div></div></section>
      {stats.looks?<section className={styles.section}><SectionHeading eyebrow="The guide" title={`What to actually wear to ${wearToPhrase(occasion.name)}`}/><div className={styles.guide}><p>{occasion.description}</p>{occasion.intro?.map((paragraph)=><p key={paragraph}>{paragraph}</p>)}{stats.garments[0]?<p>{stats.looks>=4?<>Across the {looksLabel} decoded here, <b>{stats.garments[0].name.toLowerCase()}</b> is the garment that comes up most often{stats.garments[1]?<>, followed by {stats.garments[1].name.toLowerCase()}</>:null}.</>:<>The {looksLabel} decoded here {stats.looks===1?"is":"are"} built around <b>{stats.garments.slice(0,3).map((garment)=>garment.name.toLowerCase()).join(", ")}</b>. That is too few to call a trend — it is what this archive currently holds.</>}</p>:null}{stats.wornBrands.length?<p>The labels worn across {stats.looks===1?"it":"them"}: {stats.wornBrands.join(", ")}.{stats.swapBrands.length?<> The alternatives we found come from {stats.swapBrands.join(", ")}.</>:null}</p>:null}{stats.averageSaving!==null&&stats.swapFrom!==null?<p>Across the looks priced on both sides, the average gap between the designer piece and its alternative is <b>{stats.averageSaving}%</b>, and the cheapest complete look here rebuilds for {inr.format(stats.swapFrom)}.</p>:null}<small>Written by <Link href="/authors/rabi"><b>Rabi</b></Link> · Based on {looksLabel}{checked?<> · Prices re-checked <time dateTime={stats.lastChecked??undefined}>{checked}</time></>:""}</small></div></section>:null}
      {stats.garments.length?<section className={styles.section}><SectionHeading eyebrow={stats.looks>=4?"The pattern":"In the archive"} title={stats.looks>=4?`What ${looksLabel} have in common`:`What ${looksLabel} contain${stats.looks===1?"s":""}`} body={stats.looks>=4?"Counted across the archive — not an impression, the actual tally.":`Counted across the ${looksLabel} decoded so far. Too few to call a pattern.`}/><div className={styles.patternGrid}><div className={styles.bars}><h3>{stats.looks>=4?"Garment worn most":"Garments worn"}</h3>{stats.garments.map((garment)=><div key={garment.name}><p><span>{garment.name}</span><b>{garment.count} {garment.count===1?"piece":"pieces"} · {Math.round(garment.count/stats.pieces*100)}%</b></p><i><b style={{width:`${garment.count/stats.garments[0].count*100}%`}}/></i></div>)}</div><div className={styles.panel}>{occasion.colours.length?<section><h3>Colours this occasion is dressed in</h3><div className={styles.palette}>{occasion.colours.map((colour)=><span key={colour.name}><i style={{background:colour.value}}/><small>{colour.name}</small></span>)}</div></section>:null}{stats.wornBrands.length?<section><h3>{stats.looks>=4?"Most repeated labels":"Labels worn"}</h3><p className={styles.tags}>{stats.wornBrands.map((brand)=><span key={brand}>{brand}</span>)}</p></section>:null}{stats.swapBrands.length?<section><h3>Where the swaps come from</h3><p className={styles.tags}>{stats.swapBrands.map((brand)=><span key={brand}>{brand}</span>)}</p></section>:null}</div></div></section>:null}
      {bands.length?<section className={styles.section}><SectionHeading eyebrow="By budget" title={`What ${occasionPhrase(occasion.name)} look costs`} body="Complete looks grouped by what you'd actually spend."/><div className={styles.budgetBands}>{bands.map((band)=><article key={band.cap}><p>Complete look under</p><h3>{inr.format(band.cap)}</h3><span>{band.looks} {band.looks===1?"look":"looks"} in this band</span><ul>{band.pieces.map((piece)=><li key={piece.name}>{piece.name} <b>{inr.format(piece.price)}</b></li>)}</ul><button type="button" onClick={()=>setBudget(band.cap)}>See looks →</button></article>)}</div></section>:null}
      <section className={styles.section}><SectionHeading eyebrow="The archive" title={`All ${looksLabel}`}/><div className={styles.archiveBar}><div>{[null,...bands.map((band)=>band.cap)].map((cap)=><button type="button" aria-pressed={budget===cap} onClick={()=>setBudget(cap)} key={cap??"all"}>{cap?`Under ${inr.format(cap)}`:"All"}</button>)}</div><select value={sort} onChange={(event)=>setSort(event.target.value as SortMode)} aria-label="Sort looks"><option value="new">Newest</option><option value="saving">Biggest saving</option><option value="cheap">Cheapest swap</option></select></div>{results.length?<div className={styles.grid}>{results.map((outfit)=><OutfitCard outfit={outfit} saved={saved.has(outfitSlug(outfit))} onSave={()=>saved.toggle(outfitSlug(outfit))} key={outfit.id}/>)}</div>:<div className={styles.empty}><h3>{budget?`Nothing under ${inr.format(budget)} yet`:"Nothing decoded here yet"}</h3><p>Nothing is decoded for this one yet. The occasions with looks in them are linked below.</p>{budget&&<button type="button" onClick={()=>setBudget(null)}>Show all</button>}</div>}</section>
      <section className={`${styles.section} ${styles.faq}`}><SectionHeading eyebrow="Asked a lot" title={`${occasion.name} questions`}/>{stats.garments.length?<details open><summary>What should a guest wear?</summary><p>{stats.looks>=4?<>The {looksLabel} decoded here lead with {stats.garments[0].name.toLowerCase()}{stats.garments[1]?` and ${stats.garments[1].name.toLowerCase()}`:""}. Tune the fabric weight and the jewellery to the time of day and to how much the event involves moving.</>:<>The {looksLabel} decoded here so far use {stats.garments.slice(0,2).map((garment)=>garment.name.toLowerCase()).join(" and ")}. That is a small sample — treat it as what is in this archive rather than a rule for the occasion.</>}</p></details>:null}{stats.averageWorn!==null&&stats.averageSwap!==null?<details><summary>How much should the complete outfit cost?</summary><p>The celebrity looks average {inr.format(stats.averageWorn)}, while the swaps average {inr.format(stats.averageSwap)}.{stats.swapFrom!==null?` A convincing complete look can start around ${inr.format(stats.swapFrom)}.`:""}</p></details>:null}{occasion.colours.length?<details><summary>Which colours suit this occasion?</summary><p>{occasion.colours.map((colour)=>colour.name).join(", ")} are the shades this occasion is traditionally dressed in. Use one as the dominant colour and keep the accessories quieter.</p></details>:null}<details><summary>How early should I order?</summary><p>Three weeks is comfortable. Two weeks is tight but workable. Inside ten days, prioritize in-stock items with express delivery.</p></details></section>
      {related.length?<section className={styles.related}><SectionHeading eyebrow="Nearby" title={`Other ${occasion.group.toLowerCase()} occasions`}/><div>{related.map((item)=><Link href={`/occasions/${occasionSlug(item)}`} key={item.id}>{item.stats.photos[0]?<Image src={photoSrc(item.stats.photos[0])} alt="" fill sizes="(max-width:1023px) 50vw, 25vw" unoptimized={servedAsIs(item.stats.photos[0])}/>:null}<span><b>{item.name}</b><small>{plural(item.stats.looks,"look")}{item.stats.swapFrom!==null?` · from ${inr.format(item.stats.swapFrom)}`:""}</small></span></Link>)}</div></section>:null}
    </div>
  </main>;
}

/**
 * Counted from today, so the deadline is real every day the page is read.
 *
 * This subtracted two instants and rounded, so the answer depended on the time
 * of day the page was opened and disagreed with the countdown on the occasions
 * hub by a day. Both measure whole Indian calendar days now.
 */
function deliveryVerdict(value:string){const days=daysUntilDay(value);const eventValue=dayValue(value);const order=eventValue===null?null:new Date(eventValue-14*86400000);const orderBy=order===null?"Choose a date":formatDay(order.toISOString().slice(0,10))??"Choose a date";if(!Number.isFinite(days))return{tone:"bad",title:"Choose a date",body:"Pick the day of the event and we'll work backwards from it.",days:0,orderBy};if(days<0)return{tone:"bad",title:"That date has passed",body:"Pick a future date and we'll work backwards from it.",days:0,orderBy};if(days>=28)return{tone:"ok",title:"You have plenty of time",body:`Order by ${orderBy} and you'll have room to try things on and exchange a size.`,days,orderBy};if(days>=14)return{tone:"warn",title:"Getting tight — order this week",body:"You have delivery time, but limited room for a size exchange.",days,orderBy};return{tone:"bad",title:"Express delivery or local shopping",body:"You are inside the comfortable online-ordering window.",days:Math.max(days,0),orderBy};}
function SectionHeading({eyebrow,title,body}:{eyebrow:string;title:string;body?:string}){return <div className={styles.sectionHeading}><p>{eyebrow}</p><h2>{title}</h2>{body&&<span>{body}</span>}</div>;}
function OutfitCard({outfit,saved,onSave}:{outfit:Outfit;saved:boolean;onSave:()=>void}){const cut=saving(outfit);return <article className={styles.card}><Link href={`/outfits/${outfitSlug(outfit)}`}><div><OutfitThumb outfit={outfit} sizes="(max-width:520px) 50vw, 25vw"/><span>{dateFmt.format(new Date(`${publishedDay(outfit)}T00:00:00`))}</span>{cut===null?null:<b>−{cut}%</b>}</div><section><h3>{outfit.celebrity}</h3><p>{outfit.event}</p><span><CardPrice {...cardPriceValues(outfit)} /></span></section></Link><button type="button" aria-pressed={saved} onClick={onSave}>{saved?"♥":"♡"}</button></article>;}
