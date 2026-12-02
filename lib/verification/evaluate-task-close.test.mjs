import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTaskClose } from "./evaluate-task-close.mjs";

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
const issuesVerdict = { ...passVerdict, status: "ISSUES" };
const blockedVerdict = { ...passVerdict, status: "BLOCKED" };

test("Risk: none closes as done without a verdict", () => {
  const result = evaluateTaskClose({
    commitMessage: "chore: x\n\nRisk: none",
    commitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.verified, true);
  assert.equal(result.finalState, "done");
});

test("high-risk with a valid PASS verdict matching the SHA closes as done", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, true);
  assert.equal(result.finalState, "done");
  assert.equal(result.verdict.status, "PASS");
});

test("high-risk without a verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.ok(result.gaps.length > 0);
});

test("high-risk with a verdict missing SHA is unverified", () => {
  const { observedCommitSha, ...noSha } = passVerdict;
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: noSha,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.ok(result.gaps.some((g) => g.includes("observedCommitSha")));
});

test("high-risk with a verdict missing method is unverified", () => {
  const { method, ...noMethod } = passVerdict;
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: noMethod,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.ok(result.gaps.some((g) => g.includes("method")));
});

test("high-risk with a mismatched SHA is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: { ...passVerdict, observedCommitSha: "b".repeat(40) },
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("high-risk with writer self-approval is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "verify-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.ok(result.gaps.some((g) => g.includes("writer")));
});

test("high-risk with a non-gentle-ai-verify role is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: { ...passVerdict, verifierRole: "bot" },
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("high-risk with an ISSUES verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: issuesVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.equal(result.verdictStatus, "ISSUES");
});

test("high-risk with a BLOCKED verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 4 (concurrency)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: blockedVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.equal(result.verdictStatus, "BLOCKED");
});

test("missing Risk line is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nNo risk",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
  assert.equal(result.risk.valid, false);
});

test("invalid Risk line (item outside range) is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "feat: x\n\nRisk: item 7 (bad)",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("Risk: none with a provided ISSUES verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "chore: x\n\nRisk: none",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: issuesVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("Risk: none with a provided BLOCKED verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "chore: x\n\nRisk: none",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: blockedVerdict,
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("Risk: none with a provided invalid verdict is unverified", () => {
  const result = evaluateTaskClose({
    commitMessage: "chore: x\n\nRisk: none",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: { ...passVerdict, observedCommitSha: "b".repeat(40) },
  });
  assert.equal(result.verified, false);
  assert.equal(result.finalState, "unverified");
});

test("Risk: none with a provided PASS verdict closes as done", () => {
  const result = evaluateTaskClose({
    commitMessage: "chore: x\n\nRisk: none",
    commitSha: SHA,
    writerAgentId: "writer-agent",
    verifierVerdict: passVerdict,
  });
  assert.equal(result.verified, true);
  assert.equal(result.finalState, "done");
});
