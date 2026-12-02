import { InvalidDecisionEntryError } from "../invalid-decision-entry-error.mjs";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const REQUIRED_STRING_FIELDS = ["id", "question", "decision", "rationale", "retractableVia"];

function isSingleLine(value) {
  return !/[\r\n]/.test(value);
}

// Single validation authority for a decision entry. Returns a normalized copy
// with every field present (recordedAt defaults to now); throws
// InvalidDecisionEntryError naming the offending field otherwise.
export function validateDecisionEntry(entry) {
  const fail = (field, message) => {
    throw new InvalidDecisionEntryError(message, {
      entryId: entry !== null && typeof entry === "object" && typeof entry.id === "string" ? entry.id : undefined,
      field,
    });
  };

  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    fail(undefined, "Decision entry must be a plain object");
  }
  for (const field of REQUIRED_STRING_FIELDS) {
    const value = entry[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      fail(field, `${field} must be a non-empty string`);
    }
    if (!isSingleLine(value)) {
      fail(field, `${field} must be a single line (no newlines)`);
    }
  }
  if (!ID_PATTERN.test(entry.id)) {
    fail("id", `id must match ${ID_PATTERN}, got ${JSON.stringify(entry.id)}`);
  }

  const alternatives = entry.alternativesConsidered;
  if (!Array.isArray(alternatives) || alternatives.length === 0) {
    fail("alternativesConsidered", "alternativesConsidered must be a non-empty array of strings");
  }
  for (const alternative of alternatives) {
    if (typeof alternative !== "string" || alternative.trim().length === 0) {
      fail("alternativesConsidered", "every rejected alternative must be a non-empty string");
    }
    if (!isSingleLine(alternative)) {
      fail("alternativesConsidered", "every rejected alternative must be a single line (no newlines)");
    }
  }

  let recordedAt = entry.recordedAt;
  if (recordedAt === undefined) {
    recordedAt = new Date().toISOString();
  } else if (
    typeof recordedAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(recordedAt) ||
    Number.isNaN(Date.parse(recordedAt))
  ) {
    fail("recordedAt", "recordedAt must be an ISO 8601 timestamp like 2025-06-01T12:00:00.000Z");
  }

  return {
    id: entry.id,
    question: entry.question,
    decision: entry.decision,
    rationale: entry.rationale,
    alternativesConsidered: [...alternatives],
    retractableVia: entry.retractableVia,
    recordedAt,
  };
}
