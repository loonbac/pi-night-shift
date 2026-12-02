import test from "node:test";
import assert from "node:assert/strict";
import { renderMorningReport } from "./render-morning-report.mjs";
import { InvalidReportInputError } from "./invalid-report-input-error.mjs";

function baseRun(overrides = {}) {
  return {
    runId: "run-2025-12-02",
    startedAt: "2025-12-02T23:00:00.000Z",
    finishedAt: "2025-12-03T07:00:00.000Z",
    items: [],
    ...overrides,
  };
}

function baseItem(overrides = {}) {
  return {
    id: "item-1",
    repositoryPath: "/home/loonbac/Proyectos/pi-loon/pi-night-shift",
    objective: "Implement T6",
    state: "done",
    branch: "feat/t6-report",
    prUrl: "https://github.com/loonbac/pi-night-shift/pull/12",
    riskLine: "Risk: none",
    verification: { status: "PASS", commitSha: "abc123", method: "node --test", unverifiedReason: null },
    decisions: [],
    humanActionsNeeded: [],
    ...overrides,
  };
}

test("empty run renders header and zeroed summary", () => {
  const md = renderMorningReport(baseRun());
  assert.match(md, /# Morning report/);
  assert.ok(md.includes("run-2025-12-02"));
  assert.ok(md.includes("2025-12-02T23:00:00.000Z"));
  assert.ok(md.includes("2025-12-03T07:00:00.000Z"));
  assert.ok(md.includes("Items: 0"));
  assert.ok(md.includes("- done: 0"));
  assert.ok(!md.includes("### item"));
});

test("multi-item run renders header, summary counts and per-item sections", () => {
  const md = renderMorningReport(
    baseRun({
      items: [
        baseItem({
          id: "item-done",
          state: "done",
          prUrl: "https://example.com/pr/1",
          decisions: [
            {
              id: "d1",
              question: "Which file owns the renderer?",
              decision: "render-morning-report.mjs",
              rationale: "One primary export per file per AGENTS.md.",
              alternativesConsidered: ["report.mjs", "index.mjs"],
              retractableVia: "git revert abc123",
            },
          ],
          humanActionsNeeded: ["merge PR"],
        }),
        baseItem({
          id: "item-blocked",
          state: "blocked",
          branch: null,
          prUrl: null,
          riskLine: "Risk: item 4 (concurrency)",
          blockedReason: "consent prompt awaiting human",
          humanActionsNeeded: ["resolve consent prompt"],
        }),
        baseItem({
          id: "item-failed",
          state: "failed",
          branch: "feat/fail",
          prUrl: null,
          riskLine: "Risk: none",
          failureReason: "watchdog inactivity timeout",
          humanActionsNeeded: ["inspect blocked cause"],
        }),
      ],
    })
  );

  // Summary counts by final state
  assert.ok(md.includes("- done: 1"), "summary counts done");
  assert.ok(md.includes("- blocked: 1"), "summary counts blocked");
  assert.ok(md.includes("- failed: 1"), "summary counts failed");
  assert.ok(md.includes("Items: 3"));

  // Highlight counts: needs-human and unverified
  assert.ok(md.includes("Needs human attention: 3 item(s)"));
  assert.ok(md.includes("Unverified: 0 item(s)"));

  // Per-item sections
  assert.ok(md.includes("### item-done — done"));
  assert.ok(md.includes("### item-blocked — blocked"));
  assert.ok(md.includes("### item-failed — failed"));

  // Repository, branch, PR (explicit none when absent)
  assert.ok(md.includes("- Repository: /home/loonbac/Proyectos/pi-loon/pi-night-shift"));
  assert.ok(md.includes("- Branch: feat/t6-report"));
  assert.ok(md.includes("- PR: https://example.com/pr/1"));
  assert.ok(md.includes("- Branch: none"));
  assert.ok(md.includes("- PR: none"));

  // Risk lines
  assert.ok(md.includes("Risk: none"));
  assert.ok(md.includes("Risk: item 4 (concurrency)"));

  // Decisions with rationale, alternatives and git retraction
  assert.ok(md.includes("d1"));
  assert.ok(md.includes("Which file owns the renderer?"));
  assert.ok(md.includes("render-morning-report.mjs"));
  assert.ok(md.includes("One primary export per file per AGENTS.md."));
  assert.ok(md.includes("report.mjs"));
  assert.ok(md.includes("git revert abc123"));

  // Needs human bullets: humanActionsNeeded + merge reminder + causes
  assert.ok(md.includes("merge PR"));
  assert.ok(md.includes("Merge PR https://example.com/pr/1"));
  assert.ok(md.includes("resolve consent prompt"));
  assert.ok(md.includes("consent prompt awaiting human"));
  assert.ok(md.includes("inspect blocked cause"));
  assert.ok(md.includes("watchdog inactivity timeout"));
});

test("S25: done without riskLine renders as unverified, not done", () => {
  const md = renderMorningReport(
    baseRun({ items: [baseItem({ id: "item-norisk", state: "done", riskLine: null })] })
  );
  assert.ok(md.includes("### item-norisk — unverified"));
  assert.ok(!md.includes("### item-norisk — done"));
  assert.ok(md.includes("- unverified: 1"));
  assert.ok(!md.includes("- done: 1"));
  assert.ok(md.includes("Risk: MISSING — unverified"));
  assert.ok(md.includes("Unverified: 1 item(s)"));
});

test("S25: done with verification.status unverified renders as unverified", () => {
  const md = renderMorningReport(
    baseRun({
      items: [
        baseItem({
          id: "item-noverify",
          state: "done",
          verification: { status: "unverified", commitSha: null, method: null, unverifiedReason: "no verifier verdict with SHA" },
        }),
      ],
    })
  );
  assert.ok(md.includes("### item-noverify — unverified"));
  assert.ok(md.includes("Unverified: 1 item(s)"));
  assert.ok(md.includes("no verifier verdict with SHA"));
});

test("item with state unverified renders as unverified", () => {
  const md = renderMorningReport(baseRun({ items: [baseItem({ id: "item-u", state: "unverified", riskLine: null })] }));
  assert.ok(md.includes("### item-u — unverified"));
  assert.ok(md.includes("- unverified: 1"));
});

test("unverified gap appears in the needs-human list", () => {
  const md = renderMorningReport(baseRun({ items: [baseItem({ id: "item-gap", state: "done", riskLine: null })] }));
  const needsHuman = md.slice(md.indexOf("Needs human"));
  assert.ok(needsHuman.includes("unverified"));
});

test("rejects non-array items with InvalidReportInputError", () => {
  for (const bad of [undefined, null, "x", 42, {}]) {
    assert.throws(() => renderMorningReport(baseRun({ items: bad })), InvalidReportInputError);
  }
});

test("rejects items missing id or state with InvalidReportInputError", () => {
  assert.throws(
    () => renderMorningReport(baseRun({ items: [{ ...baseItem(), id: undefined }] })),
    InvalidReportInputError
  );
  assert.throws(
    () => renderMorningReport(baseRun({ items: [{ ...baseItem(), state: undefined }] })),
    InvalidReportInputError
  );
  assert.throws(() => renderMorningReport(baseRun({ items: [null] })), InvalidReportInputError);
  assert.throws(
    () => renderMorningReport(baseRun({ items: [{ ...baseItem(), state: "weird" }] })),
    InvalidReportInputError
  );
});

test("rejects non-object run input", () => {
  for (const bad of [null, undefined, 42, "x", []]) {
    assert.throws(() => renderMorningReport(bad), InvalidReportInputError);
  }
});

test("pure and deterministic: same input renders identical output twice", () => {
  const run = baseRun({ items: [baseItem(), baseItem({ id: "item-2", state: "blocked", branch: null, prUrl: null, riskLine: null })] });
  const a = renderMorningReport(run);
  const b = renderMorningReport(run);
  assert.equal(a, b);
});
