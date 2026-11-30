// Stand-in for next/cache with the behaviour the app API relies on:
//  - unstable_cache returns the stored value until a tag on it is revalidated
//  - the stored value is JSON round-tripped, as Next's data cache does, so a
//    value that does not survive serialisation (Infinity, Date, undefined in
//    arrays) fails here the way it would in production
//  - revalidateTag(tag, { expire: 0 }) drops the entry, so the next read
//    rebuilds; any other profile marks it stale: one more stale read, then a
//    rebuild (stale-while-revalidate)
// Every revalidate call is recorded for the test to inspect.
const entries = new Map();

export const calls = { revalidatePath: [], revalidateTag: [] };

export function unstable_cache(fn, keyParts = [], options = {}) {
  const tags = options.tags ?? [];
  return async (...args) => {
    const key = JSON.stringify([...keyParts, ...args]);
    const hit = entries.get(key);
    if (hit && !hit.stale) return JSON.parse(hit.json);
    if (hit && hit.stale === "once") {
      entries.set(key, { ...hit, stale: true });
      return JSON.parse(hit.json);
    }
    const json = JSON.stringify(await fn(...args));
    entries.set(key, { json, tags, stale: false });
    return JSON.parse(json);
  };
}

export function revalidateTag(tag, profile) {
  calls.revalidateTag.push([tag, profile]);
  for (const [key, entry] of entries) {
    if (!entry.tags.includes(tag)) continue;
    if (profile && typeof profile === "object" && profile.expire === 0) entries.delete(key);
    else entries.set(key, { ...entry, stale: "once" });
  }
}

export function revalidatePath(path, type) {
  calls.revalidatePath.push([path, type]);
}

export function resetCache() {
  entries.clear();
  calls.revalidatePath.length = 0;
  calls.revalidateTag.length = 0;
}
