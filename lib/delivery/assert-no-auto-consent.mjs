import { inspectHumanGate } from "./inspect-human-gate.mjs";
import { HumanConsentRequiredError } from "./human-consent-required-error.mjs";

// S15: if any human gate is present this throws and NEVER returns an
// affirmative/negative answer token. Without a gate it returns null
// (pure passthrough: nothing was answered).
export function assertNoAutoConsent(actionOrEvent) {
  const gate = inspectHumanGate(actionOrEvent);
  if (gate !== null) {
    throw new HumanConsentRequiredError({ gateKind: gate.gateKind, detail: gate.detail });
  }
  return null;
}
