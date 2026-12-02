import { advanceRecord } from "../queue/public.mjs";
import { WATCHDOG_OUTCOMES } from "./watchdog-outcomes.mjs";
import { InvalidWatchdogConfigError } from "./invalid-watchdog-config-error.mjs";
import { defaultSleep } from "./internal/default-sleep.mjs";

const SESSION_SNAPSHOT_STATUSES = Object.freeze(["working", "repairing", "completed", "blocked", "failed"]);
const EXHAUSTION_OUTCOMES = Object.freeze(["blocked", "failed"]);
const CONSENT_REQUIRED_REASON =
  "consent required: provider consent, maintenance authorization and opaque-token decisions are human-only (S15)";

function failConfig(field, value, message, itemId) {
  throw new InvalidWatchdogConfigError(message, { field, value, itemId });
}

function validateConfig(config) {
  const { itemId, queueDir, pollSession, maxRepairRounds, inactivityTimeoutMs, maxDurationMs, pollIntervalMs, now, sleep, exhaustionOutcome, onExhausted } =
    config;
  if (typeof itemId !== "string" || itemId.length === 0) {
    failConfig("itemId", itemId, "itemId must be a non-empty string", itemId);
  }
  if (queueDir !== undefined && queueDir !== null && (typeof queueDir !== "string" || queueDir.length === 0)) {
    failConfig("queueDir", queueDir, "queueDir must be a non-empty string when provided", itemId);
  }
  if (typeof pollSession !== "function") {
    failConfig("pollSession", pollSession, "pollSession must be a function", itemId);
  }
  if (typeof maxRepairRounds !== "number" || !Number.isInteger(maxRepairRounds) || maxRepairRounds < 1) {
    failConfig("maxRepairRounds", maxRepairRounds, "maxRepairRounds must be an integer >= 1", itemId);
  }
  if (typeof inactivityTimeoutMs !== "number" || !Number.isFinite(inactivityTimeoutMs) || inactivityTimeoutMs <= 0) {
    failConfig("inactivityTimeoutMs", inactivityTimeoutMs, "inactivityTimeoutMs must be a finite number > 0", itemId);
  }
  if (maxDurationMs !== undefined && (typeof maxDurationMs !== "number" || !Number.isFinite(maxDurationMs) || maxDurationMs <= 0)) {
    failConfig("maxDurationMs", maxDurationMs, "maxDurationMs must be a finite number > 0 when provided", itemId);
  }
  if (pollIntervalMs !== undefined && (typeof pollIntervalMs !== "number" || !Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0)) {
    failConfig("pollIntervalMs", pollIntervalMs, "pollIntervalMs must be a finite number > 0 when provided", itemId);
  }
  if (typeof now !== "function") {
    failConfig("now", now, "now must be a function", itemId);
  }
  if (typeof sleep !== "function") {
    failConfig("sleep", sleep, "sleep must be a function", itemId);
  }
  if (exhaustionOutcome !== undefined && !EXHAUSTION_OUTCOMES.includes(exhaustionOutcome)) {
    failConfig("exhaustionOutcome", exhaustionOutcome, `exhaustionOutcome must be one of: ${EXHAUSTION_OUTCOMES.join(", ")}`, itemId);
  }
  if (onExhausted !== undefined && onExhausted !== null && typeof onExhausted !== "function") {
    failConfig("onExhausted", onExhausted, "onExhausted must be a function when provided", itemId);
  }
}

function readSnapshot(raw, pollNumber) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError(`pollSession must resolve a snapshot object, got ${JSON.stringify(raw)} (poll #${pollNumber})`);
  }
  if (!SESSION_SNAPSHOT_STATUSES.includes(raw.status)) {
    throw new TypeError(
      `pollSession snapshot status must be one of: ${SESSION_SNAPSHOT_STATUSES.join(", ")}, got ${JSON.stringify(raw.status)} (poll #${pollNumber})`
    );
  }
  return raw;
}

function snapshotReason(snapshot, fallback) {
  return typeof snapshot.reason === "string" && snapshot.reason.length > 0 ? snapshot.reason : fallback;
}

/**
 * S10: bounded per-item watchdog. Polls `pollSession()` until the session
 * completes, blocks, fails, asks for consent, exceeds the repair-round cap,
 * goes inactive past `inactivityTimeoutMs` or runs past the optional wall-clock
 * cap `maxDurationMs`. `now` and `sleep` are injectable so tests never wait on
 * the wall clock.
 *
 * On any non-completed outcome the item becomes `blocked`/`failed` with the
 * observed cause: the queue record is transitioned via `advanceRecord` when
 * `queueDir` is given, and the returned outcome always carries
 * `advanceQueue: true`. Normal exhaustion/block/fail NEVER throws — the
 * structured outcome lets the queue runner move to the next item immediately.
 * A failing queue transition or `onExhausted` hook is reported inside the
 * outcome (`queueTransitionError` / `onExhaustedError`), never thrown.
 */
