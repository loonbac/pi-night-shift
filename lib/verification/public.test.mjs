import test from "node:test";
import assert from "node:assert/strict";
import * as publicApi from "./public.mjs";

test("public.mjs exposes the T9 verification API", () => {
  for (const name of [
    "parseRiskLine",
    "validateVerifierVerdict",
    "evaluateTaskClose",
    "assertTaskCloseVerified",
  ]) {
    assert.equal(typeof publicApi[name], "function", `${name} must be exported`);
  }
  assert.deepEqual(publicApi.VERIFIER_STATUSES, ["PASS", "ISSUES", "BLOCKED"]);
  assert.ok(Object.isFrozen(publicApi.VERIFIER_STATUSES));
  assert.equal(typeof publicApi.UnverifiedTaskCloseError, "function");
  assert.ok(new publicApi.UnverifiedTaskCloseError({ finalState: "unverified", gaps: ["g"] }) instanceof Error);
});
