import { ParallelProcessViolationError } from "./parallel-process-violation-error.mjs";

const ODD_FEATURE_DOC_PATTERN = /^odd\/tasks\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const ODD_DELEGATION_TOOL = "subagent_run";
const ODD_WRITER_ROLE = "gentle-ai-worker";
const ODD_VERIFIER_ROLE = "gentle-ai-verify";

export function assertOddNativeTopology({ featureDocPath, writerRole, verifierRole, delegationTool, extraLedgers, customVerifiers } = {}) {
  const violations = [];
  if (typeof featureDocPath !== "string" || !ODD_FEATURE_DOC_PATTERN.test(featureDocPath)) {
    violations.push(
      `featureDocPath ${JSON.stringify(featureDocPath)} is not a canonical ODD feature doc (odd/tasks/<name>.md); task state must live in the feature document ODD already reads, not in a parallel record format`
    );
  }
  if (delegationTool !== ODD_DELEGATION_TOOL) {
    violations.push(`delegationTool ${JSON.stringify(delegationTool)} is not "${ODD_DELEGATION_TOOL}"; delegation must go through subagent_run with the existing Gentle AI roles`);
  }
  if (writerRole !== ODD_WRITER_ROLE) {
    violations.push(`writerRole ${JSON.stringify(writerRole)} is not "${ODD_WRITER_ROLE}"; writing must be delegated to the gentle-ai-worker role, never inline`);
  }
  if (verifierRole !== ODD_VERIFIER_ROLE) {
    violations.push(`verifierRole ${JSON.stringify(verifierRole)} is not "${ODD_VERIFIER_ROLE}"; independent verification must use the gentle-ai-verify role, not a parallel verifier`);
  }
  if (!isEmptyList(extraLedgers)) {
    violations.push(`extraLedgers ${JSON.stringify(extraLedgers)} would introduce a parallel ledger or parallel task record format; the feature document is the only task record`);
  }
  if (!isEmptyList(customVerifiers)) {
    violations.push(`customVerifiers ${JSON.stringify(customVerifiers)} would introduce a parallel verifier; verification stays with gentle-ai-verify`);
  }
  if (violations.length > 0) {
    throw new ParallelProcessViolationError({ violations });
  }
  return true;
}

function isEmptyList(value) {
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}
