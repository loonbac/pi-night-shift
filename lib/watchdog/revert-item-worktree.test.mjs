import test from "node:test";
import assert from "node:assert/strict";
import { revertItemWorktree } from "./revert-item-worktree.mjs";
import { WorktreeError } from "../worktree/public.mjs";

test("revertItemWorktree delegates to removeWorktree: discards only this item's worktree and branch (S9)", async () => {
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    return { stdout: "", stderr: "" };
  };
  const result = await revertItemWorktree({
    repositoryPath: "/repo",
    worktreePath: "/tmp/wt-item-1",
    branchName: "night-shift/item-1",
    runCommand,
  });
  assert.deepEqual(calls, [
    { command: "git", args: ["-C", "/repo", "worktree", "remove", "/tmp/wt-item-1"], options: { cwd: "/repo" } },
    { command: "git", args: ["-C", "/repo", "branch", "-D", "night-shift/item-1"], options: { cwd: "/repo" } },
  ]);
  assert.equal(result.removed, true);
  assert.equal(result.reverted, true);
  assert.equal(result.worktreePath, "/tmp/wt-item-1");
  assert.equal(result.branchName, "night-shift/item-1");
});

test("revertItemWorktree without a branchName removes only the worktree", async () => {
  const calls = [];
  const runCommand = async (command, args = []) => {
    calls.push({ command, args: [...args] });
    return { stdout: "", stderr: "" };
  };
  const result = await revertItemWorktree({ repositoryPath: "/repo", worktreePath: "/tmp/wt", runCommand });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes("worktree"));
  assert.equal(result.branchName, null);
  assert.equal(result.reverted, true);
});

test("revertItemWorktree validates its required strings", async () => {
  const runCommand = async () => ({ stdout: "", stderr: "" });
  await assert.rejects(() => revertItemWorktree({ repositoryPath: "", worktreePath: "/w", runCommand }), TypeError);
  await assert.rejects(() => revertItemWorktree({ repositoryPath: "/r", worktreePath: "", runCommand }), TypeError);
  await assert.rejects(() => revertItemWorktree({ repositoryPath: "/r", worktreePath: "/w", branchName: "", runCommand }), TypeError);
});

test("revertItemWorktree propagates a git failure as WorktreeError (nothing else is touched)", async () => {
  const cause = new Error("exit 128");
  cause.stderr = "fatal: cannot remove worktree: dirty";
  const runCommand = async () => {
    throw cause;
  };
  await assert.rejects(
    () => revertItemWorktree({ repositoryPath: "/repo", worktreePath: "/tmp/wt", branchName: "b", runCommand }),
    (err) => {
      assert.ok(err instanceof WorktreeError);
      assert.equal(err.name, "WorktreeError");
      assert.match(err.message, /dirty/);
      return true;
    }
  );
});
