import test from "node:test";
import assert from "node:assert/strict";
import { launchSession, DEFAULT_TUI_READY_MARKER } from "./launch-session.mjs";
import { HeadlessSessionUnsupportedError } from "./headless-session-unsupported-error.mjs";
import { TmuxUnavailableError } from "./tmux-unavailable-error.mjs";
import { ModeVerificationError } from "./mode-verification-error.mjs";

const baseOptions = {
  itemId: "repo-alpha-task-1",
  repositoryPath: "/repo/alpha",
  objective: "Implement T2 in lib/session",
};

function makeFake({ paneAfterNewSession = "pi TUI ready", confirmMode = true, failTmuxVersion = false } = {}) {
  const calls = [];
  const sleeps = [];
  let pane = "";
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "-V") {
      if (failTmuxVersion) {
        const err = new Error("spawn tmux ENOENT");
        err.code = "ENOENT";
        throw err;
      }
      return { stdout: "tmux 3.4a", stderr: "" };
    }
    if (command === "git") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "new-session") {
      pane = paneAfterNewSession;
      return { stdout: "", stderr: "" };
    }
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "send-keys") {
      const textArgs = args.slice(3); // after ["send-keys", "-t", name]
      const joined = textArgs.join(" ");
      if (joined.includes("/gentle:mode")) {
        if (confirmMode) pane = "Mode set to super-yolo — all permissions granted";
      }
      return { stdout: "", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
  const sleep = async (ms) => {
    sleeps.push(ms);
  };
  return { calls, sleeps, runCommand, sleep };
}

function launchArgs(fake, extra = {}) {
  return {
    ...baseOptions,
    worktreePath: "/tmp/wt-1",
    branchName: "night-shift/repo-alpha-task-1",
    baseRef: "main",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    readyMaxAttempts: 5,
    readyIntervalMs: 1,
    modeMaxAttempts: 5,
    modeIntervalMs: 1,
    ...extra,
  };
}

test("S4/S6 happy path ordering: tmux check -> worktree -> new-session(cwd=worktree, pi ...piArgs) -> readiness -> /gentle:mode super-yolo -> verify pane -> objective", async () => {
  const fake = makeFake();
  const result = await launchSession(launchArgs(fake));
  const seq = fake.calls.map((c) => `${c.command} ${c.args.join(" ")}`);

  // 1. tmux availability check first
  assert.deepEqual(fake.calls[0], { command: "tmux", args: ["-V"], options: {} });

  // 2. dedicated worktree for the item
  assert.deepEqual(fake.calls[1], {
    command: "git",
    args: ["-C", "/repo/alpha", "worktree", "add", "-b", "night-shift/repo-alpha-task-1", "/tmp/wt-1", "main"],
    options: { cwd: "/repo/alpha" },
  });

  // 3. tmux new-session: unique name, cwd = worktree (via tmux -c), command `pi ...piArgs`
  const ns = fake.calls[2];
  assert.equal(ns.command, "tmux");
  assert.equal(ns.args[0], "new-session");
  assert.ok(ns.args.includes("-d"), "detached new-session");
  const sessionName = ns.args[ns.args.indexOf("-s") + 1];
  assert.match(sessionName, /^night-shift-repo-alpha-task-1$/);
  assert.equal(ns.args[ns.args.indexOf("-c") + 1], "/tmp/wt-1", "tmux cwd is the worktree");
  const piIdx = ns.args.indexOf("pi");
  assert.ok(piIdx > 0, "session runs pi");
  assert.deepEqual(ns.args.slice(piIdx + 1), [], "pi receives only ...piArgs, never -c/--continue/a positional worktree path");

  // 4. TUI readiness poll (capture-pane) before sending anything
  assert.equal(fake.calls[3].command, "tmux");
  assert.equal(fake.calls[3].args[0], "capture-pane");
  assert.ok(fake.calls[3].args.includes(sessionName));

  // 5. /gentle:mode super-yolo + Enter sent before any verification capture of the marker
  const modeCall = fake.calls[4];
  assert.equal(modeCall.args[0], "send-keys");
  assert.ok(modeCall.args.includes("/gentle:mode super-yolo"));
  assert.ok(modeCall.args.includes("Enter"), "mode command submitted with Enter");

  // 6. verification capture after the mode command
  assert.equal(fake.calls[5].args[0], "capture-pane");

  // 7. objective sent only AFTER verified: last two calls are objective literal + Enter
  assert.deepEqual(fake.calls.at(-2).args.slice(0, 4), ["send-keys", "-t", sessionName, "-l"]);
  assert.ok(fake.calls.at(-2).args.includes("Implement T2 in lib/session"));
  assert.deepEqual(fake.calls.at(-1).args, ["send-keys", "-t", sessionName, "Enter"]);

  const modeIdx = seq.findIndex((s) => s.includes("/gentle:mode super-yolo"));
  const objIdx = seq.findIndex((s) => s.includes("Implement T2 in lib/session"));
  assert.ok(modeIdx < objIdx, "mode command before objective");

  assert.equal(result.sessionName, sessionName);
  assert.equal(result.modeVerified, true);
  assert.equal(result.modeAttempts, 1);
  assert.equal(result.worktreePath, "/tmp/wt-1");
  assert.equal(result.branchName, "night-shift/repo-alpha-task-1");
});

test("S4 regression: pi never receives -c/--continue or a positional worktree path — only ...piArgs", async () => {
  const fake = makeFake();
  await launchSession(launchArgs(fake, { piArgs: ["--verbose", "--model", "fast"] }));
  const ns = fake.calls.find((c) => c.command === "tmux" && c.args[0] === "new-session");
  const piIdx = ns.args.indexOf("pi");
  assert.deepEqual(ns.args.slice(piIdx + 1), ["--verbose", "--model", "fast"], "pi gets exactly ...piArgs and nothing after");
  const tail = ns.args.slice(piIdx + 1);
  assert.ok(!tail.includes("-c"), "no -c passed to pi");
  assert.ok(!tail.includes("--continue"), "no --continue passed to pi");
  assert.ok(tail.every((a) => !String(a).includes("/tmp/wt-1")), "no positional worktree path passed to pi");
});

test("each item gets a unique tmux session name derived from the item id", async () => {
  const a = makeFake();
  const b = makeFake();
  const ra = await launchSession(launchArgs(a, { itemId: "item-A", worktreePath: "/tmp/wt-a", branchName: "night-shift/item-A" }));
  const rb = await launchSession(launchArgs(b, { itemId: "item-B", worktreePath: "/tmp/wt-b", branchName: "night-shift/item-B" }));
  assert.match(ra.sessionName, /^night-shift-item-A$/);
  assert.match(rb.sessionName, /^night-shift-item-B$/);
  assert.notEqual(ra.sessionName, rb.sessionName);
});

for (const [label, extra] of [
  ["headless: true", { headless: true }],
  ['mode: "print"', { mode: "print" }],
  ["piArgs contains --print", { piArgs: ["--print"] }],
  ["piArgs contains -p", { piArgs: ["-p"] }],
  ["piArgs contains --print among others", { piArgs: ["--verbose", "--print"] }],
]) {
  test(`S5 refuses headless launch (${label}) immediately, before any side effect`, async () => {
    const fake = makeFake();
    await assert.rejects(
      () => launchSession(launchArgs(fake, extra)),
      (err) => {
        assert.ok(err instanceof HeadlessSessionUnsupportedError, `expected HeadlessSessionUnsupportedError, got ${err}`);
        assert.equal(err.name, "HeadlessSessionUnsupportedError");
        assert.match(err.message, /interactive/i);
        return true;
      }
    );
    assert.equal(fake.calls.length, 0, "refusal must happen before any command runs (no worktree, no tmux)");
  });
}

test("S5 throws TmuxUnavailableError when tmux -V fails, and creates no worktree", async () => {
  const fake = makeFake({ failTmuxVersion: true });
  await assert.rejects(
    () => launchSession(launchArgs(fake)),
    (err) => {
      assert.ok(err instanceof TmuxUnavailableError, `expected TmuxUnavailableError, got ${err}`);
      assert.equal(err.name, "TmuxUnavailableError");
      return true;
    }
  );
  assert.ok(fake.calls.every((c) => c.command !== "git"), "no worktree may be created without tmux");
});

test("S6 mode verification failure aborts BEFORE the objective, kills the tmux session and removes the worktree", async () => {
  const fake = makeFake({ confirmMode: false });
  await assert.rejects(
    () => launchSession(launchArgs(fake, { branchName: "b", modeMaxAttempts: 3 })),
    (err) => {
      assert.ok(err instanceof ModeVerificationError, `expected ModeVerificationError, got ${err}`);
      assert.equal(err.name, "ModeVerificationError");
      assert.equal(err.attempts, 3);
      assert.equal(err.stage, "mode");
      assert.equal(typeof err.paneExcerpt, "string");
      assert.match(err.message, /NOT sent|never sent|no se envi/i);
      return true;
    }
  );
  const seq = fake.calls.map((c) => `${c.command} ${c.args.join(" ")}`);
  const modeIdx = seq.findIndex((s) => s.includes("/gentle:mode super-yolo"));
  assert.ok(modeIdx >= 0, "mode command was sent");
  assert.ok(
    !seq.some((s) => s.includes("Implement T2 in lib/session")),
    "objective must NEVER be sent without verified super-yolo"
  );
  assert.ok(!seq.slice(modeIdx + 1).some((s) => s.includes("Implement T2")), "nothing objective-like after the mode command");
  assert.ok(seq.some((s) => s.startsWith("tmux kill-session")), "tmux session killed on failure");
  assert.ok(seq.some((s) => s.includes("worktree remove")), "worktree removed on failure");
  // verification polled capture-pane exactly modeMaxAttempts times after the mode command
  const capturesAfterMode = seq.slice(modeIdx + 1).filter((s) => s.startsWith("tmux capture-pane"));
  assert.equal(capturesAfterMode.length, 3);
});

test("launchSession validates required options", async () => {
  const fake = makeFake();
  await assert.rejects(() => launchSession(launchArgs(fake, { itemId: "" })), TypeError);
  await assert.rejects(() => launchSession(launchArgs(fake, { objective: "" })), TypeError);
  await assert.rejects(() => launchSession(launchArgs(fake, { repositoryPath: "" })), TypeError);
  assert.equal(fake.calls.length, 0);
});

test("single-line objective still uses send-keys -l + Enter and never touches set-buffer/paste-buffer", async () => {
  const fake = makeFake();
  await launchSession(launchArgs(fake));
  const ns = fake.calls.find((c) => c.command === "tmux" && c.args[0] === "new-session");
  const sessionName = ns.args[ns.args.indexOf("-s") + 1];
  assert.ok(!fake.calls.some((c) => c.args[0] === "set-buffer"), "no set-buffer for a single-line objective");
  assert.ok(!fake.calls.some((c) => c.args[0] === "paste-buffer"), "no paste-buffer for a single-line objective");
  assert.deepEqual(fake.calls.at(-2).args.slice(0, 4), ["send-keys", "-t", sessionName, "-l"]);
  assert.ok(fake.calls.at(-2).args.includes("Implement T2 in lib/session"));
  assert.deepEqual(fake.calls.at(-1).args, ["send-keys", "-t", sessionName, "Enter"]);
});

test("multiline objective (night preamble) is sent via bracketed paste: set-buffer + paste-buffer -p -d + Enter, never send-keys -l", async () => {
  const fake = makeFake();
  const objective = "# Night-shift objective preamble\nline two\nNIGHT_SHIFT_OUTCOME: completed commit=<sha>\nlast line";
  await launchSession(launchArgs(fake, { objective }));
  const ns = fake.calls.find((c) => c.command === "tmux" && c.args[0] === "new-session");
  const sessionName = ns.args[ns.args.indexOf("-s") + 1];
  const bufferName = `${sessionName}-objective`;

  const setBuffer = fake.calls.find((c) => c.command === "tmux" && c.args[0] === "set-buffer");
  assert.ok(setBuffer, "set-buffer must be used for multiline objectives");
  assert.deepEqual(setBuffer.args, ["set-buffer", "-b", bufferName, "--", objective]);

  const paste = fake.calls.find((c) => c.command === "tmux" && c.args[0] === "paste-buffer");
  assert.ok(paste, "paste-buffer must be used for multiline objectives");
  assert.deepEqual(paste.args, ["paste-buffer", "-p", "-d", "-b", bufferName, "-t", sessionName]);

  assert.ok(!fake.calls.some((c) => c.args[0] === "send-keys" && c.args.includes("-l") && c.args.includes(objective)), "multiline text must never go through send-keys -l");
  assert.deepEqual(fake.calls.at(-1), { command: "tmux", args: ["send-keys", "-t", sessionName, "Enter"], options: {} });

  const seq = fake.calls.map((c) => c.args[0]);
  assert.ok(seq.indexOf("set-buffer") < seq.indexOf("paste-buffer"), "set-buffer before paste-buffer");
  assert.ok(seq.indexOf("paste-buffer") < seq.length - 1, "paste-buffer before the final Enter");
});

test("DEFAULT_TUI_READY_MARKER matches real TUI prompt/panel markers and ignores pre-TUI startup noise", () => {
  for (const ready of ["❯ ", "› ", "[ Panel ]", "ctx 0% │ $0.000", "pi TUI ready"]) {
    assert.ok(DEFAULT_TUI_READY_MARKER.test(ready), `should match ${JSON.stringify(ready)}`);
  }
  for (const noise of ["[altup-guard] install: installed (installed)", "gentle-ai\nWorkBuddy AI\n", "Loading extensions..."]) {
    assert.ok(!DEFAULT_TUI_READY_MARKER.test(noise), `must NOT match ${JSON.stringify(noise)}`);
  }
});

test("E2E#2: waitForTuiReady ignores pre-TUI startup log lines and banners until a real TUI marker appears", async () => {
  const calls = [];
  let captures = 0;
  let pane = "";
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    if (command === "tmux" && args[0] === "-V") return { stdout: "tmux 3.4a", stderr: "" };
    if (command === "git") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "new-session") {
      pane = "[altup-guard] install: installed (installed)\ngentle-ai\nWorkBuddy AI";
      return { stdout: "", stderr: "" };
    }
    if (command === "tmux" && args[0] === "capture-pane") {
      captures += 1;
      if (captures >= 3 && !pane.includes("SUPER-YOLO")) pane = "ctx 0% │ $0.000\n❯ ";
      return { stdout: pane, stderr: "" };
    }
    if (command === "tmux" && args[0] === "send-keys") {
      const textArgs = args.slice(3).join(" ");
      if (textArgs.includes("/gentle:mode")) {
        // Sent before the TUI mounted: echoed raw, mode NOT applied.
        if (pane.includes("❯")) pane = "💥 SUPER-YOLO mode enabled";
      }
      return { stdout: "", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
  const result = await launchSession({
    ...baseOptions,
    worktreePath: "/tmp/wt-marker",
    branchName: "night-shift/marker",
    runCommand,
    sleep: async () => {},
    readyMaxAttempts: 10,
    readyIntervalMs: 1,
    modeMaxAttempts: 5,
    modeIntervalMs: 1,
  });
  assert.equal(result.modeVerified, true, "mode command must only be sent after a real TUI marker appeared");
  const modeIdx = calls.findIndex((c) => c.args[0] === "send-keys" && c.args.slice(3).join(" ").includes("/gentle:mode"));
  const capturesBeforeMode = calls.slice(0, modeIdx).filter((c) => c.args[0] === "capture-pane").length;
  assert.ok(capturesBeforeMode >= 3, `mode command sent before the TUI marker (captures before mode: ${capturesBeforeMode})`);
});

test("E2E#2: default readyMaxAttempts is 60 — a TUI prompt appearing after >20 captures still becomes ready", async () => {
  let captures = 0;
  let pane = "";
  const runCommand = async (command, args = []) => {
    if (command === "tmux" && args[0] === "-V") return { stdout: "tmux 3.4a", stderr: "" };
    if (command === "git") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "new-session") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "capture-pane") {
      captures += 1;
      if (captures >= 30 && !pane.includes("SUPER-YOLO")) pane = "❯ ";
      return { stdout: pane, stderr: "" };
    }
    if (command === "tmux" && args[0] === "send-keys" && args.slice(3).join(" ").includes("/gentle:mode")) {
      pane = "💥 SUPER-YOLO";
      return { stdout: "", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
  const result = await launchSession({
    ...baseOptions,
    worktreePath: "/tmp/wt-60",
    branchName: "night-shift/r60",
    runCommand,
    sleep: async () => {},
    modeMaxAttempts: 5,
    modeIntervalMs: 1,
  });
  assert.equal(result.modeVerified, true);
  assert.ok(captures >= 30, "readiness must have waited past the old 20-attempt cap");
});

function makeEventFake() {
  const events = [];
  let pane = "❯ ";
  const runCommand = async (command, args = [], options = {}) => {
    events.push({ type: "call", command, args: [...args], options });
    if (command === "tmux" && args[0] === "-V") return { stdout: "tmux 3.4a", stderr: "" };
    if (command === "git") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "new-session") return { stdout: "", stderr: "" };
    if (command === "tmux" && args[0] === "capture-pane") return { stdout: pane, stderr: "" };
    if (command === "tmux" && args[0] === "send-keys" && args.slice(3).join(" ").includes("/gentle:mode")) {
      pane = "💥 SUPER-YOLO";
    }
    return { stdout: "", stderr: "" };
  };
  const sleep = async (ms) => {
    events.push({ type: "sleep", ms });
  };
  return { events, runCommand, sleep };
}

function pasteAndEnterIndexes(events) {
  const pasteIdx = events.findIndex((e) => e.type === "call" && e.command === "tmux" && e.args[0] === "paste-buffer");
  const enterIdx = events
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.type === "call" && e.command === "tmux" && e.args[0] === "send-keys" && e.args.length === 4 && e.args[3] === "Enter")
    .at(-1).i;
  return { pasteIdx, enterIdx };
}

test("E2E#2: multiline bracketed paste sleeps pasteSubmitDelayMs between paste-buffer and the submitting Enter", async () => {
  const fake = makeEventFake();
  await launchSession({
    ...baseOptions,
    objective: "line1\nline2\nline3",
    worktreePath: "/tmp/wt-paste",
    branchName: "night-shift/paste",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    readyMaxAttempts: 5,
    readyIntervalMs: 1,
    modeMaxAttempts: 5,
    modeIntervalMs: 1,
    pasteSubmitDelayMs: 123,
  });
  const { pasteIdx, enterIdx } = pasteAndEnterIndexes(fake.events);
  assert.ok(pasteIdx > -1 && enterIdx > pasteIdx, "paste-buffer before the final Enter");
  const sleepsBetween = fake.events.slice(pasteIdx + 1, enterIdx).filter((e) => e.type === "sleep").map((e) => e.ms);
  assert.deepEqual(sleepsBetween, [123], "exactly one pasteSubmitDelayMs sleep between paste-buffer and Enter");
});

test("E2E#2: pasteSubmitDelayMs defaults to 300ms", async () => {
  const fake = makeEventFake();
  await launchSession({
    ...baseOptions,
    objective: "a\nb",
    worktreePath: "/tmp/wt-paste-default",
    branchName: "night-shift/paste-default",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    readyMaxAttempts: 5,
    readyIntervalMs: 1,
    modeMaxAttempts: 5,
    modeIntervalMs: 1,
  });
  const { pasteIdx, enterIdx } = pasteAndEnterIndexes(fake.events);
  const sleepsBetween = fake.events.slice(pasteIdx + 1, enterIdx).filter((e) => e.type === "sleep").map((e) => e.ms);
  assert.deepEqual(sleepsBetween, [300], "default paste submit delay is 300ms so the bracketed-paste end sequence is processed before Enter");
});
