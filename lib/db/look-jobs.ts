import "server-only";
import { deleteObject, ref } from "firebase/storage";
import { uploaderStorage } from "@/lib/firebase";
import { getDb } from "@/lib/mongodb";
import { storageDeleteAllowed } from "@/lib/db-guard";
import { canCancel, INBOX_PHOTO, PROGRESS_LINES, STALE_RUNNING_MS, type LookJob, type LookJobProgress, type NewLookJob } from "@/lib/look-jobs";

/**
 * The queue behind "New look from links". One document per job in
 * `lookJobs`, keyed by its own random `id`. Nothing here touches outfits: the
 * runner creates the draft through its own route, and only after research.
 */
const jobs = async () => (await getDb()).collection<LookJob>("lookJobs");

export async function createLookJob(input: NewLookJob, createdBy: string): Promise<LookJob> {
  const now = new Date().toISOString();
  const job: LookJob = { ...input, status: "queued", createdAt: now, updatedAt: now, createdBy };
  const collection = await jobs();
  await collection.createIndex({ id: 1 }, { unique: true });
  await collection.insertOne({ ...job });
  return job;
}

/** Newest first; the page shows the most recent ones. */
export async function listLookJobs(limit = 50): Promise<LookJob[]> {
  return (await jobs()).find({}, { sort: { createdAt: -1 }, limit, projection: { _id: 0 } }).toArray();
}

export async function getLookJob(id: string): Promise<LookJob | null> {
  return (await jobs()).findOne({ id }, { projection: { _id: 0 } });
}

/** Drops a finished job's record only, leaving any photo it names in place (for a retry, which reuses it). */
export async function forgetLookJob(id: string): Promise<void> {
  await (await jobs()).deleteOne({ id, status: { $in: ["failed", "cancelled"] } });
}

/**
 * Stops a job the runner has not finished. A finished job is left alone.
 * A "Research again" round goes back to its draft, which is untouched.
 */
export async function cancelLookJob(id: string): Promise<boolean> {
  const now = new Date().toISOString();
  const collection = await jobs();
  const job = await collection.findOne({ id, status: { $in: ["queued", "running"] } });
  if (!job) return false;
  if (job.revise) return endRevision(job, "cancelled");
  const result = await collection.updateOne(
    { id, status: { $in: ["queued", "running"] } },
    { $set: { status: "cancelled", updatedAt: now, finishedAt: now } },
  );
  return result.modifiedCount === 1;
}

/**
 * Sends a researched draft back to the runner with the editor's directions.
 * Only a drafted job can go back, and only once at a time.
 */
export async function requestRevision(id: string, instructions: string, by: string): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await (await jobs()).updateOne(
    { id, status: "drafted", outfitId: { $exists: true }, revise: { $exists: false } },
    {
      $set: { status: "queued", revise: { instructions, requestedAt: now, by }, updatedAt: now },
      $unset: { startedAt: "", error: "", revisionError: "" },
    },
  );
  return result.modifiedCount === 1;
}

/**
 * Ends a "Research again" round that did not change the draft: the job goes
 * back to drafted, so the draft stays reviewable exactly as it was, and a
 * failure's reason is kept for the preview to show.
 */
async function endRevision(job: LookJob, outcome: "failed" | "cancelled", error?: string): Promise<boolean> {
  if (!job.revise) return false;
  const now = new Date().toISOString();
  const result = await (await jobs()).updateOne(
    { id: job.id, status: { $in: ["queued", "running"] } },
    {
      $set: { status: "drafted", updatedAt: now, ...(error ? { revisionError: error.slice(0, 500) } : {}) },
      $unset: { revise: "" },
      $push: { revisions: { ...job.revise, finishedAt: now, outcome } },
    },
  );
  return result.modifiedCount === 1;
}

/**
 * Removes a job from the list, and its inbox photo with it unless a draft was
 * made from the job (the draft may still be using that photo). Refuses a job
 * that is still waiting or running: cancel it first.
 */
export async function removeLookJob(id: string): Promise<boolean> {
  const collection = await jobs();
  const job = await collection.findOne({ id });
  if (!job || canCancel(job.status)) return false;
  await collection.deleteOne({ id });
  const path = job.photo?.path;
  if (path && !job.outfitId && INBOX_PHOTO.test(path) && storageDeleteAllowed(path)) {
    try {
      await deleteObject(ref(await uploaderStorage(), path));
    } catch {
      // Already gone; an orphaned inbox photo is untidy, not harmful.
    }
  }
  return true;
}

/**
 * For the runner: takes the oldest waiting job (or one a runner claimed long
 * ago and never finished) and marks it running, atomically, so two runners
 * can never research the same look.
 */
export async function claimLookJob(now = new Date()): Promise<LookJob | null> {
  const at = now.toISOString();
  const stale = new Date(now.getTime() - STALE_RUNNING_MS).toISOString();
  return (await jobs()).findOneAndUpdate(
    { $or: [{ status: "queued" }, { status: "running", startedAt: { $lt: stale } }] },
    { $set: { status: "running", startedAt: at, updatedAt: at }, $unset: { error: "", progress: "" } },
    { sort: { createdAt: 1 }, returnDocument: "after", projection: { _id: 0 } },
  );
}

