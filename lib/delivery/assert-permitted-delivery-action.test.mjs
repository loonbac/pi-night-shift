import test from "node:test";
import assert from "node:assert/strict";
import { assertPermittedDeliveryAction } from "./assert-permitted-delivery-action.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";
import { PERMITTED_DELIVERY_ACTIONS, FORBIDDEN_DELIVERY_ACTIONS } from "./delivery-actions.mjs";

test("every permitted action passes and is returned", () => {
  for (const action of PERMITTED_DELIVERY_ACTIONS) {
    assert.equal(assertPermittedDeliveryAction(action), action);
  }
});

test("every forbidden action throws ForbiddenDeliveryActionError carrying { action, reason }", () => {
  for (const action of FORBIDDEN_DELIVERY_ACTIONS) {
    assert.throws(
      () => assertPermittedDeliveryAction(action),
      (err) => {
        assert.ok(err instanceof ForbiddenDeliveryActionError);
        assert.equal(err.name, "ForbiddenDeliveryActionError");
        assert.equal(err.action, action);
        assert.equal(typeof err.reason, "string");
        assert.ok(err.reason.length > 0);
        return true;
      }
    );
  }
});

test("unknown and non-string actions are rejected too", () => {
  for (const action of ["MERGE", "Merge", "publish", "delete-branch", "", 42, null, undefined, {}]) {
    assert.throws(
      () => assertPermittedDeliveryAction(action),
      (err) => {
        assert.ok(err instanceof ForbiddenDeliveryActionError);
        assert.deepEqual(err.action, action);
        return true;
      }
    );
  }
});
