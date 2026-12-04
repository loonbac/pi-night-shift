import os from "node:os";
import path from "node:path";
import { createRecord, listRecords, claimRecord, WORK_ITEM_STATES } from "./lib/queue/public.mjs";
import { checkRepositoryEligibility } from "./lib/eligibility/public.mjs";
import { assertOddNativeTopology } from "./lib/coordination/public.mjs";
import { buildNightPreamble, buildAutonomousOddPrompt } from "./lib/preamble/public.mjs";
import { buildOddUnitPlan } from "./lib/orchestration/public.mjs";
import { evaluateTaskClose } from "./lib/verification/public.mjs";
import { renderMorningReport } from "./lib/report/public.mjs";
import { claimNextNightItem, finishNightItem } from "./lib/pump/public.mjs";
import { setNightMode, normalizeQueueDir, readNightMode } from "./lib/nightmode/public.mjs";
import { guardBashDeliveryCommand } from "./lib/delivery/public.mjs";
import { applyHeadTruncation } from "./lib/truncate/public.mjs";

// Outcomes finishNightItem records, derived from the queue's state vocabulary so
// the schema and the pump agree without retyping the strings here. completed maps
// to the done state; blocked and failed are queue states.
const NIGHT_OUTCOMES = [
  "completed",
  ...WORK_ITEM_STATES.filter((state) => state === "blocked" || state === "failed"),
];

const DEFAULT_FEATURE_DOC = "odd/tasks/night-shift.md";
const DEFAULT_QUEUE_DIR = path.join(os.homedir(), ".pi", "agent", "night-shift", "queue");

// Resolution order: explicit non-empty param > ctx.sessionManager.getSessionId()
// > PI_SESSION_ID env > null. Tools and commands forward their ctx so a real Pi
// session resolves without an explicit parameter or env var.
function resolveOwnerSessionId(ownerSessionId, ctx) {
  if (typeof ownerSessionId === "string" && ownerSessionId.trim().length > 0) {
    return ownerSessionId;
  }
  const fromCtx = ctx?.sessionManager?.getSessionId?.();
  if (typeof fromCtx === "string" && fromCtx.trim().length > 0) {
    return fromCtx;
  }
  const env = process.env.PI_SESSION_ID;
  if (typeof env === "string" && env.trim().length > 0) {
    return env;
  }
  return null;
}

// S4 (extensions.md:2316-2322): tools that declare `outputSchema` return
// `structuredContent` matching it; the model still receives `content`, while
// programmatic callers (codemode scripts) receive `structuredContent`. The
// schema describes the same data already carried in `details`, so the two are
// the same object. `fail` carries `structuredContent` too: an `isError: true`
// result keeps its data for scripts instead of throwing.
function ok(text, details) {
  return {
    content: [{ type: "text", text }],
    details,
  };
}

function structuredOk(text, details) {
  return {
    content: [{ type: "text", text }],
    details,
    structuredContent: details,
  };
}

function fail(err) {
  const error = err?.name ?? "Error";
  const message = err?.message ?? String(err);
  const details = { error, message };
  return {
    content: [{ type: "text", text: `${error}: ${message}` }],
    details,
    structuredContent: details,
    isError: true,
  };
}

// S4 output schemas. They describe exactly the `details` payloads the tools
// already return; nothing was restructured. A queue record's optional fields
// (branch, prUrl, reason, decisions, verification, createdAt, updatedAt) stay
// optional, and `observedCommitSha` (set by finishNightItem) is admitted via
// additionalProperties.
const recordSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    repositoryPath: { type: "string" },
    objective: { type: "string" },
    state: { type: "string", enum: [...WORK_ITEM_STATES] },
    ownerSessionId: { type: ["string", "null"] },
    tokenBudget: { type: "number" },
    branch: { type: "string" },
    prUrl: { type: "string" },
    reason: { type: "string" },
    decisions: { type: "array", items: { type: "object" } },
    verification: { type: "object" },
    createdAt: { type: "string" },
    updatedAt: { type: "string" },
  },
  required: ["id", "repositoryPath", "objective", "state", "ownerSessionId", "tokenBudget"],
  additionalProperties: true,
};

