# Night mode for pi-night-shift

Feature: a single explicit ON/OFF switch that runs the queue unattended overnight.
Branch: feature/nightmode (from main 9b869a3). Risk declared: item 4 (runner concurrency).

## Specs

S1. Agent tool `night_shift_nightmode { action: "on" | "off" }`. The agent calls it when the user
states the intent: "me voy a ir a dormir, continua en modo noche" (ON) or an equivalent stop (OFF).
It must not call it on loose words without that intent.

S2. Session command `/nightmode on|off`, same state as S1.

S3. ON marks the mode active and starts the runner over the queued items with `ownerSessionId` of the
session that activated it. ON while already active returns the current state and never starts a second
runner.

S4. OFF marks the mode off. No new item is claimed afterwards. The item in progress finishes and is
reported. OFF while already off does nothing.

S5. State lives in `<queueDir>/nightmode.json` as `{ "mode": "on" | "off", "ownerSessionId", "updatedAt" }`,
written atomically (temp file + rename). It survives restarts. Loading the extension never relaunches the
runner by itself; ON must be requested again.

S6. Night mode never asks questions. blocked and failed items go to the morning report. Decisions that
would normally ask are recorded through the existing preamble decision log (S8/S23).

S7. Night mode grants no new permission. Merge, publish to third parties, delete, and force-push stay
blocked by the existing delivery guard and appear in the decisions list.

S8. The PWA is out of scope. Only the state file and the read shape it needs are produced here.

S9. Default queue directory when `queueDir` is omitted: `~/.pi/agent/night-shift/queue`.

## Tasks

- T1 — S5, S3, S4 — writer: `lib/nightmode/` state module (read, atomic write, on/off transitions,
  idempotence, single active runner handle). Unit tests first (RED), then GREEN. Commit: 40833ad
  (fixes: 166719b skips nightmode.json in listRecords; 367fd8d cross-process lease, normalized queueDir).
- T2 — S4, S6, S7 — writer: runner checkpoint in `lib/runner/run-night-shift.mjs` so OFF stops new
  claims before each item; tests that the delivery guard still blocks forbidden actions in night mode.
  Commit: 4547d0e (checkpoint is re-read from nightmode.json in 367fd8d).
- T3 — S1, S2, S8, S9 — writer: `night_shift_nightmode` tool and `/nightmode` command wiring in
  `extension.mjs`, default queue directory, docs (README, lib/runner/README.md, AGENTS.md section 0 map).
  Commit: e1e4cb4.

## Log

L1. Relayed from session 01a23579-5ff3-7641-babd-9cd74e7dc4da, user's words: "que sea si le digo al agente
"me voy a ir a dormir, continua en modo noche" o sino con el comando nightmode, lo mismo desde la pwa".
Repo: pi-night-shift, main at 9b869a3. Do not touch pi-session-sync or .nixos. Do not merge.

L2. Parent reading confirmed to the requesting session (message 9a1484e7...): night mode = queue runs
unattended until empty or OFF; no questions; blocked/failed go to the morning report. Decisions taken:
default queue dir (S9), idempotent ON (S3), OFF finishes the current item (S4), no auto-relaunch on
restart (S5), item 4 risk (concurrency).

L3. Decisions taken during implementation (retractable: each is a separate commit or a small change):
- D1, S5: an empty queue drains at once, so ON on an empty queue ends with `off`. This is by design:
  a drained runner persists `off` (settle), and the next ON resumes. Not a bug.
- D2, S3: ON returns `alreadyActive` only when the file is `on` AND a live lease exists in this queue.
  File `on` with no lease (for example after a drain or a crash) starts a runner again.
- D3, S3/S4: one runner per queueDir across processes is enforced with `nightmode.runner.lock`
  (owner pid, `wx` create, stale-lease takeover by dead pid). OFF from any process stops the runner
  before its next claim, because the checkpoint re-reads `nightmode.json` on every item.
- D4, S5: `queueDir` is normalized with `path.resolve` (no trailing separator) before keying the
  registry, the lease and the state file, so `q` and `q/` are the same queue.
- D5, S5: `listRecords` skips `nightmode.json` by exact name. Without it the runner failed at its
  first listing.
- D6, S3: `ownerSessionId` falls back to `PI_SESSION_ID`; without either, ON is refused and nothing
  is written or started.

Known limits (not fixed in this change):
- A stale-lease takeover can race between two processes that both see the same dead pid.
- The atomic rename has no fsync, so a power loss can drop the most recent write.
- An ON that lands while the previous runner is still winding down can be overwritten by that
  runner's settle to `off`. The next ON resumes the queue.

L4. Evidence, live run (Pi with `pi -ne --extension pi-agy-acp --extension extension.mjs`, model
`antigravity-acp/gemini-4-hydrogen`, queue /tmp/nightmode-live-*/queue, two items):
- Intent phrase "me voy a ir a dormir, continua en modo noche": the agent called
  `night_shift_nightmode` with `action: "on"`, result `Night mode ON`.
- `nm-item-1` started (tmux session up), state `on`. `/nightmode off` was sent while it ran: the state
  file became `off`, `nm-item-1` finished (commits 90d8c6b, 3df3cf3), and `nm-item-2` stayed `queued`.
- ON again: `nm-item-2` was claimed and ran (commits 48155eb, c05b017); the queue drained and the
  state settled to `off`.
- Both items ended `failed` at `git push`: the test repo has no `origin`. This is the environment,
  not night mode.
- Fixed after the live run: `/nightmode` used to return its result string only, and the TUI did
  not show it. The command handler now reports through `ctx.ui.notify(message, level)`
  (`info` for ON, `warning` for OFF, `error` for the missing ownerSessionId), with the message
  naming the mode and the queueDir, and still returns the same string. Verified by unit tests
  in `extension.test.mjs` (fake ctx recording notify calls; the `{}` ctx path does not throw).
  Not verified live: a real GitHub remote with PR creation.

L5. Tracking close: all three tasks are done. Ready for review. Merge stays a human decision.

L6. User's words: "no tiene sentido 2 comandos, solo debe haber el comando nightmode y 2 argumentos on y off" and "yo escribo en pi nightmode y no sale en el menu de contexto de ayuda on y off". Decision (T3, S2; S1 unchanged): `extension.mjs` now registers exactly one slash command, `/nightmode on|off [queueDir]`, and advertises the two arguments through the command's `getArgumentCompletions` (prefix `""`/`"o"` -> `on`,`off`; `"on"` -> `on`; `"of"` -> `off`; no match -> `null`); the `pi.registerCommand("night-shift", ...)` block is removed. The `night_shift_nightmode` agent tool is unchanged.
