// Run with: npm test   (node --test tests/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPersonClick } from "../lib/click-filter.ts";

const HOST = "www.celebritypersona.com";
const h = (values) => ({ get: (name) => values[name] ?? null });

test("click filter: a link on one of our pages counts", () => {
  assert.equal(isPersonClick(h({ "sec-fetch-site": "same-origin", "sec-fetch-user": "?1" }), "/outfits/a", HOST), true);
  assert.equal(isPersonClick(h({ "sec-fetch-site": "same-site" }), "/outfits/a", HOST), true);
});

test("click filter: the app opens links from outside a page, and only app links may", () => {
  assert.equal(isPersonClick(h({ "sec-fetch-site": "none", "sec-fetch-user": "?1" }), "/app/outfits/a", HOST), true);
  // A URL typed or pasted straight into a browser, or a headless browser sent to /go.
  assert.equal(isPersonClick(h({ "sec-fetch-site": "none", "sec-fetch-user": "?1" }), "/outfits/a", HOST), false);
  assert.equal(isPersonClick(h({ "sec-fetch-site": "none" }), "/app/outfits/a", HOST), false);
});

test("click filter: scripts, other sites and prefetches do not count", () => {
  assert.equal(isPersonClick(h({}), "/outfits/a", HOST), false);
  assert.equal(isPersonClick(h({ "sec-fetch-site": "cross-site", "sec-fetch-user": "?1" }), "/outfits/a", HOST), false);
  assert.equal(isPersonClick(h({ "sec-fetch-site": "same-origin", "sec-purpose": "prefetch;prerender" }), "/outfits/a", HOST), false);
  assert.equal(isPersonClick(h({ "sec-fetch-site": "same-origin", purpose: "prefetch" }), "/outfits/a", HOST), false);
});

test("click filter: an older browser without fetch metadata counts with our own referer only", () => {
  assert.equal(isPersonClick(h({ referer: `https://${HOST}/outfits/a` }), null, HOST), true);
  assert.equal(isPersonClick(h({ referer: "https://elsewhere.example/" }), null, HOST), false);
  assert.equal(isPersonClick(h({ referer: "not a url" }), null, HOST), false);
});
