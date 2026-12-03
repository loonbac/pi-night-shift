import os from "node:os";
import path from "node:path";
import { createRecord, listRecords, claimRecord, WORK_ITEM_STATES } from "./lib/queue/public.mjs";
import { checkRepositoryEligibility } from "./lib/eligibility/public.mjs";
import { assertOddNativeTopology } from "./lib/coordination/public.mjs";
import { buildNightPreamble } from "./lib/preamble/public.mjs";
import { buildOddUnitPlan } from "./lib/orchestration/public.mjs";
import { evaluateTaskClose } from "./lib/verification/public.mjs";
import { renderMorningReport } from "./lib/report/public.mjs";
import { runNightShift } from "./lib/runner/public.mjs";
import { setNightMode, createNightModeCheckpoint, normalizeQueueDir } from "./lib/nightmode/public.mjs";

const DEFAULT_FEATURE_DOC = "odd/tasks/night-shift.md";
const DEFAULT_QUEUE_DIR = path.join(os.homedir(), ".pi", "agent", "night-shift", "queue");

function resolveOwnerSessionId(ownerSessionId) {
  if (typeof ownerSessionId === "string" && ownerSessionId.trim().length > 0) {
    return ownerSessionId;
  }
  const env = process.env.PI_SESSION_ID;
  if (typeof env === "string" && env.trim().length > 0) {
    return env;
  }
  return null;
}

function ok(text, details) {
  return {
    content: [{ type: "text", text }],
    details,
  };
}

function fail(err) {
  const error = err?.name ?? "Error";
  const message = err?.message ?? String(err);
  return {
    content: [{ type: "text", text: `${error}: ${message}` }],
    details: { error, message },
    isError: true,
  };
}

function formatQueueList(items) {
  if (items.length === 0) return "No work items in queue.";
  return items
    .map((item) => `- ${item.id} [${item.state}] repo=${item.repositoryPath} owner=${item.ownerSessionId ?? "none"}`)
    .join("\n");
}

// Pi ESM extension entrypoint. Importing this module has zero side effects:
// no timers, no spawns, no I/O until a registered tool or command is called.
export default function register(pi) {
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
    async execute(_toolCallId, params) {
      try {
        const all = await listRecords({ queueDir: params.queueDir });
        const items = params.state ? all.filter((item) => item.state === params.state) : all;
        return ok(formatQueueList(items), { items, count: items.length });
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
    async execute(_toolCallId, params) {
      try {
        const report = renderMorningReport({
          runId: params.runId,
          startedAt: params.startedAt,
          finishedAt: params.finishedAt,
          items: params.items,
        });
        return ok(report, { runId: params.runId, itemCount: params.items.length, report });
      } catch (err) {
        return fail(err);
      }
    },
  });

  pi.registerTool({
    name: "night_shift_run",
    label: "Night Shift: Run Queue",
    description: "Run the unattended night-shift runner over a queue directory and return the morning report (S1-S25).",
    promptSnippet: "Execute queued night-shift work items and return the morning report.",
    parameters: {
      type: "object",
      properties: {
        queueDir: { type: "string", description: "Path to the queue directory" },
        ownerSessionId: { type: "string", description: "Session ID owning claimed items" },
        worktreeRoot: { type: "string", description: "Optional base directory for dedicated worktrees" },
        featureDocPath: { type: "string", description: "Canonical ODD feature doc path (odd/tasks/<name>.md)" },
        verificationCommand: {
          type: "object",
          description: "Optional explicit verification command",
          properties: {
            command: { type: "string" },
            args: { type: "array", items: { type: "string" } },
          },
          required: ["command"],
        },
        maxRepairRounds: { type: "number", description: "Maximum repair rounds per item (S10)" },
        inactivityTimeoutMs: { type: "number", description: "Inactivity timeout in ms per item (S10)" },
        maxDurationMs: {
          type: "number",
          description: "Optional wall-clock cap in ms per item; the item is blocked/failed at the cap even if active (S10). Defaults to 30 minutes (1800000).",
        },
        baseBranch: { type: "string", description: "Base branch for PR creation" },
        runId: { type: "string", description: "Optional run identifier" },
        piArgs: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional CLI arguments for spawned pi sessions (e.g. --model; headless flags like --print/-p are rejected by S5)",
        },
      },
      required: ["queueDir", "ownerSessionId"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params) {
      try {
        const result = await runNightShift(params);
        return ok(result.report, result);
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
    async execute(_toolCallId, params) {
      const ownerSessionId = resolveOwnerSessionId(params.ownerSessionId);
      if (ownerSessionId === null) {
        return fail(new Error("night mode needs an ownerSessionId"));
      }
      try {
        const queueDir = normalizeQueueDir(params.queueDir ?? DEFAULT_QUEUE_DIR);
        const result = await setNightMode({
          queueDir,
          action: params.action,
          ownerSessionId,
          startRunner: () =>
            runNightShift({
              queueDir,
              ownerSessionId,
              shouldContinue: createNightModeCheckpoint(queueDir),
            }),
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

  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("nightmode", {
      description: "Turn night mode on or off for the unattended queue (S2). Usage: /nightmode on|off [queueDir]",
      async handler(args, _ctx) {
        const tokens = typeof args === "string" ? args.trim().split(/\s+/) : [];
        const action = tokens[0];
        const queueDir = normalizeQueueDir(tokens[1] ?? DEFAULT_QUEUE_DIR);
        const ownerSessionId = resolveOwnerSessionId(undefined);
        if (ownerSessionId === null) {
          return "night mode needs an ownerSessionId";
        }
        const result = await setNightMode({
          queueDir,
          action,
          ownerSessionId,
          startRunner: () =>
            runNightShift({
              queueDir,
              ownerSessionId,
              shouldContinue: createNightModeCheckpoint(queueDir),
            }),
        });
        return `Night mode ${result.mode}`;
      },
    });

    pi.registerCommand("night-shift", {
      description: "Inspect pi-night-shift queue status or list available night-shift tools",
      async handler(args, ctx) {
        const queueDir = typeof args === "string" && args.trim().length > 0 ? args.trim() : null;
        const message = queueDir
          ? `pi-night-shift: ${(await listRecords({ queueDir })).length} item(s) in ${queueDir}`
          : "pi-night-shift tools: night_shift_enqueue, night_shift_list, night_shift_claim, " +
            "night_shift_check_eligibility, night_shift_plan_item, night_shift_verify_close, " +
            "night_shift_report, night_shift_run";
        if (typeof ctx?.ui?.notify === "function") {
          ctx.ui.notify(message, "info");
        }
        return message;
      },
    });
  }
}
