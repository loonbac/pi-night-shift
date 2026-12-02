import { checkRepositoryEligibility } from "./check-repository-eligibility.mjs";
import { IneligibleRepositoryError } from "./ineligible-repository-error.mjs";

/**
 * Asserts the repository is eligible (S16), throwing `IneligibleRepositoryError`
 * carrying `{ repositoryPath, reason, exitCode }` when it is not, and returning
 * the eligibility evidence otherwise.
 */
export async function assertRepositoryEligible(options) {
  const evidence = await checkRepositoryEligibility(options);
  if (!evidence.eligible) {
    throw new IneligibleRepositoryError({
      repositoryPath: options?.repositoryPath,
      reason: evidence.reason,
      exitCode: evidence.exitCode,
    });
  }
  return evidence;
}
