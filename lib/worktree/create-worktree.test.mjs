import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWorktree } from "./create-worktree.mjs";
import { removeWorktree } from "./remove-worktree.mjs";
import { WorktreeError } from "./worktree-error.mjs";

const run = promisify(execFile);
const git = (cwd, args) => run("git", args, { cwd });

test("createWorktree runs `git -C <repo> worktree add -b <branch> <path> <baseRef>` and returns the details", async () => {
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    return { stdout: "Preparing worktree", stderr: "" };
  };
  const result = await createWorktree({
    repositoryPath: "/repo",
    branchName: "night/x",
    worktreePath: "/tmp/wt",
    baseRef: "main",
    runCommand,
  });
  assert.deepEqual(calls, [
    {
      command: "git",
      args: ["-C", "/repo", "worktree", "add", "-b", "night/x", "/tmp/wt", "main"],
      options: { cwd: "/repo" },
    },
  ]);
  assert.deepEqual(result, {
    repositoryPath: "/repo",
    branchName: "night/x",
    worktreePath: "/tmp/wt",
    baseRef: "main",
    stdout: "Preparing worktree",
    stderr: "",
  });
});

test("createWorktree omits the baseRef argument when baseRef is not given", async () => {
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    return { stdout: "", stderr: "" };
  };
  await createWorktree({ repositoryPath: "/repo", branchName: "b", worktreePath: "/tmp/wt", runCommand });
  assert.deepEqual(calls[0].args, ["-C", "/repo", "worktree", "add", "-b", "b", "/tmp/wt"]);
});

test("createWorktree wraps a git failure in WorktreeError carrying command, stderr and cause", async () => {
  const cause = new Error("Command failed: git ...");
  cause.stderr = "fatal: invalid reference: nope";
  cause.code = 128;
  const runCommand = async () => {
    throw cause;
  };
  await assert.rejects(
    () => createWorktree({ repositoryPath: "/repo", branchName: "b", worktreePath: "/tmp/wt", runCommand }),
    (err) => {
      assert.ok(err instanceof WorktreeError);
      assert.equal(err.name, "WorktreeError");
      assert.equal(err.operation, "add");
      assert.deepEqual(err.args, ["-C", "/repo", "worktree", "add", "-b", "b", "/tmp/wt"]);
      assert.match(err.message, /invalid reference/);
      assert.equal(err.cause, cause);
      return true;
    }
  );
});

test("createWorktree validates required string options", async () => {
  const runCommand = async () => ({ stdout: "", stderr: "" });
  await assert.rejects(() => createWorktree({ repositoryPath: "", branchName: "b", worktreePath: "/w", runCommand }), TypeError);
  await assert.rejects(() => createWorktree({ repositoryPath: "/r", branchName: "", worktreePath: "/w", runCommand }), TypeError);
  await assert.rejects(() => createWorktree({ repositoryPath: "/r", branchName: "b", worktreePath: "", runCommand }), TypeError);
  await assert.rejects(() => createWorktree({ repositoryPath: "/r", branchName: "b", worktreePath: "/w", baseRef: 42, runCommand }), TypeError);
});

test("integration (real git, mktemp repo under os.tmpdir()): createWorktree makes an isolated branch+worktree, removeWorktree removes it without touching the main repo", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-create-"));
  try {
    const repo = path.join(dir, "repo");
    await fs.mkdir(repo);
    await git(repo, ["init", "-b", "main"]);
    await fs.writeFile(path.join(repo, "README.md"), "hello\n");
    await git(repo, ["-c", "user.email=t@example.com", "-c", "user.name=t", "add", "."]);
    await git(repo, ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-m", "init"]);

    const wt = path.join(dir, "wt-item-1");
    const created = await createWorktree({
      repositoryPath: repo,
      branchName: "night-shift/item-1",
      worktreePath: wt,
      baseRef: "main",
    });
    assert.equal(created.branchName, "night-shift/item-1");
    assert.ok(existsSync(path.join(wt, "README.md")), "worktree contains the repo files");
    assert.equal((await git(wt, ["branch", "--show-current"])).stdout.trim(), "night-shift/item-1");
    // main repo untouched: still on main, clean status
    assert.equal((await git(repo, ["branch", "--show-current"])).stdout.trim(), "main");
    assert.equal((await git(repo, ["status", "--porcelain"])).stdout, "");

    const removed = await removeWorktree({ repositoryPath: repo, worktreePath: wt, branchName: "night-shift/item-1" });
    assert.equal(removed.removed, true);
    assert.ok(!existsSync(wt), "worktree directory is gone");
    const worktrees = (await git(repo, ["worktree", "list", "--porcelain"])).stdout;
    assert.ok(!worktrees.includes(wt), "worktree no longer registered");
    assert.equal((await git(repo, ["branch", "--list", "night-shift/item-1"])).stdout.trim(), "", "branch deleted");
    assert.equal((await git(repo, ["branch", "--show-current"])).stdout.trim(), "main");
    assert.ok(existsSync(path.join(repo, "README.md")), "main repo files intact");
    assert.equal((await git(repo, ["status", "--porcelain"])).stdout, "", "main repo still clean");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
