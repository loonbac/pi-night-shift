import fs from "node:fs/promises";
import path from "node:path";
import { assertOddNativeTopology, UnsupportedTransportError } from "../coordination/public.mjs";
import { listRecords, claimRecord, advanceRecord, RecordAlreadyClaimedError } from "../queue/public.mjs";
import { checkRepositoryEligibility } from "../eligibility/public.mjs";
import { buildNightPreamble, parseDecisionLogEntries } from "../preamble/public.mjs";
import { buildOddUnitPlan } from "../orchestration/public.mjs";
import { launchSession } from "../session/public.mjs";
import { watchItem, runBoundedQueuePass } from "../watchdog/public.mjs";
import { evaluateTaskClose } from "../verification/public.mjs";
import { deliverWorkUnit } from "../delivery/public.mjs";
import { renderMorningReport } from "../report/public.mjs";
import { createTmuxSessionPoller } from "./internal/poll-tmux-session.mjs";
import { defaultRunCommand } from "./internal/default-run-command.mjs";

const DEFAULT_FEATURE_DOC = "odd/tasks/night-shift.md";
const DEFAULT_MAX_REPAIR_ROUNDS = 3;
const DEFAULT_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_MAX_DURATION_MS = 30 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;

function requireNonEmptyString(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`runNightShift requires a non-empty string ${field}`);
  }
}

function validatePiArgsIfProvided(piArgs) {
  if (piArgs === undefined) return;
  if (!Array.isArray(piArgs) || piArgs.some((arg) => typeof arg !== "string")) {
    throw new TypeError(`runNightShift requires piArgs to be an array of strings, got ${JSON.stringify(piArgs)}`);
  }
}

function validateMaxDurationMs(maxDurationMs) {
  if (typeof maxDurationMs !== "number" || !Number.isFinite(maxDurationMs) || maxDurationMs <= 0) {
    throw new TypeError(`runNightShift requires maxDurationMs to be a finite number > 0, got ${JSON.stringify(maxDurationMs)}`);
  }
}

function toIsoTimestamp(nowFn) {
  const value = nowFn();
  if (typeof value === "string") return value;
  return new Date(value).toISOString();
}

function validateTransportIfProvided(transport) {
  if (transport === undefined || transport === null) return;
  if (typeof transport !== "object" || transport.kind !== "orchestrator") {
    throw new UnsupportedTransportError({
      kind: typeof transport === "object" ? transport.kind : typeof transport,
      reason: 'ad-hoc channel rejected; only kind "orchestrator" is allowed',
    });
  }
  if (typeof transport.sendMessage !== "function" || typeof transport.listSessions !== "function") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: "orchestrator transport must provide sendMessage and listSessions",
    });
  }
}

function formatVerificationCommand(verificationPath) {
  if (!verificationPath || typeof verificationPath.command !== "string") return "verify";
  const args = Array.isArray(verificationPath.args) ? verificationPath.args : [];
  return [verificationPath.command, ...args].join(" ").trim();
}

async function readDecisionsFromFeatureDoc(worktreePath, featureDocPath) {
  if (typeof worktreePath !== "string" || worktreePath.length === 0) return [];
  try {
    const markdown = await fs.readFile(path.join(worktreePath, featureDocPath), "utf8");
    return parseDecisionLogEntries(markdown);
  } catch {
    return [];
  }
}

/**
 * Best-effort tmux cleanup for a watched item that ended blocked/failed (S10):
 * kills the launched session when a non-empty sessionName exists and swallows
 * any kill error (the session may already have exited), so cleanup never
 * overrides the blocked/failed outcome and never throws.
 */
async function killSessionBestEffort({ sessionName, runCommand }) {
  if (typeof sessionName !== "string" || sessionName.trim().length === 0) return;
  try {
    await runCommand("tmux", ["kill-session", "-t", sessionName], {});
  } catch {
    // Already exited or tmux unavailable — nothing to kill.
  }
}

/**
 * Runs one unattended night-shift pass over queued work items (T1–T11 / S1–S25).
 * Composes every sibling module strictly through its public.mjs barrel.
 */
