// The only verdict statuses an independent `gentle-ai-verify` verifier may
// report (S17). A verdict with any status outside this frozen set is invalid.
export const VERIFIER_STATUSES = Object.freeze(["PASS", "ISSUES", "BLOCKED"]);
