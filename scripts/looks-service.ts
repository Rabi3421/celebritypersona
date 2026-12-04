/**
 * Keeps the look research runner on in the background on this Mac, so the
 * admin panel's "Start research" is all it takes: no terminal to open.
 *
 *     npm run looks:service              switch it on (or restart it after a code change)
 *     npm run looks:service -- stop      switch it off
 *     npm run looks:service -- status    is it on?
 *     npm run looks:logs                 watch it work, the same lines as the terminal
 *
 * A LaunchAgent runs `npm run looks:runner` when you log in and starts it
 * again within 30 seconds if it ever stops (no network at login, a crash).
 * The runner asks the site for work every 15 seconds and mirrors each job's
 * steps to the admin panel while it researches.
 *
 * Output goes to ~/.celebritypersona-monitor/looks-runner.log.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const LABEL = "com.celebritypersona.looks-runner";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = join(homedir(), ".celebritypersona-monitor", "looks-runner.log");
const DOMAIN = `gui/${userInfo().uid}`;
const command = process.argv[2] ?? "start";
/** A log past this size starts again empty when the service is switched on. */
const LOG_MAX_BYTES = 20 * 1024 * 1024;

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function launchctl(...args: string[]) {
  try {
    return execFileSync("launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return null;
  }
}

if (process.platform !== "darwin") {
  console.error("This uses macOS's launchd. On another system, keep `npm run looks:runner` running with that system's own service manager.");
  process.exit(1);
}

if (command === "stop") {
  launchctl("bootout", DOMAIN, PLIST);
  if (existsSync(PLIST)) rmSync(PLIST);
  console.log("The research runner is off. Looks added in the admin panel wait until you run: npm run looks:service");
} else if (command === "status") {
  const info = existsSync(PLIST) ? launchctl("print", `${DOMAIN}/${LABEL}`) : null;
  const pid = info?.match(/\bpid = (\d+)/)?.[1];
  console.log(
    !info
      ? "Off. Switch it on with: npm run looks:service"
      : pid
        ? `On (process ${pid}). Watch it with: npm run looks:logs`
        : `Installed but not running right now; launchd starts it again within 30 seconds. Log: ${LOG}`,
  );
} else {
  // A login shell, so npm, node and claude are found the way they are in Terminal.
  const run = `cd '${process.cwd().replace(/'/g, "'\\''")}' && exec npm run looks:runner`;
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
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>EnvironmentVariables</key>
  <dict><key>NO_COLOR</key><string>1</string></dict>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`;
  mkdirSync(join(homedir(), "Library", "LaunchAgents"), { recursive: true });
  mkdirSync(join(homedir(), ".celebritypersona-monitor"), { recursive: true });
  if (existsSync(LOG) && statSync(LOG).size > LOG_MAX_BYTES) writeFileSync(LOG, "");
  writeFileSync(PLIST, plist);
  launchctl("bootout", DOMAIN, PLIST);
  if (launchctl("bootstrap", DOMAIN, PLIST) === null) {
    console.error(`Wrote ${PLIST} but launchctl would not load it. Try: launchctl bootstrap ${DOMAIN} ${PLIST}`);
    process.exit(1);
  }
  console.log(
    `The research runner is on: it starts when you log in and restarts by itself if it stops.\n` +
      `Add looks in the admin panel and watch them there. Terminal view: npm run looks:logs\n` +
      `Switch it off with: npm run looks:service -- stop`,
  );
}
