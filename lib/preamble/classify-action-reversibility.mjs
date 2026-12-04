import { InvalidActionClassificationError } from "./invalid-action-classification-error.mjs";

// S21: the night session distinguishes reversible from irreversible actions. Code,
// branches, commits, local files and PRs are reversible and may proceed
// autonomously; force-push to shared branches, deploy, release, data
// deletion, external messages and merges are irreversible and stop for the
// human. The sets are frozen so callers cannot mutate the classification.
export const REVERSIBLE_ACTIONS = Object.freeze(["code", "branch", "commit", "local-file", "pr"]);

export const IRREVERSIBLE_ACTIONS = Object.freeze([
  "force-push-shared",
  "deploy",
  "release",
  "data-deletion",
  "external-message",
  "merge",
]);

const REVERSIBLE = new Set(REVERSIBLE_ACTIONS);
const IRREVERSIBLE = new Set(IRREVERSIBLE_ACTIONS);

const REVERSIBLE_REASON = "Reversible action: may proceed autonomously; it can be reverted via git.";
const IRREVERSIBLE_REASON = "Irreversible action: must stop for the human.";

// Classifies one action token. Unknown actions fail closed as irreversible:
// a single unclassified action never proceeds autonomously. Empty or
// non-string input is rejected with InvalidActionClassificationError.
export function classifyActionReversibility(action) {
  if (typeof action !== "string" || action.trim() === "") {
    throw new InvalidActionClassificationError("action must be a non-empty string", { action });
  }
  const normalized = action.trim().toLowerCase();
  if (REVERSIBLE.has(normalized)) {
    return {
      action: normalized,
      classification: "reversible",
      mayProceedAutonomously: true,
      reason: REVERSIBLE_REASON,
    };
  }
  if (IRREVERSIBLE.has(normalized)) {
    return {
      action: normalized,
      classification: "irreversible",
      mayProceedAutonomously: false,
      reason: IRREVERSIBLE_REASON,
    };
  }
  return {
    action: normalized,
    classification: "irreversible",
    mayProceedAutonomously: false,
    reason: "Unknown action defaults to irreversible; stop for the human.",
  };
}
