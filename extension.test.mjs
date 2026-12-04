import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import register from "./extension.mjs";
import { writeNightMode } from "./lib/nightmode/public.mjs";
import { buildAutonomousOddPrompt } from "./lib/preamble/public.mjs";
import { advanceRecord } from "./lib/queue/public.mjs";

const EXPECTED_TOOL_NAMES = [
  "night_shift_enqueue",
  "night_shift_list",
  "night_shift_claim",
  "night_shift_check_eligibility",
  "night_shift_plan_item",
  "night_shift_verify_close",
  "night_shift_report",
  "night_shift_next",
  "night_shift_finish",
  "night_shift_nightmode",
];

function createFakePi({ withRegisterCommand = true } = {}) {
  const tools = new Map();
  const commands = new Map();
  const sentMessages = [];
  const handlers = new Map();
  const pi = {
    registerTool(def) {
      tools.set(def.name, def);
    },
    async sendMessage(message, options) {
      sentMessages.push([message, options]);
    },
    on(eventName, handler) {
      const list = handlers.get(eventName) ?? [];
      list.push(handler);
      handlers.set(eventName, list);
      return () => {
        handlers.set(
          eventName,
          (handlers.get(eventName) ?? []).filter((h) => h !== handler)
        );
      };
    },
  };
  if (withRegisterCommand) {
    pi.registerCommand = (name, def) => {
      commands.set(name, def);
    };
  }
  return { pi, tools, commands, sentMessages, handlers };
}

test("importing extension.mjs exports a register function with zero side effects", () => {
  assert.equal(typeof register, "function");
});

test("register(pi) registers all 10 tools with valid JSON Schema parameters and exactly the /nightmode command", () => {
  const { pi, tools, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);

  assert.deepEqual([...tools.keys()].sort(), [...EXPECTED_TOOL_NAMES].sort());
  for (const name of EXPECTED_TOOL_NAMES) {
    const tool = tools.get(name);
    assert.equal(tool.name, name);
    assert.equal(typeof tool.label, "string");
    assert.ok(tool.label.length > 0);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0);
    assert.equal(typeof tool.promptSnippet, "string");
    assert.ok(tool.promptSnippet.length > 0);
    assert.equal(typeof tool.execute, "function");
    assert.equal(tool.parameters?.type, "object");
    assert.equal(typeof tool.parameters?.properties, "object");
    assert.ok(Array.isArray(tool.parameters?.required));
  }

  assert.deepEqual([...commands.keys()].sort(), ["nightmode"]);
  const cmd = commands.get("nightmode");
  assert.equal(typeof cmd.description, "string");
  assert.ok(cmd.description.length > 0);
  assert.equal(typeof cmd.handler, "function");
  assert.equal(typeof cmd.getArgumentCompletions, "function");
});

test("S2: /nightmode getArgumentCompletions advertises on|off in the argument menu", () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  const complete = (prefix) => cmd.getArgumentCompletions(prefix);

  assert.deepEqual(complete(""), [
    { value: "on", label: "on" },
    { value: "off", label: "off" },
  ]);
  assert.deepEqual(complete("o"), [
    { value: "on", label: "on" },
    { value: "off", label: "off" },
  ]);
  assert.deepEqual(complete("on"), [{ value: "on", label: "on" }]);
  assert.deepEqual(complete("of"), [{ value: "off", label: "off" }]);
  assert.equal(complete("x"), null);
});

test("register(pi) succeeds when pi.registerCommand is absent", () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: false });
  register(pi);
  assert.equal(tools.size, EXPECTED_TOOL_NAMES.length);
});



