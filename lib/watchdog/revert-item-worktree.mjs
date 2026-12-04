import { removeWorktree } from "../worktree/public.mjs";
import { defaultRunCommand } from "./internal/default-run-command.mjs";

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`revertItemWorktree requires a non-empty string ${name}, got ${JSON.stringify(value)}`);
  }
}

/**
 * S9: clean retraction of a wrong decision. Delegates to `removeWorktree`
 * (../worktree/public.mjs), which discards exactly this item's worktree and
 * (when given) its branch — other items' worktrees and the main repository
 * are never touched. `runCommand` is injectable for tests.
 */
export async function revertItemWorktree({ repositoryPath, worktreePath, branchName = null, runCommand = defaultRunCommand }) {
  requireNonEmptyString(repositoryPath, "repositoryPath");
  requireNonEmptyString(worktreePath, "worktreePath");
  if (branchName !== null && (typeof branchName !== "string" || branchName.length === 0)) {
    throw new TypeError(`revertItemWorktree requires branchName to be null or a non-empty string, got ${JSON.stringify(branchName)}`);
  }
  const removed = await removeWorktree({ repositoryPath, worktreePath, branchName, runCommand });
  return { ...removed, reverted: true };
}
