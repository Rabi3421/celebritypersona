import { MongoClient, type Db } from "mongodb";
import { attachDatabasePool } from "@vercel/functions";
import { devWriteBlock, readOnlyDb } from "@/lib/dev-write-guard";
import { sharedConnection } from "@/lib/mongo-connection";

/**
 * One MongoClient for the whole process, cached on globalThis so that hot
 * reloads in development do not open a new connection pool every save.
 */

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB ?? "celebritypersona";

if (!uri) {
  throw new Error("MONGODB_URI is not set. Copy .env.example to .env.local.");
}

const globalForMongo = globalThis as typeof globalThis & {
  _mongoClientPromise?: Promise<MongoClient>;
};

const MONGODB_URI: string = uri;
const keepAcrossReloads = process.env.NODE_ENV !== "production";

/**
 * Connects on first use, reuses a good connection, and retries on the next
 * request after a failed one (lib/mongo-connection.ts). Gives up on a server
 * after 10 s rather than the driver's 30 s, so a hiccup shows quickly.
 *
 * The pool is sized for Vercel, where every function instance runs its own:
 *  - maxPoolSize 10 (the driver's default is 100). The cluster allows 500
 *    connections in all, so 100 per instance meant a handful of busy instances
 *    could exhaust it; 10 is plenty for one instance's concurrent requests.
 *  - maxIdleTimeMS 10 s: a connection nobody is using is closed instead of
 *    held until the instance dies.
 *  - attachDatabasePool keeps a suspending instance alive just long enough
 *    for those idle connections to close, rather than leaking them, which is
 *    what Vercel recommends for pooled clients. Outside Vercel it does nothing.
 * Seen before this change: 7,739 connections opened in 13.6 days at a few
 * dozen visitors a day.
 */
function connect() {
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 10_000, maxPoolSize: 10, maxIdleTimeMS: 10_000 });
  attachDatabasePool(mongo);
  return mongo.connect();
}

const client = sharedConnection(
  connect,
  keepAcrossReloads ? (pending) => (globalForMongo._mongoClientPromise = pending) : undefined,
  keepAcrossReloads ? globalForMongo._mongoClientPromise : undefined,
);

// Decided once per process: `next dev` against a remote database reads only
// (lib/dev-write-guard.ts). Null in production, where this is a no-op.
const writeBlock = devWriteBlock();
if (writeBlock) console.warn(`\n⚠  ${writeBlock}\n`);

export async function getDb(): Promise<Db> {
  const db = (await client()).db(dbName);
  return writeBlock ? readOnlyDb(db, writeBlock) : db;
}

export type AdminUser = {
  email: string;
  passwordHash: string;
  name?: string;
  createdAt: Date;
  lastLoginAt?: Date;
  /** Sessions signed in before this are refused: set by "Sign out
   *  everywhere" and by every password change. */
  sessionsValidAfter?: Date;
};

export async function adminUsers() {
  const db = await getDb();
  return db.collection<AdminUser>("adminUsers");
}
