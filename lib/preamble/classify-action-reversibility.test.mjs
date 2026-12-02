import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyActionReversibility,
  REVERSIBLE_ACTIONS,
  IRREVERSIBLE_ACTIONS,
} from "./classify-action-reversibility.mjs";
import { InvalidActionClassificationError } from "./invalid-action-classification-error.mjs";

test("exports frozen reversible and irreversible action sets (S21)", () => {
  assert.deepEqual([...REVERSIBLE_ACTIONS], ["code", "branch", "commit", "local-file", "pr"]);
  assert.deepEqual(
    [...IRREVERSIBLE_ACTIONS],
    ["force-push-shared", "deploy", "release", "data-deletion", "external-message", "merge"],
  );
  assert.ok(Object.isFrozen(REVERSIBLE_ACTIONS));
  assert.ok(Object.isFrozen(IRREVERSIBLE_ACTIONS));
});

test("all reversible actions proceed autonomously", () => {
  for (const action of REVERSIBLE_ACTIONS) {
    const result = classifyActionReversibility(action);
    assert.equal(result.action, action);
    assert.equal(result.classification, "reversible");
    assert.equal(result.mayProceedAutonomously, true);
    assert.ok(typeof result.reason === "string" && result.reason.length > 0, "must carry a reason");
  }
});

test("all irreversible actions stop for the human", () => {
  for (const action of IRREVERSIBLE_ACTIONS) {
    const result = classifyActionReversibility(action);
    assert.equal(result.action, action);
    assert.equal(result.classification, "irreversible");
    assert.equal(result.mayProceedAutonomously, false);
    assert.ok(typeof result.reason === "string" && result.reason.length > 0, "must carry a reason");
  }
});

test("unknown action fails closed as irreversible", () => {
  const result = classifyActionReversibility("restart-database");
  assert.equal(result.action, "restart-database");
  assert.equal(result.classification, "irreversible");
  assert.equal(result.mayProceedAutonomously, false);
  assert.equal(result.reason, "Unknown action defaults to irreversible; stop for the human.");
});

test("rejects empty or non-string input with InvalidActionClassificationError", () => {
  for (const bad of ["", "   ", null, undefined, 42, true, {}, []]) {
    assert.throws(() => classifyActionReversibility(bad), InvalidActionClassificationError);
  }
});

test("error carries the offending action", () => {
  try {
    classifyActionReversibility("");
    assert.fail("should have thrown");
  } catch (err) {
    assert.ok(err instanceof InvalidActionClassificationError);
    assert.equal(err.name, "InvalidActionClassificationError");
    assert.equal(err.action, "");
  }
});
