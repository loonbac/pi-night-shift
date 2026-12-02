import test from "node:test";
import assert from "node:assert/strict";
import { aggregateWorkerResults } from "./aggregate-worker-results.mjs";

function proven(overrides = {}) {
  return {
    taskId: "T10",
    status: "completed",
    verificationCommand: "node --test lib/orchestration/*.test.mjs",
    observedOutput: "all tests pass",
    exitCode: 0,
    commitSha: "abc123",
    ...overrides,
  };
}

test("accepts a proven result", () => {
  const r = aggregateWorkerResults([proven()]);
  assert.equal(r.accepted.length, 1);
  assert.equal(r.dropped.length, 0);
  assert.equal(r.allProven, true);
});

test("accepts diffEvidence in place of commitSha", () => {
  const r = aggregateWorkerResults([proven({ commitSha: undefined, diffEvidence: { diff: "..." } })]);
  assert.equal(r.accepted.length, 1);
  assert.equal(r.allProven, true);
});

test("drops a result with non-zero exitCode", () => {
  const r = aggregateWorkerResults([proven({ exitCode: 1 })]);
  assert.equal(r.accepted.length, 0);
  assert.equal(r.dropped.length, 1);
  assert.match(r.dropped[0].reasons.join(" "), /exitCode/);
  assert.equal(r.allProven, false);
});

test("drops a result missing verification output", () => {
  const r = aggregateWorkerResults([proven({ observedOutput: undefined })]);
  assert.equal(r.accepted.length, 0);
  assert.match(r.dropped[0].reasons.join(" "), /verification output/);
});

test("drops a result whose status is not completed", () => {
  const r = aggregateWorkerResults([proven({ status: "failed" })]);
  assert.equal(r.accepted.length, 0);
  assert.match(r.dropped[0].reasons.join(" "), /status/);
});

test("drops a result missing commit/diff proof", () => {
  const r = aggregateWorkerResults([proven({ commitSha: undefined })]);
  assert.equal(r.accepted.length, 0);
  assert.match(r.dropped[0].reasons.join(" "), /commit\/diff proof/);
});

test("drops a result missing verificationCommand", () => {
  const r = aggregateWorkerResults([proven({ verificationCommand: undefined })]);
  assert.equal(r.accepted.length, 0);
  assert.match(r.dropped[0].reasons.join(" "), /verificationCommand/);
});

test("never pastes unproven results into accepted", () => {
  const r = aggregateWorkerResults([proven(), proven({ exitCode: 2 }), proven({ status: "failed" })]);
  assert.equal(r.accepted.length, 1);
  assert.equal(r.dropped.length, 2);
  assert.equal(r.allProven, false);
});

test("allProven is false when results is empty", () => {
  const r = aggregateWorkerResults([]);
  assert.equal(r.accepted.length, 0);
  assert.equal(r.dropped.length, 0);
  assert.equal(r.allProven, false);
});

test("allProven is true only when all accepted", () => {
  const r = aggregateWorkerResults([proven(), proven({ taskId: "T11", commitSha: "def456" })]);
  assert.equal(r.allProven, true);
});
