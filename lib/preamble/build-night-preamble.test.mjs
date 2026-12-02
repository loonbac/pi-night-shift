import test from "node:test";
import assert from "node:assert/strict";
import { buildNightPreamble } from "./build-night-preamble.mjs";
import { InvalidPreambleInputError } from "./invalid-preamble-input-error.mjs";

function baseInput(overrides = {}) {
  return {
    itemId: "item-1",
    repositoryPath: "/repo/pi-night-shift",
    branchName: "night/item-1",
    worktreePath: "/wt/item-1",
    objective: "Implement T3",
    featureDocPath: "odd/tasks/night-shift.md",
    tokenBudget: 200000,
    ...overrides,
  };
}

test("returns deterministic preamble text carrying the item context", () => {
  const a = buildNightPreamble(baseInput());
  const b = buildNightPreamble(baseInput());
  assert.equal(typeof a, "string");
  assert.ok(a.length > 0);
  assert.equal(a, b, "same input must produce identical text");
  for (const fragment of [
    "item-1",
    "/repo/pi-night-shift",
    "night/item-1",
    "/wt/item-1",
    "odd/tasks/night-shift.md",
    "200000",
    "Implement T3",
  ]) {
    assert.ok(a.includes(fragment), `preamble should mention ${fragment}`);
  }
});

test("explicitly forbids ask_user_choice and ask_user_question", () => {
  const text = buildNightPreamble(baseInput());
  assert.ok(text.includes("ask_user_choice"), "must name ask_user_choice");
  assert.ok(text.includes("ask_user_question"), "must name ask_user_question");
  assert.match(text, /(do not|never|forbid)/i, "must state the prohibition");
});

test("instructs retractable autonomous decisions recorded in the feature doc Log", () => {
  const text = buildNightPreamble(baseInput());
  assert.ok(text.includes("## Log"), "must point at the feature doc ## Log");
  assert.match(text, /rationale/i);
  assert.match(text, /alternatives/i);
  assert.match(text, /retract|revert|reversible/i, "must require reversibility");
  assert.ok(text.includes("night/item-1"), "must name the branch for git retraction");
  assert.ok(text.includes("/wt/item-1"), "must name the worktree for git retraction");
  assert.match(text, /commit/i, "must tie decisions to git commits");
});

test("preserves S15: never auto-answer consent, maintenance or opaque-token decisions", () => {
  const text = buildNightPreamble(baseInput());
  assert.match(text, /consent/i);
  assert.match(text, /maintenance/i);
  assert.match(text, /opaque[- ]token/i);
  assert.match(text, /blocked/i, "must stop and mark blocked for the human");
});

test("preserves S12: never merge, deploy, release or close issues", () => {
  const text = buildNightPreamble(baseInput());
  for (const word of ["merge", "deploy", "release", "close"]) {
    assert.match(text, new RegExp(word, "i"), `must mention ${word}`);
  }
  assert.match(text, /issue/i);
  assert.match(text, /NEVER|never/i);
});

test("rejects missing or empty required inputs with InvalidPreambleInputError", () => {
  for (const field of ["itemId", "branchName", "objective"]) {
    assert.throws(() => buildNightPreamble(baseInput({ [field]: undefined })), InvalidPreambleInputError);
    assert.throws(() => buildNightPreamble(baseInput({ [field]: "" })), InvalidPreambleInputError);
    assert.throws(() => buildNightPreamble(baseInput({ [field]: "   " })), InvalidPreambleInputError);
    assert.throws(() => buildNightPreamble(baseInput({ [field]: 42 })), InvalidPreambleInputError);
  }
  assert.throws(() => buildNightPreamble(), InvalidPreambleInputError);
  assert.throws(() => buildNightPreamble(null), InvalidPreambleInputError);
});

test("error carries the offending field name", () => {
  try {
    buildNightPreamble(baseInput({ branchName: "" }));
    assert.fail("should have thrown");
  } catch (err) {
    assert.ok(err instanceof InvalidPreambleInputError);
    assert.equal(err.name, "InvalidPreambleInputError");
    assert.equal(err.field, "branchName");
  }
});

test("rejects malformed optional inputs", () => {
  assert.throws(() => buildNightPreamble(baseInput({ tokenBudget: 0 })), InvalidPreambleInputError);
  assert.throws(() => buildNightPreamble(baseInput({ tokenBudget: -1 })), InvalidPreambleInputError);
  assert.throws(() => buildNightPreamble(baseInput({ tokenBudget: "200000" })), InvalidPreambleInputError);
  assert.throws(() => buildNightPreamble(baseInput({ worktreePath: "" })), InvalidPreambleInputError);
  assert.throws(() => buildNightPreamble(baseInput({ featureDocPath: 7 })), InvalidPreambleInputError);
});

test("works without the optional fields", () => {
  const text = buildNightPreamble({
    itemId: "item-2",
    branchName: "night/item-2",
    objective: "Do the thing",
  });
  assert.ok(text.includes("item-2"));
  assert.ok(text.includes("Do the thing"));
});

test("preamble includes the exact S23 ODD step-3 replacement guarantee", () => {
  const text = buildNightPreamble(baseInput());
  assert.match(text, /step 3/i);
  assert.match(text, /ask with the available compatible tool/i);
  assert.match(text, /rejected alternatives/i);
  assert.match(text, /in force unchanged/i, "other ODD rules must stay in force");
  assert.ok(text.includes("odd/tasks/night-shift.md"), "must name the feature doc");
});

test("includes a Completion signaling section with the exact standalone outcome lines (S22)", () => {
  const text = buildNightPreamble(baseInput());
  assert.match(text, /^## Completion signaling/m, "must have a ## Completion signaling heading");
  assert.ok(text.includes("NIGHT_SHIFT_OUTCOME: completed commit=<sha>"), "completed line template");
  assert.ok(
    text.includes("NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>"),
    "verifier line template"
  );
  assert.ok(text.includes("NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>"), "blocked line template");
  assert.match(text, /7-40/, "must state the real commit SHA length");
  assert.match(text, /standalone line/i, "the signal must be a standalone line in the final message");
  assert.match(text, /final (response|message)/i);
});

test("completion signaling section sits before the objective and weakens nothing else", () => {
  const text = buildNightPreamble(baseInput());
  const idxSignal = text.indexOf("## Completion signaling");
  const idxObjective = text.indexOf("## Objective");
  assert.ok(idxSignal > -1, "signaling section present");
  assert.ok(idxObjective > idxSignal, "signaling section comes before the objective");
  assert.match(text, /NEVER auto-answer/, "S15 hard limit preserved");
  assert.ok(text.includes("Implement T3"), "objective still present");
  assert.ok(text.includes("ask_user_choice"), "S7 prohibition preserved");
});
