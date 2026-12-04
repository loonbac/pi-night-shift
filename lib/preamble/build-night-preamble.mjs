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
  lines.push(
    "",
    "## No interactive questions (S7)",
    "",
    "Do NOT call `ask_user_choice` and do NOT call `ask_user_question`. No interactive",
    "question to the human is allowed in this session; a question left unanswered stalls",
    "the whole queue. When you feel the urge to ask, decide instead (next section).",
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
    "- NEVER merge, deploy, release, or close issues. Those remain human decisions;",
    "  commit, push and open the PR, then stop.",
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
