import test from "node:test";
import assert from "node:assert/strict";
import { assertSafeDeliveryCommand } from "./assert-safe-delivery-command.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

function assertForbidden(command, args, expectedAction) {
  assert.throws(
    () => assertSafeDeliveryCommand(command, args),
    (err) => {
      assert.ok(err instanceof ForbiddenDeliveryActionError, `expected ForbiddenDeliveryActionError for ${command} ${args.join(" ")}`);
      assert.equal(err.name, "ForbiddenDeliveryActionError");
      assert.equal(err.action, expectedAction);
      assert.equal(typeof err.reason, "string");
      assert.ok(err.reason.length > 0);
      return true;
    }
  );
}

test("safe delivery commands pass: status, add, commit, rev-parse, push to item branch, gh pr create", () => {
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "status", "--porcelain"]), true);
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "add", "-A"]), true);
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "commit", "-m", "msg"]), true);
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "rev-parse", "HEAD"]), true);
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "push", "-u", "origin", "night/item-1"]), true);
  assert.equal(
    assertSafeDeliveryCommand("gh", ["pr", "create", "--base", "master", "--head", "night/item-1", "--title", "t", "--body", "b"]),
    true
  );
  assert.equal(assertSafeDeliveryCommand("/usr/bin/git", ["-C", "/wt", "status"]), true);
});

test("gh pr merge is refused (merge stays human, S12)", () => {
  assertForbidden("gh", ["pr", "merge", "42"], "merge");
  assertForbidden("gh", ["pr", "merge", "42", "--merge"], "merge");
  assertForbidden("gh", ["pr", "--repo", "o/r", "merge", "42"], "merge");
});

test("git merge is refused (merge into base stays human, S12)", () => {
  assertForbidden("git", ["merge", "origin/master"], "merge");
  assertForbidden("git", ["-C", "/wt", "merge", "--ff-only", "master"], "merge");
});

test("gh release is refused (release stays human, S12)", () => {
  assertForbidden("gh", ["release", "create", "v1.0.0"], "release");
  assertForbidden("gh", ["release"], "release");
});

test("gh issue close is refused (closing issues stays human, S12)", () => {
  assertForbidden("gh", ["issue", "close", "123"], "close-issue");
  assertForbidden("gh", ["issue", "--repo", "o/r", "close", "123"], "close-issue");
});

test("npm publish is refused (publishing is a release, S12)", () => {
  assertForbidden("npm", ["publish"], "publish");
  assertForbidden("npm", ["publish", "--access", "public"], "publish");
});

test("deploy commands are refused (deploy stays human, S12)", () => {
  assertForbidden("deploy", [], "deploy");
  assertForbidden("./deploy.sh", [], "deploy");
  assertForbidden("bash", ["deploy.sh"], "deploy");
  assertForbidden("npm", ["run", "deploy"], "deploy");
  assertForbidden("npm", ["run", "deploy:prod"], "deploy");
});

test("force-push flags are always refused (S12/S21)", () => {
  assertForbidden("git", ["push", "--force", "origin", "night/item-1"], "force-push");
  assertForbidden("git", ["push", "-f", "origin", "night/item-1"], "force-push");
  assertForbidden("git", ["push", "--force-with-lease", "origin", "night/item-1"], "force-push");
  assertForbidden("git", ["push", "--force-with-lease=main:abc", "origin", "main"], "force-push");
  assertForbidden("git", ["-C", "/wt", "push", "-f", "origin", "x"], "force-push");
});

test("direct push to default branches main/master is refused", () => {
  assertForbidden("git", ["push", "origin", "main"], "push-default-branch");
  assertForbidden("git", ["push", "origin", "master"], "push-default-branch");
  assertForbidden("git", ["push", "-u", "origin", "main"], "push-default-branch");
  assertForbidden("git", ["push", "origin", "refs/heads/main"], "push-default-branch");
  assertForbidden("git", ["push", "origin", "origin/master"], "push-default-branch");
  assertForbidden("git", ["-C", "/wt", "push", "origin", "master"], "push-default-branch");
});

test("command strings with embedded args are inspected too", () => {
  assertForbidden("gh pr merge 42", [], "merge");
  assertForbidden("git push --force origin main", [], "force-push");
});

test("force-push refspecs (+ref:ref) are refused", () => {
  assertForbidden("git", ["push", "+HEAD:main"], "force-push");
  assertForbidden("git", ["push", "origin", "+HEAD:feat"], "force-push");
  assertForbidden("git", ["push", "origin", "+main"], "force-push");
  assertForbidden("git", ["push", "origin", "+refs/heads/feat:refs/heads/feat"], "force-push");
});

test("branch deletion (refspecs :ref or -d) are refused", () => {
  assertForbidden("git", ["push", "origin", ":main"], "delete-branch");
  assertForbidden("git", ["push", "origin", ":feat"], "delete-branch");
  assertForbidden("git", ["push", "origin", ":refs/heads/feat"], "delete-branch");
  assertForbidden("git", ["push", "--delete", "origin", "feat"], "delete-branch");
  assertForbidden("git", ["push", "-d", "origin", "feat"], "delete-branch");
});

test("push to default branch destination (src:dst) is refused", () => {
  assertForbidden("git", ["push", "origin", "HEAD:main"], "push-default-branch");
  assertForbidden("git", ["push", "origin", "feat:refs/heads/main"], "push-default-branch");
  assertForbidden("git", ["push", "origin", "HEAD:master"], "push-default-branch");
});

test("git -C ... push is inspected as strictly as direct git push", () => {
  assertForbidden("git", ["-C", "/tmp", "push", "--force", "origin", "feat"], "force-push");
  assertForbidden("git", ["-C", "/tmp", "push", "origin", "+HEAD:main"], "force-push");
});

test("Legitimate non-force item branch push passes", () => {
  assert.equal(assertSafeDeliveryCommand("git", ["-C", "/wt", "push", "-u", "origin", "night/item-1"]), true);
  assert.equal(assertSafeDeliveryCommand("git", ["push", "origin", "HEAD:refs/heads/night/item-1"]), true);
});
