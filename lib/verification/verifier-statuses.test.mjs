import test from "node:test";
import assert from "node:assert/strict";
import { VERIFIER_STATUSES } from "./verifier-statuses.mjs";

test("VERIFIER_STATUSES is frozen and holds exactly PASS, ISSUES, BLOCKED", () => {
  assert.ok(Object.isFrozen(VERIFIER_STATUSES));
  assert.deepEqual(VERIFIER_STATUSES, ["PASS", "ISSUES", "BLOCKED"]);
});
