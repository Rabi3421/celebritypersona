/**
 * Schedules the morning stock check on this Mac.
 *
 *     npm run looks:stock:schedule              install (or update): every day at 08:00
 *     npm run looks:stock:schedule -- remove    stop scheduling it
 *     npm run looks:stock:schedule -- status    is it scheduled?
 *
 * A LaunchAgent runs `npm run looks:stock` at 08:00. If the Mac is asleep
 * then, macOS runs it when it wakes. The runner, when it is running, also
 * starts the check from 08:00 if it has not run yet; whichever starts first
 * does it, and the other sees it already ran today.
 *
 * Output goes to ~/.celebritypersona-monitor/stock-check.log, and every run
 * is saved in runs/ like the research runs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const LABEL = "com.celebritypersona.stock-check";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = join(homedir(), ".celebritypersona-monitor", "stock-check.log");
const DOMAIN = `gui/${userInfo().uid}`;
const command = process.argv[2] ?? "install";

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function launchctl(...args: string[]) {
  try {
    return execFileSync("launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
}

if (process.platform !== "darwin") {
  console.error("This schedules the check with macOS's launchd. On another system, run `npm run looks:stock` from its own scheduler at 08:00.");
  process.exit(1);
}

if (command === "remove") {
  launchctl("bootout", DOMAIN, PLIST);
  if (existsSync(PLIST)) rmSync(PLIST);
  console.log("The morning stock check is no longer scheduled.");
} else if (command === "status") {
  console.log(existsSync(PLIST) && launchctl("print", `${DOMAIN}/${LABEL}`) ? `Scheduled every day at 08:00 (${PLIST}). Log: ${LOG}` : "Not scheduled. Run: npm run looks:stock:schedule");
} else {
  // A login shell, so npm, node and claude are found the way they are in Terminal.
  const run = `cd '${process.cwd().replace(/'/g, "'\\''")}' && npm run looks:stock`;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>-lc</string>
    <string>${xml(run)}</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>0</integer></dict>
  <key>EnvironmentVariables</key>
  <dict><key>NO_COLOR</key><string>1</string></dict>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`;
  mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
  mkdirSync(join(homedir(), ".celebritypersona-monitor"), { recursive: true });
  writeFileSync(PLIST, plist);
  launchctl("bootout", DOMAIN, PLIST);
  if (launchctl("bootstrap", DOMAIN, PLIST) === null) {
    console.error(`Wrote ${PLIST} but launchctl would not load it. Try: launchctl bootstrap ${DOMAIN} ${PLIST}`);
    process.exit(1);
  }
  console.log(`Scheduled: the stock check runs every day at 08:00 (or when the Mac wakes after it).\nLog: ${LOG}\nStop it with: npm run looks:stock:schedule -- remove`);
}
