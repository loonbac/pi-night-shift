# lib/pump — Night queue pump

Responsibility: explicit, non-blocking steps to claim and finish night work items inside the
current Pi session. Replaces the old blocking `run-night-shift` call with two operations the
session orchestrates itself.

## Public API

- `claimNextNightItem({ queueDir, ownerSessionId, isProcessAlive? })` → `{ item, brief } | { item: null, reason }`
- `finishNightItem({ queueDir, id, outcome, commitSha?, reason?, decisions?, ownerSessionId? })` → record
- `MissingOutcomeFieldError` — thrown when a required field is missing for the outcome

## Allowed imports

Only from `lib/queue`, `lib/nightmode`, and `lib/preamble`. No tmux, no `lib/session`, no
`lib/runner`. Pure functions of their inputs (async I/O only).

## Invariants

- Refuses unless night mode is `on` and this session holds (or can take) the runner lease.
- One session never claims an item another session owns (atomic claim + lease check).
- `completed` requires `commitSha`; `blocked` and `failed` require `reason`.
- Transitions go through the queue module; never writes JSON directly.
- Machine-stable `reason` strings: `night-mode-off`, `queue-empty`, `another-owner`,
  `already-claimed`.

## Where to add things

New pump operations that compose queue + nightmode + preamble logic. Tests live next to each
unit file.
