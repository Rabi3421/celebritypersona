/**
 * The research runner for "New look from links".
 *
 *     npm run looks:runner            keep running: check for jobs every minute
 *     npm run looks:runner -- --once  research at most one job, then stop
 *     npm run looks:runner -- --try <instagram link> <buying link> [photo file]
 *                                     research one look and save the result to a
 *                                     file, without the site: to judge quality
 *
 * Runs on the editor's own computer because that is where Claude Code is
 * signed in to the editor's Claude subscription. For each job it:
 *   1. claims it from the site (POST /api/runner/looks/claim);
 *   2. downloads the real photo and writes the job and site context to a
 *      private temporary folder;
 *   3. runs `claude -p` there with web search, web fetch and file reading only
 *      (no shell, no file writing), following docs/look-research/prompt.md;
 *   4. checks the JSON it returns against the same rules the site uses, and
 *      asks Claude to fix it once if it does not pass;
 *   5. runs the editor's SEO checklist on it (keyword in the slug, the first
 *      paragraph and the description, pieces the text mentions, occasions)
 *      and asks Claude to fix what fails, once;
 *   6. sends it to the site, which validates it again and saves a DRAFT.
 * "Research again" jobs carry the editor's directions and the draft as it
 * stands; Claude improves that draft and the site rewrites it in place.
 * Nothing it does can publish a look.
 *
 * Settings (optional):
 *   LOOKS_SITE_URL      default https://www.celebritypersona.com
 *   LOOKS_RUNNER_TOKEN  default: read from %USERPROFILE%\.celebritypersona-monitor\looks-runner-token
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { extractJson, researchProblems, researchSchema, type LookResearch } from "@/lib/look-research";
import { researchSeoProblems } from "@/lib/look-research-seo";
import type { LookJob } from "@/lib/look-jobs";
import { PIECE_CATEGORIES, PIECE_COLOUR_NAMES } from "@/lib/taxonomy";
import { readProducts } from "./shop-reader";
import {
  Tally,
  banner,
  block,
  bold,
  clearStatus,
  clip,
  cyan,
  dashboardJob,
  dashboardQueue,
  dashboardToday,
  describeTool,
  dim,
  elapsed,
  green,
  italic,
  log,
  notify,
  record,
  red,
  researchCard,
  saveSummary,
  setStatus,
  startDashboard,
  startRecording,
  stepLine,
  stopDashboard,
  stopRecording,
  todayLine,
  todayStats,
  yellow,
  type QueueItem,
  type RunSummary,
} from "./runner-ui";

const SITE = (process.env.LOOKS_SITE_URL ?? "https://www.celebritypersona.com").replace(/\/$/, "");
const TOKEN_FILE = join(homedir(), ".celebritypersona-monitor", "looks-runner-token");
const ONCE = process.argv.includes("--once");
/** Full-screen view: queue, today's totals and the live feed (npm run looks:dashboard). */
const DASHBOARD = process.argv.includes("--dashboard");
const QUEUE_EVERY_MS = 20_000;
const IDLE_MS = 60_000;
/** One look's research; past this the run is stopped and the job marked failed. */
const CLAUDE_TIMEOUT_MS = 25 * 60_000;
const PROMPT = join(process.cwd(), "docs", "look-research", "prompt.md");
/** Added after PROMPT for "Research again". */
const REVISE_PROMPT = join(process.cwd(), "docs", "look-research", "revise-prompt.md");
const REPO = process.cwd().split("\\").join("/");

/**
 * Claude Code's own program. npm installs it as claude.exe behind a .cmd shim;
 * starting the program itself avoids a shell, so no argument is ever re-parsed.
 */
const CLAUDE = (() => {
  const exe = join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  return process.platform === "win32" && existsSync(exe) ? exe : "claude";
})();

/**
 * The one command Claude may run: `./shop <product link>`, which reads a product
 * page with this computer's Chrome (scripts/shop-reader.ts) and prints what it
 * says. Claude Code runs commands in Git Bash, hence a POSIX script.
 */
const SHOP_SCRIPT = `#!/bin/sh
exec node "${REPO}/node_modules/tsx/dist/cli.mjs" "${REPO}/scripts/shop-reader.ts" product "$1"
`;

