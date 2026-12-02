import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { removeWorktree } from "./remove-worktree.mjs";
import { WorktreeError } from "./worktree-error.mjs";

const run = promisify(execFile);
const git = (cwd, args) => run("git", args, { cwd });

test("removeWorktree runs `worktree remove` then `branch -D` and reports removed", async () => {
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    return { stdout: "", stderr: "" };
  };
  const result = await removeWorktree({
    repositoryPath: "/repo",
    worktreePath: "/tmp/wt",
    branchName: "night/x",
    runCommand,
  });
  assert.deepEqual(calls, [
    { command: "git", args: ["-C", "/repo", "worktree", "remove", "/tmp/wt"], options: { cwd: "/repo" } },
    { command: "git", args: ["-C", "/repo", "branch", "-D", "night/x"], options: { cwd: "/repo" } },
  ]);
  assert.deepEqual(result, { repositoryPath: "/repo", worktreePath: "/tmp/wt", branchName: "night/x", removed: true });
});

test("removeWorktree skips branch deletion when branchName is not given", async () => {
  const calls = [];
  const runCommand = async (command, args = []) => {
    calls.push({ command, args: [...args] });
    return { stdout: "", stderr: "" };
  };
  await removeWorktree({ repositoryPath: "/repo", worktreePath: "/tmp/wt", runCommand });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes("worktree"));
});

test("removeWorktree wraps a git failure in WorktreeError and does not try to delete the branch afterwards", async () => {
  const calls = [];
  const cause = new Error("exit 128");
  cause.stderr = "fatal: cannot remove worktree: dirty";
  const runCommand = async (command, args = []) => {
    calls.push({ command, args: [...args] });
    throw cause;
  };
  await assert.rejects(
    () => removeWorktree({ repositoryPath: "/repo", worktreePath: "/tmp/wt", branchName: "b", runCommand }),
    (err) => {
      assert.ok(err instanceof WorktreeError);
      assert.equal(err.name, "WorktreeError");
      assert.match(err.message, /dirty/);
      assert.equal(err.cause, cause);
      return true;
    }
  );
  assert.equal(calls.length, 1, "branch -D must not run after a failed worktree remove");
});

test("removeWorktree validates required string options", async () => {
  const runCommand = async () => ({ stdout: "", stderr: "" });
  await assert.rejects(() => removeWorktree({ repositoryPath: "", worktreePath: "/w", runCommand }), TypeError);
  await assert.rejects(() => removeWorktree({ repositoryPath: "/r", worktreePath: "", runCommand }), TypeError);
});

test("integration (real git, mktemp repo under os.tmpdir()): removeWorktree removes an existing worktree+branch cleanly, main repo untouched", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-remove-"));
  try {
    const repo = path.join(dir, "repo");
    await fs.mkdir(repo);
    await git(repo, ["init", "-b", "main"]);
    await fs.writeFile(path.join(repo, "file.txt"), "data\n");
    await git(repo, ["-c", "user.email=t@example.com", "-c", "user.name=t", "add", "."]);
    await git(repo, ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-m", "init"]);
    const wt = path.join(dir, "wt");
    await git(repo, ["worktree", "add", "-b", "night-shift/x", wt, "main"]);
    assert.ok(existsSync(wt));

    await removeWorktree({ repositoryPath: repo, worktreePath: wt, branchName: "night-shift/x" });

    assert.ok(!existsSync(wt));
    assert.ok(!(await git(repo, ["worktree", "list", "--porcelain"])).stdout.includes(wt));
    assert.equal((await git(repo, ["branch", "--list", "night-shift/x"])).stdout.trim(), "");
    assert.equal((await git(repo, ["branch", "--show-current"])).stdout.trim(), "main");
    assert.ok(existsSync(path.join(repo, "file.txt")));
    assert.equal((await git(repo, ["status", "--porcelain"])).stdout, "");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
