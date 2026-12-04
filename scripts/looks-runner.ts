/**
 * The research runner for "New look from links".
 *
 *     npm run looks:runner            keep running: check for jobs every 15 seconds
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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { StockEvent, StockEventKind, StockRead, StockTarget } from "@/lib/stock-check";
import type { SizeStock } from "@/lib/types";
import { extractJson, researchProblems, researchSchema, type LookResearch } from "@/lib/look-research";
import { researchSeoProblems } from "@/lib/look-research-seo";
import type { LookJob } from "@/lib/look-jobs";
import { PIECE_CATEGORIES, PIECE_COLOUR_NAMES } from "@/lib/taxonomy";
import { readProducts, type ShopProduct } from "./shop-reader";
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
  onOutput,
  record,
  red,
  researchCard,
  saveSummary,
  setStatus,
  startDashboard,
  startRecording,
  shortUrl,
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
/** npm run looks:stock: the morning stock check alone (skipped if it already ran today, unless --force). */
const STOCK = process.argv.includes("--stock");
const FORCE = process.argv.includes("--force");
/** The full check runs once a day, from this hour (local time). */
const STOCK_HOUR = 8;
const STOCK_MARK = join(homedir(), ".celebritypersona-monitor", "stock-check.json");
/** Pages the code could not read that Claude may read, per day. */
const CLAUDE_STOCK_PER_DAY = 10;
/** How often an idle runner asks for work: a look added in the admin panel starts within this. */
const IDLE_MS = 15_000;
/** How often a running job's terminal lines are sent to the admin panel. */
const MIRROR_EVERY_MS = 3_000;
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

/**
 * Sends everything the terminal prints for a job to the site every few
 * seconds, so the admin panel shows the same steps live. Never throws: the
 * research does not depend on it. Stops by itself once the site says the job
 * is not running (cancelled, finished) or does not know the route yet.
 * Returns a function that sends the last lines and stops.
 */