const truncationSchema = {
  type: "object",
  properties: {
    content: { type: "string" },
    truncated: { type: "boolean" },
    truncatedBy: { type: ["string", "null"] },
    totalLines: { type: "number" },
    totalBytes: { type: "number" },
    outputLines: { type: "number" },
    outputBytes: { type: "number" },
    lastLinePartial: { type: "boolean" },
    firstLineExceedsLimit: { type: "boolean" },
    maxLines: { type: "number" },
    maxBytes: { type: "number" },
  },
  required: [
    "content",
    "truncated",
    "truncatedBy",
    "totalLines",
    "totalBytes",
    "outputLines",
    "outputBytes",
    "lastLinePartial",
    "firstLineExceedsLimit",
    "maxLines",
    "maxBytes",
  ],
  additionalProperties: false,
};

const listOutputSchema = {
  type: "object",
  properties: {
    items: { type: "array", items: recordSchema },
    count: { type: "number" },
    truncation: truncationSchema,
    fullOutputPath: { type: ["string", "null"] },
  },
  required: ["items", "count"],
  additionalProperties: false,
};

const briefSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    objective: { type: "string" },
    repositoryPath: { type: "string" },
    branch: { type: "string" },
    preamble: { type: "string" },
    tokenBudget: { type: "number" },
  },
  required: ["id", "objective", "repositoryPath", "branch", "preamble", "tokenBudget"],
  additionalProperties: false,
};

// With nothing to claim the result is `{ item: null, reason }` (no brief);
// with a claim it is `{ item, brief }` (no reason). Both shapes stay
// expressible: `item` is the only required key.
const nextOutputSchema = {
  type: "object",
  properties: {
    item: { anyOf: [recordSchema, { type: "null" }] },
    brief: briefSchema,
    reason: { type: "string" },
  },
  required: ["item"],
  additionalProperties: false,
};

const finishOutputSchema = {
  type: "object",
  properties: {
    record: recordSchema,
  },
  required: ["record"],
  additionalProperties: false,
};

const reportOutputSchema = {
  type: "object",
  properties: {
    runId: { type: "string" },
    itemCount: { type: "number" },
    report: { type: "string" },
    truncation: truncationSchema,
    fullOutputPath: { type: ["string", "null"] },
  },
  required: ["runId", "itemCount", "report"],
  additionalProperties: false,
};

function formatQueueList(items) {
  if (items.length === 0) return "No work items in queue.";
  return items
    .map((item) => `- ${item.id} [${item.state}] repo=${item.repositoryPath} owner=${item.ownerSessionId ?? "none"}`)
    .join("\n");
}

