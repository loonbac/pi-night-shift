import { REPORT_ITEM_STATES } from "./report-item-states.mjs";
import { InvalidReportInputError } from "./invalid-report-input-error.mjs";

// S13/S25 morning report renderer. Pure and deterministic: same input, same
// Markdown, zero side effects.
export function renderMorningReport(run) {
  const items = validateRun(run);

  const effective = items.map((item) => ({ item, state: effectiveState(item) }));
  const counts = countByState(effective.map((e) => e.state));
  const needsHumanCount = effective.filter((e) => needsHumanLines(e.item, e.state).length > 0).length;
  const unverifiedCount = counts.unverified;

  const lines = [];
  lines.push(`# Morning report — ${run.runId}`);
  lines.push("");
  lines.push(`- Run: ${run.runId}`);
  lines.push(`- Started: ${run.startedAt}`);
  lines.push(`- Finished: ${run.finishedAt}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Items: ${items.length}`);
  for (const state of REPORT_ITEM_STATES) {
    lines.push(`- ${state}: ${counts[state]}`);
  }
  lines.push(`- Needs human attention: ${needsHumanCount} item(s)`);
  lines.push(`- Unverified: ${unverifiedCount} item(s)`);

  for (const { item, state } of effective) {
    lines.push("");
    lines.push(`### ${item.id} — ${state}`);
    lines.push(`- Objective: ${item.objective ?? "none"}`);
    lines.push(`- Repository: ${item.repositoryPath ?? "none"}`);
    lines.push(`- Branch: ${item.branch ?? "none"}`);
    lines.push(`- PR: ${item.prUrl ?? "none"}`);
    lines.push(item.riskLine ? `- ${item.riskLine}` : "- Risk: MISSING — unverified");
    if (item.verification != null && typeof item.verification === "object") {
      const v = item.verification;
      lines.push(
        `- Verification: status=${v.status ?? "unknown"} commit=${v.commitSha ?? "none"} method=${v.method ?? "none"}`
      );
    }
    lines.push(...renderDecisions(item));
    lines.push(...renderNeedsHuman(item, state));
  }

  lines.push("");
  return lines.join("\n");
}

function validateRun(run) {
  if (run === null || typeof run !== "object" || Array.isArray(run)) {
    throw new InvalidReportInputError("run must be an object with runId, startedAt, finishedAt and items");
  }
  for (const field of ["runId", "startedAt", "finishedAt"]) {
    if (typeof run[field] !== "string" || run[field].length === 0) {
      throw new InvalidReportInputError(`run.${field} must be a non-empty string`);
    }
  }
  if (!Array.isArray(run.items)) {
    throw new InvalidReportInputError("run.items must be an array");
  }
  for (const item of run.items) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new InvalidReportInputError("each item must be an object");
    }
    if (typeof item.id !== "string" || item.id.length === 0) {
      throw new InvalidReportInputError("each item must have a non-empty string id", { itemId: item.id });
    }
    if (typeof item.state !== "string" || !REPORT_ITEM_STATES.includes(item.state)) {
      throw new InvalidReportInputError(`item ${item.id} must have a state in REPORT_ITEM_STATES`, {
        itemId: item.id,
      });
    }
  }
  return run.items;
}

// S25: `done` is reported as `unverified` when the `Risk:` line is missing or
// the verification verdict is explicitly unverified.
function effectiveState(item) {
  if (item.state === "unverified") return "unverified";
  const riskMissing = typeof item.riskLine !== "string" || item.riskLine.length === 0;
  if (item.state === "done" && (riskMissing || item.verification?.status === "unverified")) {
    return "unverified";
  }
  return item.state;
}

function countByState(states) {
  const counts = {};
  for (const state of REPORT_ITEM_STATES) counts[state] = 0;
  for (const state of states) counts[state] += 1;
  return counts;
}

function renderDecisions(item) {
  if (!Array.isArray(item.decisions) || item.decisions.length === 0) return [];
  const lines = ["", "#### Decisions"];
  for (const d of item.decisions) {
    const alternatives = Array.isArray(d.alternativesConsidered)
      ? d.alternativesConsidered.join(", ")
      : String(d.alternativesConsidered ?? "none");
    lines.push(`- **${d.id}** — ${d.question} → **${d.decision}**`);
    lines.push(`  - Rationale: ${d.rationale}`);
    lines.push(`  - Alternatives considered: ${alternatives}`);
    lines.push(`  - Retract via git: \`${d.retractableVia}\``);
  }
  return lines;
}

function needsHumanLines(item, state) {
  const lines = [];
  if (Array.isArray(item.humanActionsNeeded)) lines.push(...item.humanActionsNeeded);
  if (typeof item.prUrl === "string" && item.prUrl.length > 0) {
    lines.push(`Merge PR ${item.prUrl} (merge is a human decision)`);
  }
  if (typeof item.blockedReason === "string" && item.blockedReason.length > 0) {
    lines.push(`Blocked cause: ${item.blockedReason}`);
  }
  if (typeof item.failureReason === "string" && item.failureReason.length > 0) {
    lines.push(`Failure cause: ${item.failureReason}`);
  }
  if (state === "unverified") {
    const gaps = [];
    if (typeof item.riskLine !== "string" || item.riskLine.length === 0) gaps.push("missing Risk: line");
    if (item.verification?.status === "unverified") {
      gaps.push(item.verification.unverifiedReason || "verifier verdict missing or without commit SHA");
    }
    lines.push(`unverified gap: ${gaps.join("; ")}`);
  }
  return lines;
}

function renderNeedsHuman(item, state) {
  const lines = ["", "#### Needs human"];
  const needs = needsHumanLines(item, state);
  if (needs.length === 0) {
    lines.push("- none");
  } else {
    for (const need of needs) lines.push(`- ${need}`);
  }
  return lines;
}