function mirrorToSite(jobId: string): () => Promise<void> {
  let lines: { at: string; text: string }[] = [];
  let status: string | undefined;
  let dirty = false;
  let gone = false;
  let chain = Promise.resolve();
  const flush = () => {
    if (!dirty || gone) return chain;
    const body = JSON.stringify({ lines, status });
    lines = [];
    dirty = false;
    chain = chain.then(async () => {
      try {
        const response = await fetch(`${SITE}/api/runner/looks/${jobId}/progress`, {
          method: "POST",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body,
        });
        if (response.status === 404 || response.status === 409) gone = true;
      } catch {
        // Offline for a moment: these lines are skipped, the next ones still go.
      }
    });
    return chain;
  };
  onOutput({
    line: (text) => {
      const line = text.trimEnd();
      if (!line.trim()) return;
      lines.push({ at: new Date().toISOString(), text: line });
      dirty = true;
    },
    status: (text) => {
      status = text;
      dirty = true;
    },
  });
  const timer = setInterval(() => void flush(), MIRROR_EVERY_MS);
  return async () => {
    onOutput(null);
    clearInterval(timer);
    await flush();
  };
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
    // Sizes and stock on the draft from the start, rather than from tomorrow morning.
    await stockCheck({ outfitId }).catch((error) => log(`  ${yellow("!")} Could not check stock on the draft: ${error instanceof Error ? error.message : error}`));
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

// ── The morning stock check ──────────────────────────────────────────────────

/** Which day the full check last ran, and how many pages Claude read that day. */
type StockMark = { date: string; claude: number };
const localDay = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const readMark = (): StockMark => {
  try {
    const mark = JSON.parse(readFileSync(STOCK_MARK, "utf8")) as StockMark;
    return mark.date === localDay() ? mark : { date: "", claude: 0 };
  } catch {
    return { date: "", claude: 0 };
  }
};
const writeMark = (mark: StockMark) => {
  mkdirSync(dirname(STOCK_MARK), { recursive: true });
  writeFileSync(STOCK_MARK, JSON.stringify(mark));
};
/** True from 08:00 on a day the full check has not run yet. */
const stockDue = () => new Date().getHours() >= STOCK_HOUR && readMark().date !== localDay();

const sizeText = (sizes: SizeStock[] | undefined) => {
  if (!sizes?.length) return "";
  const out = sizes.filter((size) => !size.available).map((size) => size.label);
  return ` · ${sizes.length} sizes${out.length ? ` (${out.join(", ")} sold out)` : ""}`;
};

const toRead = (product: ShopProduct): StockRead => ({
  readable: Boolean(product.readable),
  ...(product.gone ? { gone: true } : {}),
  ...(product.inStock !== undefined ? { inStock: product.inStock } : {}),
  ...(product.sizes?.length ? { sizes: product.sizes } : {}),
  ...(product.readable ? { madeToOrder: product.madeToOrder ?? null } : {}),
  ...(product.price ? { price: product.price } : {}),
  ...(product.currency ? { currency: product.currency } : {}),
  by: "code",
  ...(product.problem ? { problem: product.problem.slice(0, 300) } : {}),
});

/** What Claude must answer for a page the code could not read. */
const claudeStockPrompt = (target: StockTarget) => `You are checking one product page for a fashion site's stock check. Nothing else.

Product page: ${target.url}
Piece: ${target.piece} (sold by ${target.retailer})

Open the page with WebFetch. If it redirects or will not load, you may use WebSearch once to find the same product on the same shop. Read only what the page itself says right now.

Reply with one JSON object and nothing else:
{"readable": true|false, "inStock": true|false|null, "sizes": [{"label": "M", "available": true}], "madeToOrder": {"leadTime": "4–6 weeks"} | null, "price": 1299 | null, "currency": "INR" | null, "evidence": "a short quote from the page"}

Rules: "readable" is false if you could not load this product's own page. Never guess — use null (or [] for sizes) when the page does not say. Prices in whole units of the page's currency.`;

/** Reads a page with Claude (web fetch only). Null when Claude could not read it either. */
async function claudeRead(target: StockTarget, tally: Tally): Promise<StockRead | null> {
  const dir = mkdtempSync(join(tmpdir(), "cp-stock-"));
  try {
    const envelope = await claude(dir, claudeStockPrompt(target), tally, `Claude is reading ${shortUrl(target.url, 50)}`);
    const raw = extractJson(envelope.result) as Record<string, unknown>;
    if (raw.readable !== true) return null;
    const sizes = Array.isArray(raw.sizes)
      ? (raw.sizes as { label?: unknown; available?: unknown }[])
          .filter((size) => typeof size.label === "string" && size.label.trim() && typeof size.available === "boolean")
          .map((size) => ({ label: String(size.label).trim().slice(0, 40), available: Boolean(size.available) }))
          .slice(0, 40)
      : [];
    const made = raw.madeToOrder as { leadTime?: unknown } | null | undefined;
    const price = typeof raw.price === "number" && raw.price > 0 ? Math.round(raw.price) : undefined;
    return {
      readable: true,
      ...(typeof raw.inStock === "boolean" ? { inStock: raw.inStock } : {}),
      ...(sizes.length ? { sizes } : {}),
      madeToOrder: made && typeof made === "object" ? (typeof made.leadTime === "string" && made.leadTime.trim() ? { leadTime: made.leadTime.trim().slice(0, 60) } : {}) : null,
      ...(price ? { price } : {}),
      ...(typeof raw.currency === "string" && raw.currency ? { currency: raw.currency.toUpperCase().slice(0, 8) } : {}),
      by: "claude",
      ...(typeof raw.evidence === "string" ? { problem: `Claude: “${raw.evidence.slice(0, 200)}”` } : {}),
    };
  } catch (error) {
    log(`       ${red("✗")} ${dim(clip(error instanceof Error ? error.message : String(error), 140))}`);
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const EVENT_WORDS: Record<StockEventKind, string> = {
  sold_out: "now sold out",
  back_in_stock: "back in stock",
  gone: "page removed by the shop",
  price_change: "price changed (waiting for you)",
  sizes_changed: "sizes changed",
  unreadable: "could not be read",
};

/**
 * Reads every product page (or one look's) and sends what each said to the
 * site, which applies it by the rules in lib/stock-check.ts. Pages the code
 * cannot read go to Claude, up to CLAUDE_STOCK_PER_DAY a day, on the full
 * morning check only.
 */
async function stockCheck(options: { outfitId?: number } = {}) {
  const full = options.outfitId === undefined;
  const started = Date.now();
  const tally = new Tally();
  if (full) {
    startRecording("stock");
    writeMark({ ...readMark(), date: localDay() });
    log(`${bold("▶ Morning stock check")} ${dim("· originals, swaps and budget swaps")}`);
    dashboardJob({ id: "stock", url: "morning stock check", celebrity: null, revising: false, started, tally });
  } else {
    log(`  ${cyan("◆")} Checking stock and sizes on the draft's links…`);
  }
  try {
    const response = await site("/api/runner/stock/targets", full ? {} : { outfitId: options.outfitId });
    if (!response.ok) throw new Error(`The site answered ${response.status} for the links to check.`);
    const { targets } = (await response.json()) as { targets: StockTarget[] };
    const urls = [...new Set(targets.map((target) => target.url))];
    if (full) log(`  ${urls.length} product page(s) on ${new Set(targets.map((target) => target.outfitId)).size} look(s)`);
    if (!urls.length) return;

    const reads = new Map<string, StockRead>();
    const products = await readProducts(urls, (product, index, before) => {
      if (before) {
        setStatus(`Reading page ${index + 1} of ${urls.length} · ${shortUrl(product.url, 60)}`, index === 0);
        return;
      }
      const target = targets.find((t) => t.url === urls[index])!;
      const name = `${target.retailer} · ${clip(target.piece, 40)}`;
      if (product.gone) log(`    ${red("✗")} ${name} ${red("— the page is gone")}`);
      else if (!product.readable) log(`    ${yellow("?")} ${name} ${dim(`— ${product.problem ?? "could not read"}`)}`);
      else {
        const stock = product.inStock === false ? red("sold out") : green("in stock");
        const made = product.madeToOrder ? ` · made to order${product.madeToOrder.leadTime ? ` (${product.madeToOrder.leadTime})` : ""}` : "";
        const price = product.price ? ` · ${product.currency ?? ""} ${product.price.toLocaleString("en-IN")}` : "";
        log(`    ${green("✓")} ${name} — ${stock}${sizeText(product.sizes)}${made}${dim(price)}`);
      }
    }).finally(clearStatus);
    products.forEach((product, index) => reads.set(urls[index], toRead(product)));

    // Claude for what the code could not read (never for a page that is plainly gone).
    if (full) {
      const mark = readMark();
      const unread = urls.filter((url) => !reads.get(url)!.readable && !reads.get(url)!.gone);
      const allowed = Math.max(0, CLAUDE_STOCK_PER_DAY - mark.claude);
      if (unread.length && allowed) log(`  ${cyan("◆")} Asking Claude to read ${Math.min(unread.length, allowed)} page(s) the code could not ${dim(`(${mark.claude}/${CLAUDE_STOCK_PER_DAY} used today)`)}`);
      for (const url of unread.slice(0, allowed)) {
        const target = targets.find((t) => t.url === url)!;
        const read = await claudeRead(target, tally);
        writeMark({ ...readMark(), date: localDay(), claude: readMark().claude + 1 });
        if (read) {
          reads.set(url, read);
          log(`    ${green("✓")} ${target.retailer} · ${clip(target.piece, 40)} — ${read.inStock === false ? red("sold out") : green("readable")}${sizeText(read.sizes)} ${dim("(by Claude)")}`);
        } else log(`    ${yellow("?")} ${target.retailer} · ${clip(target.piece, 40)} ${dim("— Claude could not read it either; left as it was")}`);
      }
      if (unread.length > allowed) log(`  ${dim(`${unread.length - allowed} unreadable page(s) left for tomorrow (Claude's daily limit).`)}`);
    }

    const results = targets.map((target) => ({ outfitId: target.outfitId, itemId: target.itemId, slot: target.slot, url: target.url, read: reads.get(target.url)! }));
    const events: StockEvent[] = [];
    let looksChanged = 0;
    for (let i = 0; i < results.length; i += 200) {
      const saved = await site("/api/runner/stock/results", { results: results.slice(i, i + 200) });
      if (!saved.ok) throw new Error(`The site refused the stock results (${saved.status}): ${(await saved.text()).slice(0, 200)}`);
      const summary = (await saved.json()) as { looksChanged: number; events: StockEvent[] };
      events.push(...summary.events);
      looksChanged += summary.looksChanged;
    }

    const count = (kind: StockEventKind) => events.filter((event) => event.kind === kind).length;
    const unreadable = new Set(events.filter((event) => event.kind === "unreadable").map((event) => event.url)).size;
    const lines = [`  ${bold(full ? "Stock check done" : "Draft stock checked")} ${dim(`· ${urls.length} page(s) · ${looksChanged} look(s) changed on the site`)}`];
    for (const event of events.filter((e) => e.kind !== "unreadable")) {
      const target = targets.find((t) => t.url === event.url);
      lines.push(`    ${event.kind === "back_in_stock" ? green("↑") : event.kind === "price_change" ? yellow("₹") : red("↓")} ${clip(`${target?.celebrity ?? ""} · ${event.piece} (${event.slot}) · ${target?.retailer ?? ""}`, 80)} — ${EVENT_WORDS[event.kind]}${event.kind === "price_change" && event.detail ? ` ${dim(event.detail)}` : ""}`);
    }
    if (unreadable) lines.push(`    ${yellow("?")} ${unreadable} page(s) could not be read; their status was left as it was.`);
    if (count("price_change")) lines.push(`    Approve or keep prices: ${cyan(`${SITE}/admin/price-changes`)}`);
    block(lines);

    if (full) {
      const parts = [
        `${urls.length} pages`,
        count("sold_out") && `${count("sold_out")} now sold out`,
        count("back_in_stock") && `${count("back_in_stock")} back in stock`,
        count("gone") && `${count("gone")} removed`,
        count("price_change") && `${count("price_change")} price change(s) to review`,
        unreadable && `${unreadable} unreadable`,
      ].filter(Boolean);
      notify(
        "Morning stock check ✓",
        parts.join(" · "),
        count("price_change") ? { url: `${SITE}/admin/price-changes` } : count("sold_out") || count("gone") ? { failed: true } : {},
      );
    }
  } finally {
    clearStatus();
    if (full) {
      saveSummary({
        jobId: "stock",
        instagramUrl: "",
        celebrity: null,
        outcome: "stock",
        startedAt: new Date(started).toISOString(),
        ms: Date.now() - started,
        cost: tally.cost,
        turns: tally.turns,
        steps: tally.steps,
        search: tally.search,
        fetch: tally.fetch,
        shop: tally.shop,
      });
      stopRecording();
      dashboardJob(null);
      dashboardToday(todayStats());
    }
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
  if (STOCK) {
    if (!FORCE && readMark().date === localDay()) return log(`The stock check already ran today. ${dim("(--force runs it again)")}`);
    return stockCheck().catch((error) => {
      notify("Morning stock check failed", clip(error instanceof Error ? error.message : String(error), 180), { failed: true });
      throw error;
    });
  }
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
      // From 08:00, once a day, between jobs (the scheduled run may have done it already).
      if (stockDue()) {
        await stockCheck().catch((error) => {
          log(`  ${red("✗")} Stock check: ${error instanceof Error ? error.message : error}`);
          notify("Morning stock check failed", clip(error instanceof Error ? error.message : String(error), 180), { failed: true });
        });
        continue;
      }
      setStatus(`Waiting for jobs ${dim(`· ${done} done this session · today ${todayLine(todayStats())}`)}`);
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
      continue;
    }
    if (!response.ok) throw new Error(`Claim failed: ${response.status}`);
    const { job, context, revision } = (await response.json()) as { job: LookJob; context: Context; revision?: Revision };
    clearStatus();
    if (DASHBOARD) void refreshQueue();
    const stopMirror = mirrorToSite(job.id);
    log(`${bold(revision ? "▶ Researching again" : "▶ Researching")} ${cyan(job.instagramUrl)} ${dim(`(job ${job.id})`)}`);
    try {
      await research(job, context, undefined, revision);
      done++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`  ${red("✗")} ${message}`);
      notify("Look research failed", clip(message, 180), { failed: true });
      // The last lines first, while the job still counts as running.
      await stopMirror();
      await site(`/api/runner/looks/${job.id}`, { failed: message }).catch(() => {});
    } finally {
      await stopMirror();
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
