function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function hasDiffEvidence(result) {
  const d = result.diffEvidence;
  return d !== undefined && d !== null && d !== false && d !== "";
}

function evaluateResult(result) {
  if (typeof result !== "object" || result === null) {
    return { dropped: true, reasons: ["result is not an object"] };
  }
  const reasons = [];
  if (!isNonEmptyString(result.taskId)) reasons.push("missing taskId");
  if (result.status !== "completed") reasons.push(`status is ${JSON.stringify(result.status)}, expected "completed"`);
  if (!isNonEmptyString(result.verificationCommand)) reasons.push("missing verificationCommand");
  if (!isNonEmptyString(result.observedOutput)) reasons.push("missing verification output");
  if (result.exitCode !== 0) reasons.push(`exitCode is ${JSON.stringify(result.exitCode)}, expected 0`);
  const hasCommitSha = isNonEmptyString(result.commitSha);
  if (!hasCommitSha && !hasDiffEvidence(result)) reasons.push("missing commit/diff proof");
  return { dropped: reasons.length > 0, reasons };
}

/**
 * Aggregates worker results (S20). A result is accepted as proven only when
 * it carries `{ taskId, status: "completed", verificationCommand,
 * observedOutput, exitCode: 0, commitSha }` (or `diffEvidence` instead of a
 * commit SHA). Anything unproven — missing verification output, non-zero exit
 * code, missing commit/diff proof, non-"completed" status or any other missing
 * required field — is moved to `dropped` with concrete `reasons`, never into
 * `accepted`. Returns `{ accepted, dropped, allProven }`.
 */
export function aggregateWorkerResults(results) {
  if (!Array.isArray(results)) {
    throw new TypeError("aggregateWorkerResults requires an array of worker results");
  }
  const accepted = [];
  const dropped = [];
  for (const result of results) {
    const { dropped: isDropped, reasons } = evaluateResult(result);
    if (isDropped) {
      dropped.push({ result, reasons });
    } else {
      accepted.push(result);
    }
  }
  return Object.freeze({
    accepted: Object.freeze(accepted),
    dropped: Object.freeze(dropped),
    allProven: dropped.length === 0 && accepted.length > 0,
  });
}
