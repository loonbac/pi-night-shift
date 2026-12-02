import os from "node:os";
import path from "node:path";
import { createWorktree } from "./create-worktree.mjs";
import { removeWorktree } from "./remove-worktree.mjs";
import { verifySuperYoloMode } from "./verify-super-yolo-mode.mjs";
import { HeadlessSessionUnsupportedError } from "./headless-session-unsupported-error.mjs";
import { TmuxUnavailableError } from "./tmux-unavailable-error.mjs";
import { ModeVerificationError } from "./mode-verification-error.mjs";
import { defaultRunCommand } from "./internal/default-run-command.mjs";
import { defaultSleep } from "./internal/default-sleep.mjs";
import { tmuxSessionName } from "./internal/tmux-session-name.mjs";

const SUPER_YOLO_MODE_COMMAND = "/gentle:mode super-yolo";
const HEADLESS_PRINT_ARGS = new Set(["--print", "-p"]);

// Real TUI-mounted markers (prompt glyph, panel header, context bar, banner).
// Pre-TUI startup noise like `[altup-guard] install: installed (installed)`
// or extension banners must NOT declare readiness.
export const DEFAULT_TUI_READY_MARKER = /[›❯]|\[ Panel \]|ctx\s|\bpi\s+TUI\b/i;

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`launchSession requires a non-empty string ${name}, got ${JSON.stringify(value)}`);
  }
}

async function assertTmuxAvailable(runCommand) {
  try {
    await runCommand("tmux", ["-V"], {});
  } catch (err) {
    throw new TmuxUnavailableError({ cause: err });
  }
}

async function waitForTuiReady({ sessionName, runCommand, sleep, maxAttempts, intervalMs, readyMarker }) {
  let paneExcerpt = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { stdout } = await runCommand("tmux", ["capture-pane", "-t", sessionName, "-p"], {});
    paneExcerpt = stdout ?? "";
    if (readyMarker.test(paneExcerpt)) {
      return { ready: true, attempts: attempt, paneExcerpt };
    }
    if (attempt < maxAttempts) await sleep(intervalMs);
  }
  return { ready: false, attempts: maxAttempts, paneExcerpt };
}

async function cleanupSession({ sessionName, repositoryPath, worktreePath, branchName, runCommand }) {
  const cleanup = { killedSession: false, removedWorktree: false, errors: [] };
  try {
    await runCommand("tmux", ["kill-session", "-t", sessionName], {});
    cleanup.killedSession = true;
  } catch (err) {
    cleanup.errors.push(`kill-session: ${err?.message ?? err}`);
  }
  try {
    await removeWorktree({ repositoryPath, worktreePath, branchName, runCommand });
    cleanup.removedWorktree = true;
  } catch (err) {
    cleanup.errors.push(`removeWorktree: ${err?.message ?? err}`);
  }
  return cleanup;
}

/**
 * Launches one work item in its own interactive pi TUI session (S4-S6):
 *
 *  1. Refuses headless runs up front (S5): headless:true, mode:"print" or a
 *     --print/-p pi arg throw HeadlessSessionUnsupportedError before any side
 *     effect; missing tmux throws TmuxUnavailableError.
 *  2. Creates a dedicated branch+worktree for the item (S4/S9).
 *  3. Starts a unique tmux session named after the item, with the tmux working
 *     directory set to the worktree (via tmux `-c <worktreePath>`) and the
 *     command `pi ...piArgs`. `-c`/`--continue` is a boolean flag in pi, not a
 *     cwd flag, so the worktree cwd is set by tmux, never passed to pi.
 *  4. Waits for TUI readiness, sends `/gentle:mode super-yolo` + Enter and
 *     verifies via capture-pane (S6). Only after verified super-yolo is the
 *     objective sent. If verification fails within bounds, the tmux session is
 *     killed, the worktree removed and ModeVerificationError thrown — the
 *     objective is NEVER sent without verified super-yolo.
 *
 * `runCommand` and `sleep` are injectable for tests; by default they execute
 * real binaries (git/tmux) via execFile and real timers.
 */
