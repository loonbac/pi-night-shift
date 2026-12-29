import test from "node:test";
import assert from "node:assert/strict";
import { validateRecord } from "./validate-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";

function baseRecord(overrides = {}) {
  return {
    id: "item-1",
    repositoryPath: "/repo",
    objective: "Ship it",
    state: "queued",
    ownerSessionId: null,
    tokenBudget: 1000,
    ...overrides,
  };
}

test("accepts a minimal valid record and returns a normalized copy", () => {
  const rec = baseRecord();
  const out = validateRecord(rec);
  assert.deepEqual(out, rec);
  assert.notEqual(out, rec);
});

test("accepts optional structured fields", () => {
  const out = validateRecord(
    baseRecord({
      branch: "b",
      prUrl: "u",
      reason: "r",
      decisions: [{ choice: "a" }],
      verification: { verdict: "PASS" },
      createdAt: "t1",
      updatedAt: "t2",
    })
  );
  assert.equal(out.branch, "b");
  assert.equal(out.prUrl, "u");
  assert.deepEqual(out.decisions, [{ choice: "a" }]);
  assert.deepEqual(out.verification, { verdict: "PASS" });
});

test("rejects non-objects", () => {
  for (const bad of [null, undefined, 42, "x", []]) {
    assert.throws(() => validateRecord(bad), InvalidRecordError);
  }
});

test("accepts a record without tokenBudget (no cost/budget cap required)", () => {
  const { tokenBudget: _omit, ...withoutBudget } = baseRecord();
  const out = validateRecord(withoutBudget);
  assert.deepEqual(out, withoutBudget);
  assert.equal("tokenBudget" in out, false);
});

test("rejects missing or empty required fields", () => {
  for (const field of ["id", "repositoryPath", "objective", "state"]) {
    assert.throws(() => validateRecord(baseRecord({ [field]: undefined })), InvalidRecordError);
  }
  for (const field of ["id", "repositoryPath", "objective"]) {
    assert.throws(() => validateRecord(baseRecord({ [field]: "" })), InvalidRecordError);
  }
});

test("rejects unknown state", () => {
  assert.throws(() => validateRecord(baseRecord({ state: "weird" })), InvalidRecordError);
});

test("rejects bad ownerSessionId", () => {
  assert.throws(() => validateRecord(baseRecord({ ownerSessionId: "" })), InvalidRecordError);
  assert.throws(() => validateRecord(baseRecord({ ownerSessionId: 7 })), InvalidRecordError);
  assert.doesNotThrow(() => validateRecord(baseRecord({ ownerSessionId: "sess-1" })));
});

test("rejects non-positive or non-numeric tokenBudget", () => {
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "1000", null]) {
    assert.throws(() => validateRecord(baseRecord({ tokenBudget: bad })), InvalidRecordError);
  }
});

test("rejects ids that are unsafe as a filename segment", () => {
  for (const bad of ["../escape", "a/b", ".hidden", "x y"]) {
    assert.throws(() => validateRecord(baseRecord({ id: bad })), InvalidRecordError);
  }
});

test("rejects wrong-typed optional fields", () => {
  assert.throws(() => validateRecord(baseRecord({ branch: 1 })), InvalidRecordError);
  assert.throws(() => validateRecord(baseRecord({ prUrl: null })), InvalidRecordError);
  assert.throws(() => validateRecord(baseRecord({ decisions: "x" })), InvalidRecordError);
  assert.throws(() => validateRecord(baseRecord({ verification: [] })), InvalidRecordError);
});
