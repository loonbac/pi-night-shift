# lib/runner — end-to-end night-shift queue runner (T1–T11: S1–S25)

Composes every module in `lib/` strictly through its `public.mjs` barrel to run
one bounded unattended pass over a queue directory: validates ODD native
topology (S22), enforces repository verifiability (S16), claims items
atomically (S3), builds the night preamble and delegated unit plan
(S7–S8/S18/S23–S24), launches isolated interactive TUI sessions (S4–S6/S9),
watches bounds without stalling (S10/S15), gates close on `Risk:` plus
independent verifier SHA proof (S17/S25), delivers commit+push+PR only
(S11–S12), and renders the morning report (S13/S25).

## Public API (`public.mjs`)

- `runNightShift` (alias `run`) — executes one full queue pass and returns
  `{ runId, startedAt, finishedAt, items, report }`.
- `shouldContinue` (optional, may be async) — awaited before each item is claimed.
  When it returns `false`, the remaining queued items stay `queued` and are not
  reported as failed or blocked; the item already in progress finishes and is
  reported. Defaults to always-true. The night-mode module supplies this
  checkpoint, which reads `nightmode.json` before every claim, so an OFF from any
  process stops the next claim. When the pass settles (drain, checkpoint stop, or
  rejection) the night-mode state is persisted as `off`.

## Known blocker (night mode in a shared queueDir)

`lib/queue/list-records.mjs` treats every `*.json` in `queueDir` as a record.
`nightmode.json` lives there (S5), so `listRecords` fails with `InvalidRecordError`
once night mode has written its state. Until `list-records` skips that file, a runner
started by night mode cannot list the queue.

## Allowed imports and invariants

- Imports sibling modules **only** via `../<module>/public.mjs`.
- Never auto-approves or delivers an item that fails `evaluateTaskClose`.
- Never stalls on an ineligible, already-claimed, blocked, or failed item.

## Where to add something new

Add runner-level policies or hooks as one `<symbol>.mjs` + `<symbol>.test.mjs`
pair in `lib/runner/` and re-export from `lib/runner/public.mjs`.
