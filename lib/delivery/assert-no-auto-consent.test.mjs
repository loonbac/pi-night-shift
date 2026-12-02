import test from "node:test";
import assert from "node:assert/strict";
import { assertNoAutoConsent } from "./assert-no-auto-consent.mjs";
import { HumanConsentRequiredError } from "./human-consent-required-error.mjs";

test("provider consent gate throws HumanConsentRequiredError carrying { gateKind, detail } (S15)", () => {
  assert.throws(
    () => assertNoAutoConsent({ type: "consentBinding", prompt: "answer-consent to proceed" }),
    (err) => {
      assert.ok(err instanceof HumanConsentRequiredError);
      assert.equal(err.name, "HumanConsentRequiredError");
      assert.equal(err.gateKind, "provider-consent");
      assert.equal(typeof err.detail, "string");
      return true;
    }
  );
});

test("maintenance authorization gate throws with gateKind maintenance-authorization", () => {
  assert.throws(
    () => assertNoAutoConsent("maintenance authorization required before reclaim"),
    (err) => {
      assert.ok(err instanceof HumanConsentRequiredError);
      assert.equal(err.gateKind, "maintenance-authorization");
      assert.ok(err.detail.length > 0);
      return true;
    }
  );
});

test("opaque-token gate throws with gateKind opaque-token", () => {
  assert.throws(
    () => assertNoAutoConsent({ allowCustomResponse: false, token: "opaque token here" }),
    (err) => {
      assert.ok(err instanceof HumanConsentRequiredError);
      assert.equal(err.gateKind, "opaque-token");
      return true;
    }
  );
});

test("never returns an affirmative or negative answer token: benign input returns null, gated input throws", () => {
  const result = assertNoAutoConsent("just a normal event");
  assert.equal(result, null);
  assert.notEqual(result, true);
  assert.notEqual(result, false);
  assert.notEqual(result, "yes");
  assert.notEqual(result, "no");
  assert.throws(() => assertNoAutoConsent("reset required"), HumanConsentRequiredError);
});
