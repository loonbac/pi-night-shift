import test from "node:test";
import assert from "node:assert/strict";
import { createLoopGuard, LOOP_GUARD_STATES } from "./create-loop-guard.mjs";

test("LOOP_GUARD_STATES is frozen with running, drained, escalated", () => {
  assert.deepEqual(LOOP_GUARD_STATES, ["running", "drained", "escalated"]);
  assert.equal(Object.isFrozen(LOOP_GUARD_STATES), true);
});

test("exits cleanly as drained when no queued items remain", () => {
  const guard = createLoopGuard({ maxSteps: 5, maxConsecutiveStalls: 2, maxItemAttempts: 2 });
  const step1 = guard.requestNextStep({ hasQueuedItems: true });
  assert.equal(step1.allowSteer, true);
  assert.equal(step1.status, "running");
  assert.equal(step1.step, 1);

  const drained = guard.requestNextStep({ hasQueuedItems: false });
  assert.equal(drained.allowSteer, false);
  assert.equal(drained.escalate, false);
  assert.equal(drained.status, "drained");
  assert.equal(guard.getState().status, "drained");
});

test("escalates once when maxSteps is reached and blocks further steers", () => {
  const guard = createLoopGuard({ maxSteps: 2 });
  assert.equal(guard.requestNextStep({ hasQueuedItems: true }).allowSteer, true);
  assert.equal(guard.requestNextStep({ hasQueuedItems: true }).allowSteer, true);

  const third = guard.requestNextStep({ hasQueuedItems: true });
  assert.equal(third.allowSteer, false);
  assert.equal(third.escalate, true);
  assert.equal(third.status, "escalated");
  assert.match(third.reason, /max auto-pump steps \(2\)/);

  const fourth = guard.requestNextStep({ hasQueuedItems: true });
  assert.equal(fourth.allowSteer, false);
  assert.equal(fourth.escalate, false, "escalation notification fires only once");
  assert.equal(fourth.status, "escalated");
});

test("escalates on consecutive stalled outcomes and resets stall count on completed", () => {
  const guard = createLoopGuard({ maxConsecutiveStalls: 2 });
  guard.recordOutcome({ outcome: "blocked" });
  assert.equal(guard.getState().status, "running");
  assert.equal(guard.getState().consecutiveStalls, 1);

  guard.recordOutcome({ outcome: "completed" });
  assert.equal(guard.getState().consecutiveStalls, 0);
  assert.equal(guard.getState().status, "running");

  guard.recordOutcome({ outcome: "blocked" });
  guard.recordOutcome({ outcome: "failed" });
  assert.equal(guard.getState().status, "escalated");
  assert.match(guard.getState().reason, /2 consecutive stalled outcomes/);

  const next = guard.requestNextStep({ hasQueuedItems: true });
  assert.equal(next.allowSteer, false);
  assert.equal(next.escalate, true);
});

test("escalates when the same item exceeds maxItemAttempts", () => {
  const guard = createLoopGuard({ maxItemAttempts: 2 });
  assert.equal(guard.recordClaim("item-x").allowed, true);
  assert.equal(guard.recordClaim("item-x").allowed, true);
  const third = guard.recordClaim("item-x");
  assert.equal(third.allowed, false);
  assert.equal(third.status, "escalated");
  assert.match(third.reason, /item "item-x" claimed 3 times \(max 2\)/);

  const next = guard.requestNextStep({ hasQueuedItems: true });
  assert.equal(next.allowSteer, false);
  assert.equal(next.escalate, true);
});

test("resetIfDrained resets drained state for a new batch but never resets escalated state", () => {
  const guard = createLoopGuard({ maxSteps: 1 });
  guard.requestNextStep({ hasQueuedItems: true });
  guard.requestNextStep({ hasQueuedItems: false });
  assert.equal(guard.getState().status, "drained");
  assert.equal(guard.resetIfDrained(), true);
  assert.equal(guard.getState().status, "running");
  assert.equal(guard.getState().steps, 0);

  guard.requestNextStep({ hasQueuedItems: true });
  guard.requestNextStep({ hasQueuedItems: true }); // hits maxSteps -> escalated
  assert.equal(guard.getState().status, "escalated");
  assert.equal(guard.resetIfDrained(), false, "escalated state must not silently reset");
  assert.equal(guard.getState().status, "escalated");
});

test("rejects invalid cap configuration", () => {
  assert.throws(() => createLoopGuard({ maxSteps: 0 }), TypeError);
  assert.throws(() => createLoopGuard({ maxConsecutiveStalls: -1 }), TypeError);
  assert.throws(() => createLoopGuard({ maxItemAttempts: 1.5 }), TypeError);
});
