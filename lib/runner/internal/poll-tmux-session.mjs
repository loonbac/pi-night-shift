import { inspectHumanGate } from "../../delivery/public.mjs";
import { defaultRunCommand } from "./default-run-command.mjs";

// Standalone outcome lines emitted by the night session's final message.
// Pi TUI renders with left padding and models sometimes wrap the sentinel in
// backticks, so each pattern tolerates optional leading whitespace and one
// surrounding backtick pair. The `<...>` placeholders printed in the preamble
// itself still can never match: completed/verifier require a real hex SHA and
// blocked/verifier fields reject a leading `<`.
const COMPLETED_PATTERN = /^\s*`?NIGHT_SHIFT_OUTCOME:\s+completed\s+commit=([0-9a-f]{7,40})`?\s*$/gm;
const BLOCKED_PATTERN = /^\s*`?NIGHT_SHIFT_OUTCOME:\s+blocked\s+reason=(?!<)([^`\n]+?)`?\s*$/gm;
const VERIFIER_PATTERN = /^\s*`?NIGHT_SHIFT_VERIFIER:\s+status=(PASS|ISSUES|BLOCKED)\s+commit=([0-9a-f]{7,40})\s+agent=(?!<)(\S+)\s+method=(?!<)([^`\n]+?)`?\s*$/gm;

const PROMPT_EDGE_CHARS = "\\s│┃┆┇┊┋>";
const PROMPT_LINE_LEAD = new RegExp(`^[${PROMPT_EDGE_CHARS}]+`);
const PROMPT_LINE_TRAIL = new RegExp(`[${PROMPT_EDGE_CHARS}]+$`);

// Volatile TUI chrome that must NOT count as session activity (S10): a live
// pane repaints spinners, elapsed timers, clocks, percentages, progress bars
// and status/footer separators every frame, which would otherwise reset the
// watchdog's inactivity timeout forever on a stuck session.
const BRAILLE_SPINNER = /[\u2800-\u28FF]/g;
const ASCII_SPINNER_FRAME = /(^|[\s(])[/\\|-](?=[\s)]|$)/g;
const CLOCK_TIME = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const ELAPSED_TIME = /\b(?:\d+h\s*)?\d+m\s*\d+s\b|\b\d+h(?:\s*\d+m)?\b|\b\d+s\b/g;
const PERCENT = /\d+(?:\.\d+)?%/g;
const BRACKET_BAR = /\[[█▇▆▅▄▃▂▁░▒▓#=_─\s-]{3,}\]/g;
const BLOCK_BAR = /[█▇▆▅▄▃▂▁░▒▓]{2,}/g;
const GUARD_LINE = /^\s*\[[\w.-]+-guard\]\s/;
const CHROME_ONLY_LINE = /^[\s│┃┆┇┊┋┄┅┈┉─━═=_/\\|-]+$/;

/**
 * Normalizes a captured pane for activity comparison only (S10). Outcome
 * lines, consent gates and all other parsing still run on the raw pane.
 * Volatile chrome is collapsed to stable tokens (or dropped when a line is
 * nothing but chrome), so two snapshots that differ only in spinner frames,
 * timers, percentages, progress bars or `[...-guard]` ambient log lines
 * compare equal and do not advance `lastActivityAt`.
 */
export function normalizePaneForActivity(paneText) {
  const kept = [];
  for (const line of String(paneText).split("\n")) {
    if (GUARD_LINE.test(line)) continue;
    if (CHROME_ONLY_LINE.test(line)) continue; // pure spinner frame or separator line
    const normalized = line
      .replace(BRAILLE_SPINNER, "")
      .replace(ASCII_SPINNER_FRAME, "$1<spinner>")
      .replace(CLOCK_TIME, "<time>")
      .replace(ELAPSED_TIME, "<elapsed>")
      .replace(PERCENT, "<pct>")
      .replace(BRACKET_BAR, "<bar>")
      .replace(BLOCK_BAR, "<bar>");
    if (CHROME_ONLY_LINE.test(normalized)) continue;
    kept.push(normalized);
  }
  return kept.join("\n");
}

// Removes lines that are just an echo of the prompt we pasted into the pane
// (the night preamble itself mentions "provider consent", so feeding the raw
// pane to inspectHumanGate would self-trigger on our own instructions). Each
// pane line is cleaned (box-drawing/quote/whitespace edges stripped, internal
// whitespace collapsed, lowercased) and dropped when the cleaned text is a
// substring of the normalized prompt, or when it is empty. Genuinely new lines
// are kept verbatim, so a real consent prompt still matches inspectHumanGate.
function stripPromptEcho(paneText, promptText) {
  const normalizedPrompt = String(promptText ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (normalizedPrompt.length === 0) return paneText;
  const kept = [];
  for (const line of String(paneText).split("\n")) {
    const cleaned = line.replace(PROMPT_LINE_LEAD, "").replace(PROMPT_LINE_TRAIL, "").replace(/\s+/g, " ").trim().toLowerCase();
    if (cleaned.length === 0) continue;
    if (normalizedPrompt.includes(cleaned)) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`createTmuxSessionPoller requires a non-empty string ${name}, got ${JSON.stringify(value)}`);
  }
}

function lastMatch(text, pattern) {
  pattern.lastIndex = 0;
  let last = null;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    last = match;
  }
  return last;
}

function splitLogOutput(text) {
  const newlineIndex = text.indexOf("\n");
  if (newlineIndex === -1) {
    return { commitSha: text.trim(), commitMessage: "" };
  }
  return { commitSha: text.slice(0, newlineIndex).trim(), commitMessage: text.slice(newlineIndex + 1) };
}

/**
 * Live poller for one interactive Pi TUI session running in tmux (S10/S15).
 *
 * Returns an async `poll()` compatible with `watchItem`'s snapshot contract.
 * Each poll captures the pane (last 200 lines) and:
 *
 *  1. tracks activity per poller: `lastActivityAt` only advances when the
 *     normalized pane content changed (see `normalizePaneForActivity`), so a
 *     frozen pane — or one repainting only volatile TUI chrome — genuinely
 *     trips the watchdog's inactivity timeout;
 *  2. reports a human gate (S15) as `{ status: "working", consentRequired: true }`
 *     before anything else — scanned on the pane minus `promptText` (the pasted
 *     night preamble), so our own instructions never self-trigger the gate;
 *  3. parses the LAST standalone `NIGHT_SHIFT_OUTCOME:` / `NIGHT_SHIFT_VERIFIER:`
 *     line (ignoring the preamble's `<...>` placeholders), verifies the reported
 *     commit with git inside the worktree, kills the idle tmux session and
 *     returns `completed` (or `blocked` when the commit cannot be verified);
 *  4. falls back to git when the tmux session already exited: commits on
 *     `baseBranch..HEAD` mean `completed`, otherwise `blocked`.
 *
 * `runCommand` and `now` are injectable for tests.
 */
export function createTmuxSessionPoller({
  sessionName,
  worktreePath,
  baseBranch = "master",
  promptText = "",
  runCommand = defaultRunCommand,
  now = Date.now,
}) {
  requireNonEmptyString(sessionName, "sessionName");
  requireNonEmptyString(worktreePath, "worktreePath");
  if (typeof runCommand !== "function") {
    throw new TypeError(`createTmuxSessionPoller requires runCommand to be a function, got ${JSON.stringify(runCommand)}`);
  }
  if (typeof now !== "function") {
    throw new TypeError(`createTmuxSessionPoller requires now to be a function, got ${JSON.stringify(now)}`);
  }

  let lastNormalizedPane = null;
  let lastActivityAt = now();

  async function killSessionBestEffort() {
    try {
      await runCommand("tmux", ["kill-session", "-t", sessionName], {});
    } catch {
      // Already exited — nothing to kill.
    }
  }

  async function pollExitedSession() {
    const activityAt = now();
    try {
      const { stdout: countOut } = await runCommand(
        "git",
        ["-C", worktreePath, "rev-list", "--count", `${baseBranch}..HEAD`],
        {}
      );
      const count = Number.parseInt(String(countOut ?? "").trim(), 10);
      if (Number.isFinite(count) && count > 0) {
        const { stdout: logOut } = await runCommand(
          "git",
          ["-C", worktreePath, "log", "-1", "--format=%H%n%B", "HEAD"],
          {}
        );
        const text = typeof logOut === "string" ? logOut : String(logOut ?? "");
        const { commitSha, commitMessage } = splitLogOutput(text);
        return { status: "completed", commitSha, commitMessage, lastActivityAt: activityAt };
      }
    } catch {
      // git inspection failed — fall through to the blocked outcome.
    }
    return {
      status: "blocked",
      reason: "tmux session exited without producing any commits on branch",
      lastActivityAt: activityAt,
    };
  }

  async function pollCompletedOutcome(paneText, sha) {
    try {
      await runCommand("git", ["-C", worktreePath, "rev-parse", "--verify", `${sha}^{commit}`], {});
      const { stdout: logOut } = await runCommand(
        "git",
        ["-C", worktreePath, "log", "-1", "--format=%H%n%B", sha],
        {}
      );
      const text = typeof logOut === "string" ? logOut : String(logOut ?? "");
      const { commitSha, commitMessage } = splitLogOutput(text);

      const verifierMatch = lastMatch(paneText, VERIFIER_PATTERN);
      const verifierVerdict =
        verifierMatch === null
          ? undefined
          : {
              verifierRole: "gentle-ai-verify",
              readOnly: true,
              status: verifierMatch[1],
              observedCommitSha: verifierMatch[2],
              verifierAgentId: verifierMatch[3],
              method: verifierMatch[4].trim(),
            };

      await killSessionBestEffort();
      return {
        status: "completed",
        commitSha,
        commitMessage,
        ...(verifierVerdict !== undefined ? { verifierVerdict } : {}),
        lastActivityAt,
      };
    } catch {
      await killSessionBestEffort();
      return {
        status: "blocked",
        reason: `reported commit ${sha} not found in worktree`,
        lastActivityAt,
      };
    }
  }

  return async function poll() {
    let paneText;
    try {
      // -J joins soft-wrapped lines so 80-column pane wrapping cannot split a
      // sentinel line; -S -200 keeps the last 200 lines of history.
      const { stdout } = await runCommand("tmux", ["capture-pane", "-t", sessionName, "-p", "-J", "-S", "-200"], {});
      paneText = typeof stdout === "string" ? stdout : String(stdout ?? "");
    } catch {
      // The tmux session no longer exists: fall back to git on the worktree.
      return pollExitedSession();
    }

    // S10: activity is tracked on the normalized pane, so repainting volatile
    // TUI chrome (spinners, timers, status bars, guard log lines) never
    // resets the inactivity timeout; only real content changes do.
    const normalizedPane = normalizePaneForActivity(paneText);
    if (normalizedPane !== lastNormalizedPane) {
      lastNormalizedPane = normalizedPane;
      lastActivityAt = now();
    }

    // S15: a human gate always wins over any outcome line. The gate scan runs
    // on the pane minus our own pasted prompt, so echoing the night preamble
    // never self-triggers; a genuinely new consent prompt still does.
    const gate = inspectHumanGate(stripPromptEcho(paneText, promptText));
    if (gate !== null) {
      return {
        status: "working",
        consentRequired: true,
        reason: `human gate detected (${gate.gateKind}): ${gate.detail}`,
        lastActivityAt,
      };
    }

    const completedMatch = lastMatch(paneText, COMPLETED_PATTERN);
    if (completedMatch !== null) {
      return pollCompletedOutcome(paneText, completedMatch[1]);
    }

    const blockedMatch = lastMatch(paneText, BLOCKED_PATTERN);
    if (blockedMatch !== null) {
      await killSessionBestEffort();
      return { status: "blocked", reason: blockedMatch[1].trim(), lastActivityAt };
    }

    return { status: "working", lastActivityAt };
  };
}
