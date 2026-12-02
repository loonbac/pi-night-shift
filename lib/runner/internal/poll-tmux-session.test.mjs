import test from "node:test";
import assert from "node:assert/strict";
import { createTmuxSessionPoller, normalizePaneForActivity } from "./poll-tmux-session.mjs";
import { buildNightPreamble } from "../../preamble/public.mjs";

const SESSION = "night-shift-item-1";
const WORKTREE = "/wt/item-1";
const FULL_SHA = "0123456789abcdef0123456789abcdef01234567";
const SHORT_SHA = "abc1234";

function makeClock(start = 1_000) {
  let t = start;
  return { now: () => t, set: (v) => { t = v; } };
}

function captureRunner(calls, getPane) {
  return async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") {
      const pane = getPane();
      if (pane instanceof Error) throw pane;
      return { stdout: pane, stderr: "" };
    }
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    return { stdout: "", stderr: "" };
  };
}

test("validates required options", () => {
  assert.throws(() => createTmuxSessionPoller({ sessionName: "", worktreePath: WORKTREE }), TypeError);
  assert.throws(() => createTmuxSessionPoller({ sessionName: SESSION, worktreePath: "" }), TypeError);
  assert.throws(() => createTmuxSessionPoller({}), TypeError);
  assert.throws(() => createTmuxSessionPoller(), TypeError);
});

test("poll captures the pane joined (-J) with history depth -S -200 and reports working; only a changed pane advances lastActivityAt (S10)", async () => {
  const clock = makeClock(1_000);
  const calls = [];
  let pane = "pi TUI ready";
  const runCommand = captureRunner(calls, () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });

  const first = await poll();
  assert.deepEqual(calls[0], {
    command: "tmux",
    args: ["capture-pane", "-t", SESSION, "-p", "-J", "-S", "-200"],
    options: {},
  });
  assert.ok(calls[0].args.includes("-J"), "capture-pane must join soft-wrapped lines so sentinels are not split");
  assert.equal(first.status, "working");
  assert.equal(first.lastActivityAt, 1_000);

  clock.set(2_000);
  const second = await poll();
  assert.equal(second.status, "working");
  assert.equal(second.lastActivityAt, 1_000, "unchanged pane must NOT advance lastActivityAt");

  clock.set(3_000);
  pane = "pi TUI streaming tokens...";
  const third = await poll();
  assert.equal(third.status, "working");
  assert.equal(third.lastActivityAt, 3_000, "changed pane advances lastActivityAt");

  clock.set(4_000);
  const fourth = await poll();
  assert.equal(fourth.lastActivityAt, 3_000, "frozen pane stops advancing lastActivityAt");
});

test("human gate in the pane is reported as consentRequired working before any outcome parsing (S15)", async () => {
  const clock = makeClock(5_000);
  const calls = [];
  const runCommand = captureRunner(calls, () => "Approve provider consent for this session? [y/N]");
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, true);
  assert.match(snap.reason, /^human gate detected \(provider-consent\): /);
  assert.equal(snap.lastActivityAt, 5_000);
});

test("completed outcome: LAST real line wins, <sha> placeholder ignored, commit verified via git in the worktree, idle session killed", async () => {
  const clock = makeClock(10_000);
  const calls = [];
  const pane = [
    "NIGHT_SHIFT_OUTCOME: completed commit=<sha>",
    "NIGHT_SHIFT_OUTCOME: completed commit=deadbee",
    `NIGHT_SHIFT_OUTCOME: completed commit=${SHORT_SHA}`,
    "",
  ].join("\n");
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    if (command === "git" && args[2] === "rev-parse") {
      assert.deepEqual(args, ["-C", WORKTREE, "rev-parse", "--verify", `${SHORT_SHA}^{commit}`]);
      return { stdout: `${FULL_SHA}\n`, stderr: "" };
    }
    if (command === "git" && args[2] === "log") {
      assert.deepEqual(args, ["-C", WORKTREE, "log", "-1", "--format=%H%n%B", SHORT_SHA]);
      return { stdout: `${FULL_SHA}\nfeat: real work\n\nRisk: none\n`, stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });
  const snap = await poll();
  assert.equal(snap.status, "completed");
  assert.equal(snap.commitSha, FULL_SHA, "full SHA from git log, not the short one from the pane");
  assert.equal(snap.commitMessage, "feat: real work\n\nRisk: none\n");
  assert.equal(snap.verifierVerdict, undefined);
  assert.equal(snap.lastActivityAt, 10_000);
  assert.ok(
    calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session" && c.args.includes(SESSION)),
    "idle tmux session killed after completion"
  );
});

