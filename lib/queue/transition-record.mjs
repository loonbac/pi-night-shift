import { WORK_ITEM_STATES } from "./work-item-states.mjs";
import { IllegalTransitionError } from "./illegal-transition-error.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { validateRecord } from "./validate-record.mjs";

const WORK_ITEM_EVENTS = Object.freeze([
  "CLAIM",
  "START",
  "BLOCK",
  "UNBLOCK",
  "SUBMIT_REVIEW",
  "REWORK",
  "APPROVE",
  "FAIL",
  "REQUEUE",
]);

// Sole transition authority: fromState -> event -> toState.
// Terminal states (failed, done) have no outgoing events.
const TRANSITIONS = Object.freeze({
  queued: Object.freeze({ CLAIM: "claimed" }),
  claimed: Object.freeze({ START: "working", BLOCK: "blocked", FAIL: "failed" }),
  working: Object.freeze({ BLOCK: "blocked", SUBMIT_REVIEW: "review", FAIL: "failed" }),
  blocked: Object.freeze({ UNBLOCK: "working", REQUEUE: "queued", FAIL: "failed" }),
  review: Object.freeze({ REWORK: "working", APPROVE: "done", FAIL: "failed" }),
  failed: Object.freeze({}),
  done: Object.freeze({}),
});

const PAYLOAD_FIELDS = ["branch", "prUrl", "decisions", "verification"];

export function transitionRecord(record, event, payload) {
  const fromState = record !== null && typeof record === "object" ? record.state : undefined;
  const recordId = record !== null && typeof record === "object" ? record.id : undefined;
  if (typeof event !== "string" || !WORK_ITEM_EVENTS.includes(event) || !WORK_ITEM_STATES.includes(fromState)) {
    throw new IllegalTransitionError({ fromState, event, recordId });
  }
  const validated = validateRecord(record);
  const target = TRANSITIONS[fromState][event];
  if (target === undefined) {
    throw new IllegalTransitionError({ fromState, event, recordId });
  }

  const next = { ...validated, state: target, updatedAt: new Date().toISOString() };
  if (payload !== null && typeof payload === "object") {
    for (const field of PAYLOAD_FIELDS) {
      if (payload[field] !== undefined) next[field] = payload[field];
    }
  }
  if (event === "CLAIM") {
    const ownerSessionId = payload?.ownerSessionId;
    if (typeof ownerSessionId !== "string" || ownerSessionId.length === 0) {
      throw new InvalidRecordError("CLAIM requires a non-empty ownerSessionId in the payload", { recordId });
    }
    next.ownerSessionId = ownerSessionId;
  }
  if (event === "BLOCK" || event === "FAIL") {
    const reason = payload?.reason;
    if (typeof reason !== "string" || reason.length === 0) {
      throw new InvalidRecordError(`${event} requires a non-empty reason in the payload`, { recordId });
    }
    next.reason = reason;
  }
  if (event === "REWORK" && payload?.reason !== undefined) {
    if (typeof payload.reason !== "string" || payload.reason.length === 0) {
      throw new InvalidRecordError("REWORK reason must be a non-empty string when present", { recordId });
    }
    next.reason = payload.reason;
  }
  if (event === "REQUEUE") {
    next.ownerSessionId = null;
    delete next.reason;
  }
  return validateRecord(next);
}
