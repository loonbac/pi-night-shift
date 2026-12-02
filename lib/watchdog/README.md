# lib/watchdog — bounded per-item watchdog (T4: S9–S10)

Each work item is watched by one bounded poll loop with a repair-round cap and
an inactivity timeout. On exhaustion, a consent request, or a session-reported
block/fail, the item becomes `blocked`/`failed` with the observed cause, the
queue record is transitioned via `advanceRecord`, and the structured outcome
carries `advanceQueue: true` so the runner moves to the next item immediately —
the queue never stalls on one item.

## Public API (`public.mjs`)

- `watchItem` (alias `watch`) — the bounded loop (S10). Injectable `now`/`sleep`
  keep tests deterministic; normal exhaustion/block/fail never throws.
- `revertItemWorktree` (alias `discardWorktreeOnRevert`) — S9 clean revert:
  discards only the item's worktree+branch via `removeWorktree`.
- `runBoundedQueuePass` (alias `advanceOnBlocked`) — runs items sequentially; a
  blocked/failed item (or a throwing `runItem`) never stops the pass.
- `WATCHDOG_OUTCOMES` — frozen `["completed", "blocked", "failed"]`.
- Named error: `InvalidWatchdogConfigError` — invalid watchdog config.

## Invariants

- `pollSession()` snapshots: `{ status: "working"|"repairing"|"completed"|"blocked"|"failed", repairRound?, lastActivityAt?, reason?, consentRequired? }`.
- `consentRequired === true` → immediate `blocked` with the S15 cause, zero further polls.
- `repairRound > maxRepairRounds` or `now() - lastActivityAt >= inactivityTimeoutMs` → `blocked`/`failed` per `exhaustionOutcome` (default `blocked`); the record is transitioned (`BLOCK`/`FAIL` + reason) when `queueDir` is given, and a failed transition lands in `queueTransitionError`, never as a throw.
- Sibling modules are imported only via their `public.mjs` (`../queue/public.mjs`, `../session/public.mjs`).

## Where to add something new

A new bound (e.g. a token-budget cap) gets its own `<symbol>.mjs` + co-located
`<symbol>.test.mjs` plus one check in the `watch-item.mjs` loop; shared
internals (default clock/sleep/command runner) go in `internal/`.
