import { PERMITTED_DELIVERY_ACTIONS } from "./delivery-actions.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

export function assertPermittedDeliveryAction(action) {
  if (typeof action === "string" && PERMITTED_DELIVERY_ACTIONS.includes(action)) {
    return action;
  }
  throw new ForbiddenDeliveryActionError({
    action,
    reason: `Delivery is limited to ${PERMITTED_DELIVERY_ACTIONS.join(", ")}. Merge, deploy, release, closing issues and force-push remain human decisions and are enforced in code, outside the prompt (S12).`,
  });
}
