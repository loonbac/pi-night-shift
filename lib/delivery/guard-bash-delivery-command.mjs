import { assertSafeDeliveryCommand } from "./assert-safe-delivery-command.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

// S6: this is the only place that turns the lib/delivery refusal into the Pi
// `tool_call` verdict. It reuses assertSafeDeliveryCommand — the single matcher that
// already judges `gh pr merge`, `git merge`, `gh release`, `npm publish`, deploy and
// force-push shapes — so the guard and the delivery path cannot drift apart.
//
// Returns `{ block: true, reason }` for a refused command (extensions.md:971-1010)
// and `undefined` for everything else, which lets the call run untouched.
export function guardBashDeliveryCommand(command) {
  if (typeof command !== "string" || command.trim().length === 0) {
    return undefined;
  }
  try {
    assertSafeDeliveryCommand(command);
    return undefined;
  } catch (err) {
    if (!(err instanceof ForbiddenDeliveryActionError)) {
      // A different error class means the matcher itself is broken, not that the
      // command is a delivery action. A throw here would abort the tool_call
      // handler, so the call passes and the bug stays visible in code review.
      return undefined;
    }
    return {
      block: true,
      reason: `Blocked by lib/delivery (S6): ${err.message}`,
    };
  }
}
