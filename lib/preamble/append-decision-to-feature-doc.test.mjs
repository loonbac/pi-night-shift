import test from "node:test";
import assert from "node:assert/strict";
import { appendDecisionToFeatureDoc } from "./append-decision-to-feature-doc.mjs";
import { parseDecisionLogEntries } from "./parse-decision-log-entries.mjs";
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

const SAMPLE_DOC = [
  "# Night Shift",
  "",
  "## Specs",
  "",
  "S7. preamble forbids questions",
  "S8. decisions recorded in Log",
  "",
  "## Tasks",
  "",
  "| ID | Specs |",
  "| T3 | S7 S8 |",
  "",
  "## Log",
  "",
  'L1. "user quote"',
  "",
].join("\n");

function sectionOf(doc, heading) {
  const lines = doc.split("\n");
  const start = lines.findIndex((l) => l === heading);
  assert.notEqual(start, -1, `section ${heading} must exist`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join("\n");
}

test("appends the entry under the existing ## Log without touching ## Specs or ## Tasks", () => {
  const before = SAMPLE_DOC;
  const after = appendDecisionToFeatureDoc(before, baseEntry());
  assert.equal(sectionOf(after, "## Specs"), sectionOf(before, "## Specs"), "## Specs must be unchanged");
  assert.equal(sectionOf(after, "## Tasks"), sectionOf(before, "## Tasks"), "## Tasks must be unchanged");
  assert.ok(after.includes('L1. "user quote"'), "existing Log prose must survive");
  const parsed = parseDecisionLogEntries(after);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], baseEntry());
});

test("creates a ## Log section when the document has none", () => {
  const doc = "# Doc\n\n## Specs\n\nS1. x\n";
  const after = appendDecisionToFeatureDoc(doc, baseEntry({ id: "D9" }));
  assert.ok(after.includes("## Specs\n\nS1. x\n"), "original content preserved");
  assert.match(after, /## Log\n/);
  const parsed = parseDecisionLogEntries(after);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "D9");
});

test("appends several decisions in order at the end of ## Log", () => {
  let doc = SAMPLE_DOC;
  doc = appendDecisionToFeatureDoc(doc, baseEntry({ id: "D1" }));
  doc = appendDecisionToFeatureDoc(doc, baseEntry({ id: "D2", question: "q2" }));
  const parsed = parseDecisionLogEntries(doc);
  assert.deepEqual(parsed.map((e) => e.id), ["D1", "D2"]);
  assert.equal(sectionOf(doc, "## Specs"), sectionOf(SAMPLE_DOC, "## Specs"));
  assert.equal(sectionOf(doc, "## Tasks"), sectionOf(SAMPLE_DOC, "## Tasks"));
});

test("appends correctly when ## Log is the last section without trailing newline", () => {
  const doc = "## Specs\n\nS1. x\n\n## Log\n\nL1. quote";
  const after = appendDecisionToFeatureDoc(doc, baseEntry());
  const parsed = parseDecisionLogEntries(after);
  assert.equal(parsed.length, 1);
  assert.ok(after.startsWith("## Specs\n\nS1. x\n\n## Log\n\nL1. quote"));
});

test("rejects an invalid entry and leaves the document untouched", () => {
  const doc = SAMPLE_DOC;
  assert.throws(() => appendDecisionToFeatureDoc(doc, baseEntry({ alternativesConsidered: [] })), InvalidDecisionEntryError);
  assert.throws(() => appendDecisionToFeatureDoc(doc, baseEntry({ question: "" })), InvalidDecisionEntryError);
  assert.throws(() => appendDecisionToFeatureDoc(doc, null), InvalidDecisionEntryError);
  assert.equal(doc, SAMPLE_DOC, "input string is never mutated (pure function)");
  assert.throws(() => appendDecisionToFeatureDoc(null, baseEntry()), InvalidDecisionEntryError);
});
