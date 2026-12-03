# lib/nightmode — explicit ON/OFF night mode (S1–S5, S9)

Persists the night-mode switch in `<queueDir>/nightmode.json` and decides, across
processes, whether a runner may start or keep claiming items.

## Public API (`public.mjs`)

- `readNightMode({ queueDir })` → `{ mode, ownerSessionId, updatedAt }`. Missing or unreadable file means `off`.
- `setNightMode({ queueDir, action, ownerSessionId, now, startRunner, writeState, isProcessAlive })`.
  Returns the state, plus `alreadyActive` (ON) or `alreadyInactive` (OFF) when nothing changed.
- `createNightModeCheckpoint(queueDir)` → async `() => boolean`. The runner awaits it before each claim.
- `writeNightMode`, `normalizeQueueDir`.

## Files on disk (`queueDir`)

- `nightmode.json` — `{ mode, ownerSessionId, updatedAt }`, written atomically (temp + rename).
- `nightmode.runner.lock` — `{ pid, startedAt }`, created with flag `wx`. Its existence and
  pid liveness decide whether a runner is live in any process (G2).

## Rules

- ON returns `alreadyActive` only when the file says `on` and a live lease exists.
- File `on` with no live lease starts a runner. A stale lease (dead pid) is removed first.
- A live lease with the file `off` means a runner is winding down. ON writes `on` and starts nothing.
- OFF writes `off`. The checkpoint reads the file before each claim, so an OFF from any process stops the next claim.
- When the runner settles (drain, checkpoint stop, or rejection), `off` is written and the lease is removed if its pid is ours.
- The off-write is retried once. A failure never escapes as an unhandled rejection.
- `queueDir` is normalized with `path.resolve` everywhere, so `q` and `q/` are the same queue.

## Known limits

- Two processes can both see a lease as dead and race to take it over. Not fully closed.
- After two failed off-writes the file can stay `on`. The next ON resumes it, because `on` with no live lease starts a runner.
- No fsync: a power loss can drop the atomic rename's durability.

## Where to add something new

One `<symbol>.mjs` + `<symbol>.test.mjs` pair per exported unit; shared helpers go in `internal/`.
