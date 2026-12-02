import test from "node:test";
import assert from "node:assert/strict";
import { transitionRecord } from "./transition-record.mjs";
import { WORK_ITEM_STATES } from "./work-item-states.mjs";
import { IllegalTransitionError } from "./illegal-transition-error.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";

function baseRecord(overrides = {}) {
  return {
    id: "item-1",
    repositoryPath: "/repo",
    objective: "Ship the thing",
    state: "queued",
    ownerSessionId: null,
    tokenBudget: 50000,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("CLAIM: queued -> claimed sets ownerSessionId", () => {
  const next = transitionRecord(baseRecord(), "CLAIM", { ownerSessionId: "sess-1" });
  assert.equal(next.state, "claimed");
  assert.equal(next.ownerSessionId, "sess-1");
});

test("START: claimed -> working", () => {
  const next = transitionRecord(baseRecord({ state: "claimed", ownerSessionId: "sess-1" }), "START");
  assert.equal(next.state, "working");
});

test("BLOCK: working -> blocked records reason", () => {
  const next = transitionRecord(baseRecord({ state: "working", ownerSessionId: "s" }), "BLOCK", {
    reason: "waiting on CI",
  });
  assert.equal(next.state, "blocked");
  assert.equal(next.reason, "waiting on CI");
});

test("BLOCK: claimed -> blocked", () => {
  const next = transitionRecord(baseRecord({ state: "claimed", ownerSessionId: "s" }), "BLOCK", {
    reason: "no runner available",
  });
  assert.equal(next.state, "blocked");
});

test("UNBLOCK: blocked -> working", () => {
  const next = transitionRecord(baseRecord({ state: "blocked", ownerSessionId: "s", reason: "x" }), "UNBLOCK");
  assert.equal(next.state, "working");
});

test("SUBMIT_REVIEW: working -> review merges payload fields", () => {
  const next = transitionRecord(baseRecord({ state: "working", ownerSessionId: "s" }), "SUBMIT_REVIEW", {
    branch: "feat/x",
    prUrl: "https://pr/1",
    verification: { verdict: "PASS" },
  });
  assert.equal(next.state, "review");
  assert.equal(next.branch, "feat/x");
  assert.equal(next.prUrl, "https://pr/1");
  assert.deepEqual(next.verification, { verdict: "PASS" });
});

test("REWORK: review -> working", () => {
  const next = transitionRecord(baseRecord({ state: "review", ownerSessionId: "s" }), "REWORK", {
    reason: "needs tests",
  });
  assert.equal(next.state, "working");
  assert.equal(next.reason, "needs tests");
});

test("APPROVE: review -> done", () => {
  const next = transitionRecord(baseRecord({ state: "review", ownerSessionId: "s" }), "APPROVE");
  assert.equal(next.state, "done");
});

test("FAIL: claimed/working/blocked/review -> failed with reason", () => {
  for (const state of ["claimed", "working", "blocked", "review"]) {
    const next = transitionRecord(baseRecord({ state, ownerSessionId: "s" }), "FAIL", { reason: "boom" });
    assert.equal(next.state, "failed");
    assert.equal(next.reason, "boom");
  }
});

test("REQUEUE: blocked -> queued clears owner and reason", () => {
  const next = transitionRecord(baseRecord({ state: "blocked", ownerSessionId: "s", reason: "stuck" }), "REQUEUE");
  assert.equal(next.state, "queued");
  assert.equal(next.ownerSessionId, null);
  assert.equal(next.reason, undefined);
});

test("every state is reachable through allowed transitions", () => {
  const visited = new Set();
  let rec = baseRecord();
  visited.add(rec.state);
  const walk = (event, payload) => {
    rec = transitionRecord(rec, event, payload);
    visited.add(rec.state);
  };
  walk("CLAIM", { ownerSessionId: "s" });
  walk("START");
  walk("BLOCK", { reason: "r" });
  walk("UNBLOCK");
  walk("SUBMIT_REVIEW");
  walk("REWORK");
  walk("SUBMIT_REVIEW");
  walk("APPROVE");
  const failed = transitionRecord(baseRecord({ state: "working", ownerSessionId: "s" }), "FAIL", { reason: "boom" });
  visited.add(failed.state);
  assert.deepEqual([...visited].sort(), [...WORK_ITEM_STATES].sort());
});

test("illegal transitions throw IllegalTransitionError carrying fromState/event/recordId", () => {
  const cases = [
    ["queued", "START"],
    ["queued", "APPROVE"],
    ["claimed", "CLAIM"],
    ["claimed", "SUBMIT_REVIEW"],
    ["working", "APPROVE"],
    ["working", "CLAIM"],
    ["review", "START"],
    ["blocked", "SUBMIT_REVIEW"],
    ["blocked", "CLAIM"],
  ];
  for (const [state, event] of cases) {
    const rec = baseRecord({ state, ownerSessionId: state === "queued" ? null : "s" });
    assert.throws(
      () => transitionRecord(rec, event),
      (err) => {
        assert.ok(err instanceof IllegalTransitionError);
        assert.equal(err.name, "IllegalTransitionError");
        assert.equal(err.fromState, state);
        assert.equal(err.event, event);
        assert.equal(err.recordId, "item-1");
        return true;
      }
    );
  }
});

test("terminal states done and failed reject every event", () => {
  for (const state of ["done", "failed"]) {
    for (const event of ["CLAIM", "START", "BLOCK", "UNBLOCK", "SUBMIT_REVIEW", "REWORK", "APPROVE", "FAIL", "REQUEUE"]) {
      assert.throws(
        () => transitionRecord(baseRecord({ state, ownerSessionId: "s" }), event, { ownerSessionId: "x", reason: "r" }),
        IllegalTransitionError
      );
    }
  }
});

test("unknown event throws IllegalTransitionError", () => {
  assert.throws(
    () => transitionRecord(baseRecord(), "EXPLODE"),
    (err) => {
      assert.ok(err instanceof IllegalTransitionError);
      assert.equal(err.event, "EXPLODE");
      return true;
    }
  );
});

test("unknown state throws IllegalTransitionError", () => {
  assert.throws(
    () => transitionRecord(baseRecord({ state: "weird" }), "START"),
    (err) => {
      assert.ok(err instanceof IllegalTransitionError);
      assert.equal(err.fromState, "weird");
      return true;
    }
  );
});

test("CLAIM without a non-empty ownerSessionId is rejected", () => {
  assert.throws(() => transitionRecord(baseRecord(), "CLAIM"), InvalidRecordError);
  assert.throws(() => transitionRecord(baseRecord(), "CLAIM", { ownerSessionId: "" }), InvalidRecordError);
  assert.throws(() => transitionRecord(baseRecord(), "CLAIM", { ownerSessionId: 42 }), InvalidRecordError);
});

test("BLOCK and FAIL without a non-empty reason are rejected", () => {
  for (const event of ["BLOCK", "FAIL"]) {
    assert.throws(() => transitionRecord(baseRecord({ state: "working", ownerSessionId: "s" }), event), InvalidRecordError);
    assert.throws(
      () => transitionRecord(baseRecord({ state: "working", ownerSessionId: "s" }), event, { reason: "" }),
      InvalidRecordError
    );
  }
});

test("transitionRecord never mutates the input record", () => {
  const rec = baseRecord({ state: "working", ownerSessionId: "s" });
  const snapshot = structuredClone(rec);
  const next = transitionRecord(rec, "SUBMIT_REVIEW", { branch: "b" });
  assert.deepEqual(rec, snapshot);
  assert.notEqual(next, rec);
  assert.notEqual(next.updatedAt, rec.updatedAt);
});
