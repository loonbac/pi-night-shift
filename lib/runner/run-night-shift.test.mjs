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