export async function runNightShift({
  queueDir,
  ownerSessionId,
  worktreeRoot,
  featureDocPath = DEFAULT_FEATURE_DOC,
  verificationCommand,
  maxRepairRounds = DEFAULT_MAX_REPAIR_ROUNDS,
  inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
  maxDurationMs = DEFAULT_MAX_DURATION_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  launchSessionFn = launchSession,
  pollSessionFn,
  deliverFn = deliverWorkUnit,
  verifierVerdictFn,
  transport,
  runCommand,
  piArgs,
  now = Date.now,
  sleep,
  runId,
  units,
  inlineImplementation = false,
  baseBranch = "master",
  shouldContinue = () => true,
} = {}) {
  requireNonEmptyString(queueDir, "queueDir");
  requireNonEmptyString(ownerSessionId, "ownerSessionId");
  validatePiArgsIfProvided(piArgs);
  validateMaxDurationMs(maxDurationMs);

  // S22: validate ODD native topology before touching the queue.
  assertOddNativeTopology({
    featureDocPath,
    writerRole: "gentle-ai-worker",
    verifierRole: "gentle-ai-verify",
    delegationTool: "subagent_run",
    extraLedgers: [],
    customVerifiers: [],
  });

  // S14: reject ad-hoc cross-bot transports up front.
  validateTransportIfProvided(transport);

  // S24: forbid inline implementation before touching any item.
  if (inlineImplementation === true) {
    buildOddUnitPlan({ itemId: "run", featureDocPath, units: [], inlineImplementation: true });
  }

  const startedAt = toIsoTimestamp(now);
  const effectiveRunId = typeof runId === "string" && runId.trim().length > 0 ? runId : `night-shift-${startedAt}`;

  const allRecords = await listRecords({ queueDir });
  const queuedItems = allRecords.filter((record) => record.state === "queued");

  const pass = await runBoundedQueuePass({
    items: queuedItems,
    runItem: async (item) => {
      // S4/S6 + G1: awaited before each claim. The night-mode checkpoint reads
      // nightmode.json, so an OFF from any process stops the next claim. If it is
      // false, leave the item queued: do not claim, run, or report it.
      if (!(await shouldContinue())) {
        return { stopped: true };
      }
      return processOneItem({
        item,
        queueDir,
        ownerSessionId,
        worktreeRoot,
        featureDocPath,
        verificationCommand,
        maxRepairRounds,
        inactivityTimeoutMs,
        maxDurationMs,
        pollIntervalMs,
        launchSessionFn,
        pollSessionFn,
        deliverFn,
        verifierVerdictFn,
        runCommand,
        piArgs,
        now,
        sleep,
        units,
        inlineImplementation,
        baseBranch,
      });
    },
  });

  const reportItems = pass.results
    .filter((entry) => entry.stopped !== true)
    .map((entry) => {
      if (entry.reportItem) return entry.reportItem;
      return {
        id: entry.item.id,
        objective: entry.item.objective,
        repositoryPath: entry.item.repositoryPath,
        state: entry.outcome === "blocked" ? "blocked" : "failed",
        failureReason: entry.reason ?? "unexpected runner failure",
      };
    });

  const finishedAt = toIsoTimestamp(now);
  const report = renderMorningReport({
    runId: effectiveRunId,
    startedAt,
    finishedAt,
    items: reportItems,
  });

  return {
    runId: effectiveRunId,
    startedAt,
    finishedAt,
    items: reportItems,
    report,
  };
}