test("NIGHT_SHIFT_VERIFIER line is parsed into verifierVerdict; the <...> placeholder line is ignored", async () => {
  const calls = [];
  const pane = [
    "NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>",
    `NIGHT_SHIFT_VERIFIER: status=PASS commit=${SHORT_SHA} agent=verifier-9 method=node --test`,
    `NIGHT_SHIFT_OUTCOME: completed commit=${SHORT_SHA}`,
  ].join("\n");
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    if (command === "git" && args[2] === "rev-parse") return { stdout: `${FULL_SHA}\n`, stderr: "" };
    if (command === "git" && args[2] === "log") return { stdout: `${FULL_SHA}\nfeat: x\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 1 });
  const snap = await poll();
  assert.equal(snap.status, "completed");
  assert.deepEqual(snap.verifierVerdict, {
    verifierRole: "gentle-ai-verify",
    readOnly: true,
    status: "PASS",
    observedCommitSha: SHORT_SHA,
    verifierAgentId: "verifier-9",
    method: "node --test",
  });
});

test("reported commit that git cannot verify becomes blocked and the session is still killed", async () => {
  const calls = [];
  const pane = `NIGHT_SHIFT_OUTCOME: completed commit=${SHORT_SHA}`;
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    if (command === "git") throw new Error("fatal: bad revision");
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 42 });
  const snap = await poll();
  assert.equal(snap.status, "blocked");
  assert.equal(snap.reason, `reported commit ${SHORT_SHA} not found in worktree`);
  assert.equal(snap.lastActivityAt, 42);
  assert.ok(calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session"), "session killed even on unverifiable commit");
});

test("blocked outcome: <single-line reason> placeholder ignored, LAST real reason wins, session killed", async () => {
  const calls = [];
  const pane = [
    "NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>",
    "NIGHT_SHIFT_OUTCOME: blocked reason=first attempt reason",
    "NIGHT_SHIFT_OUTCOME: blocked reason=ran out of context window",
  ].join("\n");
  const runCommand = captureRunner(calls, () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 7 });
  const snap = await poll();
  assert.equal(snap.status, "blocked");
  assert.equal(snap.reason, "ran out of context window");
  assert.equal(snap.lastActivityAt, 7);
  assert.ok(calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session" && c.args.includes(SESSION)));
});

test("pane showing ONLY the preamble's placeholder lines stays working (placeholders are never parsed as outcomes)", async () => {
  const pane = [
    "NIGHT_SHIFT_OUTCOME: completed commit=<sha>",
    "NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>",
    "NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>",
  ].join("\n");
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 9 });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, undefined);
  assert.equal(snap.reason, undefined);
});

test("session exited fallback: commits on baseBranch..HEAD make it completed from git HEAD", async () => {
  const clock = makeClock(77_000);
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") throw new Error("can't find session: " + SESSION);
    if (command === "git" && args[2] === "rev-list") {
      assert.deepEqual(args, ["-C", WORKTREE, "rev-list", "--count", "master..HEAD"]);
      return { stdout: "2\n", stderr: "" };
    }
    if (command === "git" && args[2] === "log") {
      assert.deepEqual(args, ["-C", WORKTREE, "log", "-1", "--format=%H%n%B", "HEAD"]);
      return { stdout: `${FULL_SHA}\nfix: from exited session\n`, stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });
  const snap = await poll();
  assert.equal(snap.status, "completed");
  assert.equal(snap.commitSha, FULL_SHA);
  assert.equal(snap.commitMessage, "fix: from exited session\n");
  assert.equal(snap.lastActivityAt, 77_000);
});

test("session exited fallback without commits is blocked", async () => {
  const clock = makeClock(88_000);
  const runCommand = async (command, args = []) => {
    if (command === "tmux" && args[0] === "capture-pane") throw new Error("session gone");
    if (command === "git" && args[2] === "rev-list") return { stdout: "0\n", stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });
  const snap = await poll();
  assert.equal(snap.status, "blocked");
  assert.equal(snap.reason, "tmux session exited without producing any commits on branch");
  assert.equal(snap.lastActivityAt, 88_000);
});

test("session exited fallback honors a custom baseBranch", async () => {
  const calls = [];
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") throw new Error("session gone");
    if (command === "git" && args[2] === "rev-list") return { stdout: "1\n", stderr: "" };
    if (command === "git" && args[2] === "log") return { stdout: `${FULL_SHA}\nx\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, baseBranch: "main", runCommand, now: () => 1 });
  const snap = await poll();
  assert.equal(snap.status, "completed");
  assert.ok(calls.some((c) => c.command === "git" && c.args.includes("main..HEAD")));
});

