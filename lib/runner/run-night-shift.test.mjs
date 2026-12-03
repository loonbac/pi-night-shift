import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runNightShift } from "./run-night-shift.mjs";
import { createRecord, readRecord, claimRecord } from "../queue/public.mjs";
import { ParallelProcessViolationError, UnsupportedTransportError } from "../coordination/public.mjs";
import { InlineImplementationForbiddenError } from "../orchestration/public.mjs";
import { ModeVerificationError } from "../session/public.mjs";
import { ForbiddenDeliveryActionError } from "../delivery/public.mjs";
import { setNightMode, writeNightMode, createNightModeCheckpoint } from "../nightmode/public.mjs";

const FIXED_NOW = () => 1_735_000_000_000;
const NOOP_SLEEP = async () => {};

async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function makeEligibleRepo(baseDir, name) {
  const repoPath = path.join(baseDir, name);
  await fs.mkdir(repoPath, { recursive: true });
  await fs.writeFile(
    path.join(repoPath, "package.json"),
    JSON.stringify({ name, scripts: { test: "node -e \"process.exit(0)\"" } })
  );
  return repoPath;
}

async function makeIneligibleRepo(baseDir, name) {
  const repoPath = path.join(baseDir, name);
  await fs.mkdir(repoPath, { recursive: true });
  return repoPath;
}

const PASSING_RUN_CMD = async () => ({ stdout: "ok\n", stderr: "", exitCode: 0 });

