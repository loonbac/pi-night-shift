import { InvalidDeliveryInputError } from "./invalid-delivery-input-error.mjs";

// S1: pure mapping from a human confirmation verdict to the guard's decision.
// No I/O, no throw for a valid verdict. Only a live "granted" allows the
// command; "denied" (human refusal) and "unavailable" (no interactive UI to
// ask) both refuse, so unattended runs stay blocked.
export function classifyDeliveryConfirmation({ verdict } = {}) {
  if (verdict === "granted") {
    return { allowed: true, reason: null };
  }
  if (verdict === "denied") {
    return { allowed: false, reason: "The human refused the delivery action" };
  }
  if (verdict === "unavailable") {
    return { allowed: false, reason: "No interactive UI was available to ask the human" };
  }
  throw new InvalidDeliveryInputError(`classifyDeliveryConfirmation requires verdict to be "granted", "denied" or "unavailable"`, { field: "verdict" });
}