function preambleText() {
  return buildNightPreamble({
    itemId: "item-1",
    repositoryPath: "/repo/x",
    branchName: "night-shift/item-1",
    worktreePath: WORKTREE,
    objective: "Do the thing",
    featureDocPath: "odd/tasks/night-shift.md",
  });
}

test("RED-E2E: full buildNightPreamble echoed in the pane (box-padded, like Pi TUI renders it) does NOT self-trigger the human gate when promptText is passed", async () => {
  const prompt = preambleText();
  assert.ok(prompt.includes("provider consent, maintenance authorization, or opaque-token"), "preamble really contains the gate-triggering line");
  const paddedEcho = prompt.split("\n").map((l) => (l.length > 0 ? `│ ${l}` : "│")).join("\n");
  const pane = `pi TUI ready\n${paddedEcho}\n❯ `;
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, promptText: prompt, runCommand, now: () => 1 });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, undefined, "our own echoed preamble must never self-trigger inspectHumanGate");
});

test("without promptText the echoed preamble DOES self-trigger the gate (documents why promptText is required)", async () => {
  const pane = preambleText();
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 1 });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, true);
  assert.match(snap.reason, /provider-consent/);
});

test("a genuinely new consent prompt appearing alongside the echoed preamble STILL triggers consentRequired immediately", async () => {
  const prompt = preambleText();
  const pane = `${prompt}\nProvider consent required: consentBinding=cb_123`;
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, promptText: prompt, runCommand, now: () => 2 });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, true);
  assert.match(snap.reason, /^human gate detected \(provider-consent\): /);
  assert.equal(snap.lastActivityAt, 2);
});