export async function watchItem({
  itemId,
  queueDir = null,
  pollSession,
  maxRepairRounds,
  inactivityTimeoutMs,
  maxDurationMs,
  pollIntervalMs = 1_000,
  now = Date.now,
  sleep = defaultSleep,
  exhaustionOutcome = "blocked",
  onExhausted = null,
}) {
  validateConfig({ itemId, queueDir, pollSession, maxRepairRounds, inactivityTimeoutMs, maxDurationMs, pollIntervalMs, now, sleep, exhaustionOutcome, onExhausted });

  const startedAt = now();
  let polls = 0;
  let observedRepairRounds = 0;
  for (;;) {
    const snapshot = readSnapshot(await pollSession(), polls + 1);
    polls += 1;
    if (typeof snapshot.repairRound === "number" && Number.isFinite(snapshot.repairRound)) {
      observedRepairRounds = Math.max(observedRepairRounds, snapshot.repairRound);
    }
    const elapsedInactiveMs =
      typeof snapshot.lastActivityAt === "number" && Number.isFinite(snapshot.lastActivityAt) ? Math.max(0, now() - snapshot.lastActivityAt) : null;

    // S15: consent is the human's — stop watching immediately, never stall.
    if (snapshot.consentRequired === true) {
      return finishExhaustion({
        itemId,
        queueDir,
        outcome: "blocked",
        reason: snapshotReason(snapshot, CONSENT_REQUIRED_REASON),
        observedRepairRounds,
        elapsedInactiveMs,
        polls,
        onExhausted,
      });
    }

    if (snapshot.status === "completed") {
      return {
        itemId,
        outcome: "completed",
        reason: snapshotReason(snapshot, null),
        observedRepairRounds,
        elapsedInactiveMs,
        polls,
        advanceQueue: true,
        queueTransitioned: false,
      };
    }

    if (snapshot.status === "blocked" || snapshot.status === "failed") {
      return finishExhaustion({
        itemId,
        queueDir,
        outcome: snapshot.status,
        reason: snapshotReason(snapshot, `session reported ${snapshot.status}`),
        observedRepairRounds,
        elapsedInactiveMs,
        polls,
        onExhausted,
      });
    }

    // status is "working" | "repairing" here: enforce the three bounds.
    // The wall-clock cap is the outermost bound: it fires even when every poll
    // reports fresh activity, so a chatty session can never run forever (S10).
    const elapsedDurationMs = maxDurationMs !== undefined ? Math.max(0, now() - startedAt) : null;
    if (elapsedDurationMs !== null && elapsedDurationMs >= maxDurationMs) {
      return finishExhaustion({
        itemId,
        queueDir,
        outcome: exhaustionOutcome,
        reason: `max duration cap: elapsed ${elapsedDurationMs} ms >= maxDurationMs ${maxDurationMs} ms`,
        observedRepairRounds,
        elapsedInactiveMs,
        elapsedDurationMs,
        polls,
        onExhausted,
      });
    }
    if (typeof snapshot.repairRound === "number" && Number.isFinite(snapshot.repairRound) && snapshot.repairRound > maxRepairRounds) {
      return finishExhaustion({
        itemId,
        queueDir,
        outcome: exhaustionOutcome,
        reason: `repair-round cap exhausted: observed repairRound ${snapshot.repairRound} > maxRepairRounds ${maxRepairRounds}`,
        observedRepairRounds,
        elapsedInactiveMs,
        polls,
        onExhausted,
      });
    }
    if (elapsedInactiveMs !== null && elapsedInactiveMs >= inactivityTimeoutMs) {
      return finishExhaustion({
        itemId,
        queueDir,
        outcome: exhaustionOutcome,
        reason: `inactivity timeout: ${elapsedInactiveMs} ms without activity >= inactivityTimeoutMs ${inactivityTimeoutMs} ms`,
        observedRepairRounds,
        elapsedInactiveMs,
        polls,
        onExhausted,
      });
    }

    await sleep(pollIntervalMs);
  }
}

async function finishExhaustion({ itemId, queueDir, outcome, reason, observedRepairRounds, elapsedInactiveMs, elapsedDurationMs = null, polls, onExhausted }) {
  if (!WATCHDOG_OUTCOMES.includes(outcome)) {
    throw new InvalidWatchdogConfigError(`outcome must be one of: ${WATCHDOG_OUTCOMES.join(", ")}`, { field: "outcome", value: outcome, itemId });
  }
  const result = { itemId, outcome, reason, observedRepairRounds, elapsedInactiveMs, elapsedDurationMs, polls, advanceQueue: true, queueTransitioned: false };
  if (queueDir !== null && queueDir !== undefined) {
    try {
      const event = outcome === "failed" ? "FAIL" : "BLOCK";
      const record = await advanceRecord({ queueDir, id: itemId, event, payload: { reason } });
      result.queueTransitioned = true;
      result.recordState = record.state;
    } catch (err) {
      // Never throw to stall the queue: report the failed transition in the outcome.
      result.queueTransitionError = `${err?.name ?? "Error"}: ${err?.message ?? err}`;
    }
  }
  if (typeof onExhausted === "function") {
    try {
      await onExhausted(result);
    } catch (err) {
      result.onExhaustedError = `${err?.name ?? "Error"}: ${err?.message ?? err}`;
    }
  }
  return result;
}