/** The job, if it is still running — the editor may have cancelled it meanwhile. */
export async function runningLookJob(id: string): Promise<LookJob | null> {
  return (await jobs()).findOne({ id, status: "running" }, { projection: { _id: 0 } });
}

/**
 * Adds the runner's latest terminal lines to a running job, keeping the last
 * PROGRESS_LINES. False when the job is not running any more (cancelled).
 */
export async function appendLookJobProgress(id: string, lines: LookJobProgress["lines"], status?: string): Promise<boolean> {
  const now = new Date().toISOString();
  const result = await (await jobs()).updateOne(
    { id, status: "running" },
    {
      $push: { "progress.lines": { $each: lines, $slice: -PROGRESS_LINES } },
      $set: { "progress.updatedAt": now, ...(status !== undefined ? { "progress.status": status } : {}) },
    },
  );
  return result.matchedCount === 1;
}

/** A job's live terminal, for the admin panel to poll. */
export async function lookJobProgress(id: string): Promise<Pick<LookJob, "status" | "progress" | "outfitId"> | null> {
  return (await jobs()).findOne({ id }, { projection: { _id: 0, status: 1, progress: 1, outfitId: 1 } });
}

export async function failLookJob(id: string, error: string) {
  const now = new Date().toISOString();
  // A failed "Research again" leaves its draft as it was, still reviewable.
  const job = await (await jobs()).findOne({ id, status: "running" }, { projection: { _id: 0 } });
  if (job?.revise) {
    await endRevision(job, "failed", error);
    return;
  }
  await (await jobs()).updateOne(
    { id, status: "running" },
    { $set: { status: "failed", error: error.slice(0, 500), updatedAt: now, finishedAt: now } },
  );
}

/** Marks a job drafted. `photo` is where the draft filed the job's photo: the
 *  inbox copy is gone by then, so the queue's thumbnail follows it. */
export async function draftedLookJob(
  id: string,
  outfitId: number,
  findings: NonNullable<LookJob["findings"]>,
  photo?: { url: string; path: string },
) {
  const now = new Date().toISOString();
  await (await jobs()).updateOne(
    { id },
    { $set: { status: "drafted", outfitId, findings, ...(photo ? { photo } : {}), updatedAt: now, finishedAt: now } },
  );
}

/**
 * A "Research again" round that improved its draft. The new findings replace
 * the old; a check the editor already confirmed stays confirmed when the new
 * research raises it again word for word.
 */
export async function revisedLookJob(job: LookJob, findings: NonNullable<LookJob["findings"]>) {
  if (!job.revise) return;
  const now = new Date().toISOString();
  const kept = (job.findings?.cleared ?? []).filter((item) => findings.checks.includes(item.check));
  await (await jobs()).updateOne(
    { id: job.id },
    {
      $set: { status: "drafted", findings: { ...findings, cleared: kept }, updatedAt: now, finishedAt: now },
      $unset: { revise: "", revisionError: "" },
      $push: { revisions: { ...job.revise, finishedAt: now, outcome: "revised" } },
    },
  );
}

/** Jobs that finished (drafted or failed) since `since`, for the Slack alerts. */
export async function finishedLookJobs(since: Date): Promise<LookJob[]> {
  return (await jobs())
    .find(
      { status: { $in: ["drafted", "failed"] }, finishedAt: { $gte: since.toISOString() } },
      { sort: { finishedAt: 1 }, limit: 50, projection: { _id: 0 } },
    )
    .toArray();
}

/** The research job behind an outfit, if it was made from one. */
export async function lookJobForOutfit(outfitId: number): Promise<LookJob | null> {
  return (await jobs()).findOne({ outfitId }, { sort: { finishedAt: -1 }, projection: { _id: 0 } });
}

/** Marks one of a job's checks as confirmed by the editor, or opens it again. */
export async function setCheckCleared(jobId: string, check: string, cleared: boolean, by: string) {
  const collection = await jobs();
  const job = await collection.findOne({ id: jobId }, { projection: { _id: 0 } });
  if (!job?.findings?.checks.includes(check)) return false;
  const rest = (job.findings.cleared ?? []).filter((item) => item.check !== check);
  const next = cleared ? [...rest, { check, by, at: new Date().toISOString() }] : rest;
  await collection.updateOne({ id: jobId }, { $set: { "findings.cleared": next, updatedAt: new Date().toISOString() } });
  return true;
}

/** Every Instagram post a job was ever queued for, so the scout skips them. */
export async function queuedPosts(): Promise<string[]> {
  return (await jobs()).distinct("instagramUrl");
}

/**
 * The research runner checks in every time it asks for work (about once a
 * minute while it is on). The queue page uses this to say plainly when a look
 * is waiting only because the runner on the editor's computer is off.
 */
export async function noteRunnerSeen(now = new Date()) {
  await (await getDb())
    .collection<{ id: string; lastSeenAt: string }>("runnerStatus")
    .updateOne({ id: "looks" }, { $set: { lastSeenAt: now.toISOString() } }, { upsert: true });
}

export async function runnerLastSeen(): Promise<Date | null> {
  const row = await (await getDb()).collection<{ id: string; lastSeenAt: string }>("runnerStatus").findOne({ id: "looks" });
  return row ? new Date(row.lastSeenAt) : null;
}
