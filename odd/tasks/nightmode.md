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
  idempotence, single active runner handle). Unit tests first (RED), then GREEN. Commit: pending.
- T2 — S4, S6, S7 — writer: runner checkpoint in `lib/runner/run-night-shift.mjs` so OFF stops new
  claims before each item; tests that the delivery guard still blocks forbidden actions in night mode.
  Commit: pending.
- T3 — S1, S2, S8, S9 — writer: `night_shift_nightmode` tool and `/nightmode` command wiring in
  `extension.mjs`, default queue directory, docs (README, lib/runner/README.md, AGENTS.md section 0 map).
  Commit: pending.

## Log

L1. Relayed from session 01a23579-5ff3-7641-babd-9cd74e7dc4da, user's words: "que sea si le digo al agente
"me voy a ir a dormir, continua en modo noche" o sino con el comando nightmode, lo mismo desde la pwa".
Repo: pi-night-shift, main at 9b869a3. Do not touch pi-session-sync or .nixos. Do not merge.

L2. Parent reading confirmed to the requesting session (message 9a1484e7...): night mode = queue runs
unattended until empty or OFF; no questions; blocked/failed go to the morning report. Decisions taken:
default queue dir (S9), idempotent ON (S3), OFF finishes the current item (S4), no auto-relaunch on
restart (S5), item 4 risk (concurrency).