test("indented and backtick-wrapped outcome lines are parsed; indented/backticked <...> placeholders are still ignored", async () => {
  const calls = [];
  const pane = [
    "  `NIGHT_SHIFT_OUTCOME: completed commit=<sha>`",
    "    NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>",
    "  `NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>`",
    "  `NIGHT_SHIFT_OUTCOME: completed commit=abc1234`",
    " `NIGHT_SHIFT_VERIFIER: status=ISSUES commit=abc1234 agent=v-1 method=npm test`",
  ].join("\n");
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    if (command === "git" && args[2] === "rev-parse") return { stdout: `${FULL_SHA}\n`, stderr: "" };
    if (command === "git" && args[2] === "log") return { stdout: `${FULL_SHA}\nfeat: wrapped\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 3 });
  const snap = await poll();
  assert.equal(snap.status, "completed", "backtick-wrapped + indented real outcome line must parse");
  assert.equal(snap.commitSha, FULL_SHA);
  assert.deepEqual(snap.verifierVerdict, {
    verifierRole: "gentle-ai-verify",
    readOnly: true,
    status: "ISSUES",
    observedCommitSha: "abc1234",
    verifierAgentId: "v-1",
    method: "npm test",
  });
});

test("indented/backticked blocked line is parsed with its real reason", async () => {
  const calls = [];
  const pane = "   `NIGHT_SHIFT_OUTCOME: blocked reason=stuck on a human gate`";
  const runCommand = captureRunner(calls, () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 4 });
  const snap = await poll();
  assert.equal(snap.status, "blocked");
  assert.equal(snap.reason, "stuck on a human gate");
  assert.ok(calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session"));
});

test("pane with ONLY indented/backticked placeholder lines stays working", async () => {
  const pane = [
    "  `NIGHT_SHIFT_OUTCOME: completed commit=<sha>`",
    "  `NIGHT_SHIFT_OUTCOME: blocked reason=<single-line reason>`",
    "  `NIGHT_SHIFT_VERIFIER: status=<PASS|ISSUES|BLOCKED> commit=<sha> agent=<verifier-agent-id> method=<method>`",
  ].join("\n");
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, promptText: preambleText(), runCommand, now: () => 5 });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, undefined);
});

test("normalizePaneForActivity erases volatile TUI chrome so chrome-only pane changes compare equal", () => {
  const before = normalizePaneForActivity("⠋ working 12:34:56 1m 23s ctx 5%\n[altup-guard] install: installed\n|/-\\\n─────\nreal line\n");
  const after = normalizePaneForActivity("⠙ working 12:35:01 1m 28s ctx 9%\n[altup-guard] install: still running\n\\ \n─────\nreal line\n");
  assert.equal(after, before, "panes differing only in spinner glyph, clock, elapsed timer, pct and guard chrome must normalize equal");
  assert.ok(!before.includes("[altup-guard]"), "ambient guard/startup lines are dropped");
  assert.ok(before.includes("real line"), "real content is preserved verbatim");
  assert.ok(!/12:34:56|1m 23s|5%/.test(before), "clock, elapsed and percentage values are erased");

  const barA = normalizePaneForActivity("loading [██████░░░░] 60%");
  const barB = normalizePaneForActivity("loading [██░░░░░░░░] 20%");
  assert.equal(barA, barB, "progress-bar fill and percentage are volatile");
  assert.ok(barA.includes("<bar>"), "progress bars collapse to a stable token");

  assert.notEqual(normalizePaneForActivity("real line A"), normalizePaneForActivity("real line B"), "real content changes must still compare different");
});

test("volatile TUI chrome (spinners, timers, status footer, [altup-guard] lines) does NOT advance lastActivityAt; real content does (S10)", async () => {
  const clock = makeClock(1_000);
  let pane = "⠋ working 0:00 0m 00s ctx 0%\n[altup-guard] install: installed\n";
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });

  const first = await poll();
  assert.equal(first.status, "working");
  assert.equal(first.lastActivityAt, 1_000);

  clock.set(2_000);
  pane = "⠙ working 0:07 1m 07s ctx 12%\n[altup-guard] install: still running\n";
  const second = await poll();
  assert.equal(second.status, "working");
  assert.equal(second.lastActivityAt, 1_000, "chrome-only change must NOT count as new activity");

  clock.set(3_000);
  pane = "⠹ working 0:08 1m 08s ctx 13%\n[altup-guard] done\nfeat: real progress line\n";
  const third = await poll();
  assert.equal(third.status, "working");
  assert.equal(third.lastActivityAt, 3_000, "a real new content line still counts as activity");

  clock.set(4_000);
  const fourth = await poll();
  assert.equal(fourth.lastActivityAt, 3_000, "frozen pane stops advancing lastActivityAt");
});

test("NIGHT_SHIFT_OUTCOME is still parsed from a pane full of volatile chrome and [altup-guard] lines", async () => {
  const calls = [];
  const pane = ["⠋ working 12:34:56 1m 23s ctx 5%", "[altup-guard] install: installed", `NIGHT_SHIFT_OUTCOME: completed commit=${SHORT_SHA}`].join("\n");
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "kill-session") return { stdout: "", stderr: "" };
    if (command === "git" && args[2] === "rev-parse") return { stdout: `${FULL_SHA}\n`, stderr: "" };
    if (command === "git" && args[2] === "log") return { stdout: `${FULL_SHA}\nfeat: chrome pane\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: () => 11 });
  const snap = await poll();
  assert.equal(snap.status, "completed", "outcome detection runs on the raw pane, not the normalized one");
  assert.equal(snap.commitSha, FULL_SHA);
  assert.ok(calls.some((c) => c.command === "tmux" && c.args[0] === "kill-session"));
});

test("a consent gate surrounded by volatile chrome still triggers consentRequired (S15)", async () => {
  const clock = makeClock(6_000);
  const pane = "⠋ working 12:34:56 ctx 5%\n[altup-guard] install: installed\nApprove provider consent for this session? [y/N]";
  const runCommand = captureRunner([], () => pane);
  const poll = createTmuxSessionPoller({ sessionName: SESSION, worktreePath: WORKTREE, runCommand, now: clock.now });
  const snap = await poll();
  assert.equal(snap.status, "working");
  assert.equal(snap.consentRequired, true);
  assert.match(snap.reason, /^human gate detected \(provider-consent\): /);
});
