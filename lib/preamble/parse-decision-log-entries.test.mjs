import test from "node:test";
import assert from "node:assert/strict";
import { formatDecisionLogEntry } from "./format-decision-log-entry.mjs";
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

test("round-trip: parse(format(entry)) recovers the exact structured fields", () => {
  const entry = baseEntry();
  const parsed = parseDecisionLogEntries(formatDecisionLogEntry(entry));
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], entry);
});

test("round-trip with multiple entries preserves order and all fields", () => {
  const entries = [
    baseEntry(),
    baseEntry({ id: "L8", question: "Where to log?", decision: "## Log of the feature doc", alternativesConsidered: ["separate file", "queue record"] }),
  ];
  const parsed = parseDecisionLogEntries(entries.map(formatDecisionLogEntry).join("\n\n"));
  assert.deepEqual(parsed, entries);
});

test("parses only the ## Log section of a feature document and ignores other prose", () => {
  const doc = [
    "# Feature",
    "",
    "## Specs",
    "",
    "S1. something",
    "",
    "## Log",
    "",
    'L1. "a user quote that is not a decision"',
    "",
    formatDecisionLogEntry(baseEntry()),
    "",
    "## Tasks",
    "",
    "| ID | Specs |",
    "| T3 | S7 S8 |",
    "",
  ].join("\n");
  const parsed = parseDecisionLogEntries(doc);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], baseEntry());
});

test("parses a document whose decisions live in ## Log even with a trailing section", () => {
  const doc = `## Log\n\n${formatDecisionLogEntry(baseEntry({ id: "D2" }))}\n\n## Report\n\nnothing here\n`;
  const parsed = parseDecisionLogEntries(doc);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "D2");
});

test("returns an empty array when there are no decision entries", () => {
  assert.deepEqual(parseDecisionLogEntries("# Doc\n\n## Log\n\nL1. just prose\n"), []);
  assert.deepEqual(parseDecisionLogEntries(""), []);
});

test("rejects malformed entry blocks with InvalidDecisionEntryError", () => {
  assert.throws(
    () => parseDecisionLogEntries("### Decision D1\n- question: q\nthis is not a bullet\n"),
    InvalidDecisionEntryError
  );
  assert.throws(
    () => parseDecisionLogEntries("### Decision D1\n- question: q\n- decision: d\n- rationale: r\n- retractableVia: v\n- recordedAt: 2025-06-01T12:00:00.000Z\n"),
    InvalidDecisionEntryError,
    "missing alternativesConsidered must throw"
  );
  assert.throws(
    () => parseDecisionLogEntries("### Decision D1\n- question: q\n- decision: d\n- rationale: r\n- alternativesConsidered:\n  - only-one-but-empty\n- retractableVia: v\n- recordedAt: nope\n"),
    InvalidDecisionEntryError,
    "bad recordedAt must throw"
  );
});

test("rejects non-string input", () => {
  assert.throws(() => parseDecisionLogEntries(null), InvalidDecisionEntryError);
  assert.throws(() => parseDecisionLogEntries(42), InvalidDecisionEntryError);
});
