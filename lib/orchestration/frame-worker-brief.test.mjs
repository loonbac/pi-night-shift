import test from "node:test";
import assert from "node:assert/strict";
import { frameWorkerBrief } from "./frame-worker-brief.mjs";
import { InvalidWorkerBriefError } from "./invalid-worker-brief-error.mjs";

function baseBrief(overrides = {}) {
  return {
    taskId: "T10",
    featureDocPath: "odd/tasks/night-shift.md",
    specs: ["S18", "S20"],
    sliceTitle: "orchestration-1",
    allowedEditSurfaces: ["lib/orchestration/**"],
    worktreePath: "/tmp/night-shift-worktrees/wt-1",
    verificationCommand: "node --test lib/orchestration/*.test.mjs",
    ...overrides,
  };
}

test("frames a valid, self-contained brief with a rendered prompt", () => {
  const brief = frameWorkerBrief(baseBrief());
  assert.equal(brief.agent, "gentle-ai-worker");
  assert.equal(typeof brief.prompt, "string");
  assert.match(brief.prompt, /T10/);
  assert.match(brief.prompt, /S18/);
  assert.match(brief.prompt, /node --test lib\/orchestration/);
  assert.deepEqual(brief.specs, ["S18", "S20"]);
  assert.deepEqual(brief.allowedEditSurfaces, ["lib/orchestration/**"]);
});

test("defaults reportFields when omitted", () => {
  const brief = frameWorkerBrief(baseBrief());
  assert.deepEqual(brief.reportFields, ["coveredSpecs", "verificationOutput", "commitSha", "riskLine"]);
});

test("honors explicit reportFields", () => {
  const brief = frameWorkerBrief(baseBrief({ reportFields: ["coveredSpecs"] }));
  assert.deepEqual(brief.reportFields, ["coveredSpecs"]);
});

test("rejects missing or empty required fields", () => {
  for (const field of ["taskId", "featureDocPath", "sliceTitle", "worktreePath", "verificationCommand"]) {
    assert.throws(() => frameWorkerBrief(baseBrief({ [field]: undefined })), InvalidWorkerBriefError);
    assert.throws(() => frameWorkerBrief(baseBrief({ [field]: "" })), InvalidWorkerBriefError);
  }
});

test("rejects featureDocPath outside odd/tasks/", () => {
  for (const bad of ["lib/foo.md", "/odd/tasks/night-shift.md", "odd/tasks"]) {
    assert.throws(() => frameWorkerBrief(baseBrief({ featureDocPath: bad })), InvalidWorkerBriefError);
  }
});

test("accepts featureDocPath under odd/tasks/", () => {
  assert.doesNotThrow(() => frameWorkerBrief(baseBrief()));
  assert.doesNotThrow(() => frameWorkerBrief(baseBrief({ featureDocPath: "odd/tasks/night-shift.md" })));
});

test("rejects non-empty specs array and non-S# entries", () => {
  assert.throws(() => frameWorkerBrief(baseBrief({ specs: [] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ specs: "S18" })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ specs: ["S18", "foo"] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ specs: ["S"] })), InvalidWorkerBriefError);
});

test("rejects unbounded allowedEditSurfaces", () => {
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: [] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: ["."] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: ["./"] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: ["/"] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: [".."] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: ["../x"] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ allowedEditSurfaces: ["/abs/path"] })), InvalidWorkerBriefError);
});

test("rejects non-array or empty reportFields", () => {
  assert.throws(() => frameWorkerBrief(baseBrief({ reportFields: [] })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ reportFields: "x" })), InvalidWorkerBriefError);
  assert.throws(() => frameWorkerBrief(baseBrief({ reportFields: [""] })), InvalidWorkerBriefError);
});
