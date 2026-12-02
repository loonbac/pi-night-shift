# lib/queue — work-item queue records (T1: S1–S3)

One JSON record per work item: `<queueDir>/<id>.json`. The record is the single
source of truth for the item; the state lives explicitly inside the JSON, never
in the filename.

## Public API (`public.mjs`)

- `WORK_ITEM_STATES` — frozen list of the seven states.
- `createRecord`, `readRecord`, `listRecords` — record persistence.
- `transitionRecord` (alias `transition`) — the sole transition authority.
- `claimRecord` (alias `claim`) — exclusive atomic claim.
- `advanceRecord` — locked transition + atomic persist.
- Named errors: `InvalidRecordError`, `IllegalTransitionError`,
  `RecordAlreadyClaimedError`, `RecordAlreadyExistsError`, `RecordLockedError`,
  `RecordNotFoundError`.

## Invariants

- One explicit `state` per record; no competing boolean flags.
- `transitionRecord` never mutates its input; illegal transitions, unknown
  states/events throw `IllegalTransitionError` carrying `fromState`/`event`/`recordId`.
- Claims are exclusive across processes: `fs.open(<id>.lock, "wx")`, lock removed
  in `finally`; contention or a non-`queued` record throws
  `RecordAlreadyClaimedError` and leaves `<id>.json` untouched.
- Writes are atomic: temp file inside `queueDir` + `fs.rename`; creates use
  `link(2)` so an existing record is never overwritten.

## Where to add something new

New events/states go in the `TRANSITIONS` table of `transition-record.mjs` plus a
case in `transition-record.test.mjs`. New persistence operations get their own
`<symbol>.mjs` with a co-located `<symbol>.test.mjs`; shared internals go in
`internal/`.
