import test from "node:test";
import assert from "node:assert/strict";
import { deliverWorkUnit } from "./deliver-work-unit.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";
import { InvalidDeliveryInputError } from "./invalid-delivery-input-error.mjs";

function fakeRunCommand(handlers = {}) {
  const calls = [];
  const runCommand = async (command, args, options) => {
    calls.push({ command, args: [...args], options });
    const key = `${command} ${args.join(" ")}`;
    for (const [prefix, output] of Object.entries(handlers)) {
      if (key.startsWith(prefix)) {
        if (output instanceof Error) throw output;
        return { stdout: output };
      }
    }
    return { stdout: "" };
  };
  return { calls, runCommand };
}

const WORKTREE = "/tmp/wt-item-1";
const BRANCH = "night/item-1";

const baseInput = {
  worktreePath: WORKTREE,
  branchName: BRANCH,
  baseBranch: "master",
  commitMessage: "T5: delivery module (commit, push, PR only)",
  prTitle: "T5: delivery module",
  prBody: "Automated delivery: commit, push, PR. Merge stays human.",
  riskLine: "Risk: item 2 (security/guard boundary: programmatic refusal of forbidden delivery actions and auto-consent)",
};

const dirtyHandlers = {
  [`git -C ${WORKTREE} status`]: " M lib/delivery/x.mjs\n",
  [`git -C ${WORKTREE} rev-parse`]: "abc123def456\n",
  "gh pr create": "https://github.com/loonbac/pi-night-shift/pull/42\n",
};

test("valid delivery commits, pushes the item branch and opens a PR, returning { commitSha, branchName, prUrl } (S11)", async () => {
  const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
  const result = await deliverWorkUnit({ ...baseInput, runCommand });

  assert.deepEqual(result, {
    commitSha: "abc123def456",
    branchName: BRANCH,
    prUrl: "https://github.com/loonbac/pi-night-shift/pull/42",
  });

  assert.deepEqual(
    calls.map((c) => c.command),
    ["git", "git", "git", "git", "git", "gh"]
  );
  assert.deepEqual(calls[0].args, ["-C", WORKTREE, "status", "--porcelain"]);
  assert.deepEqual(calls[1].args, ["-C", WORKTREE, "add", "-A"]);
  assert.deepEqual(calls[2].args.slice(0, 3), ["-C", WORKTREE, "commit"]);
  assert.equal(calls[2].args[3], "-m");
  const sentMessage = calls[2].args[4];
  assert.ok(sentMessage.includes(baseInput.commitMessage));
  assert.ok(sentMessage.includes(baseInput.riskLine), "riskLine must be included in the commit message");
  assert.deepEqual(calls[3].args, ["-C", WORKTREE, "rev-parse", "HEAD"]);
  assert.deepEqual(calls[4].args, ["-C", WORKTREE, "push", "-u", "origin", BRANCH]);
  for (const flag of ["--force", "-f", "--force-with-lease"]) {
    assert.ok(!calls[4].args.includes(flag), `push must be non-force, found ${flag}`);
  }
  assert.deepEqual(calls[5].args, [
    "pr", "create",
    "--base", "master",
    "--head", BRANCH,
    "--title", baseInput.prTitle,
    "--body", baseInput.prBody,
  ]);
  for (const call of calls) {
    assert.equal(call.options.cwd, WORKTREE);
  }
});

test("clean worktree skips add/commit but still resolves HEAD, pushes and opens the PR", async () => {
  const { calls, runCommand } = fakeRunCommand({
    [`git -C ${WORKTREE} status`]: "",
    [`git -C ${WORKTREE} rev-parse`]: "feedbeef\n",
    "gh pr create": "https://github.com/o/r/pull/7",
  });
  const result = await deliverWorkUnit({ ...baseInput, runCommand });
  assert.equal(result.commitSha, "feedbeef");
  assert.equal(result.prUrl, "https://github.com/o/r/pull/7");
  const subcommands = calls.map((c) => c.args.join(" "));
  assert.ok(!subcommands.some((s) => s.includes(" add ") || s.includes(" commit ")));
  assert.equal(calls.length, 4);
});

test("branchName main/master (or refs/heads/main) is refused before any command runs (S11/S12)", async () => {
  for (const branchName of ["main", "master", "refs/heads/main", "refs/heads/master"]) {
    const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
    await assert.rejects(
      deliverWorkUnit({ ...baseInput, branchName, runCommand }),
      (err) => {
        assert.ok(err instanceof ForbiddenDeliveryActionError);
        assert.equal(err.name, "ForbiddenDeliveryActionError");
        assert.equal(typeof err.reason, "string");
        return true;
      }
    );
    assert.equal(calls.length, 0, `no command may run for branch ${branchName}`);
  }
});

test("missing or empty riskLine is rejected before any command runs", async () => {
  for (const riskLine of [undefined, "", "   "]) {
    const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
    await assert.rejects(
      deliverWorkUnit({ ...baseInput, riskLine, runCommand }),
      (err) => {
        assert.ok(err instanceof InvalidDeliveryInputError);
        assert.equal(err.name, "InvalidDeliveryInputError");
        return true;
      }
    );
    assert.equal(calls.length, 0);
  }
});

test("PR bodies with auto-closing keywords (Closes/Fixes/Resolves #N) are refused before any command runs (S12)", async () => {
  for (const prBody of ["Great, this Closes #123", "fixes #1", "RESOLVES #9", "close #44"]) {
    const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
    await assert.rejects(
      deliverWorkUnit({ ...baseInput, prBody, runCommand }),
      (err) => {
        assert.ok(err instanceof ForbiddenDeliveryActionError);
        assert.equal(err.action, "close-issue");
        assert.match(err.reason, /#\d+/);
        return true;
      }
    );
    assert.equal(calls.length, 0, `no command may run for PR body ${JSON.stringify(prBody)}`);
  }
});

test("a PR body that merely mentions a PR number without a closing keyword is allowed", async () => {
  const { runCommand } = fakeRunCommand(dirtyHandlers);
  const result = await deliverWorkUnit({ ...baseInput, prBody: "See discussion in #12 for context.", runCommand });
  assert.equal(result.branchName, BRANCH);
});

test("missing required string inputs are rejected with InvalidDeliveryInputError", async () => {
  for (const field of ["worktreePath", "branchName", "commitMessage", "prTitle", "baseBranch"]) {
    const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
    await assert.rejects(
      deliverWorkUnit({ ...baseInput, [field]: "", runCommand }),
      (err) => {
        assert.ok(err instanceof InvalidDeliveryInputError);
        assert.equal(err.field, field);
        return true;
      }
    );
    assert.equal(calls.length, 0);
  }
});

test("a failing runCommand (e.g. push rejected by remote) propagates the error", async () => {
  const { runCommand } = fakeRunCommand({
    ...dirtyHandlers,
    [`git -C ${WORKTREE} push`]: new Error("remote rejected"),
  });
  await assert.rejects(deliverWorkUnit({ ...baseInput, runCommand }), /remote rejected/);
});

test("baseBranch is forwarded to gh pr create --base", async () => {
  const { calls, runCommand } = fakeRunCommand(dirtyHandlers);
  await deliverWorkUnit({ ...baseInput, baseBranch: "main", runCommand });
  const ghCall = calls.find((c) => c.command === "gh");
  const baseIdx = ghCall.args.indexOf("--base");
  assert.equal(ghCall.args[baseIdx + 1], "main");
});
