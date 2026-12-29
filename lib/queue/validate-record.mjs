import { WORK_ITEM_STATES } from "./work-item-states.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const OPTIONAL_STRING_FIELDS = ["branch", "prUrl", "reason", "createdAt", "updatedAt"];
const OPTIONAL_FIELDS = [...OPTIONAL_STRING_FIELDS, "decisions", "verification"];

export function validateRecord(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    throw new InvalidRecordError("Record must be a plain object");
  }
  const fail = (message) => {
    throw new InvalidRecordError(message, {
      recordId: typeof record.id === "string" ? record.id : undefined,
    });
  };

  const { id, repositoryPath, objective, state, ownerSessionId, tokenBudget } = record;

  if (typeof id !== "string" || !ID_PATTERN.test(id) || id.includes("..")) {
    fail(`id must be a non-empty safe filename segment, got ${JSON.stringify(id)}`);
  }
  if (typeof repositoryPath !== "string" || repositoryPath.length === 0) {
    fail("repositoryPath must be a non-empty string");
  }
  if (typeof objective !== "string" || objective.length === 0) {
    fail("objective must be a non-empty string");
  }
  if (!WORK_ITEM_STATES.includes(state)) {
    fail(`state must be one of: ${WORK_ITEM_STATES.join(", ")}`);
  }
  if (ownerSessionId !== null && (typeof ownerSessionId !== "string" || ownerSessionId.length === 0)) {
    fail("ownerSessionId must be null or a non-empty string");
  }
  if (
    tokenBudget !== undefined &&
    (typeof tokenBudget !== "number" || !Number.isFinite(tokenBudget) || tokenBudget <= 0)
  ) {
    fail("tokenBudget must be a positive finite number when present");
  }
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (record[field] !== undefined && typeof record[field] !== "string") {
      fail(`${field} must be a string when present`);
    }
  }
  if (record.decisions !== undefined && !Array.isArray(record.decisions)) {
    fail("decisions must be an array when present");
  }
  if (
    record.verification !== undefined &&
    (typeof record.verification !== "object" || record.verification === null || Array.isArray(record.verification))
  ) {
    fail("verification must be an object when present");
  }

  const normalized = { id, repositoryPath, objective, state, ownerSessionId };
  if (tokenBudget !== undefined) normalized.tokenBudget = tokenBudget;
  for (const field of OPTIONAL_FIELDS) {
    if (record[field] !== undefined) normalized[field] = record[field];
  }
  return normalized;
}