type Context = { celebrities: string[]; occasions: string[]; takenSlugs: string[]; keywordsInUse: string[] };
/** Sent with a "Research again" job; see the claim route. */
type Revision = { instructions: string; draft: unknown; failing: string[]; photo?: { url: string; path: string } };

function token(): string {
  const value = (process.env.LOOKS_RUNNER_TOKEN ?? (existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, "utf8") : "")).trim();
  if (!value) {
    console.error(`No runner token. Put it in ${TOKEN_FILE} (or LOOKS_RUNNER_TOKEN).`);
    process.exit(1);
  }
  return value;
}

const TOKEN = ["--try"].some((flag) => process.argv.includes(flag)) ? "" : token();

async function site(path: string, body?: unknown) {
  const response = await fetch(`${SITE}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) throw new Error(`${path} answered 404: the token is wrong, or LOOKS_RUNNER_TOKEN is not set on the site.`);
  return response;
}

type Envelope = { result: string; session_id: string; is_error?: boolean; subtype?: string; total_cost_usd?: number; num_turns?: number };

/** One line of `claude -p --output-format stream-json`, as far as the runner reads it. */
type StreamBlock =
  | { type: "thinking"; thinking?: string }
  | { type: "text"; text?: string }
  | { type: "tool_use"; id: string; name: string; input?: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; is_error?: boolean; content?: unknown };
type StreamEvent = { type: string; message?: { content?: StreamBlock[] } };

/**
 * Runs `claude -p` in `cwd` with the prompt on stdin and returns its final
 * envelope. Claude's output is streamed (stream-json) so every step it takes —
 * thinking, searches, pages, shop reads — is shown live as it happens.
 */
function claude(cwd: string, prompt: string, tally: Tally, label: string, resume?: string): Promise<Envelope> {
  const args = [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    // Only the shop reader may be run; no other command, no file writing.
    "--allowedTools", "WebSearch,WebFetch,Read,Bash(./shop:*)",
    "--disallowedTools", "Write,Edit,NotebookEdit",
    "--max-turns", "80",
    ...(resume ? ["--resume", resume] : []),
  ];
  const started = Date.now();
  const pending = new Map<string, string>();
  let doing = "starting up";
  const show = () => setStatus(`${label} · step ${tally.steps} · ${doing}`);
  setStatus(`${label} · starting up`, true);

  const onEvent = (event: StreamEvent) => {
    if (event.type === "assistant") {
      for (const block of event.message?.content ?? []) {
        if (block.type === "thinking" && block.thinking) {
          log(`    ${dim(`💭 ${italic(clip(block.thinking, 150))}`)}`);
          doing = "thinking";
        } else if (block.type === "text" && block.text?.trim()) {
          log(`    💬 ${clip(block.text, 150)}`);
          doing = "writing";
        } else if (block.type === "tool_use") {
          const step = describeTool(block.name, block.input ?? {});
          tally.add(step);
          pending.set(block.id, `${step.verb} ${step.detail}`);
          log(stepLine(step, tally.steps));
          doing = `${step.verb} ${step.detail}`;
        }
      }
      show();
    } else if (event.type === "user") {
      for (const block of event.message?.content ?? []) {
        if (block.type !== "tool_result") continue;
        const what = pending.get(block.tool_use_id);
        pending.delete(block.tool_use_id);
        if (block.is_error) {
          tally.failed++;
          const text = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
          log(`       ${red("✗")} ${dim(clip(`${what ?? "step"} failed: ${text}`, 140))}`);
        }
      }
      doing = "thinking";
      show();
    }
  };

  return new Promise((resolve, reject) => {
    // No shell: the arguments reach Claude exactly as written above, and the
    // prompt travels on stdin, never the command line.
    const child = spawn(CLAUDE, args, { cwd, windowsHide: true });
    let buffer = "";
    let err = "";
    let envelope: Envelope | undefined;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Claude did not finish within ${CLAUDE_TIMEOUT_MS / 60000} minutes.`));
    }, CLAUDE_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("{")) continue;
        let event: StreamEvent;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        record("claude.jsonl", `${line}\n`);
        if (event.type === "result") envelope = event as unknown as Envelope;
        else onEvent(event);
      }
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      clearStatus();
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearStatus();
      if (!envelope) {
        reject(new Error(`Claude exited ${code}: ${(err || buffer).trim().split(/\r?\n/).slice(-3).join(" ").slice(0, 300)}`));
        return;
      }
      tally.cost += envelope.total_cost_usd ?? 0;
      tally.turns += envelope.num_turns ?? 0;
      if (envelope.is_error) {
        reject(new Error(`Claude stopped (${envelope.subtype ?? "error"}): ${String(envelope.result ?? "").slice(0, 300)}`));
        return;
      }
      log(`  ${green("✓")} ${label} done in ${bold(elapsed(Date.now() - started))} ${dim(`· ${tally.summary()}`)}`);
      resolve(envelope);
    });
    child.stdin.end(prompt);
  });
}

