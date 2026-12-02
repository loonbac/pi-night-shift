// S23: the one point where ODD permits blocking is step 3, "ask with the
// available compatible tool". The night preamble replaces exactly that point:
// the session records the decision in the feature document's `## Log` with its
// rationale and rejected alternatives, then continues. Every other ODD rule
// stays in force unchanged. Deterministic and pure: same input, same text.
export function buildOddStep3Replacement({ featureDocPath, branchName, worktreePath } = {}) {
  const docRef =
    typeof featureDocPath === "string" && featureDocPath.trim() !== ""
      ? `the feature document (${featureDocPath})`
      : "the feature document";
  const branchRef =
    typeof branchName === "string" && branchName.trim() !== "" ? ` on branch \`${branchName}\`` : "";
  const worktreeRef =
    typeof worktreePath === "string" && worktreePath.trim() !== ""
      ? ` inside the dedicated worktree \`${worktreePath}\``
      : "";

  const lines = [
    "## ODD step 3 replacement (S23)",
    "",
    "ODD coordinates this item through ten steps. Under the night preamble, exactly one",
    "of them is replaced:",
    "",
    '- REPLACED — ODD step 3, "ask with the available compatible tool": you never',
    `  ask; instead you record the decision in \`## Log\` of ${docRef}, with its`,
    "  rationale and the rejected alternatives, then continue. The decision is",
    `  retractable via git${branchRef}${worktreeRef}.`,
    "",
    "Every OTHER ODD rule stays in force unchanged: authorize the work, explore the",
    "change, classify risk, track units, delegate to a writer with a separate",
    "verifier, test-first, commit per work unit, declare the `Risk:` line, and",
    "close the task.",
    "",
  ];
  return lines.join("\n");
}
