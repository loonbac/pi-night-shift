import { defaultRunCommand } from "./internal/default-run-command.mjs";
import { WorktreeError } from "./worktree-error.mjs";

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`removeWorktree requires a non-empty string ${name}, got ${JSON.stringify(value)}`);
  }
}

/**
 * Removes the dedicated worktree and (when given) its branch, so a wrong
 * decision is reverted by discarding exactly this worktree (S9).
 * Runs `git -C <repositoryPath> worktree remove <worktreePath>` and then
 * `git -C <repositoryPath> branch -D <branchName>`. The main repository is
 * never modified beyond unregistering the worktree.
 */
export async function removeWorktree({ repositoryPath, worktreePath, branchName = null, runCommand = defaultRunCommand }) {
  requireNonEmptyString(repositoryPath, "repositoryPath");
  requireNonEmptyString(worktreePath, "worktreePath");
  if (branchName !== null && (typeof branchName !== "string" || branchName.length === 0)) {
    throw new TypeError(`removeWorktree requires branchName to be null or a non-empty string, got ${JSON.stringify(branchName)}`);
  }
  const steps = [{ operation: "remove", args: ["-C", repositoryPath, "worktree", "remove", worktreePath] }];
  if (branchName !== null) {
    steps.push({ operation: "branch-delete", args: ["-C", repositoryPath, "branch", "-D", branchName] });
  }
  for (const step of steps) {
    try {
      await runCommand("git", step.args, { cwd: repositoryPath });
    } catch (err) {
      throw new WorktreeError(
        {
          operation: step.operation,
          command: "git",
          args: step.args,
          worktreePath,
          branchName,
          stderr: err?.stderr ?? err?.message ?? "",
        },
        { cause: err }
      );
    }
  }
  return { repositoryPath, worktreePath, branchName, removed: true };
}
