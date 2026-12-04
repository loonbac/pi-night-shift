import { InvalidPreambleInputError } from "./invalid-preamble-input-error.mjs";
import { buildOddStep3Replacement } from "./build-odd-step3-replacement.mjs";

const REQUIRED_STRING_FIELDS = ["itemId", "branchName", "objective"];
const OPTIONAL_STRING_FIELDS = ["repositoryPath", "worktreePath", "featureDocPath"];

// Builds the deterministic preamble text the runner prepends to an item's
// objective before the night session starts (T3 / S7). Same input, same text:
// no timestamps, no randomness.
export function buildNightPreamble(input = {}) {
  const {
    itemId,
    repositoryPath,
    branchName,
    worktreePath,
    objective,
    featureDocPath,
    tokenBudget,
  } = input === null ? {} : input;
  const fail = (field, message) => {
    throw new InvalidPreambleInputError(message, { field });
  };
  if (input !== null && (typeof input !== "object" || Array.isArray(input))) {
    fail(undefined, "input must be a plain object of preamble fields");
  }
  const values = { itemId, branchName, objective, repositoryPath, worktreePath, featureDocPath, tokenBudget };
  for (const field of REQUIRED_STRING_FIELDS) {
    const value = values[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      fail(field, `${field} must be a non-empty string`);
    }
  }
  for (const field of OPTIONAL_STRING_FIELDS) {
    const value = values[field];
    if (value !== undefined && (typeof value !== "string" || value.length === 0)) {
      fail(field, `${field} must be a non-empty string when present`);
    }
  }
  if (
    tokenBudget !== undefined &&
    (typeof tokenBudget !== "number" || !Number.isFinite(tokenBudget) || tokenBudget <= 0)
  ) {
    fail("tokenBudget", "tokenBudget must be a positive finite number when present");
  }

  const lines = [
    `# Night-shift objective preamble — item ${itemId}`,
    "",
    "You are running unattended, overnight, inside a dedicated worktree under Gentle AI.",
    "A human is asleep and will not answer. Everything below is in force for this item.",
    "",
    "## Context",
    "",
  ];
  if (repositoryPath !== undefined) lines.push(`- Repository: ${repositoryPath}`);
  lines.push(`- Branch: ${branchName}`);
  if (worktreePath !== undefined) lines.push(`- Worktree: ${worktreePath}`);
  if (featureDocPath !== undefined) lines.push(`- ODD feature document: ${featureDocPath}`);
  if (tokenBudget !== undefined) lines.push(`- Token budget: ${tokenBudget}`);
  const boundaryTail =
    repositoryPath !== undefined || worktreePath !== undefined
      ? ` (${[
          ...(repositoryPath !== undefined ? [`\`${repositoryPath}\``] : []),
          ...(worktreePath !== undefined ? [`worktree \`${worktreePath}\``] : []),
        ].join(", ")})`
      : "";
  lines.push(
    "",
    "## No interactive questions (S7)",
    "",
    "Do NOT call `ask_user_choice` and do NOT call `ask_user_question`. No interactive",
    "question to the human is allowed in this session; a question left unanswered stalls",
    "the whole queue. When you feel the urge to ask, decide instead (next section).",
    "",
    "## Stay inside the worktree — never wait on a path prompt (S7, S15)",
    "",
    "Every `read`, `write`, `edit`, `grep`, `find` and `ls` target must resolve",
    `inside the session boundary named in \`## Context\`${boundaryTail}.`,
    "",
    "- Reading a file in a DIFFERENT repository, clone or directory tree triggers an",
    '  interactive approval prompt: "Allow access outside the session worktree?".',
    "  That prompt is NOT an `ask_user_*` tool and NOT a provider-consent gate, so",
    "  nobody is watching it and it is never answered overnight: the item hangs until",
    "  morning. Never issue a call that can raise it, and never wait on it.",
    "- If information genuinely lives outside the boundary, do not reach for it.",
    "  Record the need as a decision entry in the `## Log` section of the feature",
    "  document (`retractableVia` naming the file that would have been read) and",
    "  continue with what the boundary contains.",
    "- Tool availability is not permission. A tool being usable, or a path being",
    "  OS-readable, is not authorization to reach outside the boundary. This binds",
    "  anything you delegate too: never instruct another agent to read outside the",
    "  boundary.",
    "",
    "## Never wait on a session-messaging consent prompt (S7, S15)",
    "",
    "Asking another Pi session costs a human consent decision: `orchestrator_send_message`",
    "shows an interactive prompt with the choices \"Allow once\", \"Allow for this session\"",
    "and \"Deny\". Nobody is awake, so it never resolves and the item hangs until morning.",
    "Never wait on it, and never issue a call that can raise it.",
    "",
    "- That prompt is NOT covered by Super YOLO and NOT covered by the `ask_user_*`",
    "  prohibition above: it is a separate gate, so neither one lifts it.",
    "- Cross-session coordination is therefore not available to this item as a way to",
    "  unblock itself. Do not make the item's progress depend on asking, consulting or",
    "  messaging another session.",
    "- If the item genuinely needs information or a decision from another session or from",
    "  the human, record it as a decision entry in the `## Log` section of the feature",
    "  document (with `retractableVia`) and continue with what this worktree contains.",
    "  If it cannot continue at all, signal the `blocked` outcome rather than asking.",
    "- `orchestrator_list` is read-only discovery and does not prompt; reading the peer",
    "  list is allowed if genuinely needed.",
    "",
    "## Autonomous decisions, recorded and retractable (S8, S23)",
    "",
    "When a decision would normally require the human: think deeply, choose the most",
    "reversible option, and keep going. Then record the decision in the `## Log` section",
    `of the feature document${featureDocPath !== undefined ? ` (${featureDocPath})` : ""}: one entry with`,
    "`id`, `question`, `decision`, `rationale`, `alternativesConsidered` (the rejected",
    "options), `retractableVia` and `recordedAt`.",
    "",
    "Every decision must stay retractable through git: work in commits on branch",
    `\`${branchName}\`${worktreePath !== undefined ? ` inside the dedicated worktree \`${worktreePath}\`` : ""},`,
    "one commit per verified unit, so reverting a decision means reverting those commits",
    "(or discarding the worktree) and nothing else is affected. The morning report will",
    "present every decision you took and why.",
    "",
  );
  const s23Block = buildOddStep3Replacement({
    ...(featureDocPath !== undefined ? { featureDocPath } : {}),
    branchName,
    ...(worktreePath !== undefined ? { worktreePath } : {}),
  });
  lines.push(...s23Block.split("\n"), "");
  lines.push(
    "## Hard limits — never auto-answer (S15, S12)",
    "",
    "- NEVER auto-answer provider consent, maintenance authorization, or opaque-token",
    "  decisions. Those belong to the human, always. Stop and mark the item `blocked`",
    "  for the human instead of proceeding.",
    "- Unattended, NEVER merge, deploy, release, or close issues; commit, push",
    "  and open the PR, then stop. If a human is present, the delivery guard asks",
    "  them via interactive confirmation; only a live yes authorizes it, and without an interactive UI it stays blocked.",
    "",
  );
  lines.push(
    "## Completion signaling (S22)",
    "",
    "This session runs inside the Pi session the human already opened: nothing spawns",
    "you, no pane is watched, and no one reads your process output. Signal your",
    "terminal outcome with a standalone line in your final response — the session",
    "that delegated this item records it with `night_shift_finish` (ledger-free, S22):",
    "",
    "- Work committed and verified on this branch — end with a standalone line:",
    "  NIGHT_SHIFT_OUTCOME: completed commit=<sha>",
    "  where `<sha>` is the actual 7-40 char hex commit SHA on this branch.",
    "- If a high-risk item (`Risk: item N`) was verified by `gentle-ai-verify`, also emit:",
    "  NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>",
    "- If stopped by an unresolvable blocker or a human gate, end with:",
    "  NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>",
    "",
  );
  lines.push(
    "## Objective",
    "",
    objective,
    "",
  );
  return lines.join("\n");
}