async function processOneItem({
  item,
  queueDir,
  ownerSessionId,
  worktreeRoot,
  featureDocPath,
  verificationCommand,
  maxRepairRounds,
  inactivityTimeoutMs,
  maxDurationMs,
  pollIntervalMs,
  launchSessionFn,
  pollSessionFn,
  deliverFn,
  verifierVerdictFn,
  runCommand,
  piArgs,
  now,
  sleep,
  units,
  inlineImplementation,
  baseBranch,
}) {
  // 1. S16: check repository eligibility before launching work.
  const eligibility = await checkRepositoryEligibility({
    repositoryPath: item.repositoryPath,
    ...(verificationCommand !== undefined ? { verificationCommand } : {}),
    ...(runCommand !== undefined ? { runCommand } : {}),
  });
  if (!eligibility.eligible) {
    try {
      await claimRecord({ queueDir, id: item.id, ownerSessionId });
      await advanceRecord({ queueDir, id: item.id, event: "BLOCK", payload: { reason: eligibility.reason } });
    } catch (err) {
      if (err instanceof RecordAlreadyClaimedError) {
        return {
          advanceQueue: true,
          reportItem: {
            id: item.id,
            objective: item.objective,
            repositoryPath: item.repositoryPath,
            state: "claimed",
            skipped: true,
          },
        };
      }
    }
    return {
      advanceQueue: true,
      reportItem: {
        id: item.id,
        objective: item.objective,
        repositoryPath: item.repositoryPath,
        state: "blocked",
        blockedReason: eligibility.reason,
      },
    };
  }

  // 2. S3: atomically claim the item; skip cleanly if already claimed.
  try {
    await claimRecord({ queueDir, id: item.id, ownerSessionId });
  } catch (err) {
    if (err instanceof RecordAlreadyClaimedError) {
      return {
        advanceQueue: true,
        reportItem: {
          id: item.id,
          objective: item.objective,
          repositoryPath: item.repositoryPath,
          state: "claimed",
          skipped: true,
        },
      };
    }
    throw err;
  }

  // 3. S7/S8/S18/S23/S24: build night preamble and enforce ODD delegation plan.
  const branchName = item.branch ?? `night-shift/${item.id}`;
  const worktreePath = typeof worktreeRoot === "string" && worktreeRoot.length > 0 ? path.join(worktreeRoot, item.id) : undefined;
  const detectedVerificationCmd = formatVerificationCommand(eligibility.verificationPath);

  buildOddUnitPlan({
    itemId: item.id,
    featureDocPath,
    inlineImplementation,
    units:
      Array.isArray(units) && units.length > 0
        ? units
        : [
            {
              taskId: item.id,
              specs: ["S18", "S24"],
              verificationCommand: detectedVerificationCmd,
              commitPerUnit: true,
              delegate: true,
              writerRole: "gentle-ai-worker",
            },
          ],
  });

  const preamble = buildNightPreamble({
    itemId: item.id,
    repositoryPath: item.repositoryPath,
    branchName,
    ...(worktreePath !== undefined ? { worktreePath } : {}),
    objective: item.objective,
    featureDocPath,
    tokenBudget: item.tokenBudget,
  });

  // 4. S4/S5/S6/S9: launch isolated interactive TUI session in dedicated worktree.
  let launched;
  try {
    launched = await launchSessionFn({
      itemId: item.id,
      repositoryPath: item.repositoryPath,
      objective: preamble,
      branchName,
      ...(worktreePath !== undefined ? { worktreePath } : {}),
      ...(runCommand !== undefined ? { runCommand } : {}),
      ...(piArgs !== undefined ? { piArgs } : {}),
      ...(sleep !== undefined ? { sleep } : {}),
    });
  } catch (err) {
    const reason = err?.message ?? String(err);
    await advanceRecord({ queueDir, id: item.id, event: "FAIL", payload: { reason } }).catch(() => {});
    return {
      advanceQueue: true,
      reportItem: {
        id: item.id,
        objective: item.objective,
        repositoryPath: item.repositoryPath,
        branch: branchName,
        state: "failed",
        failureReason: reason,
      },
    };
  }

  const activeBranch = launched?.branchName ?? branchName;
  const activeWorktreePath = launched?.worktreePath ?? worktreePath ?? item.repositoryPath;
  await advanceRecord({ queueDir, id: item.id, event: "START", payload: { branch: activeBranch } });

  // 5. S10/S15: watch item until completion, block, failure, or exhaustion.
  let lastSnapshot = null;
  const activePoll =
    typeof pollSessionFn === "function"
      ? pollSessionFn
      : createTmuxSessionPoller({
          sessionName: launched.sessionName,
          worktreePath: activeWorktreePath,
          baseBranch,
          promptText: preamble,
          runCommand: runCommand ?? defaultRunCommand,
          now,
        });

  const watched = await watchItem({
    itemId: item.id,
    queueDir,
    pollSession: async () => {
      const snapshot = await activePoll({ item, session: launched });
      lastSnapshot = snapshot;
      return snapshot;
    },
    maxRepairRounds,
    inactivityTimeoutMs,
    maxDurationMs,
    pollIntervalMs,
    now,
    ...(sleep !== undefined ? { sleep } : {}),
  });

  if (watched.outcome === "blocked" || watched.outcome === "failed") {
    await killSessionBestEffort({
      sessionName: launched?.sessionName,
      runCommand: runCommand ?? defaultRunCommand,
    });
    return {
      advanceQueue: true,
      reportItem: {
        id: item.id,
        objective: item.objective,
        repositoryPath: item.repositoryPath,
        branch: activeBranch,
        state: watched.outcome,
        ...(watched.outcome === "blocked" ? { blockedReason: watched.reason } : { failureReason: watched.reason }),
      },
    };
  }

  // 6. S17/S25: evaluate task-close Risk: line and independent verifier SHA verdict.
  const decisions = Array.isArray(lastSnapshot?.decisions)
    ? lastSnapshot.decisions
    : Array.isArray(item.decisions)
      ? item.decisions
      : await readDecisionsFromFeatureDoc(activeWorktreePath, featureDocPath);

  const commitMessage = lastSnapshot?.commitMessage ?? launched?.commitMessage ?? "";
  const commitSha = lastSnapshot?.commitSha ?? launched?.commitSha ?? null;
  const writerAgentId = lastSnapshot?.writerAgentId ?? launched?.writerAgentId ?? null;
  const verifierVerdict =
    typeof verifierVerdictFn === "function"
      ? await verifierVerdictFn({ item, session: launched, commitSha, commitMessage, writerAgentId })
      : (lastSnapshot?.verifierVerdict ?? null);

  const closeEval = evaluateTaskClose({
    commitMessage,
    commitSha,
    writerAgentId,
    verifierVerdict,
  });

  if (!closeEval.verified) {
    const gapText = closeEval.gaps.join("; ");
    const unverifiedSummary = {
      status: "unverified",
      commitSha: commitSha ?? "none",
      method: verifierVerdict?.method ?? "none",
      unverifiedReason: gapText,
    };
    await advanceRecord({
      queueDir,
      id: item.id,
      event: "BLOCK",
      payload: {
        reason: `unverified: ${gapText}`,
        branch: activeBranch,
        decisions,
        verification: unverifiedSummary,
      },
    }).catch(() => {});

    return {
      advanceQueue: true,
      reportItem: {
        id: item.id,
        objective: item.objective,
        repositoryPath: item.repositoryPath,
        branch: activeBranch,
        state: "unverified",
        ...(closeEval.risk?.valid ? { riskLine: closeEval.risk.raw } : {}),
        verification: unverifiedSummary,
        decisions,
      },
    };
  }

  // 7. S11/S12/S15: deliver commit + push + PR (never merge/deploy/release/close issues).
  let delivery;
  try {
    delivery = await deliverFn({
      worktreePath: activeWorktreePath,
      branchName: activeBranch,
      baseBranch,
      commitMessage,
      prTitle: lastSnapshot?.prTitle ?? `${item.id}: ${item.objective}`,
      prBody: lastSnapshot?.prBody ?? `Night-shift delivery for ${item.id}.\n\n${closeEval.risk.raw}`,
      riskLine: closeEval.risk.raw,
      ...(runCommand !== undefined ? { runCommand } : {}),
    });
  } catch (err) {
    const reason = err?.message ?? String(err);
    const isBlocked = err?.name === "HumanConsentRequiredError" || err?.name === "ForbiddenDeliveryActionError";
    const event = isBlocked ? "BLOCK" : "FAIL";
    await advanceRecord({ queueDir, id: item.id, event, payload: { reason } }).catch(() => {});
    return {
      advanceQueue: true,
      reportItem: {
        id: item.id,
        objective: item.objective,
        repositoryPath: item.repositoryPath,
        branch: activeBranch,
        state: isBlocked ? "blocked" : "failed",
        ...(isBlocked ? { blockedReason: reason } : { failureReason: reason }),
        riskLine: closeEval.risk.raw,
        decisions,
      },
    };
  }

  const finalBranch = delivery?.branchName ?? activeBranch;
  const finalPrUrl = delivery?.prUrl ?? "";
  const finalSha = closeEval.verdict?.observedCommitSha ?? delivery?.commitSha ?? commitSha ?? "none";
  const verificationSummary = {
    status: closeEval.verdict?.status ?? "PASS",
    commitSha: finalSha,
    method: closeEval.verdict?.method ?? detectedVerificationCmd,
  };

  await advanceRecord({
    queueDir,
    id: item.id,
    event: "SUBMIT_REVIEW",
    payload: {
      branch: finalBranch,
      prUrl: finalPrUrl,
      decisions,
      verification: verificationSummary,
    },
  });
  await advanceRecord({
    queueDir,
    id: item.id,
    event: "APPROVE",
  });

  return {
    advanceQueue: true,
    reportItem: {
      id: item.id,
      objective: item.objective,
      repositoryPath: item.repositoryPath,
      branch: finalBranch,
      prUrl: finalPrUrl,
      state: "done",
      riskLine: closeEval.risk.raw,
      verification: verificationSummary,
      decisions,
    },
  };
}
