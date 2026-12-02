import fs from "node:fs/promises";
import { detectVerificationPath } from "./detect-verification-path.mjs";
import { defaultRunCommand } from "./internal/default-run-command.mjs";

const INELIGIBLE_EMPTY = { verificationPath: null, exitCode: null, observedOutput: "" };

/**
 * Checks whether a repository is eligible for the night queue (S16): it must
 * have a working, executable verification path that runs successfully right
 * now. Autonomy is conditional on verifiability.
 *
 *  1. Validates `repositoryPath` exists and is a directory.
 *  2. Resolves the verification path via `detectVerificationPath`.
 *  3. Actually runs it in `repositoryPath` (injectable `runCommand`, defaulting
 *     to `execFile` with a timeout) to prove it works now.
 *
 * `runCommand` resolves with `{ stdout, stderr, exitCode }`; a timeout or spawn
 * error sets `exitCode: null` plus `timedOut` / `spawnError`.
 */
export async function checkRepositoryEligibility({ repositoryPath, verificationCommand, runCommand = defaultRunCommand, timeoutMs = 30000 } = {}) {
  let stat;
  try {
    stat = await fs.stat(repositoryPath);
  } catch {
    return { eligible: false, reason: `repository path does not exist: ${repositoryPath}`, ...INELIGIBLE_EMPTY };
  }
  if (!stat.isDirectory()) {
    return { eligible: false, reason: `repository path is not a directory: ${repositoryPath}`, ...INELIGIBLE_EMPTY };
  }

  const detected = await detectVerificationPath(repositoryPath, { verificationCommand });
  if (!detected.found) {
    return { eligible: false, reason: detected.reason, ...INELIGIBLE_EMPTY };
  }

  const { stdout, stderr, exitCode, timedOut = false, spawnError = null } = await runCommand(detected.command, detected.args, {
    cwd: repositoryPath,
    timeout: timeoutMs,
  });
  const observedOutput = [stdout ?? "", stderr ?? ""].filter((part) => part.length > 0).join("\n");

  if (exitCode === 0) {
    return { eligible: true, verificationPath: detected, observedOutput, exitCode: 0 };
  }

  let reason;
  if (timedOut) {
    reason = `verification command timed out after ${timeoutMs}ms`;
  } else if (spawnError !== null) {
    reason = `could not run verification command: ${spawnError}`;
  } else {
    reason = `verification command exited with code ${exitCode}`;
  }
  return { eligible: false, reason, verificationPath: detected, observedOutput, exitCode };
}