// Pi ESM extension entrypoint. Importing this module has zero side effects:
// no timers, no spawns, no I/O until a registered tool or command is called.
export default function register(pi, options = {}) {
  const autonomousQueueDir = options.queueDir ?? DEFAULT_QUEUE_DIR;
  pi.registerTool({
    name: "night_shift_enqueue",
    label: "Night Shift: Enqueue",
    description: "Create a new queued work item record in the night-shift queue directory (S1-S2).",
    promptSnippet: "Enqueue a work item for unattended night-shift execution.",
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        id: { type: "string", description: "Unique safe work-item ID" },
        repositoryPath: { type: "string", description: "Path to the target repository" },
        objective: { type: "string", description: "Work item objective" },
        tokenBudget: { type: "number", description: "Positive token budget for the item" },
        branch: { type: "string", description: "Optional dedicated branch name" },
      },
      required: ["queueDir", "id", "repositoryPath", "objective", "tokenBudget"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const record = await createRecord({
          queueDir: params.queueDir,
          id: params.id,
          repositoryPath: params.repositoryPath,
          objective: params.objective,
          tokenBudget: params.tokenBudget,
          ...(params.branch !== undefined ? { branch: params.branch } : {}),
        });
        return ok(`Enqueued ${record.id} (${record.state}) in ${params.queueDir}`, { record });
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_list",
    label: "Night Shift: List Queue",
    description: "List work item records in the night-shift queue directory (S1).",
    promptSnippet: "List night-shift queue items, optionally filtered by state.",
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        state: {
          type: "string",
          enum: [...WORK_ITEM_STATES],
          description: "Optional state filter",
        },
      },
      required: ["queueDir"],
      additionalProperties: false,
    },
    // S5: the listing can grow past the 50KB/2000-line limit, so the text is
    // truncated (documented Pi limits, mirrored in lib/truncate/) and, when
    // truncated, the full output is written to a file named in the text.
    outputSchema: listOutputSchema,
    async execute(_toolCallId, params) {
      try {
        const all = await listRecords({ queueDir: params.queueDir });
        const items = params.state ? all.filter((item) => item.state === params.state) : all;
        const { text, truncation, fullOutputPath } = await applyHeadTruncation(formatQueueList(items), {
          filePrefix: "night_shift_list",
        });
        const details = {
          items,
          count: items.length,
          ...(truncation.truncated ? { truncation, fullOutputPath } : {}),
        };
        return structuredOk(text, details);
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_claim",
    label: "Night Shift: Claim Item",
    description: "Atomically claim a queued work item for an owner session (S3).",
    promptSnippet: "Atomically claim a queued work item so no two bots own it.",
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        id: { type: "string", description: "Work item ID to claim" },
        ownerSessionId: { type: "string", description: "Owner session ID claiming the item" },
      },
      required: ["queueDir", "id", "ownerSessionId"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const record = await claimRecord({
          queueDir: params.queueDir,
          id: params.id,
          ownerSessionId: params.ownerSessionId,
        });
        return ok(`Claimed ${record.id} for ${record.ownerSessionId}`, { record });
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_check_eligibility",
    label: "Night Shift: Check Eligibility",
    description: "Verify a repository has an executable, passing verification path before autonomous work (S16).",
    promptSnippet: "Check whether a repository is eligible for the night queue.",
    parameters: {
      type: "object",
      properties: {
        repositoryPath: { type: "string", description: "Path to the repository to verify" },
        verificationCommand: {
          type: "object",
          description: "Optional explicit verification command",
          properties: {
            command: { type: "string" },
            args: { type: "array", items: { type: "string" } },
          },
          required: ["command"],
        },
        timeoutMs: { type: "number", description: "Verification timeout in milliseconds" },
      },
      required: ["repositoryPath"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const result = await checkRepositoryEligibility({
          repositoryPath: params.repositoryPath,
          ...(params.verificationCommand !== undefined ? { verificationCommand: params.verificationCommand } : {}),
          ...(params.timeoutMs !== undefined ? { timeoutMs: params.timeoutMs } : {}),
        });
        const text = result.eligible
          ? `Eligible (${result.verificationPath.source}: ${result.verificationPath.command})`
          : `Ineligible: ${result.reason}`;
        return ok(text, result);
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_plan_item",
    label: "Night Shift: Plan Item",
    description: "Validate S22 ODD native topology, generate the S7/S8/S23 night preamble, and optionally build an S18/S24 ODD unit plan.",
    promptSnippet: "Generate the night preamble and validate ODD topology/unit plan for an item.",
    parameters: {
      type: "object",
      properties: {
        itemId: { type: "string", description: "Work item ID" },
        branchName: { type: "string", description: "Dedicated branch name" },
        objective: { type: "string", description: "Work item objective" },
        repositoryPath: { type: "string", description: "Optional repository path" },
        worktreePath: { type: "string", description: "Optional dedicated worktree path" },
        featureDocPath: { type: "string", description: "Canonical ODD feature doc path (odd/tasks/<name>.md)" },
        tokenBudget: { type: "number", description: "Optional positive token budget" },
        writerRole: { type: "string", description: "ODD writer role (gentle-ai-worker)" },
        verifierRole: { type: "string", description: "ODD verifier role (gentle-ai-verify)" },
        delegationTool: { type: "string", description: "ODD delegation tool (subagent_run)" },
        extraLedgers: { type: "array", items: { type: "string" }, description: "Must be empty (S22)" },
        customVerifiers: { type: "array", items: { type: "string" }, description: "Must be empty (S22)" },
        inlineImplementation: { type: "boolean", description: "Must be false (S24)" },
        units: {
          type: "array",
          description: "Optional ODD units to validate via buildOddUnitPlan (S18/S24)",
          items: {
            type: "object",
            properties: {
              taskId: { type: "string" },
              specs: { type: "array", items: { type: "string" } },
              verificationCommand: { type: "string" },
              commitPerUnit: { type: "boolean" },
              delegate: { type: "boolean" },
              writerRole: { type: "string" },
            },
          },
        },
      },
      required: ["itemId", "branchName", "objective"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const featureDocPath = params.featureDocPath ?? DEFAULT_FEATURE_DOC;
        assertOddNativeTopology({
          featureDocPath,
          writerRole: params.writerRole ?? "gentle-ai-worker",
          verifierRole: params.verifierRole ?? "gentle-ai-verify",
          delegationTool: params.delegationTool ?? "subagent_run",
          extraLedgers: params.extraLedgers,
          customVerifiers: params.customVerifiers,
        });

        const preamble = buildNightPreamble({
          itemId: params.itemId,
          branchName: params.branchName,
          objective: params.objective,
          ...(params.repositoryPath !== undefined ? { repositoryPath: params.repositoryPath } : {}),
          ...(params.worktreePath !== undefined ? { worktreePath: params.worktreePath } : {}),
          featureDocPath,
          ...(params.tokenBudget !== undefined ? { tokenBudget: params.tokenBudget } : {}),
        });

        const unitPlan =
          params.units !== undefined || params.inlineImplementation === true
            ? buildOddUnitPlan({
                itemId: params.itemId,
                featureDocPath,
                units: params.units,
                inlineImplementation: params.inlineImplementation ?? false,
              })
            : null;

        return ok(preamble, { topologyValid: true, featureDocPath, preamble, unitPlan });
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_verify_close",
    label: "Night Shift: Verify Close",
    description: "Run the S17/S25 task-close gate requiring a valid Risk: line and independent gentle-ai-verify SHA verdict for high-risk items.",
    promptSnippet: "Evaluate whether a completed task may close as done or must remain unverified.",
    parameters: {
      type: "object",
      properties: {
        commitMessage: { type: "string", description: "Commit message containing the Risk: line" },
        commitSha: { type: "string", description: "Expected commit SHA" },
        writerAgentId: { type: "string", description: "Optional writer agent ID for separation check" },
        verifierVerdict: {
          type: "object",
          description: "Optional independent gentle-ai-verify verdict",
          properties: {
            verifierRole: { type: "string" },
            readOnly: { type: "boolean" },
            verifierAgentId: { type: "string" },
            status: { type: "string", enum: ["PASS", "ISSUES", "BLOCKED"] },
            observedCommitSha: { type: "string" },
            method: { type: "string" },
            commandOutput: { type: "string" },
          },
        },
      },
      required: ["commitMessage"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const result = evaluateTaskClose({
          commitMessage: params.commitMessage,
          commitSha: params.commitSha,
          writerAgentId: params.writerAgentId,
          verifierVerdict: params.verifierVerdict,
        });
        const text = result.verified
          ? `Verified (${result.finalState}): ${result.risk.raw}`
          : `Unverified: ${result.gaps.join("; ")}`;
        return ok(text, result);
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_report",
    label: "Night Shift: Morning Report",
    description: "Render the deterministic S13/S25 Markdown morning report for a night-shift run.",
    promptSnippet: "Render the morning report with final states, branches, PRs, decisions, and human actions.",
    parameters: {
      type: "object",
      properties: {
        runId: { type: "string", description: "Run identifier" },
        startedAt: { type: "string", description: "ISO start timestamp" },
        finishedAt: { type: "string", description: "ISO finish timestamp" },
        items: {
          type: "array",
          description: "Item summaries for the report",
          items: { type: "object" },
        },
      },
      required: ["runId", "startedAt", "finishedAt", "items"],
      additionalProperties: false,
    },
    // S5: a long night produces a report past the 50KB/2000-line limit; the
    // text is truncated and the full report written to a named file.
    outputSchema: reportOutputSchema,
    async execute(_toolCallId, params) {
      try {
        const report = renderMorningReport({
          runId: params.runId,
          startedAt: params.startedAt,
          finishedAt: params.finishedAt,
          items: params.items,
        });
        const { text, truncation, fullOutputPath } = await applyHeadTruncation(report, {
          filePrefix: "night_shift_report",
        });
        const details = {
          runId: params.runId,
          itemCount: params.items.length,
          report,
          ...(truncation.truncated ? { truncation, fullOutputPath } : {}),
        };
        return structuredOk(text, details);
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_next",
    label: "Night Shift: Next Item",
    description: "Claim the next queued night work item for this session (S5). Returns the item brief, or item null plus a stable reason when nothing is available.",
    promptSnippet: "Claim the next queued night work item for this session.",
    promptGuidelines: ["Use night_shift_next to claim the next queued night work item for this session."],
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        ownerSessionId: { type: "string", description: "Session ID owning the claimed item" },
      },
      required: ["queueDir"],
      additionalProperties: false,
    },
    outputSchema: nextOutputSchema,
    async execute(_toolCallId, params, _signal, onUpdate, ctx) {
      if (typeof onUpdate === "function") {
        onUpdate({
          content: [{ type: "text", text: "Claiming the next night item…" }],
          details: {},
        });
      }
      const ownerSessionId = resolveOwnerSessionId(params.ownerSessionId, ctx);
      if (ownerSessionId === null) {
        return fail(new Error("claiming an item needs an ownerSessionId"));
      }
      try {
        const result = await claimNextNightItem({
          queueDir: params.queueDir,
          ownerSessionId,
        });
        if (result.item === null) {
          return structuredOk(`No item available: ${result.reason}`, result);
        }
        return structuredOk(`Claimed ${result.item.id}`, result);
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_finish",
    label: "Night Shift: Finish Item",
    description: "Record the outcome of a night work item and advance the queue (S5).",
    promptSnippet: "Record an item's outcome and advance the queue.",
    promptGuidelines: ["Use night_shift_finish to record an item's outcome and advance the queue."],
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        id: { type: "string", description: "Work item ID" },
        outcome: {
          type: "string",
          enum: [...NIGHT_OUTCOMES],
          description: "Outcome to record",
        },
        commitSha: { type: "string", description: "Commit SHA for a completed outcome" },
        reason: { type: "string", description: "Reason for a blocked or failed outcome" },
        decisions: {
          type: "array",
          items: { type: "object" },
          description: "Decisions recorded for the item",
        },
        ownerSessionId: { type: "string", description: "Session ID owning the item" },
      },
      required: ["queueDir", "id", "outcome"],
      additionalProperties: false,
    },
    outputSchema: finishOutputSchema,
    async execute(_toolCallId, params, _signal, onUpdate, ctx) {
      if (typeof onUpdate === "function") {
        onUpdate({
          content: [{ type: "text", text: "Recording the night item outcome…" }],
          details: {},
        });
      }
      try {
        const resolvedOwnerSessionId = resolveOwnerSessionId(params.ownerSessionId, ctx);
        const record = await finishNightItem({
          queueDir: params.queueDir,
          id: params.id,
          outcome: params.outcome,
          ...(params.commitSha !== undefined ? { commitSha: params.commitSha } : {}),
          ...(params.reason !== undefined ? { reason: params.reason } : {}),
          ...(params.decisions !== undefined ? { decisions: params.decisions } : {}),
          ...(resolvedOwnerSessionId !== null ? { ownerSessionId: resolvedOwnerSessionId } : {}),
        });
        const result = structuredOk(`Recorded ${params.id} as ${params.outcome}`, { record });
        // S2: keep the unattended loop moving by steering the session to the next
        // item. Fired exactly once per successful finish: this call sits after the
        // finish and before the return, and the terminal guard below is the only
        // place a message is emitted, so a single finish can never send twice.
        if (typeof pi.sendMessage === "function") {
          // S3: a completed outcome is terminal for that item; draining the whole
          // queue is reported by the next night_shift_next call. Night-mode OFF
          // also suppresses the steer.
          const terminal = params.outcome === "completed";
          const mode = await readNightMode({ queueDir: params.queueDir });
          if (!terminal && mode.mode === "on") {
            await pi.sendMessage(
              {
                customType: "night-shift-loop",
                content: "Use night_shift_next to claim the next queued night item.",
                display: true,
                details: {},
              },
              {
                deliverAs: "steer",
                triggerTurn: true,
              }
            );
          }
        }
        return result;
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_nightmode",
    label: "Night Shift: Night Mode",
    description:
      "Turn night mode ON or OFF for the unattended queue (S1-S5). The agent calls " +
      "this only when the user states the intent to sleep or stop, e.g. \"me voy " +
      "a ir a dormir, continua en modo noche\" (ON) or \"nightmode\" OFF. " +
      "It must not be called on loose words without that intent.",
    promptSnippet: "Set night mode on or off for the unattended night-shift queue.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["on", "off"],
          description: "ON activates night mode; OFF deactivates it.",
        },
        queueDir: { type: "string", description: "Path to the queue directory (default: ~/.pi/agent/night-shift/queue)" },
        ownerSessionId: { type: "string", description: "Session ID that activated night mode" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const ownerSessionId = resolveOwnerSessionId(params.ownerSessionId, ctx);
      if (ownerSessionId === null) {
        return fail(new Error("night mode needs an ownerSessionId"));
      }
      try {
        const queueDir = normalizeQueueDir(params.queueDir ?? DEFAULT_QUEUE_DIR);
        const result = await setNightMode({
          queueDir,
          action: params.action,
          ownerSessionId,
        });
        const text =
          result.mode === "on"
            ? "Night mode ON"
            : "Night mode OFF";
        return ok(text, result);
      } catch (err) {
        return fail(err);
      }
    },
  });

  // S6/S12: the delivery guards run on every bash tool call, not only inside
  // deliverWorkUnit. The handler judges and never rewrites: it returns the
  // documented { block: true, reason } (extensions.md:971-1010) or nothing at all.
  // S3: when the command is a forbidden delivery action, the guard asks the human
  // through ctx.ui.confirm (docs/extensions.md:2845) and only a live "yes" lets
  // the command run. Fail-safe: without an interactive UI (ctx.hasUI !== true,
  // e.g. print/JSON mode or a child agent) the port reports "unavailable" and the
  // command stays blocked exactly as before. The grant is never inferred from the
  // model's text, the session mode, or an environment variable.
  pi.on("tool_call", async (event, ctx) => {
    if (event?.toolName !== "bash") {
      return undefined;
    }
    const command = event.input?.command;
    const confirm = async () => {
      if (ctx?.hasUI !== true || typeof ctx?.ui?.confirm !== "function") {
        return "unavailable";
      }
      // confirm() resolves false on timeout (docs/extensions.md:2876-2879), which
      // maps to "denied" below and therefore blocks; a throw propagates to the
      // guard, which turns it into a block naming the error.
      const answer = await ctx.ui.confirm(
        "Allow delivery action?",
        `The model wants to run a forbidden delivery action:\n\n${command}\n\nAllow this exact command to run?`
      );
      return answer === true ? "granted" : "denied";
    };
    // The guard returns a Promise when the confirm port is supplied, so the
    // await is mandatory: Pi must receive the resolved verdict, not a Promise.
    return await guardBashDeliveryCommand(command, { confirm });
  });

  // S3: autonomous ODD by default. When night mode is on (the default when
  // nightmode.json is missing), primary sessions get the autonomous Step 3 rule
  // appended to appendSystemPrompt (a string). Idempotent; children are skipped.
  pi.on("before_agent_start", async (event) => {
    if (process.env.GENTLE_PI_AGENTS_CHILD === "1") return undefined;
    const state = await readNightMode({ queueDir: autonomousQueueDir });
    if (state.mode !== "on") return undefined;
    const options = event?.systemPromptOptions;
    if (!options || typeof options !== "object") return undefined;
    const normalized = buildAutonomousOddPrompt().replace(/^\n+/, "");
    const current = typeof options.appendSystemPrompt === "string" ? options.appendSystemPrompt : "";
    if (!current.includes(normalized)) {
      options.appendSystemPrompt = current ? `${current}\n\n${normalized}` : normalized;
    }
    return undefined;
  });

  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("nightmode", {
      description: "Turn night mode on or off for the unattended queue (S2). Usage: /nightmode on|off [queueDir]",
      getArgumentCompletions(prefix) {
        const actions = ["on", "off"];
        const items = actions
          .filter((action) => action.startsWith(prefix))
          .map((action) => ({ value: action, label: action }));
        return items.length > 0 ? items : null;
      },
      async handler(args, ctx) {
        const tokens = typeof args === "string" ? args.trim().split(/\s+/) : [];
        const action = tokens[0];
        const queueDir = normalizeQueueDir(tokens[1] ?? DEFAULT_QUEUE_DIR);
        const ownerSessionId = resolveOwnerSessionId(undefined, ctx);
        if (ownerSessionId === null) {
          const message = "night mode needs an ownerSessionId";
          if (typeof ctx?.ui?.notify === "function") {
            ctx.ui.notify(message, "error");
          }
          return message;
        }
        const result = await setNightMode({
          queueDir,
          action,
          ownerSessionId,
        });
        const message = `Night mode ${result.mode} (queue: ${queueDir})`;
        if (typeof ctx?.ui?.notify === "function") {
          ctx.ui.notify(message, result.mode === "on" ? "info" : "warning");
        }
        return message;
      },
    });
  }
}
