import test from "node:test";
import assert from "node:assert/strict";
import { classifyDeliveryConfirmation } from "./classify-delivery-confirmation.mjs";
import { InvalidDeliveryInputError } from "./invalid-delivery-input-error.mjs";

// S1: the pure verdict mapping. No I/O, no throw for a valid verdict.

test("classifyDeliveryConfirmation maps granted to allowed with no reason", () => {
  assert.deepEqual(classifyDeliveryConfirmation({ verdict: "granted" }), { allowed: true, reason: null });
});

test("classifyDeliveryConfirmation maps denied to refused with a reason naming the human refusal", () => {
  const result = classifyDeliveryConfirmation({ verdict: "denied" });
  assert.equal(result.allowed, false);
  assert.equal(typeof result.reason, "string");
  assert.match(result.reason, /human/i);
  assert.match(result.reason, /refus/i);
});

test("classifyDeliveryConfirmation maps unavailable to refused with a reason naming the missing interactive UI", () => {
  const result = classifyDeliveryConfirmation({ verdict: "unavailable" });
  assert.equal(result.allowed, false);
  assert.equal(typeof result.reason, "string");
  assert.match(result.reason, /unavailable|no interactive/i);
  assert.match(result.reason, /UI/i);
});

test("classifyDeliveryConfirmation throws InvalidDeliveryInputError for any other verdict", () => {
  for (const verdict of ["yes", "", "GRANTED", null, undefined, 42, {}]) {
    assert.throws(
      () => classifyDeliveryConfirmation({ verdict }),
      (err) => {
        assert.ok(err instanceof InvalidDeliveryInputError);
        assert.equal(err.name, "InvalidDeliveryInputError");
        assert.equal(err.field, "verdict");
        return true;
      },
      `verdict ${JSON.stringify(verdict)} must throw InvalidDeliveryInputError`
    );
  }
});

test("classifyDeliveryConfirmation throws InvalidDeliveryInputError when verdict is missing entirely", () => {
  assert.throws(
    () => classifyDeliveryConfirmation({}),
    (err) => err instanceof InvalidDeliveryInputError && err.field === "verdict"
  );
  assert.throws(
    () => classifyDeliveryConfirmation(),
    (err) => err instanceof InvalidDeliveryInputError && err.field === "verdict"
  );
});
