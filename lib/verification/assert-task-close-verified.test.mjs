import test from "node:test";
import assert from "node:assert/strict";
import { assertTaskCloseVerified } from "./assert-task-close-verified.mjs";
import { UnverifiedTaskCloseError } from "./unverified-task-close-error.mjs";

const SHA = "a".repeat(40);
const passVerdict = {
  verifierRole: "gentle-ai-verify",
  readOnly: true,
  verifierAgentId: "verify-agent",
  status: "PASS",
  observedCommitSha: SHA,
  method: "node --test",
  commandOutput: "all tests passed",
};

test("assertTaskCloseVerified returns the result when verified", () => {
  const result = assertTaskCloseVerified({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, true);
  assert.equal(result.finalState, "done");
});

test("assertTaskCloseVerified throws UnverifiedTaskCloseError when unverified", () => {
  assert.throws(
    () =>
      assertTaskCloseVerified({
        commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
        commitSha: SHA,
        writerAgentId: "writer-agent",
      }),
    (err) => {
      assert.ok(err instanceof UnverifiedTaskCloseError);
      assert.equal(err.name, "UnverifiedTaskCloseError");
      assert.equal(err.finalState, "unverified");
      assert.ok(Array.isArray(err.gaps));
      assert.ok(err.gaps.length > 0);
      return true;
    }
  );
});
