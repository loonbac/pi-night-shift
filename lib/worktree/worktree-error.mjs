export class WorktreeError extends Error {
  constructor({ operation, command, args = [], worktreePath = null, branchName = null, stderr = "" }, options = {}) {
    const cmd = `${command ?? "git"} ${args.join(" ")}`.trim();
    super(`git worktree ${operation ?? "operation"} failed: ${cmd}${stderr ? ` — ${String(stderr).trim()}` : ""}`, options);
    this.name = "WorktreeError";
    this.operation = operation ?? null;
    this.command = command ?? null;
    this.args = args;
    this.worktreePath = worktreePath;
    this.branchName = branchName;
    this.stderr = stderr;
  }
}
