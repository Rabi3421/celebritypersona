import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pagesToWarm, warmPages } from "@/lib/warm-pages";
import { site } from "@/lib/site-config";

test("edited pages come first, once each, and the list stays short", () => {
  const pages = pagesToWarm(["/outfits/a", "/celebrities/b", "/outfits/a", "/outfits", "//elsewhere.example", "https://elsewhere.example"]);
  assert.deepEqual(pages, ["/outfits/a", "/celebrities/b", "/outfits", "/", "/celebrities", "/occasions", "/trending"]);
  assert.equal(pagesToWarm(Array.from({ length: 200 }, (_, i) => `/outfits/${i}`)).length, 20);
});

test("every page is asked for on this site, a few at a time, and a failure stops nothing", async () => {
  const asked = [];
  let open = 0;
  let most = 0;
  const request = async (url) => {
    asked.push(url);
    most = Math.max(most, ++open);
    await new Promise((done) => setTimeout(done, 2));
    open--;
    if (asked.length === 2) throw new Error("offline");
    return new Response("page");
  };
  const pages = pagesToWarm(["/outfits/a", "/celebrities/b"]);
  await warmPages(pages, { request, settleMs: 0 });
  assert.deepEqual([...asked].sort(), pages.map((path) => `${site.url}${path}`).sort());
  assert.ok(most <= 3);
});

test("the functions run in one region, next to the database in Mumbai", () => {
  // Hobby allows a single region; a second one fails the deployment.
  assert.deepEqual(JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).regions, ["bom1"]);
});
