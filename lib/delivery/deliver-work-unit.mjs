import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DEFAULT_BRANCHES, PERMITTED_DELIVERY_ACTIONS } from "./delivery-actions.mjs";
import { assertPermittedDeliveryAction } from "./assert-permitted-delivery-action.mjs";
import { assertSafeDeliveryCommand } from "./assert-safe-delivery-command.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";
import { InvalidDeliveryInputError } from "./invalid-delivery-input-error.mjs";

const defaultRunCommand = promisify(execFile);

// GitHub auto-closes an issue when a PR body matches these keywords on merge.
const AUTO_CLOSE_KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*#\d+/i;

function requireNonEmptyString(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new InvalidDeliveryInputError(`deliverWorkUnit requires a non-empty ${field}`, { field });
  }
  return value;
}

function isDefaultBranch(branchName) {
  return DEFAULT_BRANCHES.includes(branchName.replace(/^refs\/heads\//, ""));
}

// S11: deliverWorkUnit itself only performs commit + push (non-force, item branch)
// + PR creation; S12: it refuses every other action in code, so a forbidden action
// is never performed by this function. Authorizing one is the separate
// guardBashDeliveryCommand confirmation path in extension.mjs, not this function.
export async function deliverWorkUnit({
  worktreePath,
  branchName,
  baseBranch = "master",
  commitMessage,
  prTitle,
  prBody = "",
  riskLine,
  runCommand = defaultRunCommand,
}) {
  requireNonEmptyString(worktreePath, "worktreePath");
  requireNonEmptyString(branchName, "branchName");
  requireNonEmptyString(baseBranch, "baseBranch");
  requireNonEmptyString(commitMessage, "commitMessage");
  requireNonEmptyString(prTitle, "prTitle");
  requireNonEmptyString(riskLine, "riskLine");
  if (typeof prBody !== "string") {
    throw new InvalidDeliveryInputError("deliverWorkUnit requires prBody to be a string", { field: "prBody" });
  }
  if (typeof runCommand !== "function") {
    throw new InvalidDeliveryInputError("deliverWorkUnit requires runCommand to be a function", { field: "runCommand" });
  }

  if (isDefaultBranch(branchName)) {
    throw new ForbiddenDeliveryActionError({
      action: "push-default-branch",
      reason: `Refusing to commit/push directly to default branch ${JSON.stringify(branchName)}; delivery happens on an item branch plus a PR (S11/S12).`,
    });
  }
  const closeMatch = prBody.match(AUTO_CLOSE_KEYWORD);
  if (closeMatch !== null) {
    throw new ForbiddenDeliveryActionError({
      action: "close-issue",
      reason: `PR body contains auto-closing keyword ${JSON.stringify(closeMatch[0])}; closing issues is a human decision, so a PR body must never close one on merge (S12).`,
    });
  }
  for (const action of PERMITTED_DELIVERY_ACTIONS) {
    assertPermittedDeliveryAction(action);
  }

  const fullCommitMessage = commitMessage.includes(riskLine) ? commitMessage : `${commitMessage}\n\n${riskLine}`;

  const runSafe = async (command, args) => {
    assertSafeDeliveryCommand(command, args);
    const { stdout } = await runCommand(command, args, { cwd: worktreePath, encoding: "utf8" });
    return typeof stdout === "string" ? stdout : String(stdout ?? "");
  };

  const status = await runSafe("git", ["-C", worktreePath, "status", "--porcelain"]);
  if (status.trim().length > 0) {
    await runSafe("git", ["-C", worktreePath, "add", "-A"]);
    await runSafe("git", ["-C", worktreePath, "commit", "-m", fullCommitMessage]);
  }
  const commitSha = (await runSafe("git", ["-C", worktreePath, "rev-parse", "HEAD"])).trim();
  await runSafe("git", ["-C", worktreePath, "push", "-u", "origin", branchName]);
  const prOutput = await runSafe("gh", [
    "pr", "create",
    "--base", baseBranch,
    "--head", branchName,
    "--title", prTitle,
    "--body", prBody,
  ]);
  const prUrl = prOutput.trim().split(/\s+/).pop() ?? "";
  return { commitSha, branchName, prUrl };
}
