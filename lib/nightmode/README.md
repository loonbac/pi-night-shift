# lib/nightmode — explicit ON/OFF night mode (S1–S5, S9)

Persists the night-mode switch in `<queueDir>/nightmode.json` and decides, across
processes, whether a session may claim items. It starts nothing: the queue is
pumped by the Pi session the human already opened (`lib/pump/`).

## Public API (`public.mjs`)

- `readNightMode({ queueDir })` → `{ mode, ownerSessionId, updatedAt }`. Missing or unreadable file means `off`.
- `setNightMode({ queueDir, action, ownerSessionId, now, writeState, isProcessAlive })`.
  Returns the state, plus `alreadyActive` (ON) or `alreadyInactive` (OFF) when nothing changed.
- `createNightModeCheckpoint(queueDir)` → async `() => boolean`. True while the state file says `on`.
  This is the public probe a session uses to stop between steps: a loop over claims reads it before each
  claim, so an OFF written by any process stops the next claim in this one.
- `writeNightMode`, `normalizeQueueDir`.

## Files on disk (`queueDir`)

- `nightmode.json` — `{ mode, ownerSessionId, updatedAt }`, written atomically (temp + rename).
- `nightmode.runner.lock` — `{ pid, startedAt }`, created with flag `wx`. Its existence and
  pid liveness decide which session owns the queue, in any process (G2).

## Rules

- ON writes `on` and takes the cross-process lease. It starts nothing.
- ON returns `alreadyActive` only when the file says `on` and a live lease exists.
- File `on` with no live lease takes the lease. A stale lease (dead pid) is removed first.
- A live lease with the file `off` means another session is winding down. ON writes `on` and takes no second lease.
- OFF writes `off` and nothing else. Both processes read the file before each claim, so an OFF from any process stops the next claim; the lease stays with the process that holds it and becomes stale when that process exits.
- `queueDir` is normalized with `path.resolve` everywhere, so `q` and `q/` are the same queue.

## Known limits

- Two processes can both see a lease as dead and race to take it over. Not fully closed.
- No off-on-shutdown: a session that exits while `on` leaves `nightmode.json` on with a
  stale lease. The next ON takes it over, and any claim in the meantime sees the file.
- No fsync: a power loss can drop the atomic rename's durability.

## Where to add something new

One `<symbol>.mjs` + `<symbol>.test.mjs` pair per exported unit; shared helpers go in `internal/`.
