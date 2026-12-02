import test from "node:test";
import assert from "node:assert/strict";
import { formatDecisionLogEntry } from "./format-decision-log-entry.mjs";
import { InvalidDecisionEntryError } from "./invalid-decision-entry-error.mjs";

function baseEntry(overrides = {}) {
  return {
    id: "D1",
    question: "Which test runner?",
    decision: "node --test",
    rationale: "Repo standard, zero extra dependencies.",
    alternativesConsidered: ["vitest", "jest"],
    retractableVia: "commit 9b1a830 on branch night/item-1 in worktree /wt/item-1",
    recordedAt: "2025-06-01T12:00:00.000Z",
    ...overrides,
  };
}

test("formats an entry as a markdown block with every field", () => {
  const block = formatDecisionLogEntry(baseEntry());
  assert.equal(
    block,
    [
      "### Decision D1",
      "- question: Which test runner?",
      "- decision: node --test",
      "- rationale: Repo standard, zero extra dependencies.",
      "- alternativesConsidered:",
      "  - vitest",
      "  - jest",
      "- retractableVia: commit 9b1a830 on branch night/item-1 in worktree /wt/item-1",
      "- recordedAt: 2025-06-01T12:00:00.000Z",
    ].join("\n")
  );
});

test("supports log-style ids like L8", () => {
  const block = formatDecisionLogEntry(baseEntry({ id: "L8" }));
  assert.ok(block.startsWith("### Decision L8"));
});

test("defaults recordedAt to an ISO timestamp when omitted", () => {
  const { recordedAt, ...rest } = baseEntry();
  const block = formatDecisionLogEntry(rest);
  const m = /^- recordedAt: (.+)$/m.exec(block);
  assert.ok(m, "recordedAt line must be present");
  assert.ok(!Number.isNaN(Date.parse(m[1])), "recordedAt must parse as a date");
  assert.match(m[1], /^\d{4}-\d{2}-\d{2}T/);
});

test("rejects missing or empty required fields", () => {
  for (const field of ["id", "question", "decision", "rationale", "retractableVia"]) {
    assert.throws(() => formatDecisionLogEntry(baseEntry({ [field]: undefined })), InvalidDecisionEntryError, field);
    assert.throws(() => formatDecisionLogEntry(baseEntry({ [field]: "" })), InvalidDecisionEntryError, field);
    assert.throws(() => formatDecisionLogEntry(baseEntry({ [field]: "  " })), InvalidDecisionEntryError, field);
    assert.throws(() => formatDecisionLogEntry(baseEntry({ [field]: 5 })), InvalidDecisionEntryError, field);
  }
});

test("rejects empty or malformed alternativesConsidered", () => {
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: [] })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: "vitest" })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: ["ok", ""] })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: ["ok", 3] })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: undefined })), InvalidDecisionEntryError);
});

test("rejects multi-line values that would break the format", () => {
  assert.throws(() => formatDecisionLogEntry(baseEntry({ rationale: "line1\nline2" })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ alternativesConsidered: ["a\nb"] })), InvalidDecisionEntryError);
});

test("rejects a non-ISO recordedAt and a bad id", () => {
  assert.throws(() => formatDecisionLogEntry(baseEntry({ recordedAt: "yesterday" })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ recordedAt: 123 })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(baseEntry({ id: "../escape" })), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry(null), InvalidDecisionEntryError);
  assert.throws(() => formatDecisionLogEntry("D1"), InvalidDecisionEntryError);
});

test("error carries entryId and field", () => {
  try {
    formatDecisionLogEntry(baseEntry({ decision: "" }));
    assert.fail("should have thrown");
  } catch (err) {
    assert.ok(err instanceof InvalidDecisionEntryError);
    assert.equal(err.name, "InvalidDecisionEntryError");
    assert.equal(err.entryId, "D1");
    assert.equal(err.field, "decision");
  }
});
