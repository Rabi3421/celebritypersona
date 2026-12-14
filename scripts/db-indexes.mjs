/**
 * The query indexes the site's hot paths rely on: check them, and create any
 * that are missing.
 *
 *   npm run db:indexes                              read-only: each index, present or missing
 *   npm run db:indexes -- --create                  creates the missing ones (local databases only)
 *   npm run db:indexes -- --create --i-know-this-is-prod
 *                                                   creates them on production — after approval
 *
 * Only adds; never drops or changes an index. Running it again when they all
 * exist changes nothing. The connection string is read from the environment
 * and never printed.
 */

import { MongoClient } from "mongodb";
import { fileURLToPath } from "node:url";
import { assertWritable } from "../lib/prod-guard.ts";

export const INDEXES = [
  {
    collection: "outfits",
    key: { "items.id": 1 },
    name: "items_id",
    why: "/go/[pieceId]: finds the one look holding a piece (getOutfitByPieceId) instead of reading every look",
  },
  {
    collection: "linkClicks",
    key: { at: 1 },
    name: "at",
    why: "click reports and the revenue screen read a date range (getRecentLinkClicks, the daily report)",
  },
  {
    collection: "linkClicks",
    key: { pieceId: 1, at: -1 },
    name: "pieceId_at",
    why: "/go/[pieceId]: recordLinkClick looks for the same link clicked in the last 30 seconds before counting another",
  },
];

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const create = process.argv.includes("--create");
  const uri = process.env.MONGODB_URI;
  if (!uri?.trim()) {
    console.error("MONGODB_URI is not set. Run with --env-file=.env");
    process.exit(1);
  }
  if (create) assertWritable(`create ${INDEXES.length} query indexes`);

  const client = await new MongoClient(uri, { serverSelectionTimeoutMS: 10000 }).connect();
  try {
    const db = client.db(process.env.MONGODB_DB ?? "celebritypersona");
    console.log(`database: ${db.databaseName}\n`);
    for (const spec of INDEXES) {
      const collection = db.collection(spec.collection);
      const existing = (await collection.indexes().catch(() => [])).find((index) => sameKey(index.key, spec.key));
      const label = `${spec.collection} ${JSON.stringify(spec.key)}`;
      if (existing) {
        console.log(`✓ ${label} — present (${existing.name})`);
        continue;
      }
      if (!create) {
        console.log(`✗ ${label} — missing · ${spec.why}`);
        continue;
      }
      const name = await collection.createIndex(spec.key, { name: spec.name });
      console.log(`+ ${label} — created (${name}) · ${spec.why}`);
    }
    if (!create) console.log("\nRead-only check: nothing was changed.");
  } finally {
    await client.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
