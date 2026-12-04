/**
 * Terminal look for the looks runner: coloured, timestamped log lines, a live
 * spinner line underneath ("what is it doing right now"), and a readable
 * description of each step Claude takes while it researches.
 *
 * Colours and the spinner only appear in a real terminal; piped to a file the
 * output is plain lines. NO_COLOR=1 turns colours off.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { LookResearch } from "@/lib/look-research";

const TTY = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code: string) => (text: string) => (TTY ? `\x1b[${code}m${text}\x1b[0m` : text);
export const dim = paint("2");
export const bold = paint("1");
export const italic = paint("3");
export const red = paint("31");
export const green = paint("32");
export const yellow = paint("33");
export const blue = paint("34");
export const magenta = paint("35");
export const cyan = paint("36");

const stamp = () => new Date().toLocaleTimeString("en-IN", { hour12: false });

export function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

/** One line of text, at most `max` characters. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function shortUrl(url: string, max = 70): string {
  return clip(url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), max);
}

// ── The live status line ─────────────────────────────────────────────────────

const FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
let status: string | null = null;
let statusSince = 0;
let frame = 0;
let ticker: NodeJS.Timeout | undefined;

function clearLine() {
  if (TTY && status !== null && !dashboard) process.stdout.write("\r\x1b[2K");
}

function draw() {
  if (dashboard) return;
  if (!TTY || status === null) return;
  const width = (process.stdout.columns ?? 100) - 2;
  const time = ` · ${elapsed(Date.now() - statusSince)}`;
  const text = clip(status, Math.max(10, width - time.length - 4));
  process.stdout.write(`\r\x1b[2K  ${cyan(FRAMES[frame++ % FRAMES.length])} ${text}${dim(time)}`);
}

/** Shows (or changes) the spinner line. `restart` resets its clock. */
export function setStatus(text: string, restart = false) {
  if (status === null || restart) statusSince = Date.now();
  status = text;
  listener?.status(plain(text));
  if (TTY && !ticker && !dashboard) ticker = setInterval(draw, 90);
  draw();
}

/** What the status line said last, and since when; the dashboard shows it. */
export const currentStatus = () => (status === null ? null : { text: status, since: statusSince });

export function clearStatus() {
  clearLine();
  status = null;
  if (ticker) clearInterval(ticker);
  ticker = undefined;
}

/** A timestamped log line, printed above the spinner (and saved to the job's run folder, if any). */
export function log(message: string) {
  listener?.line(plain(message));
  if (dashboard) dashboard.feed(`${dim(stamp())}  ${message}`);
  else {
    clearLine();
    console.log(`${dim(stamp())}  ${message}`);
    draw();
  }
  if (recording) appendFileSync(join(recording, "run.log"), `${stamp()}  ${plain(message)}\n`);
}

// ── Saved runs ───────────────────────────────────────────────────────────────

/** Folder holding one saved run per job: run.log, claude.jsonl, job.json, research.json. */
export const RUNS_DIR = join(process.cwd(), "runs");
let recording: string | undefined;

const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

/**
 * Something that wants every line the terminal shows, without colours: the
 * runner uses it to mirror a job's steps to the admin panel while it runs.
 */
type OutputListener = { line: (text: string) => void; status: (text: string) => void };
let listener: OutputListener | null = null;
export function onOutput(next: OutputListener | null) {
  listener = next;
}

