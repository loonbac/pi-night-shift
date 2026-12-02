import test from "node:test";
import assert from "node:assert/strict";
import * as delivery from "./public.mjs";
import { deliverWorkUnit } from "./deliver-work-unit.mjs";
import { assertSafeDeliveryCommand } from "./assert-safe-delivery-command.mjs";

test("public.mjs exposes the lib/delivery API for T5 (S11, S12, S15)", () => {
  assert.equal(delivery.deliverWorkUnit, deliverWorkUnit);
  assert.equal(delivery.assertSafeDeliveryCommand, assertSafeDeliveryCommand);
  const expected = [
    "PERMITTED_DELIVERY_ACTIONS",
    "FORBIDDEN_DELIVERY_ACTIONS",
    "DEFAULT_BRANCHES",
    "ForbiddenDeliveryActionError",
    "HumanConsentRequiredError",
    "InvalidDeliveryInputError",
    "assertPermittedDeliveryAction",
    "assertSafeDeliveryCommand",
    "inspectHumanGate",
    "assertNoAutoConsent",
    "deliverWorkUnit",
  ];
  for (const name of expected) {
    assert.ok(delivery[name] !== undefined, `public.mjs must export ${name}`);
  }
});
