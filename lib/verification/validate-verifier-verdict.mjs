import { VERIFIER_STATUSES } from "./verifier-statuses.mjs";

// S17: validates a `gentle-ai-verify` verdict without inventing a new verifier.
// Enforces writer/verifier separation and mandatory proof fields (status, commit
// SHA matching the expected SHA, method, command output). A result without the
// SHA or the method is a gap, never a pass.
export function validateVerifierVerdict(verdict, { expectedCommitSha, writerAgentId } = {}) {
  const gaps = [];
  const v = verdict ?? {};

  if (v.verifierRole !== "gentle-ai-verify") {
    gaps.push('verifierRole must be "gentle-ai-verify"');
  }
  if (v.readOnly !== true) {
    gaps.push("verifier verdict must be read-only");
  }
  if (writerAgentId && v.verifierAgentId === writerAgentId) {
    gaps.push("writer cannot verify its own work");
  }

  if (!VERIFIER_STATUSES.includes(v.status)) {
    gaps.push("status must be one of PASS, ISSUES, BLOCKED");
  }

  const observed = typeof v.observedCommitSha === "string" ? v.observedCommitSha.trim() : "";
  if (observed.length === 0) {
    gaps.push("missing observedCommitSha");
  } else {
    if (!/^[0-9a-f]+$/i.test(observed)) {
      gaps.push("observedCommitSha must be a hex SHA");
    } else if (typeof expectedCommitSha === "string" && expectedCommitSha.trim().length > 0) {
      const expected = expectedCommitSha.trim().toLowerCase();
      const o = observed.toLowerCase();
      const fullMatch = o === expected;
      const prefixMatch = o.length >= 7 && expected.startsWith(o);
      if (!fullMatch && !prefixMatch) {
        gaps.push("observedCommitSha does not match the expected commit SHA");
      }
    } else {
      gaps.push("missing expectedCommitSha");
    }
  }

  if (typeof v.method !== "string" || v.method.trim().length === 0) {
    gaps.push("missing method");
  }
  if (typeof v.commandOutput !== "string" || v.commandOutput.trim().length === 0) {
    gaps.push("missing commandOutput");
  }

  if (gaps.length > 0) {
    return { valid: false, gaps };
  }
  return {
    valid: true,
    status: v.status,
    observedCommitSha: v.observedCommitSha,
    method: v.method,
    commandOutput: v.commandOutput,
  };
}