/** Parses and checks a reply; returns the research or the problems. */
function check(reply: string): { research?: LookResearch; problems?: string[] } {
  let raw: unknown;
  try {
    raw = extractJson(reply);
  } catch (error) {
    return { problems: [error instanceof Error ? error.message : "No JSON in the reply."] };
  }
  const parsed = researchSchema.safeParse(raw);
  return parsed.success ? { research: parsed.data } : { problems: researchProblems(parsed.error) };
}

const fixPrompt = (problems: string[]) =>
  `Your JSON did not pass the site's checks:\n- ${problems.join("\n- ")}\n\n` +
  "Fix exactly these problems (look things up again if you need to; never invent facts — use null plus a check instead) " +
  "and reply with the complete corrected JSON object only.";

async function research(job: LookJob, context: Context, tryOut?: { photoFile?: string; outFile: string }, revision?: Revision) {
  const dir = mkdtempSync(join(tmpdir(), "cp-look-"));
  const started = Date.now();
  const tally = new Tally();
  const runDir = startRecording(job.id);
  record("job.json", JSON.stringify({ job, context, revision }, null, 2));
  log(`  ${dim(`Saving this run to ${runDir.slice(process.cwd().length + 1)}/`)}`);
  dashboardJob({ id: job.id, url: job.instagramUrl, celebrity: job.celebrity ?? null, revising: Boolean(revision), started, tally });
  let outcome: RunSummary["outcome"] = "failed";
  let failure: string | undefined;
  try {
    writeFileSync(
      join(dir, "job.json"),
      JSON.stringify(
        {
          celebrity: job.celebrity ?? null,
          celebrityInstagram: job.celebrityInstagram ?? null,
          labelUrl: job.labelUrl ?? null,
          instagramUrl: job.instagramUrl,
          buyUrls: job.buyUrls,
          alternateUrls: job.alternateUrls ?? [],
          note: job.note ?? null,
        },
        null,
        2,
      ),
    );
    writeFileSync(join(dir, "context.json"), JSON.stringify(context, null, 2));
    if (revision) {
      writeFileSync(
        join(dir, "revision.json"),
        JSON.stringify({ instructions: revision.instructions, failing: revision.failing, draft: revision.draft }, null, 2),
      );
    }
    writeFileSync(join(dir, "shop"), SHOP_SCRIPT, { mode: 0o755 });
    const alternates = job.alternateUrls ?? [];
    setStatus("Opening the buying links in Chrome", true);
    log(`  Reading ${job.buyUrls.length} buying link(s)${alternates.length ? ` and ${alternates.length} alternate(s)` : ""} with Chrome…`);
    // Every product page in one Chrome session; each entry says which kind of link it was.
    const read = await readProducts([...job.buyUrls, ...alternates]).finally(clearStatus);
    const products = read.map((product, index) => ({ ...product, role: index < job.buyUrls.length ? "original" : "alternate" }));
    for (const product of products) {
      log(`    ${product.role === "alternate" ? "(alt) " : ""}${product.ok ? `${green("✓")} ${product.name} — ${product.currency ?? ""} ${product.price}${product.inStock === false ? " (out of stock)" : ""}` : `${red("✗")} ${product.problem}`}`);
    }
    writeFileSync(join(dir, "products.json"), JSON.stringify(products, (key, value) => (key === "image" ? undefined : value), 2));
    if (tryOut?.photoFile) {
      const ext = tryOut.photoFile.split(".").pop() ?? "jpg";
      writeFileSync(join(dir, `photo.${ext}`), readFileSync(tryOut.photoFile));
    } else if (revision?.photo ?? job.photo) {
      // A draft being researched again uses its own photo: the editor may have replaced the job's.
      const photo = (revision?.photo ?? job.photo)!;
      setStatus("Downloading the photo", true);
      const response = await fetch(photo.url).finally(clearStatus);
      if (!response.ok) throw new Error(`Could not download the job's photo (${response.status}).`);
      const ext = photo.path.split(".").pop() ?? "webp";
      writeFileSync(join(dir, `photo.${ext}`), Buffer.from(await response.arrayBuffer()));
    }
    const prompt =
      readFileSync(PROMPT, "utf8")
        .replace("{{CATEGORIES}}", PIECE_CATEGORIES.join(", "))
        .replace("{{COLOURS}}", PIECE_COLOUR_NAMES.join(", ")) + (revision ? `\n\n${readFileSync(REVISE_PROMPT, "utf8")}` : "");

    if (revision) log(`  Researching the draft again: “${revision.instructions.slice(0, 160)}”`);
    log(`  ${cyan("◆")} Claude is researching ${dim("(this usually takes 3–10 minutes)")}`);
    const first = await claude(dir, prompt, tally, "Claude is researching");
    let session = first.session_id;
    let result = check(first.result);
    // The shape first; once it is right, the editor's checklist (keyword placement, undecoded pieces, occasions).
    const problems = result.problems ?? researchSeoProblems(result.research!);
    if (problems.length) {
      log(`  ${yellow("!")} The reply needs fixing (${problems.length} problem(s)); asking Claude once…`);
      for (const problem of problems) log(`    ${yellow("·")} ${problem.slice(0, 200)}`);
      const second = await claude(dir, fixPrompt(problems), tally, "Claude is fixing the reply", session);
      session = second.session_id;
      result = check(second.result);
    }
    if (!result.research) throw new Error(`Research did not pass the checks: ${result.problems!.join("; ")}`);
    const left = researchSeoProblems(result.research);
    block(researchCard(result.research, left));
    // Claude alone: the editor confirms every open check on the preview page before publishing.
    const checked = { research: result.research, by: ["claude"] };
    record("research.json", JSON.stringify(result.research, null, 2));

    if (tryOut) {
      writeFileSync(tryOut.outFile, JSON.stringify(checked.research, null, 2));
      log(`  ${green("✓")} Research passed the checks (${checked.by.join(" + ")}). Saved to ${tryOut.outFile}`);
      outcome = "tried";
      return;
    }

    let response = await site(`/api/runner/looks/${job.id}`, { research: checked.research, by: checked.by });
    if (response.status === 422) {
      const { problems } = (await response.json()) as { problems: string[] };
      log(`  ${yellow("!")} The site refused the draft (${problems.join("; ")}); asking Claude once…`);
      const fixed = check((await claude(dir, fixPrompt(problems), tally, "Claude is fixing what the site refused", session)).result);
      if (!fixed.research) throw new Error(`The site refused the draft: ${problems.join("; ")}`);
      // The fix only touches what the site refused; the earlier checks still apply.
      const kept = { ...fixed.research, checks: [...new Set([...checked.research.checks, ...fixed.research.checks])].slice(0, 20) };
      response = await site(`/api/runner/looks/${job.id}`, { research: kept, by: checked.by });
    }
    if (response.status === 409) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      log(`  Nothing saved: ${error ?? "the job was cancelled while it was being researched."}`);
      notify("Look research: nothing saved", error ?? "The job was cancelled while it was being researched.");
      outcome = "nothing-saved";
      return;
    }
    if (!response.ok) throw new Error(`The site answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const { outfitId } = (await response.json()) as { outfitId: number };
    outcome = "drafted";
    const preview = `${SITE}/admin/preview/${outfitId}`;
    log(`  ${green("✓")} ${bold("Draft saved.")} Review it: ${cyan(preview)}`);
    notify(
      "Draft ready to review ✨",
      `${clip(`${checked.research.celebrity} · ${checked.research.event}`, 90)} · ${elapsed(Date.now() - started)} · $${tally.cost.toFixed(2)}`,
      { url: preview },
    );
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    clearStatus();
    if (tally.steps) log(`  ${dim(`Job took ${elapsed(Date.now() - started)} · ${tally.summary()}`)}`);
    rmSync(dir, { recursive: true, force: true });
    saveSummary({
      jobId: job.id,
      instagramUrl: job.instagramUrl,
      celebrity: job.celebrity ?? null,
      outcome,
      ...(failure ? { error: failure } : {}),
      startedAt: new Date(started).toISOString(),
      ms: Date.now() - started,
      cost: tally.cost,
      turns: tally.turns,
      steps: tally.steps,
      search: tally.search,
      fetch: tally.fetch,
      shop: tally.shop,
    });
    dashboardJob(null);
    const today = todayStats();
    dashboardToday(today);
    log(`  ${dim("Today:")} ${todayLine(today)}`);
  }
}

async function tryOne() {
  const [instagramUrl, buyUrl, photoFile] = process.argv.slice(process.argv.indexOf("--try") + 1);
  if (!instagramUrl || !buyUrl) throw new Error("Usage: npm run looks:runner -- --try <instagram link> <buying link> [photo file]");
  const outFile = join(process.cwd(), `look-try-${Date.now()}.json`);
  const job = { id: "try", instagramUrl, buyUrls: [buyUrl] } as LookJob;
  log(`Trying ${instagramUrl} (nothing is sent to the site)`);
  await research(job, { celebrities: [], occasions: [], takenSlugs: [], keywordsInUse: [] }, { photoFile, outFile });
}

/** Updates the dashboard's queue panel from the site. Read-only; never throws. */
async function refreshQueue() {
  try {
    const response = await fetch(`${SITE}/api/runner/looks/queue`, { headers: { authorization: `Bearer ${TOKEN}` } });
    if (response.status === 404) return dashboardQueue({ error: "Queue not available yet: deploy the site (new /api/runner/looks/queue route)." });
    if (!response.ok) return dashboardQueue({ error: `Could not read the queue (${response.status}).` });
    const { queued } = (await response.json()) as { queued: QueueItem[] };
    dashboardQueue({ items: queued });
  } catch {
    dashboardQueue({ error: "Could not reach the site to read the queue." });
  }
}

async function main() {
  if (process.argv.includes("--try")) return tryOne();
  if (DASHBOARD && startDashboard(SITE)) {
    void refreshQueue();
    setInterval(() => void refreshQueue(), QUEUE_EVERY_MS).unref();
  }
  banner("Look research runner", [
    ["site", cyan(SITE)],
    ["mode", ONCE ? "one job" : `keep running ${dim("(Ctrl+C to stop)")}`],
    ["today", todayLine(todayStats())],
  ]);
  let done = 0;
  for (;;) {
    const response = await site("/api/runner/looks/claim");
    if (response.status === 204) {
      if (ONCE) return log("Nothing waiting.");
      setStatus(`Waiting for jobs ${dim(`· ${done} done this session · today ${todayLine(todayStats())}`)}`);
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
      continue;
    }
    if (!response.ok) throw new Error(`Claim failed: ${response.status}`);
    const { job, context, revision } = (await response.json()) as { job: LookJob; context: Context; revision?: Revision };
    clearStatus();
    if (DASHBOARD) void refreshQueue();
    log(`${bold(revision ? "▶ Researching again" : "▶ Researching")} ${cyan(job.instagramUrl)} ${dim(`(job ${job.id})`)}`);
    try {
      await research(job, context, undefined, revision);
      done++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`  ${red("✗")} ${message}`);
      notify("Look research failed", clip(message, 180), { failed: true });
      await site(`/api/runner/looks/${job.id}`, { failed: message }).catch(() => {});
    } finally {
      stopRecording();
    }
    if (ONCE) return;
  }
}

main().catch((error) => {
  clearStatus();
  stopDashboard();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
