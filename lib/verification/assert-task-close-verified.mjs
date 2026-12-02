import { evaluateTaskClose } from "./evaluate-task-close.mjs";
import { UnverifiedTaskCloseError } from "./unverified-task-close-error.mjs";

// Asserts the task is verified before close, throwing `UnverifiedTaskCloseError`
// carrying `{ finalState: "unverified", gaps }` when it is not, and returning the
// verified result otherwise.
export function assertTaskCloseVerified(options) {
  const result = evaluateTaskClose(options);
  if (!result.verified) {
    throw new UnverifiedTaskCloseError({ finalState: result.finalState, gaps: result.gaps });
  }
  return result;
}