/** Starts saving everything about one job to runs/<date>_<time>_<job>/; returns the folder. */
export function startRecording(jobId: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const name = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}_${jobId.replace(/[^\w-]/g, "")}`;
  recording = join(RUNS_DIR, name);
  mkdirSync(recording, { recursive: true });
  return recording;
}

/** Adds to a file in the current run folder. */
export function record(file: string, content: string) {
  if (recording) appendFileSync(join(recording, file), content);
}

export function stopRecording() {
  recording = undefined;
}

// ── Desktop notifications ────────────────────────────────────────────────────

let notifier: "terminal-notifier" | "osascript" | "notify-send" | null | undefined;

function findNotifier() {
  if (notifier !== undefined) return notifier;
  const has = (cmd: string) => spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;
  notifier =
    process.platform === "darwin"
      ? has("terminal-notifier") ? "terminal-notifier" : "osascript"
      : process.platform === "linux" && has("notify-send") ? "notify-send" : null;
  if (notifier === "osascript") {
    log(dim("  Tip: `brew install terminal-notifier` makes the “draft ready” notification open the preview when clicked."));
  }
  return notifier;
}

/** A desktop notification; clicking it opens `url` where the system allows. Never throws. */
export function notify(title: string, message: string, options: { url?: string; failed?: boolean } = {}) {
  if (process.env.LOOKS_RUNNER_NOTIFY === "0") return;
  const sound = options.failed ? "Basso" : "Glass";
  // Arguments are passed as a list, never through a shell.
  const run = (cmd: string, args: string[]) => {
    try {
      spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
    } catch {
      // A missed notification is not worth stopping for.
    }
  };
  switch (findNotifier()) {
    case "terminal-notifier":
      run("terminal-notifier", ["-title", title, "-message", message, "-sound", sound, "-group", "looks-runner", ...(options.url ? ["-open", options.url] : [])]);
      break;
    case "osascript":
      run("osascript", [
        "-e", "on run argv",
        "-e", "display notification (item 2 of argv) with title (item 1 of argv) sound name (item 3 of argv)",
        "-e", "end run",
        title, message, sound,
      ]);
      break;
    case "notify-send":
      run("notify-send", [title, message]);
      break;
  }
}

export function banner(title: string, rows: [string, string][]) {
  if (dashboard) return;
  clearLine();
  const line = dim("─".repeat(Math.min(60, (process.stdout.columns ?? 80) - 2)));
  console.log(`\n${line}\n  ${magenta("◆")} ${bold(title)}`);
  for (const [key, value] of rows) console.log(`    ${dim(key.padEnd(8))} ${value}`);
  console.log(`${line}\n`);
  draw();
}

// ── Claude's steps ───────────────────────────────────────────────────────────

export type Step = { icon: string; verb: string; detail: string; kind: "search" | "fetch" | "shop" | "read" | "other" };

/** Turns one of Claude's tool calls into a short, human description. */
export function describeTool(name: string, input: Record<string, unknown>): Step {
  const str = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : "");
  switch (name) {
    case "WebSearch":
      return { icon: "🔎", verb: "search", detail: `“${clip(str("query"), 90)}”`, kind: "search" };
    case "WebFetch":
      return { icon: "🌐", verb: "open", detail: shortUrl(str("url")), kind: "fetch" };
    case "Read": {
      const file = basename(str("file_path"));
      if (file.startsWith("photo.")) return { icon: "🖼️ ", verb: "look", detail: "at the photo", kind: "read" };
      return { icon: "📄", verb: "read", detail: file, kind: "read" };
    }
    case "Bash": {
      const command = str("command");
      const shop = command.match(/\.\/shop\s+["']?([^"'\s]+)/);
      if (shop) return { icon: "🛍️ ", verb: "shop", detail: shortUrl(shop[1]), kind: "shop" };
      return { icon: "⚙️ ", verb: "run", detail: clip(command, 80), kind: "other" };
    }
    default:
      return { icon: "🔧", verb: name.toLowerCase(), detail: clip(JSON.stringify(input), 80), kind: "other" };
  }
}

const VERB_COLOUR: Record<Step["kind"], (text: string) => string> = {
  search: yellow,
  fetch: blue,
  shop: magenta,
  read: cyan,
  other: dim,
};

export function stepLine(step: Step, n: number): string {
  return `    ${dim(String(n).padStart(2))} ${step.icon} ${VERB_COLOUR[step.kind](step.verb.padEnd(6))} ${step.detail}`;
}

/** Counts what Claude did during one research, for the summary line. */
export class Tally {
  steps = 0;
  search = 0;
  fetch = 0;
  shop = 0;
  read = 0;
  other = 0;
  failed = 0;
  cost = 0;
  turns = 0;
  add(step: Step) {
    this.steps++;
    this[step.kind]++;
  }
  summary(): string {
    const parts = [
      this.search && `${this.search} search${this.search === 1 ? "" : "es"}`,
      this.fetch && `${this.fetch} page${this.fetch === 1 ? "" : "s"}`,
      this.shop && `${this.shop} shop read${this.shop === 1 ? "" : "s"}`,
      this.read && `${this.read} file${this.read === 1 ? "" : "s"}`,
      this.failed && red(`${this.failed} failed`),
    ].filter(Boolean);
    return `${this.steps} steps${parts.length ? ` (${parts.join(", ")})` : ""} · ${this.turns} turns · $${this.cost.toFixed(2)}`;
  }
}

// ── The "what Claude found" card ─────────────────────────────────────────────

/** Prints lines as one block (no timestamps), above the spinner, and saves them to the run. */
export function block(lines: string[]) {
  for (const line of lines) listener?.line(plain(line));
  if (dashboard) for (const line of lines) dashboard.feed(line);
  else {
    clearLine();
    for (const line of lines) console.log(line);
    draw();
  }
  if (recording) appendFileSync(join(recording, "run.log"), `${lines.map(plain).join("\n")}\n`);
}

const inr = (value: number | null) => (value === null ? dim("price ?") : `₹${value.toLocaleString("en-IN")}`);

/** How full a length-limited field is, e.g. "52/60", yellow when it is short. */
function fill(text: string, min: number, max: number) {
  const label = `${text.length}/${max}`;
  return text.length < min || text.length > max ? yellow(label) : dim(label);
}

/** A summary of one look's research for the terminal: who, what, pieces, sources, what is left. */
export function researchCard(research: LookResearch, seoLeft: string[]): string[] {
  const bar = magenta("│");
  const row = (text = "") => `  ${bar} ${text}`;
  const field = (key: string, value: string) => row(`${dim(key.padEnd(9))} ${value}`);
  const lines: string[] = [];

  lines.push(`  ${magenta("╭─")} ${bold("What Claude found")}`);
  lines.push(row(`${bold(research.celebrity)} ${dim("·")} ${research.event} ${dim("·")} ${dim(research.date)}`));
  lines.push(field("occasion", [research.occasion, ...research.occasions.filter((o) => o !== research.occasion)].join(", ")));
  lines.push(field("keyword", `${cyan(`“${research.primaryKeyword}”`)} ${dim(`+ ${research.secondaryKeywords.length} more`)}`));
  lines.push(field("title", `${clip(research.seoTitle, 70)} ${fill(research.seoTitle, 30, 60)}`));
  lines.push(field("slug", `/${research.slug}`));
  lines.push(field("write-up", `${research.notes.length} paragraphs · ${research.faqs.length} FAQ${research.faqs.length === 1 ? "" : "s"} · credit ${research.photoCredit}`));
  lines.push(row());

  lines.push(row(bold(`Pieces (${research.items.length})`)));
  research.items.forEach((piece, i) => {
    const brand = piece.wornBrand ? dim(` · ${piece.wornBrand}`) : "";
    const colours = piece.colours.length ? dim(` (${piece.colours.join(", ")})`) : "";
    lines.push(row(`${dim(String(i + 1).padStart(2))} ${cyan(piece.category.padEnd(11))} ${clip(piece.name, 50)}${colours}${brand}  ${green(inr(piece.worn))}`));
    const swaps: string[] = [];
    if (piece.swapUrl) swaps.push(`swap ${inr(piece.swap)}${piece.swapBrand ? ` ${dim(piece.swapBrand)}` : ""}`);
    for (const swap of piece.budgetSwaps) swaps.push(`${inr(swap.price)} ${dim(swap.brand)}`);
    lines.push(row(`              ${swaps.length ? `${dim("↳")} ${swaps.join(dim("  ·  "))}` : yellow("↳ no cheaper swap found")}`));
  });
  lines.push(row());

  const confidence = { confirmed: 0, likely: 0, unverified: 0 };
  for (const item of research.evidence) confidence[item.confidence]++;
  const sources = new Set(research.evidence.flatMap((item) => item.sources.map((url) => new URL(url).hostname.replace(/^www\./, ""))));
  lines.push(
    field(
      "evidence",
      `${green(`${confidence.confirmed} confirmed`)} · ${yellow(`${confidence.likely} likely`)} · ${confidence.unverified ? red(`${confidence.unverified} unverified`) : dim("0 unverified")} ${dim(`· ${sources.size} sites`)}`,
    ),
  );
  if (sources.size) lines.push(field("", dim(clip([...sources].join(", "), 100))));
  lines.push(field("SEO", seoLeft.length ? yellow(`${seoLeft.length} check(s) left for the editor`) : green("✓ every checklist item passes")));
  for (const problem of seoLeft) lines.push(field("", `${yellow("·")} ${clip(problem, 110)}`));
  if (research.checks.length) {
    lines.push(field("to check", `${research.checks.length} item(s) before publishing`));
    for (const check of research.checks) lines.push(field("", `${dim("·")} ${clip(check, 110)}`));
  }
  lines.push(`  ${magenta("╰─")}`);
  return lines;
}

// ── Run summaries and today's totals ─────────────────────────────────────────

export type RunSummary = {
  jobId: string;
  instagramUrl: string;
  celebrity: string | null;
  outcome: "drafted" | "tried" | "nothing-saved" | "failed" | "stock";
  error?: string;
  startedAt: string;
  ms: number;
  cost: number;
  turns: number;
  steps: number;
  search: number;
  fetch: number;
  shop: number;
};

/** Saves summary.json in the current run folder; today's totals are read from these. */
export function saveSummary(summary: RunSummary) {
  if (recording) writeFileSync(join(recording, "summary.json"), JSON.stringify(summary, null, 2));
}

export type Today = { drafted: number; failed: number; other: number; cost: number; ms: number; steps: number; search: number; fetch: number; shop: number };

/** Totals over today's saved runs (local date), so they survive restarting the runner. */
export function todayStats(): Today {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const prefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_`;
  const today: Today = { drafted: 0, failed: 0, other: 0, cost: 0, ms: 0, steps: 0, search: 0, fetch: 0, shop: 0 };
  if (!existsSync(RUNS_DIR)) return today;
  for (const folder of readdirSync(RUNS_DIR)) {
    if (!folder.startsWith(prefix)) continue;
    const file = join(RUNS_DIR, folder, "summary.json");
    if (!existsSync(file)) continue;
    try {
      const run = JSON.parse(readFileSync(file, "utf8")) as RunSummary;
      // The morning stock check is not a look: its cost counts, its run does not.
      if (run.outcome === "stock") {
        today.cost += run.cost;
        continue;
      }
      if (run.outcome === "drafted") today.drafted++;
      else if (run.outcome === "failed") today.failed++;
      else today.other++;
      today.cost += run.cost;
      today.ms += run.ms;
      today.steps += run.steps;
      today.search += run.search;
      today.fetch += run.fetch;
      today.shop += run.shop;
    } catch {
      // A half-written summary from an interrupted run; skip it.
    }
  }
  return today;
}

