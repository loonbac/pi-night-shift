import test from "node:test";
import assert from "node:assert/strict";
import { buildOddUnitPlan } from "./build-odd-unit-plan.mjs";
import { InlineImplementationForbiddenError } from "./inline-implementation-forbidden-error.mjs";
import { InvalidUnitPlanError } from "./invalid-unit-plan-error.mjs";

function basePlan(overrides = {}) {
  return {
    itemId: "item-1",
    featureDocPath: "odd/tasks/night-shift.md",
    units: [
      { taskId: "T10", specs: ["S18"], verificationCommand: "node --test lib/orchestration/*.test.mjs", commitPerUnit: true },
    ],
    ...overrides,
  };
}

function unit(overrides = {}) {
  return { taskId: "T10", specs: ["S18"], verificationCommand: "node --test", commitPerUnit: true, ...overrides };
}

test("builds an immutable ordered plan", () => {
  const plan = buildOddUnitPlan(basePlan());
  assert.equal(plan.length, 1);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan[0]));
  assert.equal(plan[0].writerRole, "gentle-ai-worker");
  assert.equal(plan[0].delegate, true);
  assert.equal(plan[0].commitPerUnit, true);
});

test("rejects inlineImplementation=true (S24)", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ inlineImplementation: true })), InlineImplementationForbiddenError);
});

test("rejects a unit with delegate:false (S24)", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ delegate: false })] })), InlineImplementationForbiddenError);
});

test("rejects a unit with a non-worker writerRole (S24)", () => {
  assert.throws(
    () => buildOddUnitPlan(basePlan({ units: [unit({ writerRole: "gentle-ai-verify" })] })),
    InlineImplementationForbiddenError
  );
});

test("accepts a unit explicitly delegating to the worker role (S24)", () => {
  assert.doesNotThrow(() => buildOddUnitPlan(basePlan({ units: [unit({ delegate: true, writerRole: "gentle-ai-worker" })] })));
});

test("rejects a unit missing a verification check (S18)", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ verificationCommand: undefined })] })), InvalidUnitPlanError);
});

test("rejects a unit disabling per-unit commits (S18)", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ commitPerUnit: false })] })), InvalidUnitPlanError);
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ commitPerUnit: undefined })] })), InvalidUnitPlanError);
});

test("rejects a unit missing taskId or specs", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ taskId: undefined })] })), InvalidUnitPlanError);
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [unit({ specs: [] })] })), InvalidUnitPlanError);
});

test("rejects an empty or non-array units list", () => {
  assert.throws(() => buildOddUnitPlan(basePlan({ units: [] })), InvalidUnitPlanError);
  assert.throws(() => buildOddUnitPlan(basePlan({ units: "x" })), InvalidUnitPlanError);
});

test("preserves unit order in the plan", () => {
  const plan = buildOddUnitPlan(basePlan({ units: [unit({ taskId: "T10" }), unit({ taskId: "T11" })] }));
  assert.deepEqual(plan.map((u) => u.taskId), ["T10", "T11"]);
});
