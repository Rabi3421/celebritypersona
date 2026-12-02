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

const SITE = (process.env.LOOKS_SITE_URL ?? "https://www.celebritypersona.com").replace(/\/$/, "");
const TOKEN_FILE = join(homedir(), ".celebritypersona-monitor", "looks-runner-token");
const ONCE = process.argv.includes("--once");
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
const stamp = () => new Date().toLocaleTimeString("en-IN", { hour12: false });
const log = (message: string) => console.log(`${stamp()}  ${message}`);

async function site(path: string, body?: unknown) {
  const response = await fetch(`${SITE}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) throw new Error(`${path} answered 404: the token is wrong, or LOOKS_RUNNER_TOKEN is not set on the site.`);
  return response;
}

/** Runs `claude -p` in `cwd` with the prompt on stdin; returns its JSON envelope. */
function claude(cwd: string, prompt: string, resume?: string): Promise<{ result: string; session_id: string; is_error?: boolean; total_cost_usd?: number }> {
  const args = [
    "-p",
    "--output-format", "json",
    // Only the shop reader may be run; no other command, no file writing.
    "--allowedTools", "WebSearch,WebFetch,Read,Bash(./shop:*)",
    "--disallowedTools", "Write,Edit,NotebookEdit",
    "--max-turns", "80",
    ...(resume ? ["--resume", resume] : []),
  ];
  return new Promise((resolve, reject) => {
    // No shell: the arguments reach Claude exactly as written above, and the
    // prompt travels on stdin, never the command line.
    const child = spawn(CLAUDE, args, { cwd, windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Claude did not finish within ${CLAUDE_TIMEOUT_MS / 60000} minutes.`));
    }, CLAUDE_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const envelope = JSON.parse(out.slice(out.indexOf("{")));
        if (envelope.is_error) reject(new Error(`Claude stopped: ${String(envelope.result ?? "").slice(0, 300)}`));
        else resolve(envelope);
      } catch {
        reject(new Error(`Claude exited ${code}: ${(err || out).trim().split(/\r?\n/).slice(-3).join(" ").slice(0, 300)}`));
      }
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
    log(`  Reading ${job.buyUrls.length} buying link(s)${alternates.length ? ` and ${alternates.length} alternate(s)` : ""} with Chrome…`);
    // Every product page in one Chrome session; each entry says which kind of link it was.
    const read = await readProducts([...job.buyUrls, ...alternates]);
    const products = read.map((product, index) => ({ ...product, role: index < job.buyUrls.length ? "original" : "alternate" }));
    for (const product of products) {
      log(`    ${product.role === "alternate" ? "(alt) " : ""}${product.ok ? `✓ ${product.name} — ${product.currency ?? ""} ${product.price}${product.inStock === false ? " (out of stock)" : ""}` : `✗ ${product.problem}`}`);
    }
    writeFileSync(join(dir, "products.json"), JSON.stringify(products, (key, value) => (key === "image" ? undefined : value), 2));
    if (tryOut?.photoFile) {
      const ext = tryOut.photoFile.split(".").pop() ?? "jpg";
      writeFileSync(join(dir, `photo.${ext}`), readFileSync(tryOut.photoFile));
    } else if (revision?.photo ?? job.photo) {
      // A draft being researched again uses its own photo: the editor may have replaced the job's.
      const photo = (revision?.photo ?? job.photo)!;
      const response = await fetch(photo.url);
      if (!response.ok) throw new Error(`Could not download the job's photo (${response.status}).`);
      const ext = photo.path.split(".").pop() ?? "webp";
      writeFileSync(join(dir, `photo.${ext}`), Buffer.from(await response.arrayBuffer()));
    }
    const prompt =
      readFileSync(PROMPT, "utf8")
        .replace("{{CATEGORIES}}", PIECE_CATEGORIES.join(", "))
        .replace("{{COLOURS}}", PIECE_COLOUR_NAMES.join(", ")) + (revision ? `\n\n${readFileSync(REVISE_PROMPT, "utf8")}` : "");

    if (revision) log(`  Researching the draft again: “${revision.instructions.slice(0, 160)}”`);
    log("  Claude is researching (this usually takes 3–10 minutes)…");
    const first = await claude(dir, prompt);
    let session = first.session_id;
    let result = check(first.result);
    // The shape first; once it is right, the editor's checklist (keyword placement, undecoded pieces, occasions).
    const problems = result.problems ?? researchSeoProblems(result.research!);
    if (problems.length) {
      log(`  The reply needs fixing (${problems.length} problem(s)); asking Claude once…`);
      for (const problem of problems) log(`    · ${problem.slice(0, 200)}`);
      const second = await claude(dir, fixPrompt(problems), session);
      session = second.session_id;
      result = check(second.result);
    }
    if (!result.research) throw new Error(`Research did not pass the checks: ${result.problems!.join("; ")}`);
    const left = researchSeoProblems(result.research);
    if (left.length) log(`  Left for the editor (${left.length}): ${left.map((problem) => problem.slice(0, 120)).join(" | ")}`);
    // Claude alone: the editor confirms every open check on the preview page before publishing.
    const checked = { research: result.research, by: ["claude"] };

    if (tryOut) {
      writeFileSync(tryOut.outFile, JSON.stringify(checked.research, null, 2));
      log(`  ✓ Research passed the checks (${checked.by.join(" + ")}). Saved to ${tryOut.outFile}`);
      return;
    }

    let response = await site(`/api/runner/looks/${job.id}`, { research: checked.research, by: checked.by });
    if (response.status === 422) {
      const { problems } = (await response.json()) as { problems: string[] };
      log(`  The site refused the draft (${problems.join("; ")}); asking Claude once…`);
      const fixed = check((await claude(dir, fixPrompt(problems), session)).result);
      if (!fixed.research) throw new Error(`The site refused the draft: ${problems.join("; ")}`);
      // The fix only touches what the site refused; the earlier checks still apply.
      const kept = { ...fixed.research, checks: [...new Set([...checked.research.checks, ...fixed.research.checks])].slice(0, 20) };
      response = await site(`/api/runner/looks/${job.id}`, { research: kept, by: checked.by });
    }
    if (response.status === 409) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      log(`  Nothing saved: ${error ?? "the job was cancelled while it was being researched."}`);
      return;
    }
    if (!response.ok) throw new Error(`The site answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const { outfitId } = (await response.json()) as { outfitId: number };
    log(`  ✓ Draft saved. Review it: ${SITE}/admin/preview/${outfitId}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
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

async function main() {
  if (process.argv.includes("--try")) return tryOne();
  log(`Look research runner → ${SITE}${ONCE ? " (one job)" : " (Ctrl+C to stop)"}`);
  for (;;) {
    const response = await site("/api/runner/looks/claim");
    if (response.status === 204) {
      if (ONCE) return log("Nothing waiting.");
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
      continue;
    }
    if (!response.ok) throw new Error(`Claim failed: ${response.status}`);
    const { job, context, revision } = (await response.json()) as { job: LookJob; context: Context; revision?: Revision };
    log(`${revision ? "Researching again" : "Researching"} ${job.instagramUrl} (job ${job.id})`);
    try {
      await research(job, context, undefined, revision);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`  ✗ ${message}`);
      await site(`/api/runner/looks/${job.id}`, { failed: message }).catch(() => {});
    }
    if (ONCE) return;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
