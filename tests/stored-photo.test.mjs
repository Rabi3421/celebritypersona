import test from "node:test";
import assert from "node:assert/strict";
import { photoSrc, storedPhotoUrl } from "@/lib/stored-photo";
import { GET } from "../app/photos/[token]/[...path]/route.ts";

const BUCKET = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "celebritypersona-918fc.firebasestorage.app";
const TOKEN = "315b877c-0555-4c70-84b5-223909105635";
const stored = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/outfits%2Fa-look%2Fa-look-4-9079741e.webp?alt=media&token=${TOKEN}`;
const get = (token, path) => GET(new Request("https://x.test/"), { params: Promise.resolve({ token, path }) });

test("a stored photo is shown from this site, and the address leads back to the same file", () => {
  const src = photoSrc(stored);
  assert.equal(src, `/photos/${TOKEN}/outfits/a-look/a-look-4-9079741e.webp`);
  const [, , token, ...path] = src.split("/");
  assert.equal(storedPhotoUrl(token, path), stored);
});

test("anything else keeps its own address", () => {
  for (const src of [
    "/brand/logo.png",
    "https://example.com/a.webp",
    stored.replace(BUCKET, "another-bucket"),
    stored.replace(`&token=${TOKEN}`, ""),
    stored.replace("a-look-4", "a%20look"),
    stored.replace("a-look%2Fa", "%2E%2E%2Fa"),
  ]) assert.equal(photoSrc(src), src);
});

test("the route never fetches an address that is not a stored photo's", async (t) => {
  const fetched = t.mock.method(globalThis, "fetch", async () => { throw new Error("no"); });
  for (const [token, path] of [[TOKEN, [".."]], [TOKEN, ["outfits", "a?b"]], ["x&y=1", ["a.webp"]], [TOKEN, []]]) {
    assert.equal((await get(token, path)).status, 404);
  }
  assert.equal(fetched.mock.callCount(), 0);
});

test("only a whole image is cached; failures never are", async (t) => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => reply());
  const run = async (fn) => { reply = fn; return get(TOKEN, ["outfits", "a.webp"]); };

  const ok = await run(() => new Response("img", { headers: { "content-type": "image/webp" } }));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("cache-control"), /s-maxage=2592000/);

  for (const [fn, status] of [
    [() => new Response("", { status: 403 }), 404],
    [() => new Response("", { status: 503 }), 307],
    [() => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }), 404],
    [() => { throw new Error("timeout"); }, 307],
  ]) {
    const res = await run(fn);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
    if (status === 307) assert.equal(res.headers.get("location"), stored.replace("a-look%2Fa-look-4-9079741e", "a"));
  }
});