export async function launchSession({
  itemId,
  repositoryPath,
  objective,
  worktreePath = null,
  branchName = null,
  baseRef = null,
  headless = false,
  mode = null,
  piArgs = [],
  runCommand = defaultRunCommand,
  sleep = defaultSleep,
  readyMarker = DEFAULT_TUI_READY_MARKER,
  readyMaxAttempts = 60,
  readyIntervalMs = 250,
  modeMaxAttempts = 40,
  modeIntervalMs = 250,
  pasteSubmitDelayMs = 300,
}) {
  requireNonEmptyString(itemId, "itemId");
  requireNonEmptyString(repositoryPath, "repositoryPath");
  requireNonEmptyString(objective, "objective");
  if (!Array.isArray(piArgs)) {
    throw new TypeError(`launchSession requires piArgs to be an array, got ${JSON.stringify(piArgs)}`);
  }

  // S5: refuse headless before any side effect.
  if (headless === true) {
    throw new HeadlessSessionUnsupportedError({ reason: "headless: true" });
  }
  if (mode === "print") {
    throw new HeadlessSessionUnsupportedError({ reason: 'mode: "print"' });
  }
  const printArg = piArgs.find((arg) => HEADLESS_PRINT_ARGS.has(arg));
  if (printArg !== undefined) {
    throw new HeadlessSessionUnsupportedError({ reason: "piArgs contains a non-interactive print flag", arg: printArg });
  }

  const sessionName = tmuxSessionName(itemId);
  const branch = branchName ?? `night-shift/${itemId}`;
  const worktree = worktreePath ?? path.join(os.tmpdir(), "night-shift-worktrees", sessionName);

  // S5: tmux must be available.
  await assertTmuxAvailable(runCommand);

  // S4/S9: dedicated worktree per item.
  await createWorktree({ repositoryPath, branchName: branch, worktreePath: worktree, baseRef, runCommand });

  // S4: unique tmux session, cwd = worktree (via tmux -c), runs `pi ...piArgs`.
  // `-c`/`--continue` is a boolean flag in pi, not a cwd flag, so the worktree
  // cwd must NOT be passed to pi; it is set only by tmux `-c <worktree>`.
  try {
    await runCommand("tmux", ["new-session", "-d", "-s", sessionName, "-c", worktree, "pi", ...piArgs], {});
  } catch (err) {
    const cleanup = await cleanupSession({ sessionName, repositoryPath, worktreePath: worktree, branchName: branch, runCommand });
    const wrapped = new Error(`tmux new-session failed for session ${JSON.stringify(sessionName)}: ${err?.message ?? err}`, { cause: err });
    wrapped.cleanup = cleanup;
    throw wrapped;
  }

  const ready = await waitForTuiReady({
    sessionName,
    runCommand,
    sleep,
    maxAttempts: readyMaxAttempts,
    intervalMs: readyIntervalMs,
    readyMarker,
  });
  if (!ready.ready) {
    const cleanup = await cleanupSession({ sessionName, repositoryPath, worktreePath: worktree, branchName: branch, runCommand });
    throw new ModeVerificationError({
      stage: "tui-ready",
      sessionName,
      attempts: ready.attempts,
      paneExcerpt: ready.paneExcerpt,
      cleanup,
    });
  }

  // S6: super-yolo mode BEFORE the objective, and verified.
  await runCommand("tmux", ["send-keys", "-t", sessionName, SUPER_YOLO_MODE_COMMAND, "Enter"], {});
  const verification = await verifySuperYoloMode({
    sessionName,
    runCommand,
    sleep,
    maxAttempts: modeMaxAttempts,
    intervalMs: modeIntervalMs,
  });
  if (!verification.verified) {
    const cleanup = await cleanupSession({ sessionName, repositoryPath, worktreePath: worktree, branchName: branch, runCommand });
    throw new ModeVerificationError({
      stage: "mode",
      sessionName,
      attempts: verification.attempts,
      paneExcerpt: verification.paneExcerpt,
      cleanup,
    });
  }

  // Only now, with super-yolo verified, the objective goes to the session.
  if (objective.includes("\n")) {
    // Multiline objectives (the full Markdown night preamble) go through a
    // bracketed paste so internal newlines never submit partial prompts in
    // the Pi TUI: load a named buffer, paste it with bracketed-paste mode,
    // then submit once with Enter.
    const bufferName = `${sessionName}-objective`;
    await runCommand("tmux", ["set-buffer", "-b", bufferName, "--", objective], {});
    await runCommand("tmux", ["paste-buffer", "-p", "-d", "-b", bufferName, "-t", sessionName], {});
    // Let the Pi TUI finish processing the bracketed-paste end sequence
    // (\x1b[201~) before Enter submits, or the whole preamble sits unsubmitted
    // in the input box.
    await sleep(pasteSubmitDelayMs);
    await runCommand("tmux", ["send-keys", "-t", sessionName, "Enter"], {});
  } else {
    await runCommand("tmux", ["send-keys", "-t", sessionName, "-l", objective], {});
    await runCommand("tmux", ["send-keys", "-t", sessionName, "Enter"], {});
  }

  return {
    itemId,
    sessionName,
    repositoryPath,
    worktreePath: worktree,
    branchName: branch,
    modeVerified: true,
    modeAttempts: verification.attempts,
  };
}
