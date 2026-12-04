import test from "node:test";
import assert from "node:assert/strict";
import { buildAutonomousOddPrompt } from "./build-autonomous-odd-prompt.mjs";

test("buildAutonomousOddPrompt returns a string", () => {
  const result = buildAutonomousOddPrompt();
  assert.equal(typeof result, "string");
});

test("buildAutonomousOddPrompt returns a concise Markdown section", () => {
  const result = buildAutonomousOddPrompt();
  assert.ok(result.includes("## Autonomous ODD Step 3"), "Should include section header");
  assert.ok(result.includes("Never interrupt mid-task"), "Should include never interrupt rule");
  assert.ok(result.includes("Only interrupt mid-task"), "Should include interrupt conditions");
  assert.ok(result.includes("At task close"), "Should include close summary requirement");
});

test("buildAutonomousOddPrompt keeps the feature doc Log reference on one line", () => {
  const prompt = buildAutonomousOddPrompt();
  assert.ok(!prompt.includes("feature doc's\n## Log"), "Must not split the line before the ## Log heading");
  assert.ok(prompt.includes("feature doc's ## Log section"), "Should reference the feature doc's ## Log section on one line");
});

test("buildAutonomousOddPrompt is pure and deterministic", () => {
  const result1 = buildAutonomousOddPrompt();
  const result2 = buildAutonomousOddPrompt();
  assert.equal(result1, result2, "Should return identical output on repeated calls");
});

test("buildAutonomousOddPrompt returns a concise section (not too long)", () => {
  const result = buildAutonomousOddPrompt();
  // Should be concise - less than 1000 characters
  assert.ok(result.length < 1000, `Output should be concise but got ${result.length} chars`);
});
