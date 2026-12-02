import { defaultRunCommand } from "./internal/default-run-command.mjs";
import { WorktreeError } from "./worktree-error.mjs";

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`createWorktree requires a non-empty string ${name}, got ${JSON.stringify(value)}`);
  }
}

/**
 * Creates the dedicated branch + worktree for one work item (S4/S9).
 * Runs `git -C <repositoryPath> worktree add -b <branchName> <worktreePath> [baseRef]`.
 * `runCommand` is injectable; the default executes real git via execFile.
 */
export async function createWorktree({ repositoryPath, branchName, worktreePath, baseRef = null, runCommand = defaultRunCommand }) {
  requireNonEmptyString(repositoryPath, "repositoryPath");
  requireNonEmptyString(branchName, "branchName");
  requireNonEmptyString(worktreePath, "worktreePath");
  if (baseRef !== null && (typeof baseRef !== "string" || baseRef.length === 0)) {
    throw new TypeError(`createWorktree requires baseRef to be null or a non-empty string, got ${JSON.stringify(baseRef)}`);
  }
  const args = ["-C", repositoryPath, "worktree", "add", "-b", branchName, worktreePath];
  if (baseRef !== null) args.push(baseRef);
  try {
    const { stdout, stderr } = await runCommand("git", args, { cwd: repositoryPath });
    return { repositoryPath, branchName, worktreePath, baseRef, stdout, stderr };
  } catch (err) {
    throw new WorktreeError(
      {
        operation: "add",
        command: "git",
        args,
        worktreePath,
        branchName,
        stderr: err?.stderr ?? err?.message ?? "",
      },
      { cause: err }
    );
  }
}
