// A small archive covering every state the app API has to get right: a fully
// decoded look with affiliate, sold-out, dead and budget links; a legacy look
// with no piece ids and no photo; a draft; a "published" look with nothing
// priced (which the site treats as unpublished); and 25 plain looks to page
// through. Nothing here is real data.
const photo = (n) => ({
  url: `https://firebasestorage.googleapis.com/v0/b/test-bucket/o/outfits%2F${n}.webp?alt=media&token=t${n}`,
  path: `outfits/${n}.webp`,
});

const link = (retailer, url, extra = {}) => ({ retailer, url, network: "none", status: "ok", ...extra });

export const ADITI = "aditi-rao-hydari-ivory-co-ord";
export const KAYADU = "kayadu-lohar-navy-saree";
export const DRAFT = "draft-person-secret-look";
export const EMPTY = "empty-look";
export const AFFILIATE_URL = "https://aff.example/track?u=coord";

const decoded = {
  id: 1,
  celebrity: "Aditi Rao Hydari",
  event: "Heeramandi premiere",
  occasion: "Red carpet",
  occasions: ["Wedding guest"],
  date: "2026-11-20",
  publishedAt: "2026-11-20T10:00:00.000Z",
  worn: 0,
  swap: 0,
  status: "published",
  slug: ADITI,
  // Editorial and SEO fields the app must never receive.
  seoTitle: "Aditi Rao Hydari Ivory Co-ord by Anita Dongre",
  seoDescription: "SEO description",
  primaryKeyword: "aditi ivory co-ord",
  secondaryKeywords: ["anita dongre co-ord"],
  slugLockedAt: "2026-11-21",
  faqs: [{ question: "Q?", answer: "A." }],
  contentChangedAt: "2026-11-21",
  photoCredit: "Instagram / @aditiraohydari",
  images: [
    { ...photo(1), credit: "Instagram / @aditiraohydari", alt: "Aditi Rao Hydari in an ivory co-ord" },
    { ...photo(2) },
  ],
  notes: ["Ivory chanderi, worn loose.", "  "],
  items: [
    {
      id: "p-aditi-coord",
      name: "Meadowfern Co-ord",
      wornBrand: "Anita Dongre",
      worn: 32000,
      wornLink: link("Anita Dongre", "https://anitadongre.example/coord", { network: "cuelinks", affiliateUrl: AFFILIATE_URL }),
      swapBrand: "Libas",
      swap: 2999,
      swapLink: link("Myntra", "https://myntra.example/libas"),
      budgetSwaps: [
        { brand: "Fabindia", price: 2200, link: link("Fabindia", "https://fabindia.example/set") },
        { brand: "Max", price: 899, link: link("Max", "https://max.example/set", { status: "dead" }) },
      ],
      note: "Chanderi, relaxed fit.",
      hotspot: { x: 40, y: 55 },
      category: "co-ord",
      colours: ["ivory"],
    },
    {
      id: "p-aditi-heels",
      name: "Block heels",
      swapBrand: "Bata",
      swap: 1499,
      swapLink: link("Bata", "https://bata.example/heels", { status: "sold_out" }),
    },
  ],
};

const legacy = {
  id: 2,
  celebrity: "Kayadu Lohar",
  event: "Diwali at home",
  occasion: "Festival",
  date: "2026-11-10",
  worn: 45000,
  swap: 0,
  slug: KAYADU,
  items: [{ name: "Navy saree", wornBrand: "Ri Ritu Kumar", worn: 45000, wornUrl: "https://riritukumar.example/saree" }],
};

const draft = {
  id: 3,
  celebrity: "Draft Person",
  event: "Secret look",
  occasion: "Red carpet",
  date: "2026-11-25",
  worn: 0,
  swap: 0,
  status: "draft",
  slug: DRAFT,
  images: [photo(3)],
  items: [{ id: "p-draft", name: "Gown", wornBrand: "Label", worn: 90000, swapBrand: "High street", swap: 3000, swapLink: link("Shop", "https://shop.example/gown") }],
};

const empty = {
  id: 4,
  celebrity: "Nobody Yet",
  event: "Unpriced",
  occasion: "Airport",
  date: "2026-11-24",
  worn: 0,
  swap: 0,
  status: "published",
  slug: EMPTY,
  items: [{ id: "p-empty", name: "Top" }],
};

const CELEBS = ["Tejasswi Prakash", "Ishita Dutta", "Juhi Bhatt"];
const OCCASIONS = ["Wedding guest", "Airport", "Party"];

const generated = Array.from({ length: 25 }, (_, i) => ({
  id: 10 + i,
  celebrity: CELEBS[i % 3],
  event: `Event ${i + 1}`,
  occasion: OCCASIONS[i % 3],
  date: `2026-10-${String(i + 1).padStart(2, "0")}`,
  worn: 0,
  swap: 0,
  slug: `gen-look-${i + 1}`,
  photoCredit: `Instagram / @gen${i + 1}`,
  images: [photo(100 + i)],
  items: [
    {
      id: `p-gen-${i + 1}`,
      name: "Dress",
      wornBrand: "Designer",
      worn: 10000 + i * 1000,
      wornLink: link("Designer", `https://designer.example/${i + 1}`),
      swapBrand: "High street",
      swap: 1000 + ((i * 7) % 25) * 100,
      swapLink: link("Store", `https://store.example/${i + 1}`),
    },
  ],
}));

export const PUBLISHED_COUNT = 2 + generated.length;

export function makeArchive() {
  return {
    outfits: structuredClone([decoded, legacy, draft, empty, ...generated]),
    redirects: { "old-aditi-slug": ADITI, "old-draft-slug": DRAFT },
  };
}
