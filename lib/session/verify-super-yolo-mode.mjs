import { defaultRunCommand } from "./internal/default-run-command.mjs";
import { defaultSleep } from "./internal/default-sleep.mjs";

export const DEFAULT_SUPER_YOLO_MARKER = /super-?yolo/i;

// The raw `/gentle:mode super-yolo` command echoed in the pane (e.g. when the
// command was sent before the TUI finished mounting) must NEVER count as a
// mode confirmation: strip it before testing the marker.
const MODE_COMMAND_ECHO = /\/gentle:mode\s+super-?yolo/gi;

/**
 * Polls `tmux capture-pane -t <sessionName> -p` (bounded attempts/interval,
 * injectable runner and sleep) until the captured pane shows the super-yolo
 * confirmation marker. Pure query: it sends nothing to the session. Returns
 * { verified, attempts, paneExcerpt }; the caller decides what to do when
 * verified is false (launchSession throws ModeVerificationError and never
 * sends the objective).
 */
export async function verifySuperYoloMode({
  sessionName,
  runCommand = defaultRunCommand,
  sleep = defaultSleep,
  maxAttempts = 40,
  intervalMs = 250,
  marker = DEFAULT_SUPER_YOLO_MARKER,
}) {
  if (typeof sessionName !== "string" || sessionName.length === 0) {
    throw new TypeError(`verifySuperYoloMode requires a non-empty string sessionName, got ${JSON.stringify(sessionName)}`);
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError(`verifySuperYoloMode requires an integer maxAttempts >= 1, got ${JSON.stringify(maxAttempts)}`);
  }
  let paneExcerpt = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { stdout } = await runCommand("tmux", ["capture-pane", "-t", sessionName, "-p"], {});
    paneExcerpt = stdout ?? "";
    const sanitized = paneExcerpt.replace(MODE_COMMAND_ECHO, "");
    if (marker.test(sanitized)) {
      return { verified: true, attempts: attempt, paneExcerpt };
    }
    if (attempt < maxAttempts) await sleep(intervalMs);
  }
  return { verified: false, attempts: maxAttempts, paneExcerpt };
}
