export const LOOP_GUARD_STATES = Object.freeze(["running", "drained", "escalated"]);

const DEFAULT_MAX_STEPS = 20;
const DEFAULT_MAX_CONSECUTIVE_STALLS = 3;
const DEFAULT_MAX_ITEM_ATTEMPTS = 3;

function assertPositiveInt(name, value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`${name} must be an integer >= 1, got ${JSON.stringify(value)}`);
  }
}

/**
 * Explicit anti-loop state machine for the always-on in-session queue pump.
 *
 * States: "running" | "drained" | "escalated"
 * - Never halts on cost or token budget.
 * - Exits cleanly ("drained") when no queued items remain.
 * - Escalates ("escalated") with a clear reason if total auto-pump steps,
 *   consecutive stalled (blocked/failed) outcomes, or per-item claim attempts
 *   exceed their caps, so a run can never spin forever.
 */
export function createLoopGuard({
  maxSteps = DEFAULT_MAX_STEPS,
  maxConsecutiveStalls = DEFAULT_MAX_CONSECUTIVE_STALLS,
  maxItemAttempts = DEFAULT_MAX_ITEM_ATTEMPTS,
} = {}) {
  assertPositiveInt("maxSteps", maxSteps);
  assertPositiveInt("maxConsecutiveStalls", maxConsecutiveStalls);
  assertPositiveInt("maxItemAttempts", maxItemAttempts);

  let status = "running";
  let steps = 0;
  let consecutiveStalls = 0;
  let reason = null;
  let escalationNotified = false;
  const itemAttempts = new Map();

  function escalate(nextReason) {
    status = "escalated";
    reason = nextReason;
  }

  return {
    getState() {
      return {
        status,
        steps,
        consecutiveStalls,
        reason,
        itemAttempts: Object.fromEntries(itemAttempts),
        limits: { maxSteps, maxConsecutiveStalls, maxItemAttempts },
      };
    },

    recordClaim(itemId) {
      if (typeof itemId !== "string" || itemId.length === 0) {
        throw new TypeError("itemId must be a non-empty string");
      }
      const attempts = (itemAttempts.get(itemId) ?? 0) + 1;
      itemAttempts.set(itemId, attempts);
      if (attempts > maxItemAttempts) {
        escalate(
          `anti-loop: item "${itemId}" claimed ${attempts} times (max ${maxItemAttempts}); stopping and escalating`
        );
        return { allowed: false, status, attempts, reason };
      }
      return { allowed: true, status, attempts, reason: null };
    },

    recordOutcome({ outcome } = {}) {
      if (outcome === "completed") {
        consecutiveStalls = 0;
        return { status, consecutiveStalls, reason };
      }
      if (outcome === "blocked" || outcome === "failed") {
        consecutiveStalls += 1;
        if (consecutiveStalls >= maxConsecutiveStalls) {
          escalate(
            `anti-loop: reached ${consecutiveStalls} consecutive stalled outcomes (max ${maxConsecutiveStalls}); stopping and escalating`
          );
        }
        return { status, consecutiveStalls, reason };
      }
      throw new TypeError(`outcome must be completed, blocked, or failed; got ${JSON.stringify(outcome)}`);
    },

    requestNextStep({ hasQueuedItems }) {
      if (status === "escalated") {
        const shouldNotify = !escalationNotified;
        escalationNotified = true;
        return { allowSteer: false, escalate: shouldNotify, status, reason };
      }
      if (!hasQueuedItems) {
        status = "drained";
        reason = null;
        return { allowSteer: false, escalate: false, status, reason: null };
      }
      if (steps >= maxSteps) {
        escalate(
          `anti-loop: reached max auto-pump steps (${maxSteps}); stopping and escalating`
        );
        const shouldNotify = !escalationNotified;
        escalationNotified = true;
        return { allowSteer: false, escalate: shouldNotify, status, reason };
      }
      steps += 1;
      status = "running";
      return { allowSteer: true, escalate: false, status, step: steps, reason: null };
    },

    resetIfDrained() {
      if (status === "drained") {
        status = "running";
        steps = 0;
        consecutiveStalls = 0;
        reason = null;
        escalationNotified = false;
        itemAttempts.clear();
        return true;
      }
      return false;
    },
  };
}