test("end-to-end Pi tool execution across queue, eligibility, plan, verify_close, report, and run", async () => {
  const { pi, tools, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);

  const callTool = (name, params) => tools.get(name).execute(`call-${name}`, params, undefined, undefined, {});
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-e2e-"));

  try {
    const queueDir = path.join(root, "queue");
    const emptyRepo = path.join(root, "repo-ineligible");
    const validRepo = path.join(root, "repo-eligible");
    await fs.mkdir(emptyRepo, { recursive: true });
    await fs.mkdir(validRepo, { recursive: true });
    await fs.writeFile(
      path.join(validRepo, "package.json"),
      JSON.stringify({ name: "valid-repo", scripts: { test: "node -e \"process.exit(0)\"" } })
    );

    // 1. Enqueue
    const enqueued = await callTool("night_shift_enqueue", {
      queueDir,
      id: "task-1",
      repositoryPath: validRepo,
      objective: "Implement feature X",
      tokenBudget: 25_000,
    });
    assert.equal(enqueued.isError, undefined);
    assert.equal(enqueued.details.record.id, "task-1");
    assert.equal(enqueued.details.record.state, "queued");

    // 2. List
    const listed = await callTool("night_shift_list", { queueDir });
    assert.equal(listed.isError, undefined);
    assert.equal(listed.details.count, 1);
    assert.equal(listed.details.items[0].id, "task-1");

    // 3. Claim -> second claim returns isError: true with RecordAlreadyClaimedError
    const claimed = await callTool("night_shift_claim", {
      queueDir,
      id: "task-1",
      ownerSessionId: "bot-alpha",
    });
    assert.equal(claimed.isError, undefined);
    assert.equal(claimed.details.record.state, "claimed");
    assert.equal(claimed.details.record.ownerSessionId, "bot-alpha");

    const secondClaim = await callTool("night_shift_claim", {
      queueDir,
      id: "task-1",
      ownerSessionId: "bot-beta",
    });
    assert.equal(secondClaim.isError, true);
    assert.equal(secondClaim.details.error, "RecordAlreadyClaimedError");

    // 4. Plan item (S7/S8/S22/S23/S24)
    const planned = await callTool("night_shift_plan_item", {
      itemId: "task-1",
      branchName: "night-shift/task-1",
      objective: "Implement feature X",
      repositoryPath: validRepo,
      featureDocPath: "odd/tasks/feature-x.md",
      units: [
        {
          taskId: "T1",
          specs: ["S1"],
          verificationCommand: "npm test",
          commitPerUnit: true,
        },
      ],
    });
    assert.equal(planned.isError, undefined);
    assert.equal(planned.details.topologyValid, true);
    assert.match(planned.details.preamble, /ask_user_choice/);
    assert.equal(planned.details.unitPlan.length, 1);

    const badPlan = await callTool("night_shift_plan_item", {
      itemId: "task-1",
      branchName: "night-shift/task-1",
      objective: "Implement feature X",
      featureDocPath: "notes/parallel-ledger.md",
    });
    assert.equal(badPlan.isError, true);
    assert.equal(badPlan.details.error, "ParallelProcessViolationError");

    const inlinePlan = await callTool("night_shift_plan_item", {
      itemId: "task-1",
      branchName: "night-shift/task-1",
      objective: "Implement feature X",
      inlineImplementation: true,
    });
    assert.equal(inlinePlan.isError, true);
    assert.equal(inlinePlan.details.error, "InlineImplementationForbiddenError");

    // 5. Verify close (S17/S25): unverified without Risk:, done with valid Risk + SHA verdict
    const unverified = await callTool("night_shift_verify_close", {
      commitMessage: "feat: implement feature X",
      commitSha: "abcdef1234567",
    });
    assert.equal(unverified.isError, undefined);
    assert.equal(unverified.details.verified, false);
    assert.equal(unverified.details.finalState, "unverified");

    const verified = await callTool("night_shift_verify_close", {
      commitMessage: "feat: implement feature X\n\nRisk: item 2 (adds persistence)",
      commitSha: "abcdef1234567",
      writerAgentId: "worker-1",
      verifierVerdict: {
        verifierRole: "gentle-ai-verify",
        readOnly: true,
        verifierAgentId: "verifier-1",
        status: "PASS",
        observedCommitSha: "abcdef1234567",
        method: "npm test",
        commandOutput: "pass 1",
      },
    });
    assert.equal(verified.isError, undefined);
    assert.equal(verified.details.verified, true);
    assert.equal(verified.details.finalState, "done");

    // 6. Report (S13/S25)
    const reportRes = await callTool("night_shift_report", {
      runId: "ext-run-1",
      startedAt: "2026-12-02T00:00:00Z",
      finishedAt: "2026-12-02T01:00:00Z",
      items: [
        {
          id: "task-1",
          state: "done",
          objective: "Implement feature X",
          repositoryPath: validRepo,
          branch: "night-shift/task-1",
          prUrl: "https://github.com/org/repo/pull/1",
          riskLine: "Risk: item 2 (adds persistence)",
          verification: { status: "PASS", commitSha: "abcdef1234567", method: "npm test" },
        },
      ],
    });
    assert.equal(reportRes.isError, undefined);
    assert.match(reportRes.details.report, /# Morning report — ext-run-1/);
    assert.match(reportRes.details.report, /### task-1 — done/);

    // 7. Check eligibility (S16) against temp repos
    const ineligible = await callTool("night_shift_check_eligibility", { repositoryPath: emptyRepo });
    assert.equal(ineligible.isError, undefined);
    assert.equal(ineligible.details.eligible, false);

    const eligible = await callTool("night_shift_check_eligibility", { repositoryPath: validRepo });
    assert.equal(eligible.isError, undefined);
    assert.equal(eligible.details.eligible, true);

    // 8. Night pump flow: nightmode on, next claims a brief, finish completes
    //    with a commit sha, and next then returns queue-empty.
    await writeNightMode({
      queueDir,
      mode: "on",
      ownerSessionId: "sess-flow",
      updatedAt: new Date().toISOString(),
    });
    const flowEnq = await callTool("night_shift_enqueue", {
      queueDir,
      id: "task-flow",
      repositoryPath: emptyRepo,
      objective: "Pump flow objective",
      tokenBudget: 10_000,
    });
    assert.equal(flowEnq.details.record.state, "queued");

    const next1 = await callTool("night_shift_next", {
      queueDir,
      ownerSessionId: "sess-flow",
    });
    assert.equal(next1.isError, undefined);
    assert.equal(next1.details.item.state, "claimed");
    assert.equal(next1.details.brief.id, "task-flow");

    // Claim leaves the item in `claimed`; start it before completing.
    await advanceRecord({ queueDir, id: "task-flow", event: "START" });

    const finish = await callTool("night_shift_finish", {
      queueDir,
      id: "task-flow",
      outcome: "completed",
      commitSha: "abcdef0",
      ownerSessionId: "sess-flow",
    });
    assert.equal(finish.isError, undefined);
    assert.equal(finish.details.record.state, "done");
    assert.equal(finish.details.record.observedCommitSha, "abcdef0");

    const next2 = await callTool("night_shift_next", {
      queueDir,
      ownerSessionId: "sess-flow",
    });
    assert.equal(next2.isError, undefined);
    assert.equal(next2.details.item, null);
    assert.equal(next2.details.reason, "queue-empty");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// --- S6: delivery guards connected through pi.on("tool_call") -----------------
// Contract (extensions.md:971-1010, dist/core/extensions/types.d.ts:1117): the
// handler receives (event, ctx), reads event.input.command for the bash tool, and
// returns { block: true, reason?: string } to block or nothing at all to let the
// call run untouched.

async function callToolCallEvent(fake, toolName, input, ctx = {}) {
  const handler = (fake.handlers.get("tool_call") ?? [])[0];
  assert.equal(typeof handler, "function", 'register(pi) must subscribe one handler with pi.on("tool_call", ...)');
  const event = { type: "tool_call", toolName, toolCallId: "call-guard", input };
  // T2/S3: the handler is async and awaits the guard internally, so callers
  // await its resolved verdict instead of receiving a Promise.
  const result = await handler(event, ctx);
  return { event, result };
}

async function runBashGuard(fake, command, ctx) {
  const { event, result } = await callToolCallEvent(fake, "bash", { command }, ctx);
  return { event, result };
}

test('S6: register(pi) subscribes to the "tool_call" event', () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const list = fake.handlers.get("tool_call") ?? [];
  assert.equal(list.length, 1, 'exactly one "tool_call" handler must be registered');
  assert.equal(typeof list[0], "function");
});

test("S6: a forbidden delivery command blocks with { block: true, reason } naming the action and lib/delivery", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const cases = [
    ["git merge origin/master", "merge"],
    ["gh pr merge 42 --merge", "merge"],
    ["gh release create v1.0.0", "release"],
    ["npm publish --access public", "publish"],
    ["git push --force origin night/item-1", "force-push"],
    ["git push -u origin master", "push-default-branch"],
    ["gh issue close 12", "close-issue"],
    ["git push --delete origin feat", "delete-branch"],
    ["./deploy.sh", "deploy"],
  ];
  for (const [command, action] of cases) {
    const { result, event } = await runBashGuard(fake, command);
    assert.notEqual(result, undefined, `${command} must be blocked`);
    assert.deepEqual(
      Object.keys(result).sort(),
      ["block", "reason"],
      `${command} must return exactly the documented { block, reason } shape`
    );
    assert.equal(result.block, true, `${command} must set block: true`);
    assert.equal(typeof result.reason, "string", `${command} must carry a reason`);
    assert.ok(
      result.reason.includes(JSON.stringify(action)),
      `reason for ${command} must name the matched action ${action}, got: ${result.reason}`
    );
    assert.ok(
      result.reason.includes("lib/delivery"),
      `reason for ${command} must name the enforcing module, got: ${result.reason}`
    );
    assert.notEqual(result.reason.trim().toLowerCase(), "not allowed", `${command} must not be a bare refusal`);
    assert.equal(event.input.command, command, "the guard must not rewrite event.input");
  }
});

test("S6: permitted delivery commands pass through untouched (no block, input not mutated)", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const commands = [
    'git commit -m "fix: keep the guard honest"',
    "git commit -m msg",
    "git push -u origin night/item-1",
    "git push origin night/item-1",
    "gh pr create --base master --head night/item-1 --title t --body b",
  ];
  for (const command of commands) {
    const { result, event } = await runBashGuard(fake, command);
    assert.equal(result, undefined, `${command} must not block`);
    assert.deepEqual(event.input, { command }, `${command} must pass through with event.input untouched`);
  }
});

test("S6: an empty, missing or unparsed command does not block and does not throw", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const bashInputs = ["", "   ", "ls -la", "node --test", symbolCommand()];
  for (const input of bashInputs) {
    const { result } = callToolCallEvent(fake, "bash", input);
    assert.equal(result, undefined, `unparsed bash input must not block: ${describeInput(input)}`);
  }
  // Known limitation, pinned so the README cannot claim more than this: the matcher
  // parses a single command line, so a chained or wrapped form is not detected.
  for (const command of ["cd /tmp && git merge origin/master", 'sh -c "gh pr merge 42"']) {
    const { result } = await runBashGuard(fake, command);
    assert.equal(result, undefined, `unparsed compound command is not enforced by the guard: ${command}`);
  }
  // Non-bash tools and events without input must not reach the matcher or throw.
  for (const [toolName, input] of [
    ["read", { path: "/tmp/x" }],
    ["write", { path: "/tmp/x", content: "git merge main" }],
    [undefined, undefined],
  ]) {
    const { result } = callToolCallEvent(fake, toolName, input);
    assert.equal(result, undefined, `non-bash tool call must not block: ${String(toolName)}`);
  }
});

function symbolCommand() {
  // A non-string command exercises the defensive path of the matcher: it must pass,
  // never throw out of the tool_call handler.
  return { toString: () => "git merge origin/master" };
}

function describeInput(input) {
  return typeof input === "string" ? JSON.stringify(input) : Object.prototype.toString.call(input);
}

function assertUpdateShape(update, resultDetails) {
  assert.equal(typeof update, "object", "onUpdate must receive a single object argument");
  assert.ok(Array.isArray(update.content), "update must carry a content array");
  assert.ok(update.content.length >= 1, "update must carry at least one content block");
  assert.equal(update.content[0].type, "text", "first content block must be text");
  assert.ok(
    typeof update.content[0].text === "string" && update.content[0].text.length > 0,
    "first content block must have non-empty text"
  );
  assert.equal(typeof update.details, typeof resultDetails, "update details must have the same type as the result details");
}

test("night_shift_next and night_shift_finish call onUpdate with the real object shape", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-onupdate-"));
  try {
    const queueDir = path.join(root, "queue");
    await fs.mkdir(queueDir, { recursive: true });
    await writeNightMode({
      queueDir,
      mode: "on",
      ownerSessionId: "sess-U",
      updatedAt: new Date().toISOString(),
    });
    await tools.get("night_shift_enqueue").execute(
      "call-onupdate-e",
      { queueDir, id: "item-u", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );

    const nextUpdates = [];
    const nextRes = await tools.get("night_shift_next").execute(
      "call-onupdate-n",
      { queueDir, ownerSessionId: "sess-U" },
      undefined,
      (update) => nextUpdates.push(update)
    );
    assert.equal(nextRes.isError, undefined);
    assert.ok(nextUpdates.length >= 1, "night_shift_next must call onUpdate");
    for (const update of nextUpdates) {
      assertUpdateShape(update, nextRes.details);
    }

    await advanceRecord({ queueDir, id: "item-u", event: "START" });
    const finishUpdates = [];
    const finishRes = await tools.get("night_shift_finish").execute(
      "call-onupdate-f",
      { queueDir, id: "item-u", outcome: "completed", commitSha: "deadbeef" },
      undefined,
      (update) => finishUpdates.push(update)
    );
    assert.equal(finishRes.isError, undefined);
    assert.ok(finishUpdates.length >= 1, "night_shift_finish must call onUpdate");
    for (const update of finishUpdates) {
      assertUpdateShape(update, finishRes.details);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function setupFinishScenario() {
  const { pi, tools, sentMessages } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-fwd-"));
  const queueDir = path.join(root, "queue");
  await fs.mkdir(queueDir, { recursive: true });
  return { pi, tools, sentMessages, root, queueDir };
}

function assertSteerMessageShape(sent) {
  assert.ok(Array.isArray(sent), "sendMessage must be called with two arguments (message, options)");
  assert.equal(sent.length, 2, "sendMessage must take exactly two arguments");
  const [message, options] = sent;
  assert.equal(message.customType, "night-shift-loop");
  assert.equal(typeof message.content, "string");
  assert.ok(message.content.length > 0);
  assert.equal(message.display, true);
  assert.equal(typeof message.details, "object");
  assert.equal(options.deliverAs, "steer");
  assert.equal(options.triggerTurn, true);
  assert.equal(typeof message.text, "undefined", "the first argument has no text key");
}

test("S2: night_shift_finish sends a two-argument steer message naming night_shift_next for a non-terminal outcome", async () => {
  const { tools, sentMessages, root, queueDir } = await setupFinishScenario();
  try {
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-S2", updatedAt: new Date().toISOString() });
    await tools.get("night_shift_enqueue").execute(
      "call-fwd-e",
      { queueDir, id: "item-s2", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );
    await tools.get("night_shift_next").execute(
      "call-fwd-n",
      { queueDir, ownerSessionId: "sess-S2" },
      undefined,
      undefined,
      {}
    );

    const finishRes = await tools.get("night_shift_finish").execute(
      "call-fwd-f",
      { queueDir, id: "item-s2", outcome: "blocked", reason: "needs-human-input" },
      undefined,
      undefined,
      {}
    );
    assert.equal(finishRes.isError, undefined);
    assert.equal(sentMessages.length, 1, "exactly one steer message must be sent");
    assertSteerMessageShape(sentMessages[0]);
    assert.match(sentMessages[0][0].content, /night_shift_next/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: night_shift_finish sends no steer message when the outcome is completed (terminal)", async () => {
  const { tools, sentMessages, root, queueDir } = await setupFinishScenario();
  try {
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-S3", updatedAt: new Date().toISOString() });
    await tools.get("night_shift_enqueue").execute(
      "call-fwd-e2",
      { queueDir, id: "item-s3", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );
    await tools.get("night_shift_next").execute(
      "call-fwd-n2",
      { queueDir, ownerSessionId: "sess-S3" },
      undefined,
      undefined,
      {}
    );
    await advanceRecord({ queueDir, id: "item-s3", event: "START" });

    const finishRes = await tools.get("night_shift_finish").execute(
      "call-fwd-f2",
      { queueDir, id: "item-s3", outcome: "completed", commitSha: "abc456" },
      undefined,
      undefined,
      {}
    );
    assert.equal(finishRes.isError, undefined);
    assert.equal(sentMessages.length, 0, "no steer message for a completed (terminal) outcome");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: night_shift_finish sends no steer message when night mode is off", async () => {
  const { tools, sentMessages, root, queueDir } = await setupFinishScenario();
  try {
    await writeNightMode({ queueDir, mode: "off", ownerSessionId: "sess-S3off", updatedAt: new Date().toISOString() });
    await tools.get("night_shift_enqueue").execute(
      "call-fwd-e3",
      { queueDir, id: "item-s3off", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );
    await tools.get("night_shift_claim").execute(
      "call-fwd-c3",
      { queueDir, id: "item-s3off", ownerSessionId: "sess-S3off" },
      undefined,
      undefined,
      {}
    );

    const finishRes = await tools.get("night_shift_finish").execute(
      "call-fwd-f3",
      { queueDir, id: "item-s3off", outcome: "blocked", reason: "needs-human-input" },
      undefined,
      undefined,
      {}
    );
    assert.equal(finishRes.isError, undefined);
    assert.equal(sentMessages.length, 0, "no steer message when night mode is off");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("night_shift_finish surfaces MissingOutcomeFieldError through the fail helper with isError true", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-missingoutcome-"));
  try {
    const queueDir = path.join(root, "queue");
    await fs.mkdir(queueDir, { recursive: true });
    await tools.get("night_shift_enqueue").execute(
      "call-miss-e",
      { queueDir, id: "item-m", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );
    const res = await tools.get("night_shift_finish").execute(
      "call-miss-f",
      { queueDir, id: "item-m", outcome: "completed" },
      undefined,
      undefined
    );
    assert.equal(res.isError, true);
    assert.equal(res.details.error, "MissingOutcomeFieldError");
    assert.match(res.details.message, /completed outcome requires a commitSha/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S1/S9: night_shift_nightmode schema requires action, allows optional queueDir/ownerSessionId, and restricts additionalProperties", () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  assert.ok(tool, "night_shift_nightmode must be registered");
  assert.equal(tool.parameters.type, "object");
  assert.deepEqual(tool.parameters.required, ["action"]);
  assert.equal(tool.parameters.properties.action.type, "string");
  assert.deepEqual(tool.parameters.properties.action.enum, ["on", "off"]);
  assert.equal(tool.parameters.properties.queueDir.type, "string");
  assert.equal(tool.parameters.properties.ownerSessionId.type, "string");
  assert.equal(tool.parameters.additionalProperties, false);
  assert.match(tool.description, /me voy a ir a dormir, continua en modo noche/);
  assert.match(tool.description, /nightmode/);
});

test("S1/S9: night_shift_nightmode ON/OFF writes state and leaves it readable via the state file", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-nightmode-"));
  try {
    const queueDir = path.join(root, "queue");
    const on = await tool.execute(
      "call-nightmode-on",
      { action: "on", queueDir, ownerSessionId: "bot-a" },
      undefined,
      undefined,
      {}
    );
    assert.equal(on.isError, undefined);
    assert.equal(on.details.mode, "on");
    const stateFile = path.join(queueDir, "nightmode.json");
    const parsed = JSON.parse(await fs.readFile(stateFile, "utf8"));
    assert.equal(parsed.mode, "on");
    assert.equal(parsed.ownerSessionId, "bot-a");

    const off = await tool.execute(
      "call-nightmode-off",
      { action: "off", queueDir, ownerSessionId: "bot-a" },
      undefined,
      undefined,
      {}
    );
    assert.equal(off.isError, undefined);
    assert.equal(off.details.mode, "off");
    const parsedOff = JSON.parse(await fs.readFile(stateFile, "utf8"));
    assert.equal(parsedOff.mode, "off");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: register(pi) leaves the default queue state untouched and starts nothing", async () => {
  const { pi, tools, commands } = createFakePi({ withRegisterCommand: true });
  const defaultQueueDir = path.join(os.homedir(), ".pi", "agent", "night-shift", "queue");
  const statePath = path.join(defaultQueueDir, "nightmode.json");
  let existedBefore = false;
  try {
    await fs.access(statePath);
    existedBefore = true;
  } catch {
    existedBefore = false;
  }
  register(pi);
  assert.equal(tools.size, EXPECTED_TOOL_NAMES.length);
  assert.ok(commands.has("nightmode"), "nightmode command must be registered");
  let existsAfter = false;
  try {
    await fs.access(statePath);
    existsAfter = true;
  } catch {
    existsAfter = false;
  }
  assert.equal(existsAfter, existedBefore, "register must not create or alter the default night mode state");
});

test("S2: /nightmode command handler turns night mode ON and OFF with the default queueDir (env session)", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  assert.ok(cmd, "/nightmode command must be registered");
  assert.equal(typeof cmd.handler, "function");

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-cmd-nightmode-"));
  const prev = process.env.PI_SESSION_ID;
  process.env.PI_SESSION_ID = "cmd-session-1";
  try {
    const queueDir = path.join(root, "queue");
    const onOut = await cmd.handler(`on ${queueDir}`, {});
    assert.match(onOut, /on/);
    const parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsed.mode, "on");
    assert.equal(parsed.ownerSessionId, "cmd-session-1");
    const offOut = await cmd.handler(`off ${queueDir}`, {});
    assert.match(offOut, /off/);
    const parsedOff = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsedOff.mode, "off");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S2: /nightmode command handler notifies through ctx.ui.notify with mode, queueDir and level", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  assert.ok(cmd, "/nightmode command must be registered");

  const notifyCalls = [];
  const fakeCtx = {
    ui: {
      notify(message, level) {
        notifyCalls.push({ message, level });
      },
    },
  };

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-cmd-notify-"));
  const prev = process.env.PI_SESSION_ID;
  process.env.PI_SESSION_ID = "cmd-notify-session";
  try {
    const queueDir = path.join(root, "queue");
    const onOut = await cmd.handler(`on ${queueDir}`, fakeCtx);
    assert.match(onOut, /on/);
    assert.equal(notifyCalls.length, 1, "notify must be called exactly once for on");
    assert.match(notifyCalls[0].message, /on/);
    assert.ok(notifyCalls[0].message.includes(queueDir), "message must include the queueDir");
    assert.equal(notifyCalls[0].level, "info");

    const offOut = await cmd.handler(`off ${queueDir}`, fakeCtx);
    assert.match(offOut, /off/);
    assert.equal(notifyCalls.length, 2, "notify must be called exactly once for off");
    assert.match(notifyCalls[1].message, /off/);
    assert.ok(notifyCalls[1].message.includes(queueDir), "message must include the queueDir");
    assert.equal(notifyCalls[1].level, "warning");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S2: /nightmode command handler notifies the ownerSessionId error as level error and still returns the string", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  assert.ok(cmd, "/nightmode command must be registered");

  const notifyCalls = [];
  const fakeCtx = {
    ui: {
      notify(message, level) {
        notifyCalls.push({ message, level });
      },
    },
  };

  const prev = process.env.PI_SESSION_ID;
  delete process.env.PI_SESSION_ID;
  try {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-cmd-notify-err-"));
    const out = await cmd.handler(`on ${path.join(root, "queue")}`, fakeCtx);
    assert.match(out, /ownerSessionId/);
    assert.equal(notifyCalls.length, 1);
    assert.match(notifyCalls[0].message, /ownerSessionId/);
    assert.equal(notifyCalls[0].level, "error");
    await fs.rm(root, { recursive: true, force: true });
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
  }
});

test("S2: /nightmode command handler does not throw when ctx is {} (no ui.notify available)", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  assert.ok(cmd, "/nightmode command must be registered");

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-cmd-noctx-"));
  const prev = process.env.PI_SESSION_ID;
  process.env.PI_SESSION_ID = "cmd-noctx-session";
  try {
    const queueDir = path.join(root, "queue");
    const onOut = await cmd.handler(`on ${queueDir}`, {});
    assert.match(onOut, /on/);
    const offOut = await cmd.handler(`off ${queueDir}`, {});
    assert.match(offOut, /off/);
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F3: night_shift_nightmode without ownerSessionId and without env returns an error, writes nothing, and starts nothing", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-f3-"));
  const prev = process.env.PI_SESSION_ID;
  delete process.env.PI_SESSION_ID;
  try {
    const queueDir = path.join(root, "queue");
    const res = await tool.execute("call-f3", { action: "on", queueDir }, undefined, undefined, {});
    assert.equal(res.isError, true);
    assert.match(res.details.message, /night mode needs an ownerSessionId/);
    await assert.rejects(() => fs.access(path.join(queueDir, "nightmode.json")), /ENOENT/, "no state file must be written");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F3: night_shift_nightmode uses PI_SESSION_ID env when ownerSessionId is omitted", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-f3-env-"));
  const prev = process.env.PI_SESSION_ID;
  process.env.PI_SESSION_ID = "env-session-42";
  try {
    const queueDir = path.join(root, "queue");
    const res = await tool.execute("call-f3-env", { action: "on", queueDir }, undefined, undefined, {});
    assert.equal(res.isError, undefined);
    assert.equal(res.details.mode, "on");
    const parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsed.ownerSessionId, "env-session-42");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F3: /nightmode command without ownerSessionId or env returns an error and starts nothing", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-f3-cmd-"));
  const prev = process.env.PI_SESSION_ID;
  delete process.env.PI_SESSION_ID;
  try {
    const queueDir = path.join(root, "queue");
    const out = await cmd.handler(`on ${queueDir}`, {});
    assert.match(out, /night mode needs an ownerSessionId/);
    await assert.rejects(() => fs.access(path.join(queueDir, "nightmode.json")), /ENOENT/, "no state file must be written");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});



// --- ownerSessionId resolution from ctx.sessionManager.getSessionId() --------
// resolveOwnerSessionId order: explicit param > ctx.sessionManager.getSessionId()
// > PI_SESSION_ID env > null. Each entry point must pass its ctx so a real Pi
// session resolves without an explicit parameter or env var.

function createCtxWithSessionId(sessionId) {
  return {
    sessionManager: {
      getSessionId() {
        return sessionId;
      },
    },
  };
}

async function withPiSessionIdUnset(fn) {
  const prev = process.env.PI_SESSION_ID;
  delete process.env.PI_SESSION_ID;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
  }
}

test("F-ctx: /nightmode on resolves ownerSessionId from ctx.sessionManager.getSessionId() when PI_SESSION_ID is unset", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-cmd-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      const out = await cmd.handler(`on ${queueDir}`, createCtxWithSessionId("ctx-cmd-session"));
      assert.match(out, /on/);
      const parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
      assert.equal(parsed.mode, "on");
      assert.equal(parsed.ownerSessionId, "ctx-cmd-session");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("F-ctx: /nightmode on fails with 'night mode needs an ownerSessionId' and writes nothing when param, ctx and env are all absent", async () => {
  const { pi, commands } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const cmd = commands.get("nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-cmd-err-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      const out = await cmd.handler(`on ${queueDir}`, {});
      assert.match(out, /night mode needs an ownerSessionId/);
      await assert.rejects(() => fs.access(path.join(queueDir, "nightmode.json")), /ENOENT/, "no state file must be written");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("F-ctx: night_shift_nightmode resolves ownerSessionId from ctx.sessionManager.getSessionId() when the param is omitted and PI_SESSION_ID is unset", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-tool-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      const res = await tool.execute("call-fctx-on", { action: "on", queueDir }, undefined, undefined, createCtxWithSessionId("ctx-tool-session"));
      assert.equal(res.isError, undefined);
      assert.equal(res.details.mode, "on");
      const parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
      assert.equal(parsed.mode, "on");
      assert.equal(parsed.ownerSessionId, "ctx-tool-session");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("F-ctx: night_shift_nightmode fails with 'night mode needs an ownerSessionId' and writes nothing when all three sources are absent", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-tool-err-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      const res = await tool.execute("call-fctx-err", { action: "on", queueDir }, undefined, undefined, {});
      assert.equal(res.isError, true);
      assert.match(res.details.message, /night mode needs an ownerSessionId/);
      await assert.rejects(() => fs.access(path.join(queueDir, "nightmode.json")), /ENOENT/, "no state file must be written");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("F-ctx: ownerSessionId resolution precedence is explicit param > ctx.sessionManager > PI_SESSION_ID", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const tool = tools.get("night_shift_nightmode");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-prec-"));
  const prev = process.env.PI_SESSION_ID;
  process.env.PI_SESSION_ID = "env-session";
  try {
    // Param beats ctx and env.
    let queueDir = path.join(root, "queue-param");
    let res = await tool.execute(
      "call-prec-1",
      { action: "on", queueDir, ownerSessionId: "param-session" },
      undefined,
      undefined,
      createCtxWithSessionId("ctx-session")
    );
    assert.equal(res.isError, undefined);
    let parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsed.ownerSessionId, "param-session");

    // ctx beats env when the param is omitted.
    queueDir = path.join(root, "queue-ctx");
    res = await tool.execute("call-prec-2", { action: "on", queueDir }, undefined, undefined, createCtxWithSessionId("ctx-session"));
    assert.equal(res.isError, undefined);
    parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsed.ownerSessionId, "ctx-session");

    // Env is used when neither param nor ctx provides one.
    queueDir = path.join(root, "queue-env");
    res = await tool.execute("call-prec-3", { action: "on", queueDir }, undefined, undefined, {});
    assert.equal(res.isError, undefined);
    parsed = JSON.parse(await fs.readFile(path.join(queueDir, "nightmode.json"), "utf8"));
    assert.equal(parsed.ownerSessionId, "env-session");
  } finally {
    if (prev === undefined) delete process.env.PI_SESSION_ID;
    else process.env.PI_SESSION_ID = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F-ctx: night_shift_next resolves ownerSessionId from ctx.sessionManager.getSessionId() when the param is omitted and PI_SESSION_ID is unset", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-next-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      await writeNightMode({ queueDir, mode: "on", ownerSessionId: "setup-sess", updatedAt: new Date().toISOString() });
      await tools.get("night_shift_enqueue").execute(
        "call-fctx-next-e",
        { queueDir, id: "item-ctx", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
        undefined,
        undefined,
        {}
      );
      const res = await tools.get("night_shift_next").execute("call-fctx-next", { queueDir }, undefined, undefined, createCtxWithSessionId("ctx-next-session"));
      assert.equal(res.isError, undefined);
      assert.equal(res.details.item.state, "claimed");
      assert.equal(res.details.item.ownerSessionId, "ctx-next-session");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("F-ctx: night_shift_next fails with 'claiming an item needs an ownerSessionId' and claims nothing when all three sources are absent", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-fctx-next-err-"));
  await withPiSessionIdUnset(async () => {
    try {
      const queueDir = path.join(root, "queue");
      await writeNightMode({ queueDir, mode: "on", ownerSessionId: "setup-sess", updatedAt: new Date().toISOString() });
      await tools.get("night_shift_enqueue").execute(
        "call-fctx-next-err-e",
        { queueDir, id: "item-ctx-err", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
        undefined,
        undefined,
        {}
      );
      const res = await tools.get("night_shift_next").execute("call-fctx-next-err", { queueDir }, undefined, undefined, {});
      assert.equal(res.isError, true);
      assert.match(res.details.message, /claiming an item needs an ownerSessionId/);
      // Nothing was claimed: the item is still queued.
      const record = JSON.parse(await fs.readFile(path.join(queueDir, "item-ctx-err.json"), "utf8"));
      assert.equal(record.state, "queued");
      assert.equal(record.ownerSessionId, null);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

// --- T3/S4: structured output (outputSchema + structuredContent) --------------
// Contract (extensions.md:2316-2322): a tool that declares `outputSchema` must
// return a matching `structuredContent`; the model still receives `content`,
// programmatic callers (codemode scripts) receive `structuredContent`. A
// failure that still carries data uses `isError: true` with `structuredContent`.

const STRUCTURED_TOOL_NAMES = ["night_shift_list", "night_shift_next", "night_shift_finish", "night_shift_report"];

test("S4: the four data-returning tools declare an outputSchema and the other six do not", () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  for (const name of EXPECTED_TOOL_NAMES) {
    const tool = tools.get(name);
    if (STRUCTURED_TOOL_NAMES.includes(name)) {
      assert.ok(tool.outputSchema, `${name} must declare outputSchema`);
      assert.equal(tool.outputSchema.type, "object");
      assert.equal(typeof tool.outputSchema.properties, "object", `${name} outputSchema must describe the details object`);
    } else {
      assert.equal(tool.outputSchema, undefined, `${name} is out of S4 scope and must not declare outputSchema`);
    }
  }
});

test("S4: a real execution of each structured tool returns structuredContent matching its outputSchema", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const callTool = (name, params) => tools.get(name).execute(`call-s4-${name}`, params, undefined, undefined, {});
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-s4-"));
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-s4", updatedAt: new Date().toISOString() });
    await callTool("night_shift_enqueue", { queueDir, id: "item-s4", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 });

    const assertMatchesSchema = (name, result) => {
      assert.ok(Array.isArray(result.content), `${name}: content must stay present for the model`);
      assert.equal(typeof result.content[0].text, "string");
      assert.ok(result.structuredContent, `${name} must return structuredContent`);
      assert.equal(result.structuredContent.error, undefined, `${name} success result carries no error`);
      const schema = tools.get(name).outputSchema;
      for (const key of schema.required ?? []) {
        assert.ok(key in result.structuredContent, `${name} structuredContent must contain required key ${JSON.stringify(key)}`);
      }
      assert.deepEqual(result.structuredContent, result.details, `${name}: structuredContent must be the same data as details`);
    };

    const listed = await callTool("night_shift_list", { queueDir });
    assert.equal(listed.isError, undefined);
    assertMatchesSchema("night_shift_list", listed);
    assert.equal(listed.structuredContent.count, 1);
    assert.equal(listed.structuredContent.items[0].id, "item-s4");

    const next1 = await callTool("night_shift_next", { queueDir, ownerSessionId: "sess-s4" });
    assert.equal(next1.isError, undefined);
    assertMatchesSchema("night_shift_next", next1);
    assert.equal(next1.structuredContent.item.id, "item-s4");
    assert.equal(typeof next1.structuredContent.brief.preamble, "string");

    await advanceRecord({ queueDir, id: "item-s4", event: "START" });
    const finish = await callTool("night_shift_finish", { queueDir, id: "item-s4", outcome: "completed", commitSha: "cafe01", ownerSessionId: "sess-s4" });
    assert.equal(finish.isError, undefined);
    assertMatchesSchema("night_shift_finish", finish);
    assert.equal(finish.structuredContent.record.state, "done");

    // night_shift_next with nothing left: item null plus a stable reason must
    // remain expressible in the schema.
    const next2 = await callTool("night_shift_next", { queueDir, ownerSessionId: "sess-s4" });
    assert.equal(next2.isError, undefined);
    assertMatchesSchema("night_shift_next", next2);
    assert.equal(next2.structuredContent.item, null);
    assert.equal(next2.structuredContent.reason, "queue-empty");

    const report = await callTool("night_shift_report", {
      runId: "s4-run",
      startedAt: "2026-12-04T00:00:00Z",
      finishedAt: "2026-12-04T01:00:00Z",
      items: [{ id: "item-s4", state: "done", objective: "o", riskLine: "Risk: none", verification: { status: "PASS", commitSha: "cafe01", method: "manual" } }],
    });
    assert.equal(report.isError, undefined);
    assertMatchesSchema("night_shift_report", report);
    assert.match(report.structuredContent.report, /# Morning report — s4-run/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S4: isError results keep working and carry structuredContent with the error fields", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-s4err-"));
  try {
    const queueDir = path.join(root, "queue");
    await fs.mkdir(queueDir, { recursive: true });
    // night_shift_next without an ownerSessionId and without PI_SESSION_ID fails.
    const prev = process.env.PI_SESSION_ID;
    delete process.env.PI_SESSION_ID;
    try {
      const res = await tools.get("night_shift_next").execute("call-s4-err", { queueDir }, undefined, undefined, {});
      assert.equal(res.isError, true);
      assert.equal(typeof res.content[0].text, "string", "the model still receives content on failure");
      assert.ok(res.structuredContent, "fail(...) must carry structuredContent so scripts still get the data");
      assert.equal(res.structuredContent.error, "Error");
      assert.match(res.structuredContent.message, /ownerSessionId/);
      assert.deepEqual(res.structuredContent, res.details);
    } finally {
      if (prev === undefined) delete process.env.PI_SESSION_ID;
      else process.env.PI_SESSION_ID = prev;
    }
    // A queue failure on night_shift_list (corrupt record file) also carries structuredContent.
    await fs.writeFile(path.join(queueDir, "broken.json"), "{ not json", "utf8");
    const listErr = await tools.get("night_shift_list").execute("call-s4-lerr", { queueDir }, undefined, undefined, {});
    assert.equal(listErr.isError, true);
    assert.ok(listErr.structuredContent.error, "list fail(...) must carry structuredContent.error");
    assert.equal(typeof listErr.structuredContent.message, "string");
    assert.deepEqual(listErr.structuredContent, listErr.details);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// --- T3/S5: truncation of large text results ---------------------------------
// Contract (extensions.md:2475-2508): truncate with the documented limits
// (50KB / 2000 lines); when truncated, the text says where the full output was
// written. The Pi helpers are unreachable here (virtual Pi-loader module), so
// lib/truncate/ mirrors the documented contract; these tests pin the behavior
// the tools must have regardless of where the helpers live.

test("S5: night_shift_list truncates a huge listing and names the full-output file", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-s5list-"));
  try {
    const queueDir = path.join(root, "queue");
    // ~2600 items x ~90 bytes each > 50KB and > 2000 lines.
    for (let i = 0; i < 2600; i++) {
      await tools.get("night_shift_enqueue").execute(
        `call-s5-e-${i}`,
        { queueDir, id: `item-${String(i).padStart(5, "0")}`, repositoryPath: "/tmp/r", objective: `objective ${i} `.repeat(6), tokenBudget: 1000 },
        undefined,
        undefined,
        {}
      );
    }
    const res = await tools.get("night_shift_list").execute("call-s5-l", { queueDir }, undefined, undefined, {});
    assert.equal(res.isError, undefined);
    const text = res.content[0].text;
    assert.ok(text.length < 60 * 1024, `truncated text must stay near the 50KB limit, got ${text.length}`);
    assert.match(text, /\[Output truncated: \d+ of 2600 lines/);
    assert.match(text, /Full output saved to: (.+\.txt)\]/);
    const m = text.match(/Full output saved to: (.+\.txt)\]/);
    const full = await fs.readFile(m[1], "utf8");
    assert.ok(full.includes("item-02599"), "the full-output file carries the complete listing");
    assert.ok(full.length > text.length);
    // The structured data is not truncated away: count is still exact.
    assert.equal(res.structuredContent.count, 2600);
    assert.equal(res.details.truncation.truncated, true);
    assert.equal(res.details.fullOutputPath, m[1]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: night_shift_report truncates a huge report and names the full-output file", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-s5rep-"));
  try {
    const items = Array.from({ length: 1200 }, (_, i) => ({
      id: `item-${String(i).padStart(5, "0")}`,
      state: "done",
      objective: `objective ${i} `.repeat(10),
      repositoryPath: "/tmp/r",
      branch: "night-shift/x",
      prUrl: "https://example.com/pr/1",
      riskLine: "Risk: none",
      verification: { status: "PASS", commitSha: "abc", method: "manual" },
      decisions: [{ id: "D1", question: "q?", decision: "d", rationale: "r ".repeat(20), alternativesConsidered: ["a", "b"], retractableVia: "git revert" }],
      humanActionsNeeded: ["merge the PR", "watch CI"],
    }));
    const res = await tools.get("night_shift_report").execute(
      "call-s5-r",
      { runId: "s5-run", startedAt: "2026-12-04T00:00:00Z", finishedAt: "2026-12-04T01:00:00Z", items },
      undefined,
      undefined,
      {}
    );
    assert.equal(res.isError, undefined);
    const text = res.content[0].text;
    assert.match(text, /\[Output truncated: \d+ of \d+ lines/);
    assert.match(text, /Full output saved to: (.+\.txt)\]/);
    const m = text.match(/Full output saved to: (.+\.txt)\]/);
    const full = await fs.readFile(m[1], "utf8");
    assert.ok(full.includes("item-01199"), "the full-output file carries the complete report");
    assert.equal(res.structuredContent.itemCount, 1200, "structured data is not truncated");
    assert.equal(res.details.fullOutputPath, m[1]);
    // The structured report text itself is complete; only the model-facing text is truncated.
    assert.ok(res.structuredContent.report.includes("item-01199"));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: a small night_shift_list / night_shift_report is not truncated and writes no file", async () => {
  const { pi, tools } = createFakePi({ withRegisterCommand: true });
  register(pi);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-ext-s5small-"));
  try {
    const queueDir = path.join(root, "queue");
    await tools.get("night_shift_enqueue").execute(
      "call-s5s-e",
      { queueDir, id: "item-s5s", repositoryPath: "/tmp/r", objective: "o", tokenBudget: 1000 },
      undefined,
      undefined,
      {}
    );
    const listed = await tools.get("night_shift_list").execute("call-s5s-l", { queueDir }, undefined, undefined, {});
    assert.equal(listed.isError, undefined);
    assert.ok(!listed.content[0].text.includes("[Output truncated"));
    assert.equal(listed.details.truncation, undefined, "no truncation record when nothing was truncated");
    assert.equal(listed.details.fullOutputPath, undefined);

    const report = await tools.get("night_shift_report").execute(
      "call-s5s-r",
      { runId: "s", startedAt: "2026-12-04T00:00:00Z", finishedAt: "2026-12-04T01:00:00Z", items: [{ id: "i", state: "queued" }] },
      undefined,
      undefined,
      {}
    );
    assert.ok(!report.content[0].text.includes("[Output truncated"));
    assert.equal(report.details.fullOutputPath, undefined);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: before_agent_start appends the autonomous prompt as a string when night mode is on", async () => {
  const { pi, handlers } = createFakePi({ withRegisterCommand: true });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "botify-s3-on-"));
  const prevChild = process.env.GENTLE_PI_AGENTS_CHILD;
  delete process.env.GENTLE_PI_AGENTS_CHILD;
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-s3-on", updatedAt: new Date().toISOString() });
    register(pi, { queueDir });
    const event = { systemPromptOptions: { appendSystemPrompt: "" } };
    await handlers.get("before_agent_start")[0](event);
    assert.equal(typeof event.systemPromptOptions.appendSystemPrompt, "string");
    assert.ok(event.systemPromptOptions.appendSystemPrompt.includes(buildAutonomousOddPrompt().replace(/^\n+/, "")));
  } finally {
    if (prevChild !== undefined) process.env.GENTLE_PI_AGENTS_CHILD = prevChild;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: before_agent_start is idempotent: the prompt appears exactly once after two calls", async () => {
  const { pi, handlers } = createFakePi({ withRegisterCommand: true });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "botify-s3-idem-"));
  const prevChild = process.env.GENTLE_PI_AGENTS_CHILD;
  delete process.env.GENTLE_PI_AGENTS_CHILD;
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-s3-idem", updatedAt: new Date().toISOString() });
    register(pi, { queueDir });
    const handler = handlers.get("before_agent_start")[0];
    const event = { systemPromptOptions: { appendSystemPrompt: "" } };
    await handler(event);
    await handler(event);
    const block = buildAutonomousOddPrompt().replace(/^\n+/, "");
    assert.equal(event.systemPromptOptions.appendSystemPrompt.split(block).length - 1, 1);
  } finally {
    if (prevChild !== undefined) process.env.GENTLE_PI_AGENTS_CHILD = prevChild;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: before_agent_start leaves the prompt untouched when night mode is off", async () => {
  const { pi, handlers } = createFakePi({ withRegisterCommand: true });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "botify-s3-off-"));
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "off", ownerSessionId: "sess-s3-off", updatedAt: new Date().toISOString() });
    register(pi, { queueDir });
    const event = { systemPromptOptions: { appendSystemPrompt: "" } };
    await handlers.get("before_agent_start")[0](event);
    assert.equal(event.systemPromptOptions.appendSystemPrompt, "");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: before_agent_start is skipped in a child agent (GENTLE_PI_AGENTS_CHILD=1)", async () => {
  const { pi, handlers } = createFakePi({ withRegisterCommand: true });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "botify-s3-child-"));
  const prev = process.env.GENTLE_PI_AGENTS_CHILD;
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "sess-s3-child", updatedAt: new Date().toISOString() });
    register(pi, { queueDir });
    process.env.GENTLE_PI_AGENTS_CHILD = "1";
    const event = { systemPromptOptions: { appendSystemPrompt: "" } };
    await handlers.get("before_agent_start")[0](event);
    assert.equal(event.systemPromptOptions.appendSystemPrompt, "");
  } finally {
    if (prev === undefined) delete process.env.GENTLE_PI_AGENTS_CHILD;
    else process.env.GENTLE_PI_AGENTS_CHILD = prev;
    await fs.rm(root, { recursive: true, force: true });
  }
});

// --- T2/S3: the tool_call handler wires the { confirm } port to ctx.ui.confirm -
// Contract (docs/extensions.md:2845, 1176-1177, 2876-2879): ctx.hasUI is true in
// TUI/RPC and false in print/JSON mode; await ctx.ui.confirm(title, message) is a
// boolean answered by the human and resolving false on timeout. Fail-safe: without
// an interactive UI the port reports "unavailable" and the command stays blocked.

const FORBIDDEN_COMMAND = "gh pr merge 42 --merge";

function createConfirmCtx(answer) {
  const calls = [];
  const ctx = {
    hasUI: true,
    ui: {
      async confirm(title, message) {
        calls.push({ title, message });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
  return { ctx, calls };
}

test("S3: a forbidden command with UI answering true returns undefined (not a block) and shows the exact command text", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { ctx, calls } = createConfirmCtx(true);
  const { result } = await runBashGuard(fake, FORBIDDEN_COMMAND, ctx);
  assert.equal(result, undefined, "a human grant must let the command through");
  assert.equal(calls.length, 1, "the confirm port must be asked exactly once");
  assert.equal(typeof calls[0].title, "string");
  assert.ok(calls[0].title.length > 0, "the confirm title must be a short stable string");
  assert.ok(
    calls[0].message.includes(FORBIDDEN_COMMAND),
    `the confirm message must show the exact refused command, got: ${JSON.stringify(calls[0].message)}`
  );
});

test("S3: a forbidden command with UI answering false blocks with { block: true, reason }", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { ctx, calls } = createConfirmCtx(false);
  const { result } = await runBashGuard(fake, FORBIDDEN_COMMAND, ctx);
  assert.notEqual(result, undefined);
  assert.equal(result.block, true);
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.includes("lib/delivery"), `reason must name the enforcing module, got: ${result.reason}`);
  assert.ok(result.reason.includes("refused"), `a human refusal must be named in the reason, got: ${result.reason}`);
  assert.equal(calls.length, 1);
});

test("S3: a forbidden command with hasUI false blocks and never calls ctx.ui.confirm", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { ctx, calls } = createConfirmCtx(true);
  ctx.hasUI = false;
  const { result } = await runBashGuard(fake, FORBIDDEN_COMMAND, ctx);
  assert.notEqual(result, undefined);
  assert.equal(result.block, true);
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.includes("lib/delivery"), `reason must name the enforcing module, got: ${result.reason}`);
  assert.ok(
    result.reason.includes("No interactive UI was available"),
    `the fail-safe must be named in the reason, got: ${result.reason}`
  );
  assert.equal(calls.length, 0, "without hasUI the confirm UI must never be called");
});

test("S3: a forbidden command with ctx absent entirely blocks without crashing", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const handler = fake.handlers.get("tool_call")[0];
  const event = { type: "tool_call", toolName: "bash", toolCallId: "call-guard", input: { command: FORBIDDEN_COMMAND } };
  const result = await handler(event, undefined);
  assert.notEqual(result, undefined);
  assert.equal(result.block, true);
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.includes("lib/delivery"), `reason must name the enforcing module, got: ${result.reason}`);
});

test("S3: a forbidden command with hasUI true but no ui.confirm function blocks without calling anything", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { result } = await runBashGuard(fake, FORBIDDEN_COMMAND, { hasUI: true, ui: {} });
  assert.notEqual(result, undefined);
  assert.equal(result.block, true);
  assert.ok(result.reason.includes("No interactive UI was available"), `got: ${result.reason}`);
});

test("S3: a harmless command with hasUI true returns undefined and never calls ui.confirm", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { ctx, calls } = createConfirmCtx(true);
  const { result } = await runBashGuard(fake, "ls", ctx);
  assert.equal(result, undefined, "a non-delivery command must never be blocked");
  assert.equal(calls.length, 0, "the port is only called for a forbidden action, so no prompt may appear");
});

test("S3: a ui.confirm that throws still blocks and the reason mentions the error", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const { ctx, calls } = createConfirmCtx(new Error("dialog exploded"));
  const { result } = await runBashGuard(fake, FORBIDDEN_COMMAND, ctx);
  assert.notEqual(result, undefined);
  assert.equal(result.block, true);
  assert.ok(result.reason.includes("lib/delivery"), `reason must name the enforcing module, got: ${result.reason}`);
  assert.ok(
    result.reason.includes("dialog exploded"),
    `the confirm error must appear in the reason, got: ${result.reason}`
  );
  assert.equal(calls.length, 1);
});

test("S3: the tool_call handler resolves to a plain object or undefined, not a Promise", async () => {
  const fake = createFakePi({ withRegisterCommand: true });
  register(fake.pi);
  const handler = fake.handlers.get("tool_call")[0];
  const forbidden = await handler(
    { type: "tool_call", toolName: "bash", toolCallId: "c1", input: { command: FORBIDDEN_COMMAND } },
    { hasUI: false }
  );
  assert.ok(!(forbidden instanceof Promise), "a blocked verdict must be a plain object, not a Promise");
  assert.equal(typeof forbidden, "object");
  assert.equal(forbidden.block, true);
  const allowed = await handler(
    { type: "tool_call", toolName: "bash", toolCallId: "c2", input: { command: "ls" } },
    { hasUI: true, ui: { async confirm() { return true; } } }
  );
  assert.equal(allowed, undefined, "a granted or harmless command must resolve to undefined");
  const other = await handler(
    { type: "tool_call", toolName: "read", toolCallId: "c3", input: { path: "/tmp/x" } },
    {}
  );
  assert.equal(other, undefined, "non-bash tool calls must resolve to undefined");
});