test("S22: rejects non-ODD featureDocPath with ParallelProcessViolationError before touching queue", async () => {
  const root = await makeTempDir("night-shift-runner-s22-");
  try {
    await assert.rejects(
      () =>
        runNightShift({
          queueDir: path.join(root, "queue"),
          ownerSessionId: "bot-1",
          featureDocPath: "docs/custom-ledger.md",
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
        }),
      (err) => err instanceof ParallelProcessViolationError
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S14: rejects ad-hoc transport with UnsupportedTransportError", async () => {
  const root = await makeTempDir("night-shift-runner-s14-");
  try {
    await assert.rejects(
      () =>
        runNightShift({
          queueDir: path.join(root, "queue"),
          ownerSessionId: "bot-1",
          transport: { kind: "http", url: "http://127.0.0.1:9999" },
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
        }),
      (err) => err instanceof UnsupportedTransportError
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S24: rejects inlineImplementation: true with InlineImplementationForbiddenError", async () => {
  const root = await makeTempDir("night-shift-runner-s24-");
  try {
    await assert.rejects(
      () =>
        runNightShift({
          queueDir: path.join(root, "queue"),
          ownerSessionId: "bot-1",
          inlineImplementation: true,
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
        }),
      (err) => err instanceof InlineImplementationForbiddenError
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S4-S11, S13, S17, S23-S25: full happy path claims, builds preamble, launches, watches, verifies high-risk SHA, delivers PR, and renders morning report", async () => {
  const root = await makeTempDir("night-shift-runner-happy-");
  try {
    const queueDir = path.join(root, "queue");
    const worktreeRoot = path.join(root, "worktrees");
    const repoPath = await makeEligibleRepo(root, "repo-alpha");
    await createRecord({
      queueDir,
      id: "item-1",
      repositoryPath: repoPath,
      objective: "Add dark mode toggle",
      tokenBudget: 50_000,
    });

    const launchedCalls = [];
    const deliveredCalls = [];
    const commitSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
    const commitMessage = "feat: add dark mode toggle\n\nRisk: item 3 (changes auth/session UI)";

    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-alpha",
      worktreeRoot,
      featureDocPath: "odd/tasks/night-shift.md",
      maxRepairRounds: 2,
      inactivityTimeoutMs: 60_000,
      runId: "run-happy-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedCalls.push(opts);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: opts.worktreePath,
          branchName: opts.branchName,
          modeVerified: true,
          modeAttempts: 1,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage,
        commitSha,
        writerAgentId: "worker-1",
        decisions: [
          {
            id: "D1",
            question: "Store theme in localStorage or cookie?",
            decision: "localStorage",
            rationale: "No server round-trip and easily reversible",
            alternativesConsidered: ["cookie", "query param"],
            retractableVia: "git revert a1b2c3d",
            recordedAt: "2026-12-02T01:00:00Z",
          },
        ],
      }),
      verifierVerdictFn: async ({ commitSha: sha }) => ({
        verifierRole: "gentle-ai-verify",
        readOnly: true,
        verifierAgentId: "verifier-1",
        status: "PASS",
        observedCommitSha: sha,
        method: "node --test",
        commandOutput: "tests 12 pass 12 fail 0",
      }),
      deliverFn: async (opts) => {
        deliveredCalls.push(opts);
        return {
          commitSha,
          branchName: opts.branchName,
          prUrl: "https://github.com/org/repo-alpha/pull/42",
        };
      },
    });

    assert.equal(result.runId, "run-happy-1");
    assert.equal(launchedCalls.length, 1);
    // S7/S8/S23 preamble injected before objective
    assert.match(launchedCalls[0].objective, /ask_user_choice/);
    assert.match(launchedCalls[0].objective, /ask_user_question/);
    assert.match(launchedCalls[0].objective, /Add dark mode toggle/);
    assert.equal(launchedCalls[0].worktreePath, path.join(worktreeRoot, "item-1"));
    assert.equal(launchedCalls[0].branchName, "night-shift/item-1");

    // S11 delivery called with riskLine, never merging
    assert.equal(deliveredCalls.length, 1);
    assert.equal(deliveredCalls[0].riskLine, "Risk: item 3 (changes auth/session UI)");

    // Queue record persisted as done with PR URL and branch
    const persisted = await readRecord({ queueDir, id: "item-1" });
    assert.equal(persisted.state, "done");
    assert.equal(persisted.branch, "night-shift/item-1");
    assert.equal(persisted.prUrl, "https://github.com/org/repo-alpha/pull/42");

    // S13/S25 morning report
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "done");
    assert.match(result.report, /# Morning report — run-happy-1/);
    assert.match(result.report, /### item-1 — done/);
    assert.match(result.report, /Risk: item 3 \(changes auth\/session UI\)/);
    assert.match(result.report, /https:\/\/github\.com\/org\/repo-alpha\/pull\/42/);
    assert.match(result.report, /Merge PR https:\/\/github\.com\/org\/repo-alpha\/pull\/42 \(merge is a human decision\)/);
    assert.match(result.report, /localStorage/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S16 + S10: ineligible repo is marked blocked without launching and queue advances to next eligible item", async () => {
  const root = await makeTempDir("night-shift-runner-s16-");
  try {
    const queueDir = path.join(root, "queue");
    const badRepo = await makeIneligibleRepo(root, "repo-no-tests");
    const goodRepo = await makeEligibleRepo(root, "repo-good");

    await createRecord({ queueDir, id: "a-bad", repositoryPath: badRepo, objective: "Try without tests", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "b-good", repositoryPath: goodRepo, objective: "Fix typo", tokenBudget: 10_000 });

    const launchedIds = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedIds.push(opts.itemId);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "docs: fix typo\n\nRisk: none",
        commitSha: "deadbeef1234567",
      }),
      deliverFn: async ({ branchName }) => ({
        commitSha: "deadbeef1234567",
        branchName,
        prUrl: "https://github.com/org/repo-good/pull/7",
      }),
    });

    assert.deepEqual(launchedIds, ["b-good"]);
    const badRecord = await readRecord({ queueDir, id: "a-bad" });
    assert.equal(badRecord.state, "blocked");
    assert.match(badRecord.reason, /no executable verification path/i);

    const goodRecord = await readRecord({ queueDir, id: "b-good" });
    assert.equal(goodRecord.state, "done");

    assert.match(result.report, /### a-bad — blocked/);
    assert.match(result.report, /### b-good — done/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: skips an item claimed concurrently by another bot without stalling", async () => {
  const root = await makeTempDir("night-shift-runner-s3-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-shared");

    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "First", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-2", repositoryPath: repo, objective: "Second", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-3", repositoryPath: repo, objective: "Third", tokenBudget: 10_000 });

    const launchedIds = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-A",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedIds.push(opts.itemId);
        // Simulate another bot claiming item-2 while bot-A is running item-1
        if (opts.itemId === "item-1") {
          await claimRecord({ queueDir, id: "item-2", ownerSessionId: "bot-B" });
        }
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "feat: done\n\nRisk: none",
        commitSha: "1234567890abcdef",
      }),
      deliverFn: async ({ branchName }) => ({
        commitSha: "1234567890abcdef",
        branchName,
        prUrl: `https://github.com/org/repo/pull/${branchName}`,
      }),
    });

    assert.deepEqual(launchedIds, ["item-1", "item-3"]);
    const item2 = await readRecord({ queueDir, id: "item-2" });
    assert.equal(item2.ownerSessionId, "bot-B");
    assert.equal(item2.state, "claimed");

    const item3 = await readRecord({ queueDir, id: "item-3" });
    assert.equal(item3.state, "done");
    const skippedEntry = result.items.find((i) => i.id === "item-2");
    assert.equal(skippedEntry.skipped, true);
    assert.equal(skippedEntry.state, "claimed");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S17/S25: unverified task (missing Risk: or high-risk without SHA verdict) is reported unverified, never done, and never delivered", async () => {
  const root = await makeTempDir("night-shift-runner-s25-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-risk");

    await createRecord({ queueDir, id: "no-risk", repositoryPath: repo, objective: "Missing risk", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "high-no-verdict", repositoryPath: repo, objective: "High risk", tokenBudget: 10_000 });

    let deliverCount = 0;
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async ({ item }) => {
        if (item.id === "no-risk") {
          return {
            status: "completed",
            lastActivityAt: FIXED_NOW(),
            commitMessage: "feat: no risk line here",
            commitSha: "aaaaaaa1111111",
          };
        }
        return {
          status: "completed",
          lastActivityAt: FIXED_NOW(),
          commitMessage: "feat: schema change\n\nRisk: item 2 (database migration)",
          commitSha: "bbbbbbb2222222",
        };
      },
      deliverFn: async () => {
        deliverCount += 1;
        return { commitSha: "x", branchName: "x", prUrl: "https://example.com/pr/1" };
      },
    });

    assert.equal(deliverCount, 0);
    for (const id of ["no-risk", "high-no-verdict"]) {
      const rec = await readRecord({ queueDir, id });
      assert.notEqual(rec.state, "done");
      assert.equal(rec.state, "blocked");
    }
    assert.match(result.report, /### no-risk — unverified/);
    assert.match(result.report, /### high-no-verdict — unverified/);
    assert.match(result.report, /- Unverified: 2 item\(s\)/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10/S15: watchdog consentRequired and launch failure never stall the queue", async () => {
  const root = await makeTempDir("night-shift-runner-s10-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-watchdog");

    await createRecord({ queueDir, id: "item-consent", repositoryPath: repo, objective: "Hits consent", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-launch-fail", repositoryPath: repo, objective: "Mode fails", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-ok", repositoryPath: repo, objective: "Succeeds", tokenBudget: 10_000 });

    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        if (opts.itemId === "item-launch-fail") {
          throw new ModeVerificationError({
            stage: "mode",
            sessionName: "night-shift-item-launch-fail",
            attempts: 5,
            paneExcerpt: "normal mode",
          });
        }
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async ({ item }) => {
        if (item.id === "item-consent") {
          return { status: "working", consentRequired: true, lastActivityAt: FIXED_NOW() };
        }
        return {
          status: "completed",
          lastActivityAt: FIXED_NOW(),
          commitMessage: "chore: clean\n\nRisk: none",
          commitSha: "ccccccc3333333",
        };
      },
      deliverFn: async ({ branchName }) => ({
        commitSha: "ccccccc3333333",
        branchName,
        prUrl: "https://github.com/org/repo/pull/99",
      }),
    });

    assert.equal((await readRecord({ queueDir, id: "item-consent" })).state, "blocked");
    assert.equal((await readRecord({ queueDir, id: "item-launch-fail" })).state, "failed");
    assert.equal((await readRecord({ queueDir, id: "item-ok" })).state, "done");

    assert.match(result.report, /### item-consent — blocked/);
    assert.match(result.report, /### item-launch-fail — failed/);
    assert.match(result.report, /### item-ok — done/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("empty queue returns a valid empty morning report", async () => {
  const root = await makeTempDir("night-shift-runner-empty-");
  try {
    const result = await runNightShift({
      queueDir: path.join(root, "empty-queue"),
      ownerSessionId: "bot-1",
      runId: "empty-run",
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
    });
    assert.equal(result.runId, "empty-run");
    assert.deepEqual(result.items, []);
    assert.match(result.report, /# Morning report — empty-run/);
    assert.match(result.report, /- Items: 0/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S4/S6: shouldContinue turning false after the first item leaves the second item queued and unreported", async () => {
  const root = await makeTempDir("night-shift-runner-shouldcontinue-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-shouldcontinue");
    await createRecord({ queueDir, id: "item-one", repositoryPath: repo, objective: "First", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-two", repositoryPath: repo, objective: "Second", tokenBudget: 10_000 });

    let claims = 0;
    const launchedIds = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      shouldContinue: () => claims <= 0,
      launchSessionFn: async (opts) => {
        claims += 1;
        launchedIds.push(opts.itemId);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "feat: one\n\nRisk: none",
        commitSha: "11111112222222",
      }),
      deliverFn: async ({ branchName }) => ({
        commitSha: "11111112222222",
        branchName,
        prUrl: `https://github.com/org/repo/pull/1`,
      }),
    });

    // First item was claimed, launched, and done; second stayed queued.
    assert.deepEqual(launchedIds, ["item-one"]);
    assert.equal((await readRecord({ queueDir, id: "item-one" })).state, "done");
    assert.equal((await readRecord({ queueDir, id: "item-two" })).state, "queued");

    // The second item is not reported as failed or blocked.
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].id, "item-one");
    assert.equal(result.items[0].state, "done");
    assert.match(result.report, /### item-one — done/);
    assert.doesNotMatch(result.report, /item-two/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G1/S4: an async shouldContinue is awaited before each claim; false after the first item leaves the second queued", async () => {
  const root = await makeTempDir("night-shift-runner-g1-async-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-g1-async");
    await createRecord({ queueDir, id: "item-one", repositoryPath: repo, objective: "First", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-two", repositoryPath: repo, objective: "Second", tokenBudget: 10_000 });
    let checks = 0;
    const launchedIds = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      shouldContinue: async () => {
        checks += 1;
        return checks === 1;
      },
      launchSessionFn: async (opts) => {
        launchedIds.push(opts.itemId);
        return { itemId: opts.itemId, sessionName: `night-shift-${opts.itemId}`, repositoryPath: opts.repositoryPath, worktreePath: path.join(root, "wt", opts.itemId), branchName: opts.branchName, modeVerified: true };
      },
      pollSessionFn: async () => ({ status: "completed", lastActivityAt: FIXED_NOW(), commitMessage: "feat: one\n\nRisk: none", commitSha: "11111112222222" }),
      deliverFn: async ({ branchName }) => ({ commitSha: "11111112222222", branchName, prUrl: "https://github.com/org/repo/pull/1" }),
    });
    assert.deepEqual(launchedIds, ["item-one"]);
    assert.equal((await readRecord({ queueDir, id: "item-two" })).state, "queued");
    assert.equal(result.items.length, 1);
    assert.doesNotMatch(result.report, /item-two/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G1/S4: OFF written to nightmode.json by another path stops the runner before the next claim, even while this process's registry still says on", async () => {
  const root = await makeTempDir("night-shift-runner-g1-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-g1");
    await createRecord({ queueDir, id: "item-one", repositoryPath: repo, objective: "First", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-two", repositoryPath: repo, objective: "Second", tokenBudget: 10_000 });

    const launchedIds = [];
    let runPromise;
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-1",
      now: FIXED_NOW,
      startRunner: () => {
        runPromise = runNightShift({
          queueDir,
          ownerSessionId: "bot-1",
          runCommand: PASSING_RUN_CMD,
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
          shouldContinue: createNightModeCheckpoint(queueDir),
          launchSessionFn: async (opts) => {
            launchedIds.push(opts.itemId);
            if (opts.itemId === "item-one") {
              // Another process writes OFF to the file; this process's registry is untouched.
              await writeNightMode({ queueDir, mode: "off", ownerSessionId: "other-process", updatedAt: new Date(FIXED_NOW()).toISOString() });
            }
            return {
              itemId: opts.itemId,
              sessionName: `night-shift-${opts.itemId}`,
              repositoryPath: opts.repositoryPath,
              worktreePath: path.join(root, "wt", opts.itemId),
              branchName: opts.branchName,
              modeVerified: true,
            };
          },
          pollSessionFn: async () => ({
            status: "completed",
            lastActivityAt: FIXED_NOW(),
            commitMessage: "feat: one\n\nRisk: none",
            commitSha: "11111112222222",
          }),
          deliverFn: async ({ branchName }) => ({ commitSha: "11111112222222", branchName, prUrl: "https://github.com/org/repo/pull/1" }),
        });
        return runPromise;
      },
    });
    const result = await runPromise;

    assert.deepEqual(launchedIds, ["item-one"], "the second item must not be claimed after an OFF written to the file");
    assert.equal((await readRecord({ queueDir, id: "item-two" })).state, "queued");
    assert.equal(result.items.length, 1);
    assert.doesNotMatch(result.report, /item-two/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S12 + S10: ForbiddenDeliveryActionError marks item blocked and advances queue", async () => {
  const root = await makeTempDir("night-shift-runner-s12-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-delivery-refused");
    await createRecord({ queueDir, id: "item-refuse", repositoryPath: repo, objective: "Try merge", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-after", repositoryPath: repo, objective: "Safe PR", tokenBudget: 10_000 });

    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "feat: unit\n\nRisk: none",
        commitSha: "ddddddd4444444",
      }),
      deliverFn: async ({ branchName }) => {
        if (branchName === "night-shift/item-refuse") {
          throw new ForbiddenDeliveryActionError({ action: "merge", reason: "merge is a human decision" });
        }
        return { commitSha: "ddddddd4444444", branchName, prUrl: "https://github.com/org/repo/pull/55" };
      },
    });

    assert.equal((await readRecord({ queueDir, id: "item-refuse" })).state, "blocked");
    assert.equal((await readRecord({ queueDir, id: "item-after" })).state, "done");
    assert.match(result.report, /### item-refuse — blocked/);
    assert.match(result.report, /### item-after — done/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("default poller wiring: without pollSessionFn the runner polls the live tmux pane via createTmuxSessionPoller and parses NIGHT_SHIFT_OUTCOME", async () => {
  const root = await makeTempDir("night-shift-runner-default-poller-");
  try {
    const queueDir = path.join(root, "queue");
    const worktreeRoot = path.join(root, "worktrees");
    const repoPath = await makeEligibleRepo(root, "repo-poller");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repoPath, objective: "Wire the poller", tokenBudget: 10_000 });

    const fullSha = "0123456789abcdef0123456789abcdef01234567";
    const shortSha = fullSha.slice(0, 7);
    const calls = [];
    let tick = 0;
    const advancingNow = () => (tick += 60_000);
    const runCommand = async (command, args = [], options = {}) => {
      calls.push({ command, args: [...args], options });
      if (command === "npm") return { stdout: "ok\n", stderr: "", exitCode: 0 };
      if (command === "tmux" && args[0] === "capture-pane") {
        return { stdout: `working...\nNIGHT_SHIFT_OUTCOME: completed commit=${shortSha}\n`, stderr: "" };
      }
      if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
      if (command === "git" && args[2] === "rev-parse") return { stdout: `${fullSha}\n`, stderr: "" };
      if (command === "git" && args[2] === "log") return { stdout: `${fullSha}\nfeat: poller wiring\n\nRisk: none\n`, stderr: "" };
      return { stdout: "", stderr: "", exitCode: 0 };
    };

    const launchedCalls = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-poll",
      worktreeRoot,
      runCommand,
      now: advancingNow,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedCalls.push(opts);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: opts.worktreePath,
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      deliverFn: async ({ branchName }) => ({
        commitSha: fullSha,
        branchName,
        prUrl: "https://github.com/org/repo-poller/pull/1",
      }),
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "done");

    // The default poller captured the pane with history depth on the launched session.
    const capture = calls.find((c) => c.command === "tmux" && c.args[0] === "capture-pane" && c.args.includes("-S"));
    assert.ok(capture, "default poller must capture-pane with -J -S -200");
    assert.deepEqual(capture.args, ["capture-pane", "-t", "night-shift-item-1", "-p", "-J", "-S", "-200"]);

    // Git verified the reported SHA inside the launched worktree.
    const worktreePath = path.join(worktreeRoot, "item-1");
    assert.ok(
      calls.some(
        (c) => c.command === "git" && c.args[0] === "-C" && c.args[1] === worktreePath && c.args[2] === "rev-parse" && c.args.includes(`${shortSha}^{commit}`)
      ),
      "reported commit must be verified with git rev-parse --verify in the worktree"
    );

    // The idle tmux session was killed after the completed outcome.
    assert.ok(calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session" && c.args.includes("night-shift-item-1")));

    // The launched objective is the night preamble, which now carries the completion-signaling contract.
    assert.equal(launchedCalls.length, 1);
    assert.ok(launchedCalls[0].objective.includes("NIGHT_SHIFT_OUTCOME: completed commit=<sha>"));

    const persisted = await readRecord({ queueDir, id: "item-1" });
    assert.equal(persisted.state, "done");
    assert.match(result.report, /### item-1 — done/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("default poller wiring: the night preamble echoed in the pane (with its 'provider consent' line) does NOT self-block — promptText is wired", async () => {
  const root = await makeTempDir("night-shift-runner-preamble-echo-");
  try {
    const queueDir = path.join(root, "queue");
    const worktreeRoot = path.join(root, "worktrees");
    const repoPath = await makeEligibleRepo(root, "repo-echo");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repoPath, objective: "Echo test", tokenBudget: 10_000 });

    const fullSha = "fedcba9876543210fedcba9876543210fedcba98";
    const shortSha = fullSha.slice(0, 7);
    const calls = [];
    let preamble = "";
    const runCommand = async (command, args = [], options = {}) => {
      calls.push({ command, args: [...args], options });
      if (command === "npm") return { stdout: "ok\n", stderr: "", exitCode: 0 };
      if (command === "tmux" && args[0] === "capture-pane") {
        // Simulate the Pi TUI echoing the whole pasted preamble in the pane,
        // then the model's final outcome line.
        return { stdout: `${preamble}\nNIGHT_SHIFT_OUTCOME: completed commit=${shortSha}\n`, stderr: "" };
      }
      if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
      if (command === "git" && args[2] === "rev-parse") return { stdout: `${fullSha}\n`, stderr: "" };
      if (command === "git" && args[2] === "log") return { stdout: `${fullSha}\nfeat: echo\n\nRisk: none\n`, stderr: "" };
      return { stdout: "", stderr: "", exitCode: 0 };
    };

    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-echo",
      worktreeRoot,
      runCommand,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        preamble = opts.objective; // the full night preamble, as pasted into the pane
        assert.ok(preamble.includes("provider consent, maintenance authorization, or opaque-token"));
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: opts.worktreePath,
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      deliverFn: async ({ branchName }) => ({
        commitSha: fullSha,
        branchName,
        prUrl: "https://github.com/org/repo-echo/pull/2",
      }),
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "done", "echoed preamble must not self-trigger the human gate");
    const persisted = await readRecord({ queueDir, id: "item-1" });
    assert.equal(persisted.state, "done");
    const capture = calls.find((c) => c.command === "tmux" && c.args[0] === "capture-pane");
    assert.ok(capture.args.includes("-J"), "capture-pane must join wrapped lines");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("piArgs passthrough: valid piArgs is forwarded verbatim to launchSessionFn", async () => {
  const root = await makeTempDir("night-shift-runner-piargs-fwd-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-piargs");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Pick a model", tokenBudget: 10_000 });

    const launchedCalls = [];
    const piArgs = ["--model", "provider/id"];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      piArgs,
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedCalls.push(opts);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "feat: model select\n\nRisk: none",
        commitSha: "eeeeeee5555555",
      }),
      deliverFn: async ({ branchName }) => ({
        commitSha: "eeeeeee5555555",
        branchName,
        prUrl: "https://github.com/org/repo/pull/1",
      }),
    });

    assert.equal(result.items[0].state, "done");
    assert.equal(launchedCalls.length, 1);
    assert.deepEqual(launchedCalls[0].piArgs, ["--model", "provider/id"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("piArgs passthrough: undefined piArgs is not forwarded to launchSessionFn at all", async () => {
  const root = await makeTempDir("night-shift-runner-piargs-omit-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-no-piargs");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Default model", tokenBudget: 10_000 });

    const launchedCalls = [];
    await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => {
        launchedCalls.push(opts);
        return {
          itemId: opts.itemId,
          sessionName: `night-shift-${opts.itemId}`,
          repositoryPath: opts.repositoryPath,
          worktreePath: path.join(root, "wt", opts.itemId),
          branchName: opts.branchName,
          modeVerified: true,
        };
      },
      pollSessionFn: async () => ({
        status: "completed",
        lastActivityAt: FIXED_NOW(),
        commitMessage: "feat: default\n\nRisk: none",
        commitSha: "ffffff6666666",
      }),
      deliverFn: async ({ branchName }) => ({
        commitSha: "ffffff6666666",
        branchName,
        prUrl: "https://github.com/org/repo/pull/2",
      }),
    });

    assert.equal(launchedCalls.length, 1);
    assert.equal("piArgs" in launchedCalls[0], false, "piArgs key must be absent when not provided");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("piArgs passthrough: non-array piArgs throws TypeError before touching the queue", async () => {
  const root = await makeTempDir("night-shift-runner-piargs-nonarray-");
  try {
    const queueDir = path.join(root, "queue");
    await assert.rejects(
      () =>
        runNightShift({
          queueDir,
          ownerSessionId: "bot-1",
          piArgs: "--model",
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
        }),
      (err) => err instanceof TypeError
    );
    await assert.rejects(() => fs.access(queueDir), /ENOENT/, "queue dir must not be created");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("piArgs passthrough: piArgs with a non-string entry throws TypeError before touching the queue", async () => {
  const root = await makeTempDir("night-shift-runner-piargs-nonstring-");
  try {
    const queueDir = path.join(root, "queue");
    await assert.rejects(
      () =>
        runNightShift({
          queueDir,
          ownerSessionId: "bot-1",
          piArgs: ["--model", 42],
          now: FIXED_NOW,
          sleep: NOOP_SLEEP,
        }),
      (err) => err instanceof TypeError
    );
    await assert.rejects(() => fs.access(queueDir), /ENOENT/, "queue dir must not be created");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: invalid maxDurationMs throws TypeError before touching the queue", async () => {
  const root = await makeTempDir("night-shift-runner-maxdur-invalid-");
  try {
    const queueDir = path.join(root, "queue");
    for (const bad of [0, -1, NaN, Infinity, "60s"]) {
      await assert.rejects(
        () =>
          runNightShift({
            queueDir,
            ownerSessionId: "bot-1",
            maxDurationMs: bad,
            now: FIXED_NOW,
            sleep: NOOP_SLEEP,
          }),
        (err) => err instanceof TypeError,
        `maxDurationMs ${String(bad)} must reject with TypeError`
      );
    }
    await assert.rejects(() => fs.access(queueDir), /ENOENT/, "queue dir must not be created");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: maxDurationMs is forwarded to the watchdog and blocks an always-active item at the cap", async () => {
  const root = await makeTempDir("night-shift-runner-maxdur-fwd-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-maxdur");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Never finishes", tokenBudget: 10_000 });

    let t = 1_000_000;
    const now = () => t;
    const sleep = async (ms) => {
      t += ms;
    };
    let polls = 0;
    let deliverCount = 0;
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      maxDurationMs: 2_500,
      inactivityTimeoutMs: 3_600_000,
      pollIntervalMs: 1_000,
      now,
      sleep,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => {
        polls += 1;
        assert.ok(polls <= 10, `fail-fast guard: watch loop exceeded 10 polls (polls=${polls}); maxDurationMs not forwarded`);
        return { status: "working", repairRound: 1, lastActivityAt: t }; // always fresh: inactivity can never fire
      },
      deliverFn: async () => {
        deliverCount += 1;
        return { commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" };
      },
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "blocked");
    assert.match(result.items[0].blockedReason, /maxDurationMs 2500/);
    assert.equal(deliverCount, 0, "a duration-capped item is never delivered");
    const rec = await readRecord({ queueDir, id: "item-1" });
    assert.equal(rec.state, "blocked");
    assert.match(rec.reason, /elapsed 3000 ms >= maxDurationMs 2500 ms/);
    assert.match(result.report, /### item-1 — blocked/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: runNightShift applies the default 30-minute maxDurationMs when omitted", async () => {
  const root = await makeTempDir("night-shift-runner-maxdur-default-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-maxdur-default");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Runs forever", tokenBudget: 10_000 });

    let t = 5_000_000;
    const now = () => t;
    const sleep = async (ms) => {
      t += ms;
    };
    let polls = 0;
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: PASSING_RUN_CMD,
      inactivityTimeoutMs: 24 * 3_600_000,
      pollIntervalMs: 600_000,
      now,
      sleep,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => {
        polls += 1;
        assert.ok(polls <= 10, `fail-fast guard: watch loop exceeded 10 polls (polls=${polls}); default maxDurationMs not applied`);
        return { status: "working", repairRound: 0, lastActivityAt: t };
      },
      deliverFn: async () => ({ commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" }),
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "blocked");
    assert.match(result.items[0].blockedReason, /maxDurationMs 1800000/);
    const rec = await readRecord({ queueDir, id: "item-1" });
    assert.equal(rec.state, "blocked");
    assert.match(rec.reason, /elapsed 1800000 ms >= maxDurationMs 1800000 ms/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

function recordingRunCommand(calls, { failKillSession = false } = {}) {
  return async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (failKillSession && command === "tmux" && args[0] === "kill-session") {
      throw new Error("tmux: no such session (already exited)");
    }
    return { stdout: "ok\n", stderr: "", exitCode: 0 };
  };
}

function killSessionCalls(calls) {
  return calls.filter((c) => c.command === "tmux" && c.args[0] === "kill-session");
}

test("S10/S15: a blocked watch outcome kills the item's tmux session best-effort and still ends blocked", async () => {
  const root = await makeTempDir("night-shift-runner-kill-blocked-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-kill-blocked");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Needs consent", tokenBudget: 10_000 });

    const calls = [];
    let deliverCount = 0;
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: recordingRunCommand(calls),
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => ({
        status: "working",
        consentRequired: true,
        reason: "human gate detected (consent): needs approval",
        lastActivityAt: FIXED_NOW(),
      }),
      deliverFn: async () => {
        deliverCount += 1;
        return { commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" };
      },
    });

    const kills = killSessionCalls(calls);
    assert.equal(kills.length, 1, "tmux kill-session must be called exactly once on blocked");
    assert.deepEqual(kills[0].args, ["kill-session", "-t", "night-shift-item-1"]);

    assert.equal(deliverCount, 0, "a blocked item is never delivered");
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "blocked");
    assert.equal(result.items[0].blockedReason, "human gate detected (consent): needs approval");
    const rec = await readRecord({ queueDir, id: "item-1" });
    assert.equal(rec.state, "blocked");
    assert.equal(rec.reason, "human gate detected (consent): needs approval");
    assert.match(result.report, /### item-1 — blocked/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: a failed watch outcome kills the item's tmux session best-effort and still ends failed", async () => {
  const root = await makeTempDir("night-shift-runner-kill-failed-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-kill-failed");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "Crashes", tokenBudget: 10_000 });

    const calls = [];
    let deliverCount = 0;
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: recordingRunCommand(calls),
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => ({
        status: "failed",
        reason: "session reported failed: pane gone",
        lastActivityAt: FIXED_NOW(),
      }),
      deliverFn: async () => {
        deliverCount += 1;
        return { commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" };
      },
    });

    const kills = killSessionCalls(calls);
    assert.equal(kills.length, 1, "tmux kill-session must be called exactly once on failed");
    assert.deepEqual(kills[0].args, ["kill-session", "-t", "night-shift-item-1"]);

    assert.equal(deliverCount, 0, "a failed item is never delivered");
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].state, "failed");
    assert.match(result.items[0].failureReason, /session reported failed/);
    const rec = await readRecord({ queueDir, id: "item-1" });
    assert.equal(rec.state, "failed");
    assert.match(rec.reason, /session reported failed/);
    assert.match(result.report, /### item-1 — failed/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: a rejecting tmux kill-session is swallowed best-effort and preserves the original blocked/failed outcome and reason", async () => {
  const root = await makeTempDir("night-shift-runner-kill-reject-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-kill-reject");
    await createRecord({ queueDir, id: "item-blocked", repositoryPath: repo, objective: "Consent", tokenBudget: 10_000 });
    await createRecord({ queueDir, id: "item-failed", repositoryPath: repo, objective: "Crash", tokenBudget: 10_000 });

    const calls = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: recordingRunCommand(calls, { failKillSession: true }),
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: `night-shift-${opts.itemId}`,
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async ({ item }) => {
        if (item.id === "item-blocked") {
          return { status: "working", consentRequired: true, reason: "gate", lastActivityAt: FIXED_NOW() };
        }
        return { status: "failed", reason: "session reported failed: gone", lastActivityAt: FIXED_NOW() };
      },
      deliverFn: async () => ({ commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" }),
    });

    const kills = killSessionCalls(calls);
    assert.equal(kills.length, 2, "both items attempt the best-effort kill");
    assert.deepEqual(kills[0].args, ["kill-session", "-t", "night-shift-item-blocked"]);
    assert.deepEqual(kills[1].args, ["kill-session", "-t", "night-shift-item-failed"]);

    const blockedEntry = result.items.find((i) => i.id === "item-blocked");
    assert.equal(blockedEntry.state, "blocked");
    assert.equal(blockedEntry.blockedReason, "gate");
    const failedEntry = result.items.find((i) => i.id === "item-failed");
    assert.equal(failedEntry.state, "failed");
    assert.equal(failedEntry.failureReason, "session reported failed: gone");

    const blockedRec = await readRecord({ queueDir, id: "item-blocked" });
    assert.equal(blockedRec.state, "blocked");
    assert.equal(blockedRec.reason, "gate");
    const failedRec = await readRecord({ queueDir, id: "item-failed" });
    assert.equal(failedRec.state, "failed");
    assert.equal(failedRec.reason, "session reported failed: gone");

    assert.match(result.report, /### item-blocked — blocked/);
    assert.match(result.report, /### item-failed — failed/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S10: no tmux kill-session is attempted when the launched sessionName is empty", async () => {
  const root = await makeTempDir("night-shift-runner-kill-nosession-");
  try {
    const queueDir = path.join(root, "queue");
    const repo = await makeEligibleRepo(root, "repo-kill-nosession");
    await createRecord({ queueDir, id: "item-1", repositoryPath: repo, objective: "No session name", tokenBudget: 10_000 });

    const calls = [];
    const result = await runNightShift({
      queueDir,
      ownerSessionId: "bot-1",
      runCommand: recordingRunCommand(calls),
      now: FIXED_NOW,
      sleep: NOOP_SLEEP,
      launchSessionFn: async (opts) => ({
        itemId: opts.itemId,
        sessionName: "",
        repositoryPath: opts.repositoryPath,
        worktreePath: path.join(root, "wt", opts.itemId),
        branchName: opts.branchName,
        modeVerified: true,
      }),
      pollSessionFn: async () => ({
        status: "failed",
        reason: "session reported failed: gone",
        lastActivityAt: FIXED_NOW(),
      }),
      deliverFn: async () => ({ commitSha: "x", branchName: "b", prUrl: "https://example.com/pr/1" }),
    });

    assert.equal(killSessionCalls(calls).length, 0, "empty sessionName must skip the kill");
    assert.equal(result.items[0].state, "failed");
    const rec = await readRecord({ queueDir, id: "item-1" });
    assert.equal(rec.state, "failed");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
