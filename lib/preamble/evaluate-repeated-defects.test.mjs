import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRepeatedDefects } from "./evaluate-repeated-defects.mjs";
import { InvalidDefectInputError } from "./invalid-defect-input-error.mjs";

const STRUCTURAL_KINDS = ["lint-rule", "type", "test", "script"];

function finding(signature, overrides = {}) {
  return { signature, category: "style", description: "defect description", reviewId: "r1", ...overrides };
}

test("2 occurrences stay below the default threshold (S19)", () => {
  const findings = [finding("missing-risk-line"), finding("missing-risk-line")];
  const result = evaluateRepeatedDefects(findings);
  assert.equal(result.escalations.length, 0);
  assert.equal(result.belowThreshold.length, 1);
  assert.equal(result.belowThreshold[0].signature, "missing-risk-line");
  assert.equal(result.belowThreshold[0].count, 2);
});

test("3 occurrences escalate to a structural check with forbidPromptProse", () => {
  const findings = [finding("missing-risk-line"), finding("missing-risk-line"), finding("missing-risk-line")];
  const result = evaluateRepeatedDefects(findings);
  assert.equal(result.escalations.length, 1);
  const [esc] = result.escalations;
  assert.equal(esc.signature, "missing-risk-line");
  assert.equal(esc.count, 3);
  assert.equal(esc.resolution, "structural-check");
  assert.ok(STRUCTURAL_KINDS.includes(esc.suggestedKind), `suggestedKind must be structural, got ${esc.suggestedKind}`);
  assert.equal(esc.forbidPromptProse, true);
  assert.ok(typeof esc.summary === "string" && esc.summary.length > 0, "must carry a summary");
  assert.equal(result.belowThreshold.length, 0);
});

test("groups by normalized signature and keeps sub-threshold defects separate", () => {
  const findings = [
    finding("Missing-Risk-Line"),
    finding("missing-risk-line"),
    finding("  MISSING-RISK-LINE  "),
    finding("unrelated-only-once"),
  ];
  const result = evaluateRepeatedDefects(findings, { threshold: 3 });
  assert.equal(result.escalations.length, 1);
  assert.equal(result.escalations[0].signature, "missing-risk-line");
  assert.equal(result.escalations[0].count, 3);
  assert.equal(result.belowThreshold.length, 1);
  assert.equal(result.belowThreshold[0].signature, "unrelated-only-once");
});

test("respects a custom threshold of 2", () => {
  const findings = [finding("x"), finding("x")];
  const result = evaluateRepeatedDefects(findings, { threshold: 2 });
  assert.equal(result.escalations.length, 1);
  assert.equal(result.escalations[0].count, 2);
});

test("rejects non-array findings or invalid threshold with InvalidDefectInputError", () => {
  for (const bad of [null, undefined, "string", {}, 42]) {
    assert.throws(() => evaluateRepeatedDefects(bad), InvalidDefectInputError);
  }
  for (const threshold of [0, 1, -1, 1.5, "3", null]) {
    assert.throws(() => evaluateRepeatedDefects([], { threshold }), InvalidDefectInputError);
  }
});

test("rejects findings lacking a non-empty string signature", () => {
  assert.throws(() => evaluateRepeatedDefects([{ category: "style" }]), InvalidDefectInputError);
  assert.throws(() => evaluateRepeatedDefects([finding("ok"), "not-an-object"]), InvalidDefectInputError);
  assert.throws(() => evaluateRepeatedDefects([finding("")]), InvalidDefectInputError);
});