export function todayLine(today: Today): string {
  const runs = today.drafted + today.failed + today.other;
  if (!runs) return dim("nothing yet today");
  const failed = today.failed ? ` · ${red(`${today.failed} failed`)}` : "";
  return `${green(`${today.drafted} look${today.drafted === 1 ? "" : "s"}`)}${failed} · ${bold(`$${today.cost.toFixed(2)}`)} ${dim(`· avg ${elapsed(today.ms / runs)}, $${(today.cost / runs).toFixed(2)} a run`)}`;
}

// ── Full-screen dashboard (npm run looks:dashboard) ──────────────────────────

/** How many terminal columns a character takes (emoji are two; joiners none). */
function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)!;
  if (cp === 0xfe0f || cp === 0x200d || (cp >= 0x300 && cp <= 0x36f)) return 0;
  if (cp >= 0x1f000 || cp === 0x2728) return 2;
  if (cp >= 0x1100 && (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xff00 && cp <= 0xff60))) return 2;
  return 1;
}

/** Cuts a coloured string to exactly `width` columns, padding with spaces. */
function fit(text: string, width: number): string {
  const flat = text.replace(/[\r\n\t]+/g, " ");
  let out = "";
  let used = 0;
  let i = 0;
  while (i < flat.length) {
    const ansi = /^\x1b\[[0-9;]*m/.exec(flat.slice(i, i + 12));
    if (ansi) {
      out += ansi[0];
      i += ansi[0].length;
      continue;
    }
    const ch = String.fromCodePoint(flat.codePointAt(i)!);
    const w = charWidth(ch);
    if (used + w > width) break;
    out += ch;
    used += w;
    i += ch.length;
  }
  return `${out}${TTY ? "\x1b[0m" : ""}${" ".repeat(Math.max(0, width - used))}`;
}

export type QueueItem = { id: string; instagramUrl: string; celebrity: string | null; createdAt: string; revising: boolean };
export type DashboardJob = { id: string; url: string; celebrity: string | null; revising: boolean; started: number; tally: Tally };

class Dashboard {
  private lines: string[] = [];
  private job: DashboardJob | null = null;
  private queue: { items: QueueItem[] } | { error: string } | null = null;
  private today: Today = todayStats();
  private sessionDone = 0;
  private readonly sessionStart = Date.now();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly site: string) {}

  feed(line: string) {
    this.lines.push(line);
    if (this.lines.length > 1000) this.lines.splice(0, this.lines.length - 1000);
  }
  setJob(job: DashboardJob | null) {
    if (this.job && !job) this.sessionDone++;
    this.job = job;
  }
  setQueue(queue: { items: QueueItem[] } | { error: string }) {
    this.queue = queue;
  }
  setToday(today: Today) {
    this.today = today;
  }

  start() {
    // The alternate screen, like vim or htop: the normal scrollback is back when it stops.
    process.stdout.write("\x1b[?1049h\x1b[?25l");
    this.timer = setInterval(() => this.render(), 100);
    process.stdout.on("resize", () => this.render());
    process.on("exit", () => this.stop());
    process.on("SIGINT", () => {
      this.stop();
      process.exit(130);
    });
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    process.stdout.write("\x1b[?25h\x1b[?1049l");
  }

  private render() {
    const W = Math.max(40, process.stdout.columns ?? 100);
    const H = Math.max(20, process.stdout.rows ?? 30);
    const rule = (title = "") =>
      title ? `${dim("──")} ${bold(title)} ${dim("─".repeat(Math.max(0, W - title.length - 4)))}` : dim("─".repeat(W));
    const out: string[] = [];

    // Header
    const clock = new Date().toLocaleTimeString("en-IN", { hour12: false });
    const right = `${shortUrl(this.site, 40)} · ${clock}`;
    out.push(`${fit(` ${magenta("◆")} ${bold("LOOK RESEARCH RUNNER")}`, W - right.length - 1)}${dim(right)}`);
    out.push(rule());

    // Now
    const now = currentStatus();
    const spin = cyan(FRAMES[frame++ % FRAMES.length]);
    if (this.job) {
      const who = this.job.celebrity ? `${bold(this.job.celebrity)} · ` : "";
      const since = now ? ` ${dim(`· ${elapsed(Date.now() - now.since)}`)}` : "";
      out.push(` ${bold("NOW")}  ${spin} ${now ? now.text : "working"}${since}`);
      out.push(
        `      ${who}${cyan(shortUrl(this.job.url, 60))}${this.job.revising ? yellow("  ↻ research again") : ""} ${dim(`· job ${this.job.id} · ${elapsed(Date.now() - this.job.started)} · ${this.job.tally.steps} steps`)}`,
      );
    } else {
      out.push(` ${bold("NOW")}  ${spin} ${dim(now ? now.text : "idle")}`);
      out.push(`      ${dim("Queue a look on the site and it starts within a minute.")}`);
    }

    // Queue | Today
    const leftW = Math.floor(W * 0.55);
    const rightW = W - leftW - 1;
    const left: string[] = [];
    const q = this.queue;
    if (!q) left.push(dim("checking…"));
    else if ("error" in q) left.push(yellow(q.error));
    else if (!q.items.length) left.push(dim("Nothing waiting."));
    else
      q.items.forEach((item, i) =>
        left.push(
          `${dim(`${i + 1}.`)} ${item.celebrity ? `${item.celebrity} · ` : ""}${shortUrl(item.instagramUrl, 40)}${item.revising ? yellow(" ↻") : ""} ${dim(`· ${elapsed(Date.now() - Date.parse(item.createdAt))}`)}`,
        ),
      );
    const t = this.today;
    const runs = t.drafted + t.failed + t.other;
    const rightCol = [
      `${dim("looks  ")} ${green(`${t.drafted} drafted`)}${t.failed ? ` · ${red(`${t.failed} failed`)}` : ""}`,
      `${dim("cost   ")} ${bold(`$${t.cost.toFixed(2)}`)}${runs ? dim(` · $${(t.cost / runs).toFixed(2)} a run`) : ""}`,
      `${dim("time   ")} ${runs ? `${elapsed(t.ms)} ${dim(`· avg ${elapsed(t.ms / runs)}`)}` : dim("—")}`,
      `${dim("Claude ")} ${t.steps} steps`,
      `${dim("       ")} ${dim(`${t.search} searches · ${t.fetch} pages · ${t.shop} shops`)}`,
      `${dim("session")} ${this.sessionDone} done ${dim(`· up ${elapsed(Date.now() - this.sessionStart)}`)}`,
    ];
    const count = q && "items" in q ? ` (${q.items.length})` : "";
    const rows = Math.min(8, Math.max(rightCol.length, left.length));
    out.push(rule());
    out.push(`${fit(` ${bold(`QUEUE${count}`)}`, leftW)}${dim("│")}${fit(` ${bold("TODAY")}`, rightW)}`);
    for (let i = 0; i < rows; i++) {
      const l = i === rows - 1 && left.length > rows ? dim(`… ${left.length - rows + 1} more`) : (left[i] ?? "");
      out.push(`${fit(` ${l}`, leftW - 1)} ${dim("│")}${fit(` ${rightCol[i] ?? ""}`, rightW)}`);
    }

    // The live feed fills the rest
    out.push(rule("LIVE FEED"));
    const room = H - out.length - 1;
    const feed = this.lines.slice(-room);
    while (feed.length < room) feed.push("");
    out.push(...feed);
    out.push(dim(` Ctrl+C to stop · each run is saved in runs/ · notifications ${process.env.LOOKS_RUNNER_NOTIFY === "0" ? "off" : "on"}`));

    process.stdout.write(`\x1b[H${out.map((line) => fit(line, W)).join("\n")}`);
  }
}

let dashboard: Dashboard | undefined;

/** Switches the terminal to the full-screen dashboard (only in a real terminal); false if it could not. */
export function startDashboard(site: string): boolean {
  if (!process.stdout.isTTY) return false;
  dashboard = new Dashboard(site);
  dashboard.start();
  return true;
}

export function stopDashboard() {
  dashboard?.stop();
  dashboard = undefined;
}

export const dashboardJob = (job: DashboardJob | null) => dashboard?.setJob(job);
export const dashboardQueue = (queue: { items: QueueItem[] } | { error: string }) => dashboard?.setQueue(queue);
export const dashboardToday = (today: Today) => dashboard?.setToday(today);
export const isDashboard = () => Boolean(dashboard);
