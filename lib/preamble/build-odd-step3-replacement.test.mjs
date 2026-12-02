import test from "node:test";
import assert from "node:assert/strict";
import { buildOddStep3Replacement } from "./build-odd-step3-replacement.mjs";

test("produces the deterministic S23 rule block naming the feature doc Log", () => {
  const input = {
    featureDocPath: "odd/tasks/night-shift.md",
    branchName: "night/item-1",
    worktreePath: "/wt/item-1",
  };
  const a = buildOddStep3Replacement(input);
  const b = buildOddStep3Replacement(input);
  assert.equal(typeof a, "string");
  assert.ok(a.length > 0);
  assert.equal(a, b, "same input must produce identical text");
  assert.ok(a.includes("odd/tasks/night-shift.md"), "must name the feature doc");
  assert.ok(a.includes("## Log"), "must point at the feature doc ## Log");
  assert.match(a, /step 3/i);
  assert.match(a, /ask with the available compatible tool/i);
  assert.match(a, /rationale/i);
  assert.match(a, /rejected alternatives/i);
  assert.match(a, /retract|revert|reversible/i, "must require reversibility");
  assert.ok(a.includes("night/item-1"), "must name the branch for git retraction");
  assert.ok(a.includes("/wt/item-1"), "must name the worktree for git retraction");
});

test("states that ONLY ODD step 3 is replaced and every other step stays in force", () => {
  const text = buildOddStep3Replacement({ featureDocPath: "odd/tasks/f.md", branchName: "b" });
  assert.match(text, /exactly one|only/i);
  for (const step of ["authorize", "explore", "classify", "track", "verifier", "test-first", "risk:", "close"]) {
    assert.ok(text.toLowerCase().includes(step), `must keep ODD step/rule "${step}" in force`);
  }
  assert.match(text, /in force unchanged/i);
});

test("works without optional context", () => {
  const text = buildOddStep3Replacement();
  assert.ok(text.includes("## Log"));
  assert.match(text, /ask with the available compatible tool/i);
});
