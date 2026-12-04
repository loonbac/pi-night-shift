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

test("preserves S12: unattended, never merge, deploy, release or close issues", () => {
  const text = buildNightPreamble(baseInput());
  for (const word of ["merge", "deploy", "release", "close"]) {
    assert.match(text, new RegExp(word, "i"), `must mention ${word}`);
  }
  assert.match(text, /issue/i);
  assert.match(text, /NEVER/i);
  assert.match(text, /unattended, never merge/i, "the prohibition must be scoped to the unattended run");
  assert.match(text, /commit, push\s+and open the PR, then stop/i, "unattended delivery stops after the PR");
});

test("mentions the human-authorized path through the delivery guard", () => {
  const text = buildNightPreamble(baseInput());
  assert.match(text, /delivery guard/i, "must name the delivery guard as the consent path");
  assert.match(text, /human/i, "must name the human as the authorizer");
  assert.match(text, /live yes/i, "only a live human yes may authorize the action");
  assert.match(text, /interactive UI/i, "must mention the interactive UI requirement");
  assert.match(text, /blocked/i, "without an interactive UI the guard stays blocked");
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

const WORKTREE_HEADING = "## Stay inside the worktree — never wait on a path prompt (S7, S15)";

function worktreeSection(text) {
  const start = text.indexOf(WORKTREE_HEADING);
  assert.ok(start > -1, "worktree section present");
  const rest = text.slice(start + WORKTREE_HEADING.length);
  const nextHeading = rest.indexOf("\n## ");
  return nextHeading === -1 ? rest : rest.slice(0, nextHeading);
}

test("preamble contains the worktree-boundary heading", () => {
  const text = buildNightPreamble(baseInput());
  assert.ok(text.includes(WORKTREE_HEADING), "must contain the new heading verbatim");
});

test("preamble names the outside-path approval prompt and forbids waiting on it", () => {
  const text = buildNightPreamble(baseInput());
  assert.ok(
    text.includes("Allow access outside the session worktree?"),
    "must name the exact prompt text"
  );
  assert.match(text, /never issue a call that can raise it/i, "must forbid raising the prompt");
  assert.match(text, /never wait on it/i, "must forbid waiting on the prompt");
  assert.match(text, /NOT an `ask_user_\*`/i, "must state it is not an ask_user tool");
});

test("worktree section names repositoryPath and worktreePath when supplied", () => {
  const section = worktreeSection(buildNightPreamble(baseInput()));
  assert.ok(section.includes("/repo/pi-night-shift"), "section must name the repository path");
  assert.ok(section.includes("/wt/item-1"), "section must name the worktree path");
});

test("worktree section reads coherently when neither path is supplied", () => {
  const text = buildNightPreamble({
    itemId: "item-2",
    branchName: "night/item-2",
    objective: "Do the thing",
  });
  const section = worktreeSection(text);
  assert.ok(!section.includes("undefined"), "no undefined may leak into the section");
  assert.ok(
    section.includes("inside the session boundary named in `## Context`."),
    "boundary sentence must close cleanly with no dangling punctuation"
  );
  assert.ok(!/[,(]\s*\./.test(section), "no dangling punctuation before a period");
});

test("worktree section sits after the S7 section and before the S8 section", () => {
  const text = buildNightPreamble(baseInput());
  const idxS7 = text.indexOf("## No interactive questions (S7)");
  const idxWorktree = text.indexOf(WORKTREE_HEADING);
  const idxS8 = text.indexOf("## Autonomous decisions, recorded and retractable (S8, S23)");
  assert.ok(idxS7 > -1 && idxWorktree > -1 && idxS8 > -1, "all three headings present");
  assert.ok(idxS7 < idxWorktree, "worktree section must come after the S7 section");
  assert.ok(idxWorktree < idxS8, "worktree section must come before the S8 section");
});

test("worktree section forbids reaching outside for information and points at the ## Log fallback", () => {
  const section = worktreeSection(buildNightPreamble(baseInput()));
  assert.match(section, /do not reach for it/i, "must forbid reaching outside for information");
  assert.ok(section.includes("## Log"), "must mention the ## Log fallback in the same section");
  assert.ok(section.includes("retractableVia"), "must name retractableVia for the skipped read");
  assert.match(section, /tool availability is not permission/i, "must state availability is not permission");
});

const MESSAGING_HEADING = "## Never wait on a session-messaging consent prompt (S7, S15)";

function messagingSection(text) {
  const start = text.indexOf(MESSAGING_HEADING);
  assert.ok(start > -1, "messaging section present");
  const rest = text.slice(start + MESSAGING_HEADING.length);
  const nextHeading = rest.indexOf("\n## ");
  return nextHeading === -1 ? rest : rest.slice(0, nextHeading);
}

test("preamble contains the session-messaging consent heading", () => {
  const text = buildNightPreamble(baseInput());
  assert.ok(text.includes(MESSAGING_HEADING), "must contain the messaging heading verbatim");
});

test("messaging section names orchestrator_send_message, its consent prompt, and forbids waiting on it", () => {
  const section = messagingSection(buildNightPreamble(baseInput()));
  assert.ok(section.includes("orchestrator_send_message"), "must name orchestrator_send_message");
  assert.match(section, /allow once/i, "must name the Allow once choice");
  assert.match(section, /allow for this session/i, "must name the Allow for this session choice");
  assert.match(section, /deny/i, "must name the Deny choice");
  assert.match(section, /consent/i, "must name the consent decision");
  assert.match(section, /never wait on it|do not wait on it|never resolves/i, "must forbid waiting on the prompt");
  assert.match(section, /hangs|never resolves|stalls/i, "must state the item hangs when unanswered");
});

test("messaging section states the gate is not covered by Super YOLO nor by the ask_user prohibition", () => {
  const section = messagingSection(buildNightPreamble(baseInput()));
  assert.ok(section.includes("Super YOLO"), "must state the prompt is not covered by Super YOLO");
  assert.match(section, /not covered by Super YOLO/i, "must say Super YOLO does not cover it");
  assert.match(section, /ask_user_\*/, "must reference the ask_user_* prohibition");
  assert.match(section, /separate gate/i, "must call it a separate gate");
});

test("messaging section forbids depending on cross-session coordination and allows orchestrator_list", () => {
  const section = messagingSection(buildNightPreamble(baseInput()));
  assert.match(section, /do not make .* progress depend on/i, "must forbid progress depending on messaging");
  assert.match(section, /asking, consulting or\s+messaging another session/i, "must name asking/consulting/messaging");
  assert.ok(section.includes("orchestrator_list"), "must name orchestrator_list");
  assert.match(section, /does not prompt/i, "must state orchestrator_list does not prompt");
  assert.match(section, /read-only/i, "must call orchestrator_list read-only discovery");
});

test("messaging section points at the ## Log fallback with retractableVia and the blocked outcome", () => {
  const section = messagingSection(buildNightPreamble(baseInput()));
  assert.ok(section.includes("## Log"), "must mention the ## Log fallback in the same section");
  assert.ok(section.includes("retractableVia"), "must name retractableVia");
  assert.match(section, /`blocked`/, "must name the blocked outcome");
  assert.match(section, /rather than asking/i, "must say signal blocked rather than asking");
});

test("messaging section sits after the worktree section and before the S8 section", () => {
  const text = buildNightPreamble(baseInput());
  const idxWorktree = text.indexOf(WORKTREE_HEADING);
  const idxMessaging = text.indexOf(MESSAGING_HEADING);
  const idxS8 = text.indexOf("## Autonomous decisions, recorded and retractable (S8, S23)");
  assert.ok(idxWorktree > -1 && idxMessaging > -1 && idxS8 > -1, "all three headings present");
  assert.ok(idxWorktree < idxMessaging, "messaging section must come after the worktree section");
  assert.ok(idxMessaging < idxS8, "messaging section must come before the S8 section");
});

test("messaging section still appears with no optional paths and leaks no undefined", () => {
  const text = buildNightPreamble({
    itemId: "item-2",
    branchName: "night/item-2",
    objective: "Do the thing",
  });
  const section = messagingSection(text);
  assert.ok(section.length > 0, "section present without optional paths");
  assert.ok(!text.includes("undefined"), "no undefined may leak into the preamble");
});
