import test from "node:test";
import assert from "node:assert/strict";
import { validateVerifierVerdict } from "./validate-verifier-verdict.mjs";

const SHA = "a".repeat(40);
const goodVerdict = {
  verifierRole: "gentle-ai-verify",
  readOnly: true,
  verifierAgentId: "verify-agent",
  status: "PASS",
  observedCommitSha: SHA,
  method: "node --test",
  commandOutput: "all tests passed",
};

test("validates a full PASS verdict with matching SHA", () => {
  const result = validateVerifierVerdict(goodVerdict, {
    expectedCommitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.valid, true);
  assert.equal(result.status, "PASS");
  assert.equal(result.observedCommitSha, SHA);
  assert.equal(result.method, "node --test");
  assert.equal(result.commandOutput, "all tests passed");
});

test("allows a prefix match of at least 7 chars", () => {
  const prefix = SHA.slice(0, 12);
  const result = validateVerifierVerdict(
    { ...goodVerdict, observedCommitSha: prefix },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, true);
});

test("rejects a prefix shorter than 7 chars", () => {
  const prefix = SHA.slice(0, 6);
  const result = validateVerifierVerdict(
    { ...goodVerdict, observedCommitSha: prefix },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, false);
  assert.ok(result.gaps.length > 0);
});

test("rejects a mismatched SHA", () => {
  const result = validateVerifierVerdict(
    { ...goodVerdict, observedCommitSha: "b".repeat(40) },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("SHA")));
});

test("rejects a missing observedCommitSha", () => {
  const { observedCommitSha, ...rest } = goodVerdict;
  const result = validateVerifierVerdict(rest, {
    expectedCommitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("observedCommitSha")));
});

test("rejects a missing method", () => {
  const { method, ...rest } = goodVerdict;
  const result = validateVerifierVerdict(rest, {
    expectedCommitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("method")));
});

test("rejects a missing commandOutput", () => {
  const { commandOutput, ...rest } = goodVerdict;
  const result = validateVerifierVerdict(rest, {
    expectedCommitSha: SHA,
    writerAgentId: "writer-agent",
  });
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("commandOutput")));
});

test("rejects a non-gentle-ai-verify role", () => {
  const result = validateVerifierVerdict(
    { ...goodVerdict, verifierRole: "bot" },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("verifierRole")));
});

test("rejects a non-read-only verdict", () => {
  const result = validateVerifierVerdict(
    { ...goodVerdict, readOnly: false },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("read-only")));
});

test("rejects writer self-approval", () => {
  const result = validateVerifierVerdict(goodVerdict, {
    expectedCommitSha: SHA,
    writerAgentId: "verify-agent",
  });
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("writer")));
});

test("rejects a status outside VERIFIER_STATUSES", () => {
  const result = validateVerifierVerdict(
    { ...goodVerdict, status: "MAYBE" },
    { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
  );
  assert.equal(result.valid, false);
  assert.ok(result.gaps.some((g) => g.includes("status")));
});

test("accepts ISSUES and BLOCKED statuses as well-formed verdicts", () => {
  for (const status of ["ISSUES", "BLOCKED"]) {
    const result = validateVerifierVerdict(
      { ...goodVerdict, status },
      { expectedCommitSha: SHA, writerAgentId: "writer-agent" }
    );
    assert.equal(result.valid, true);
    assert.equal(result.status, status);
  }
});
