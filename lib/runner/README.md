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

## Allowed imports and invariants

- Imports sibling modules **only** via `../<module>/public.mjs`.
- Never auto-approves or delivers an item that fails `evaluateTaskClose`.
- Never stalls on an ineligible, already-claimed, blocked, or failed item.

## Where to add something new

Add runner-level policies or hooks as one `<symbol>.mjs` + `<symbol>.test.mjs`
pair in `lib/runner/` and re-export from `lib/runner/public.mjs`.
