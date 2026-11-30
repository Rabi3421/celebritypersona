// Module hooks for tests/app-api.test.mjs, registered on top of the "@/"
// alias hooks (tests/alias-hooks.mjs). They replace the three things the app
// API and the /go redirect touch that are not plain code:
//
//   @/lib/db/content    → an in-memory fixture archive (no MongoDB, ever)
//   @/lib/db/mutations  → records link clicks in memory
//   next/cache          → a small cache that honours keys, tags and
//                         revalidateTag, and JSON-serialises what it stores
//                         as Next's data cache does
//
// `next/server` is the real module; it only needs its ".js" spelled out
// under plain Node's ESM resolution.
const STUBS = {
  "@/lib/db/content": new URL("./content-stub.mjs", import.meta.url).href,
  "@/lib/db/mutations": new URL("./mutations-stub.mjs", import.meta.url).href,
  "next/cache": new URL("./next-cache-stub.mjs", import.meta.url).href,
};

export async function resolve(specifier, context, next) {
  if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true };
  if (specifier === "next/server") return next("next/server.js", context);
  return next(specifier, context);
}
