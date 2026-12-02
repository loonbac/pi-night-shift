import { parseRiskLine } from "./parse-risk-line.mjs";
import { validateVerifierVerdict } from "./validate-verifier-verdict.mjs";

// T9 (S17 + S25): the task-close gate. A task is verified only when its `Risk:`
// line is valid and, for a high-risk item, an independent read-only
// `gentle-ai-verify` verdict carries a PASS status matching the exact commit SHA.
// A provided verdict that is ISSUES, BLOCKED or invalid never passes, even for
// `Risk: none`.
export function evaluateTaskClose({ commitMessage, commitSha, writerAgentId, verifierVerdict }) {
  const risk = parseRiskLine(commitMessage ?? "");
  if (!risk.valid) {
    return { verified: false, finalState: "unverified", risk, verdictStatus: null, gaps: [risk.reason] };
  }

  if (risk.isHighRisk) {
    if (verifierVerdict == null) {
      return {
        verified: false,
        finalState: "unverified",
        risk,
        verdictStatus: null,
        gaps: ["high-risk item requires an independent gentle-ai-verify PASS verdict"],
      };
    }
    const validated = validateVerifierVerdict(verifierVerdict, {
      expectedCommitSha: commitSha,
      writerAgentId,
    });
    if (!validated.valid) {
      return {
        verified: false,
        finalState: "unverified",
        risk,
        verdictStatus: verifierVerdict?.status ?? null,
        gaps: validated.gaps,
      };
    }
    if (validated.status !== "PASS") {
      return {
        verified: false,
        finalState: "unverified",
        risk,
        verdictStatus: validated.status,
        gaps: [`verifier verdict is not PASS (got ${validated.status})`],
      };
    }
    return { verified: true, finalState: "done", risk, verdict: validated };
  }

  if (verifierVerdict != null) {
    const validated = validateVerifierVerdict(verifierVerdict, {
      expectedCommitSha: commitSha,
      writerAgentId,
    });
    if (!validated.valid) {
      return {
        verified: false,
        finalState: "unverified",
        risk,
        verdictStatus: verifierVerdict?.status ?? null,
        gaps: validated.gaps,
      };
    }
    if (validated.status !== "PASS") {
      return {
        verified: false,
        finalState: "unverified",
        risk,
        verdictStatus: validated.status,
        gaps: [`verifier verdict is not PASS (got ${validated.status})`],
      };
    }
    return { verified: true, finalState: "done", risk, verdict: validated };
  }

  return { verified: true, finalState: "done", risk, verdict: null };
}
