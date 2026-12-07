import {
  contacts,
  dataProtection,
  pending,
  grievanceOfficer,
  legalEntity,
  policyUpdated,
  site,
} from "@/lib/site-config";

/**
 * The six policy documents. Written against Indian law rather than generic
 * boilerplate: the DPDP Act 2023 and its 2025 Rules for privacy, the IT Rules
 * 2021 for grievance handling and takedowns, ASCI and the Consumer Protection
 * Act 2019 for affiliate disclosure, and the publicity-rights line drawn in
 * Titan Industries v Ramkumar Jewellers for celebrity imagery.
 *
 * This is a careful starting draft, not legal advice. Have a lawyer read it
 * before launch, and fill the PENDING details in site-config.ts.
 */

export type LegalBlock =
  | { type: "p"; text: string }
  | { type: "list"; items: string[] }
  | { type: "details"; rows: { label: string; value: string }[] }
  | { type: "note"; text: string };

export type LegalSection = { id: string; heading: string; blocks: LegalBlock[] };

export type LegalDoc = {
  slug: string;
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  lede: string;
  updated: string;
  sections: LegalSection[];
};

/**
 * How the operator is named in running prose.
 *
 * The DPDP Act requires the Data Fiduciary to be identifiable, and a policy
 * saying only "we are the Data Fiduciary" identifies nobody. Once the name is
 * filled in at site-config.ts it is stated outright; until then the sentence
 * falls back to describing the publisher rather than asserting a name we do
 * not have. Either way it never renders the PENDING marker at a reader.
 */
const individual = legalEntity.type === "individual";
const fiduciaryName = individual
  ? pending(legalEntity.name)
    ? `the individual who runs ${site.host}`
    : `${legalEntity.name}, the individual who runs ${site.host},`
  : pending(legalEntity.name)
    ? `the publisher of ${site.host}`
    : legalEntity.name;

/** "We" is the editorial voice of every policy; for a one-person site it has
 *  to be said plainly who that is. */
const weMeans = individual
  ? " CelebrityPersona is run by one person, not a company: where this policy says “we”, “us” or “our”, it means that individual."
  : "";

/**
 * The privacy and cookie policies changed for analytics (Google Analytics and
 * PostHog) after the shared policyUpdated date, so they carry their own. Set it
 * to the day these changes go live.
 */
const analyticsPolicyUpdated = "7 December 2026";

/** The identity rows every document that has to publish them shares. */
const addressLabel = individual ? "Address for legal notices" : "Registered address";

const publisherRows = [
  { label: "Published by", value: legalEntity.name },
  { label: "Operated as", value: individual ? "An individual (not a registered company)" : "A registered company" },
  { label: addressLabel, value: legalEntity.address },
  // Only a registration that exists: an individual has no CIN.
  ...(legalEntity.registration ? [{ label: "Registration", value: legalEntity.registration }] : []),
  { label: "Contact", value: contacts.general },
];

const grievanceRows = [
  { label: "Grievance Officer", value: grievanceOfficer.name },
  { label: "Email", value: grievanceOfficer.email },
  { label: "We aim to acknowledge within", value: grievanceOfficer.acknowledgeWithin },
  { label: "We aim to resolve within", value: grievanceOfficer.resolveWithin },
  { label: addressLabel, value: legalEntity.address },
];

