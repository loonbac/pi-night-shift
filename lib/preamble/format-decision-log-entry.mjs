import { validateDecisionEntry } from "./internal/validate-decision-entry.mjs";

// Formats one autonomous decision as a markdown block for the `## Log` section
// of an ODD feature document (S8, S22: no parallel ledger format). Throws
// InvalidDecisionEntryError on invalid input.
export function formatDecisionLogEntry(entry) {
  const normalized = validateDecisionEntry(entry);
  const lines = [
    `### Decision ${normalized.id}`,
    `- question: ${normalized.question}`,
    `- decision: ${normalized.decision}`,
    `- rationale: ${normalized.rationale}`,
    "- alternativesConsidered:",
    ...normalized.alternativesConsidered.map((alternative) => `  - ${alternative}`),
    `- retractableVia: ${normalized.retractableVia}`,
    `- recordedAt: ${normalized.recordedAt}`,
  ];
  return lines.join("\n");
}
