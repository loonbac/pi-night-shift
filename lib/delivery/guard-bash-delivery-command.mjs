import { assertSafeDeliveryCommand } from "./assert-safe-delivery-command.mjs";
import { classifyDeliveryConfirmation } from "./classify-delivery-confirmation.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

// S6: this is the only place that turns the lib/delivery refusal into the Pi
// `tool_call` verdict. It reuses assertSafeDeliveryCommand — the single matcher that
// already judges `gh pr merge`, `git merge`, `gh release`, `npm publish`, deploy and
// force-push shapes — so the guard and the delivery path cannot drift apart.
//
// Returns `{ block: true, reason }` for a refused command (extensions.md:971-1010)
// and `undefined` for everything else, which lets the call run untouched.
//
// S1/S2: optional confirmation port. `options.confirm` is
// `async () => "granted" | "denied" | "unavailable"`. It is only awaited when
// the command is a forbidden delivery action; without a port the guard blocks
// exactly as before (the returned reason string is unchanged, so current
// callers are untouched). Only a live "granted" lets the call through; a
// "denied"/"unavailable" verdict, or a confirm that throws, still blocks with
// both the original refusal and the confirmation outcome in the reason.
export function guardBashDeliveryCommand(command, { confirm } = {}) {
  if (typeof command !== "string" || command.trim().length === 0) {
    return undefined;
  }
  let refusal;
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
    refusal = err;
  }
  const baseReason = `Blocked by lib/delivery (S6): ${refusal.message}`;
  if (typeof confirm !== "function") {
    return { block: true, reason: baseReason };
  }
  return askAndClassify(confirm, baseReason);
}

async function askAndClassify(confirm, baseReason) {
  let verdict;
  try {
    verdict = await confirm();
  } catch (err) {
    // A broken confirmation UI must never let the command through: fail safe.
    const detail = err instanceof Error ? err.message : String(err);
    return { block: true, reason: `${baseReason}; confirmation failed: ${detail}` };
  }
  const { allowed, reason } = classifyDeliveryConfirmation({ verdict });
  if (allowed) {
    return undefined;
  }
  return { block: true, reason: `${baseReason}; ${reason}` };
}