export const legalDocs: LegalDoc[] = [
  {
    slug: "privacy",
    title: "Privacy Policy",
    description:
      "What CelebrityPersona collects, why, and the rights you have over it under India's Digital Personal Data Protection Act, 2023.",
    eyebrow: "Legal",
    h1: "Privacy policy",
    lede: "We collect very little, and we would rather tell you exactly what that is than hide it in nine pages of defined terms. This policy is written against India's Digital Personal Data Protection Act, 2023.",
    updated: analyticsPolicyUpdated,
    sections: [
      {
        id: "scope",
        heading: "1. What this covers",
        blocks: [
          {
            type: "p",
            text: `This policy covers ${site.domain} and any subdomain we run. It explains what personal data we handle when you read the site, save a look, or sign up for updates. In the language of the DPDP Act, ${fiduciaryName} is the Data Fiduciary and you are the Data Principal — which means we decide why and how your personal data is handled, and we answer for it.${weMeans}`,
          },
          {
            type: "details",
            rows: [
              ...publisherRows,
              { label: "Data protection contact", value: dataProtection.contact },
            ],
          },
          {
            type: "p",
            text: "You can read every page on this site without signing up or accepting analytics. Nothing below is required to browse, apart from the basic connection details every website receives (see section 2).",
          },
        ],
      },
      {
        id: "what-we-collect",
        heading: "2. What we collect",
        blocks: [
          { type: "p", text: "These, and no more than these." },
          {
            type: "list",
            items: [
              "If you sign up for updates: the email address you give us, and a record of your consent — when you signed up and confirmed, which signup form you used, the wording shown next to its button, and the IP address the request came from. We also note when we last emailed you and, if you leave, when and how. The signup form asks for nothing else, and there is no WhatsApp, SMS or phone list.",
              "If you save a look: the saved list itself, which is stored in your own browser and is not sent to us.",
              "Whenever you visit (server logs): like every website, our hosting provider receives your IP address, your browser's description of itself and the addresses you request, and keeps them in its server logs. This happens whether or not you accept analytics.",
              "Whenever you visit (visit count): so that we know how many people read the site, we count page views with Vercel Web Analytics whether or not you accept analytics. It records the page address (without anything after a ? or #), the page that referred you, your country, and your device, browser and operating system type. It sets no cookies and stores nothing in your browser. To tell visitors apart for one day, Vercel derives a hash from your request that is discarded after 24 hours, so a return visit on another day is not linked to this one. We do not count the editorial panel or the browsers of the people who run the site.",
              "Only if you accept analytics: the pages you open, the page that referred you, your browser, device type and screen size, and a short list of things you do here — opening a look or a celebrity page, searching (we record how many characters you typed and how many results came back, not the words; the search results page has your words in its address, and we remove them from the address before it is sent to analytics), saving or sharing a look, reporting a price, signing up for updates (that it happened, not your address), and clicking through to a shop. We also record how fast each page loaded and responded on your device (three speed measurements, as numbers only), so we can find and fix slow pages.",
              "This analytics data is linked to a random identifier stored in your browser, not to your name or email address. That makes it pseudonymous rather than anonymous: it lets us tell that the same browser came back, not who you are. We do not combine it with your email address, and we do not use it to build advertising profiles.",
              "If something on the site breaks (error reports): if you have accepted analytics, your browser reports the page address, your browser and operating system, and the error with the place in our code where it happened. Before a report leaves your browser, our code removes the private details we know can appear in addresses — sign-in and unsubscribe tokens, email addresses, search words and everything after a # — and strips email addresses, passwords and tokens it recognises from the error text. Error reports are not designed to collect what you type into forms.",
              "Errors on our own servers are reported whether or not you accept analytics. These reports are designed not to contain personal data and are not linked to you or your browser: they hold the page path without its query string, the kind of request and the error, and our code removes passwords, tokens, email addresses and query strings it recognises before they are sent. Automatic filtering cannot guarantee that every possible identifier is caught, so we review these reports only to fix faults.",
              "When you click through to a retailer: we count the click, recording the look, the piece, the retailer, the page it came from, and whether you were on a phone, tablet or computer (or in our app). That count does not store your IP address, a device identifier or any identifier for you. (If you have accepted analytics, the click is also recorded as one of the analytics actions above.)",
            ],
          },
          {
            type: "note",
            text: "We do not ask for your name, address, age, gender, payment details or government ID. If a form on this site ever asks for one of those, treat it as suspicious and tell us.",
          },
        ],
      },
      {
        id: "why",
        heading: "3. Why we collect it",
        blocks: [
          {
            type: "list",
            items: [
              "To send the updates you asked for, and nothing else, until you ask us to stop.",
              "To understand which looks and pages people actually use, so we decode more of what is wanted.",
              "To keep the site up, spot abuse, and diagnose faults.",
              "To meet our own legal obligations when we are required to keep a record.",
            ],
          },
          {
            type: "p",
            text: "We do not sell personal data. We do not build advertising profiles. We do not share your contact details with brands or retailers.",
          },
        ],
      },
      {
        id: "consent",
        heading: "4. Consent, and taking it back",
        blocks: [
          {
            type: "p",
            text: "Where we rely on your consent, that consent has to be free, specific, informed, unconditional and unambiguous, and it is given by a clear affirmative action. Ticking nothing and doing nothing is not consent.",
          },
          {
            type: "p",
            text: `You can withdraw consent at any time and it takes effect from then on. Use the unsubscribe link at the foot of any email we send, or write to ${dataProtection.contact}. Withdrawing is as easy as giving consent: no reason required, and no attempt to talk you out of it.`,
          },
          {
            type: "p",
            text: "Analytics, described in section 2, runs only if you choose Accept analytics. Until you choose, Google Analytics and PostHog are not loaded and nothing is sent to them; if you reject, they never load. To change your mind, use Analytics choices at the foot of any page. When you withdraw, our site immediately stops sending new analytics events, on the page you are on and in other open tabs of this site; the analytics cookies and browser storage are deleted, and analytics does not load on later visits. One limitation: an event that was already generated before you withdrew — for example a page view Google Analytics had queued a few seconds earlier — may still be delivered by the provider's own code. We remember your answer in your browser (see the Cookie Policy) so we do not ask on every page.",
          },
        ],
      },
      {
        id: "rights",
        heading: "5. Your rights",
        blocks: [
          {
            type: "p",
            text: "Under the DPDP Act you have five rights, and we will honour all five whether or not the Act is in force on the day you ask.",
          },
          {
            type: "list",
            items: [
              "Access: a summary of the personal data we hold about you and what we have done with it.",
              "Correction: have inaccurate or incomplete data fixed, completed or updated.",
              "Erasure: have your data deleted, unless a law requires us to keep it.",
              "Grievance redressal: a route to complain to us and get an answer.",
              "Nomination: nominate someone to exercise these rights for you if you die or become incapacitated.",
            ],
          },
          {
            type: "p",
            text: `Write to ${dataProtection.contact} to use any of them. We will respond within ${dataProtection.resolveWithin}.`,
          },
        ],
      },
      {
        id: "sharing",
        heading: "6. Who else sees it",
        blocks: [
          {
            type: "p",
            text: "Only the services that make the site work, and only the minimum each one needs.",
          },
          {
            type: "list",
            items: [
              "Our hosting and content delivery provider, which processes server logs.",
              "Vercel Web Analytics (Vercel, our hosting provider), which receives the visit count described in section 2. It uses no cookies or browser storage and no identifier that lasts beyond a day.",
              "Google Analytics (Google), which receives the page views and site actions listed in section 2 with a random browser identifier. Google uses your IP address to estimate your general location and states that Google Analytics 4 does not log or store IP addresses. In our Google Analytics property, Google signals, collection of user-provided data and ad personalisation are switched off, and the property is set to redact search words and email addresses from page addresses.",
              "PostHog, which receives the same analytics events and our error reports, linked to its own random browser identifier. We use PostHog's US cloud, and our project is set to discard IP addresses.",
              "Brevo, our email sending provider, if you subscribed: it receives your email address and the emails we send you, so that it can deliver them.",
              "Affiliate networks, when you click through to a retailer. They set their own attribution cookie and their own privacy policy applies from that point.",
            ],
          },
          {
            type: "p",
            text: "Some of these providers process data outside India — PostHog in the United States, Google in the United States and other countries, and Brevo, which is based in the European Union. Where that happens, it is governed by each provider's applicable data processing terms.",
          },
        ],
      },
      {
        id: "children",
        heading: "7. Children",
        blocks: [
          {
            type: "p",
            text: "The DPDP Act treats anyone under 18 as a child and requires verifiable parental consent before their data is processed. This site is written for adults doing their own shopping and we do not knowingly collect data from anyone under 18.",
          },
          {
            type: "p",
            text: `If you believe a child's data has reached us, write to ${dataProtection.contact} and we will delete it.`,
          },
        ],
      },
      {
        id: "retention",
        heading: "8. How long we keep it",
        blocks: [
          {
            type: "list",
            items: [
              `Subscription details: while you are subscribed. When you unsubscribe we stop emailing you straight away, and keep your address marked as unsubscribed, with the date, so that it is not emailed again by mistake. To have it deleted entirely, write to ${dataProtection.contact}.`,
              "Server logs: kept by our hosting provider for a limited period under its own log retention policy, then deleted.",
              "Visit counts (Vercel Web Analytics): kept for our Vercel plan's reporting period. They hold no identifier that lasts beyond a day.",
              "Google Analytics: event-level and user-level data is kept for 2 months. After that only aggregated reports remain.",
              "PostHog analytics events and error reports: for the data retention period of our PostHog plan, after which PostHog deletes them. They are linked only to the random browser identifier.",
              "Saved looks: they live in your browser, so clearing your browser data removes them and we never had a copy.",
            ],
          },
        ],
      },
      {
        id: "complaints",
        heading: "9. Complaints",
        blocks: [
          {
            type: "p",
            text: "Come to us first. If you are not satisfied with how we handled it, you can complain to the Data Protection Board of India, which is the statutory route under the DPDP Act.",
          },
          { type: "details", rows: grievanceRows },
        ],
      },
    ],
  },

  {
    slug: "terms",
    title: "Terms of Use",
    description:
      "The terms you accept by using CelebrityPersona: what the site is, what the prices mean, and what we are and are not responsible for.",
    eyebrow: "Legal",
    h1: "Terms of use",
    lede: "Short version: this is a magazine that happens to link to shops. Read the prices as journalism, not as an offer to sell you anything.",
    updated: policyUpdated,
    sections: [
      {
        id: "who",
        heading: "1. Who you are dealing with",
        blocks: [
          {
            type: "p",
            text: `${site.name} is published from India. By using the site you accept these terms. If you do not accept them, please do not use the site.`,
          },
          {
            type: "details",
            rows: publisherRows,
          },
        ],
      },
      {
        id: "what-this-is",
        heading: "2. What this site is",
        blocks: [
          {
            type: "p",
            text: "We identify what public figures wore at public events, price the pieces, and point at alternatives you can buy. We are an editorial publication. We are not a shop, a marketplace, or a reseller, and we hold no stock.",
          },
          {
            type: "p",
            text: "Every purchase you make happens on someone else's website, under their terms, their pricing, their delivery promise and their returns policy. Your contract is with them and not with us.",
          },
        ],
      },
      {
        id: "prices",
        heading: "3. What the prices mean",
        blocks: [
          {
            type: "p",
            text: "A price on this site is a record of what we saw at a retailer on the date we last checked, and every outfit page shows that date. It is not an offer, a quotation, or a promise that the price still holds.",
          },
          {
            type: "list",
            items: [
              "Retailers change prices without notice, and often.",
              "Stock sells out, sometimes within hours of us publishing.",
              "Original prices for designer pieces are our best assessment from public sources, and where we cannot confirm one we say so rather than guess.",
              "Always check the price on the retailer's own page before you buy.",
            ],
          },
        ],
      },
      {
        id: "swaps",
        heading: "4. Swaps are swaps",
        blocks: [
          {
            type: "p",
            text: "A swap is a different product from a different brand that we judge to be close on cut, fabric and silhouette. It is never the same item, it is never a counterfeit, and we never present it as either.",
          },
          {
            type: "p",
            text: "Naming a swap alongside a celebrity is reporting, not endorsement. No celebrity, brand or agency featured on this site has approved, sponsored or been consulted on any swap we suggest.",
          },
        ],
      },
      {
        id: "affiliate",
        heading: "5. Commission",
        blocks: [
          {
            type: "p",
            text: "Some outbound links earn us a commission if you buy. This never changes what you pay and never decides which swap we choose. The affiliate disclosure page sets out exactly how this works.",
          },
        ],
      },
      {
        id: "your-use",
        heading: "6. How you may use the site",
        blocks: [
          {
            type: "p",
            text: "Read it, share it, quote it with a link back. What you may not do:",
          },
          {
            type: "list",
            items: [
              "Scrape or bulk-copy our decodes, price data or images for republication.",
              "Present our work as your own, or strip our credits from it.",
              "Interfere with the site, probe it for vulnerabilities, or try to break it.",
              "Use the site to do anything unlawful under Indian law.",
            ],
          },
        ],
      },
      {
        id: "our-content",
        heading: "7. Our content",
        blocks: [
          {
            type: "p",
            text: "The decodes, the writing, the price research, the design and the code are ours and are protected by copyright. Photographs are a separate matter and are covered on the photo credits page.",
          },
        ],
      },
      {
        id: "liability",
        heading: "8. What we are responsible for",
        blocks: [
          {
            type: "p",
            text: "We take real care over accuracy, and we correct mistakes openly. But we cannot promise the site is free of error, that a price is still live, or that a retailer will deliver what it promised.",
          },
          {
            type: "p",
            text: "To the extent Indian law allows, we are not liable for losses arising from a retailer's pricing, stock, delivery, quality or conduct, or from a price on this site having moved since we checked it. Nothing here limits liability that cannot lawfully be limited.",
          },
        ],
      },
      {
        id: "law",
        heading: "9. Governing law and grievances",
        blocks: [
          {
            type: "p",
            text: "These terms are governed by the laws of India, and the courts of India have jurisdiction.",
          },
          {
            type: "p",
            text: "Complaints about content on this site go to the Grievance Officer named below, published in line with the Information Technology Rules, 2021. We aim to acknowledge and resolve every complaint within the timelines shown.",
          },
          { type: "details", rows: grievanceRows },
        ],
      },
    ],
  },

  {
    slug: "affiliate-disclosure",
    title: "Affiliate Disclosure",
    description:
      "How CelebrityPersona earns commission, why it never changes which swap we pick, and how we label paid links under ASCI guidelines.",
    eyebrow: "Legal",
    h1: "Affiliate disclosure",
    lede: "We earn a commission on some of the links on this site. Here is precisely how that works, what it costs you, and what it does not buy.",
    updated: policyUpdated,
    sections: [
      {
        id: "short",
        heading: "1. The short version",
        blocks: [
          {
            type: "list",
            items: [
              "Some links to retailers are affiliate links.",
              "If you buy through one, the retailer pays us a small percentage.",
              "You pay exactly the same price either way.",
              "No brand pays us to be chosen as a swap, and none can.",
            ],
          },
        ],
      },
      {
        id: "how",
        heading: "2. How an affiliate link works",
        blocks: [
          {
            type: "p",
            text: "When you click through to a retailer, an affiliate network records that you arrived from us, usually by setting a cookie in your browser. If you buy within that network's attribution window, the retailer pays us a percentage of the sale out of its own margin.",
          },
          {
            type: "p",
            text: "The retailer's price is the retailer's price. The commission is deducted from what they keep, not added to what you pay.",
          },
        ],
      },
      {
        id: "independence",
        heading: "3. What commission does not buy",
        blocks: [
          {
            type: "p",
            text: "This is the part that matters, so we will be blunt about it.",
          },
          {
            type: "list",
            items: [
              "A swap is chosen because it is the closest match we can find on cut, fabric and silhouette. Commission rate is not a factor in that decision.",
              "We link to retailers we have no affiliate relationship with whenever they have the better match, and that happens often.",
              "No brand can pay to appear on this site, to be named as a swap, or to be removed from a comparison.",
              "If a piece is bad, we say so, whether or not we earn on it.",
            ],
          },
        ],
      },
      {
        id: "labelling",
        heading: "4. How we label it",
        blocks: [
          {
            type: "p",
            text: "Every page carrying affiliate links says so in the footer, and outbound commercial links are marked. The Advertising Standards Council of India treats affiliate commission as a material connection that has to be disclosed, and we agree with that.",
          },
          {
            type: "p",
            text: "We use plain words. If something is an ad, it says ad. We do not bury the disclosure at the end of a hashtag stack.",
          },
        ],
      },
      {
        id: "social",
        heading: "5. On Instagram and YouTube",
        blocks: [
          {
            type: "p",
            text: "The same rules apply to our video decodes, following the ASCI influencer guidelines:",
          },
          {
            type: "list",
            items: [
              "A spoken disclosure inside the first ten seconds, not only a caption.",
              "A visible on-screen label, in a size you can actually read.",
              "For videos over two minutes, the label stays up for the whole video rather than flashing once.",
              "Gifted product, paid partnership and affiliate commission are all disclosed, even where a brand never asked us to post.",
            ],
          },
        ],
      },
      {
        id: "why",
        heading: "6. Why we are strict about this",
        blocks: [
          {
            type: "p",
            text: "Partly because Indian consumer law treats undisclosed paid promotion as a misleading advertisement, and the Central Consumer Protection Authority can impose penalties for one. Mostly because a site whose entire pitch is honest pricing cannot be coy about how it makes money.",
          },
        ],
      },
      {
        id: "ask",
        heading: "7. Ask us",
        blocks: [
          {
            type: "p",
            text: `If you want to know whether a specific link earns us anything, ask and we will tell you. Write to ${contacts.partnerships}.`,
          },
        ],
      },
    ],
  },

  {
    slug: "cookies",
    title: "Cookie Policy",
    description:
      "The cookies and browser storage CelebrityPersona uses, what each one is for, and how to turn them off.",
    eyebrow: "Legal",
    h1: "Cookies",
    lede: "We use very few. None of ours are advertising trackers, and the ones that matter most are set by the shops and affiliate networks you click through to, not by us.",
    updated: analyticsPolicyUpdated,
    sections: [
      {
        id: "ours",
        heading: "1. What we set",
        blocks: [
          {
            type: "list",
            items: [
              "Essential: no cookies for readers. The site sets no cookies of its own while you read it; it remembers your analytics choice in browser storage instead, described below. Apart from the Google Analytics cookies below, which are set only if you accept analytics, the only cookies on this site are for the person who runs it, when signing in to the editorial panel.",
              "Google Analytics, only if you accept analytics: two first-party cookies, _ga and one named _ga_ followed by an ID. They hold a random identifier so that a return visit is counted as the same browser, and by default they last up to two years. We use them only to count and understand visits; Google signals and ad personalisation are switched off, and we tell Google that advertising use is not consented to. If you withdraw, we delete them.",
              "PostHog, only if you accept analytics: no cookies. It keeps its identifier in browser storage instead, described below.",
            ],
          },
        ],
      },
      {
        id: "storage",
        heading: "2. Browser storage, not cookies",
        blocks: [
          {
            type: "p",
            text: "Saved looks are kept in your browser's local storage rather than sent to us. That means the list lives on the device you saved it on, we never receive a copy, and clearing your browser data erases it.",
          },
          {
            type: "p",
            text: "Your analytics choice is kept in local storage under cp_analytics_consent. It holds only your answer (accepted or rejected), its date and a version number, and it is essential: without it we would have to ask on every page. Clearing this site's data removes it, and we will ask again.",
          },
          {
            type: "p",
            text: "If you accept analytics, PostHog, which we use for analytics and error reports, keeps one entry in your browser's local storage, named ph_ followed by our project key and _posthog. It holds a random identifier, so that a return visit counts as the same browser, and details of the current session. PostHog also keeps three small entries in session storage for the current tab (its window identifier and session details), which are cleared when you close the tab. Nothing in it is shared with the shops you click through to. If you withdraw, we delete it; clearing this site's data removes it too.",
          },
        ],
      },
      {
        id: "affiliate",
        heading: "3. Affiliate cookies",
        blocks: [
          {
            type: "p",
            text: "Not every link to a retailer is an affiliate link. When you follow one that is, the affiliate network or the retailer usually records that the visit came from us so that a purchase can be credited to us — often with a cookie, and sometimes with an identifier carried in the link itself. Those records belong to them, are covered by their privacy policies rather than this one, and are typically kept for an attribution period they set.",
          },
          {
            type: "p",
            text: "Your browser's cookie and privacy settings can limit this tracking, although networks that record the referral in the link or on the retailer's own site may still credit the visit. Either way, it does not change the price you pay or stop you shopping.",
          },
        ],
      },
      {
        id: "control",
        heading: "4. Turning them off",
        blocks: [
          {
            type: "list",
            items: [
              "Analytics choices, at the foot of every page, turns analytics on or off. Turning it off deletes the Google Analytics cookies and PostHog's storage straight away.",
              "Every major browser lets you block or delete cookies and site data in its privacy settings.",
              "Rejecting analytics, or blocking or clearing its cookies and storage, is fine. The site works normally without them.",
              "Blocking local storage for this site stops saved looks from working, because the saved list lives there.",
            ],
          },
        ],
      },
      {
        id: "changes",
        heading: "5. Changes",
        blocks: [
          {
            type: "p",
            text: `If we add a cookie, this page changes first and the date at the top moves. Questions go to ${contacts.privacy}.`,
          },
        ],
      },
    ],
  },

  {
    slug: "dmca",
    title: "Copyright and Takedown",
    description:
      "How to report copyright infringement on CelebrityPersona, what your notice must contain, and the timelines we work to under the IT Rules, 2021.",
    eyebrow: "Legal",
    h1: "Copyright and takedown",
    lede: "If we have used something of yours without the right to, tell us and we will deal with it quickly. This is the route, and the timelines we hold ourselves to.",
    updated: policyUpdated,
    sections: [
      {
        id: "position",
        heading: "1. Our position",
        blocks: [
          {
            type: "p",
            text: "We publish from India, so the Copyright Act, 1957 and the Information Technology Rules, 2021 govern this, rather than the American DMCA that the page name borrows from. The practical effect is the same: a valid complaint gets acted on fast.",
          },
          {
            type: "p",
            text: "We would rather sort it out than argue. If you own an image we are using without your permission, say so and we will take it down, or credit it and use it only on the terms you set.",
          },
        ],
      },
      {
        id: "photographs",
        heading: "2. Photographs in particular",
        blocks: [
          {
            type: "p",
            text: "Photographs are the most likely issue on a site like this. Most of ours come from public social media posts, usually the featured person's own Instagram account, and the page names that source where we know it. A credit says where we found a photograph. It is not a claim that we hold a licence for it, and it does not mean the account owner or the photographer approved our use. Our photo credits page explains the sourcing.",
          },
        ],
      },
      {
        id: "filing",
        heading: "3. Sending a notice",
        blocks: [
          {
            type: "p",
            text: `Email ${contacts.copyright} with the subject line "Copyright notice". Include all of the following, because a notice missing these takes longer to act on:`,
          },
          {
            type: "list",
            items: [
              "The exact URL or URLs on this site where the work appears.",
              "A clear description of the work, and where the original can be seen.",
              "Proof that you own the rights, or authority to act for the owner.",
              "Your name, postal address, email and phone number.",
              "A statement that you believe in good faith that the use is not authorised.",
              "A statement that the information in your notice is accurate.",
            ],
          },
        ],
      },
      {
        id: "timeline",
        heading: "4. What happens next",
        blocks: [
          {
            type: "list",
            items: [
              `We aim to acknowledge your notice within ${grievanceOfficer.acknowledgeWithin}.`,
              "We review it, and where it is clearly valid we take the material down while we review rather than after.",
              `We aim to resolve it and write back within ${grievanceOfficer.resolveWithin}.`,
              "If we decline, we tell you why in writing rather than going silent.",
            ],
          },
        ],
      },
      {
        id: "counter",
        heading: "5. If we took something down wrongly",
        blocks: [
          {
            type: "p",
            text: "If your material was removed and you hold the rights or a valid licence, reply to the same address with your evidence. We restore quickly when we got it wrong, and we say publicly that we did on the corrections page where the error was visible.",
          },
        ],
      },
      {
        id: "repeat",
        heading: "6. Repeat infringement",
        blocks: [
          {
            type: "p",
            text: "If a contributor supplies infringing material more than once, we stop working with them. There is no third strike.",
          },
        ],
      },
      {
        id: "contact",
        heading: "7. Where to send it",
        blocks: [{ type: "details", rows: grievanceRows }],
      },
    ],
  },

  {
    slug: "photo-credits",
    title: "Photo Credits",
    description:
      "Where CelebrityPersona's photographs come from, how we credit them, and the line we draw between reporting a celebrity's outfit and implying an endorsement.",
    eyebrow: "Legal",
    h1: "Photo credits",
    lede: "Photographs are the one thing on this site we do not make ourselves. So here is where they come from, who owns them, and the line we will not cross with them.",
    updated: policyUpdated,
    sections: [
      {
        id: "source",
        heading: "1. Where the photographs come from",
        blocks: [
          {
            type: "p",
            text: "Most photographs of outfits on this site come from public posts on social media, chiefly the Instagram account of the person wearing the outfit, and sometimes from a brand's or designer's own posts. We keep a copy so that the page loads quickly.",
          },
          {
            type: "p",
            text: "We do not own these photographs and never present them as ours. Copyright stays with whoever holds it, which is usually the photographer or the brand that commissioned the shoot and is not always the account that posted it. Unless a page says otherwise, we do not claim to hold a licence for a photograph.",
          },
        ],
      },
      {
        id: "credit",
        heading: "2. How we credit",
        blocks: [
          {
            type: "list",
            items: [
              "Where we know where a photograph came from, the page names the source under it, for example “Instagram / @handle”.",
              "Where we have not yet confirmed the source, the page says so (“source not yet credited”) rather than inventing one.",
              "A credit tells you where we found the photograph. It is not a claim of permission or of a licence, and it does not mean the person, the photographer or the brand endorses us.",
              "If the owner of a photograph asks for a particular credit, we use their wording.",
              "If a credit is wrong, that is a correction like any other and gets logged as one.",
            ],
          },
        ],
      },
      {
        id: "personality",
        heading: "3. Reporting, not endorsement",
        blocks: [
          {
            type: "p",
            text: "Indian courts protect a celebrity's right to control the commercial use of their identity. In Titan Industries v Ramkumar Jewellers the Delhi High Court called this the right to control commercial use of human identity, and treated a jeweller's continued use of a star couple after the endorsement had lapsed as an infringement of it.",
          },
          {
            type: "p",
            text: "Courts have also recognised that news, commentary and criticism can use a celebrity's name or image without being commercial exploitation. We aim to stay on that side of the line: we report what a person wore and what it cost, and we do not suggest they endorse us, the retailers we link to, or any swap we name. If you represent someone featured here and think a page crosses that line, tell us and we will review it.",
          },
        ],
      },
      {
        id: "never",
        heading: "4. What we will not do",
        blocks: [
          {
            type: "list",
            items: [
              "Use a celebrity's face in an advertisement, a banner, or any paid promotion.",
              "Edit a photograph so it misrepresents what someone wore or how they looked.",
              "Imply that a person, brand or agency has approved a swap or partnered with us.",
              "Publish an image taken somewhere a person had a reasonable expectation of privacy.",
            ],
          },
        ],
      },
      {
        id: "removal",
        heading: "5. Asking us to remove a photograph",
        blocks: [
          {
            type: "p",
            text: `If you are the photographer, the agency, the subject, or acting for them, write to ${contacts.copyright}. Tell us the page and what the problem is. The copyright and takedown page sets out the full process and the timelines.`,
          },
          {
            type: "p",
            text: "Requests from the person in the photograph are taken as seriously as requests from the rights holder, even when the rights holder has no objection.",
          },
        ],
      },
      {
        id: "ask",
        heading: "6. Asking about a photograph",
        blocks: [
          {
            type: "p",
            text: `If you want to know where a particular photograph came from, or on what basis it is used here, write to ${contacts.copyright} with the page address and we will tell you.`,
          },
        ],
      },
    ],
  },
];

export const getLegalDoc = (slug: string) =>
  legalDocs.find((doc) => doc.slug === slug);
