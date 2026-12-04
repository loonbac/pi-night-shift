import test from "node:test";
import assert from "node:assert/strict";
import * as publicApi from "./public.mjs";

test("public.mjs exposes the T3 preamble API", () => {
  for (const name of [
    "buildNightPreamble",
    "buildOddStep3Replacement",
    "buildAutonomousOddPrompt",
    "formatDecisionLogEntry",
    "parseDecisionLogEntries",
    "appendDecisionToFeatureDoc",
    "classifyActionReversibility",
    "evaluateRepeatedDefects",
  ]) {
    assert.equal(typeof publicApi[name], "function", `${name} must be exported`);
  }
  for (const name of [
    "InvalidPreambleInputError",
    "InvalidDecisionEntryError",
    "InvalidActionClassificationError",
    "InvalidDefectInputError",
  ]) {
    assert.equal(typeof publicApi[name], "function", `${name} must be exported`);
    assert.ok(new publicApi[name]("m") instanceof Error);
  }
  assert.ok(Array.isArray(publicApi.REVERSIBLE_ACTIONS));
  assert.ok(Array.isArray(publicApi.IRREVERSIBLE_ACTIONS));
});
