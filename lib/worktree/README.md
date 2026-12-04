# lib/worktree — dedicated branch + worktree per work item (T1: S7, S9)

One work item runs on its own branch in its own git worktree, so a wrong
decision is reverted by discarding exactly that worktree and nothing else is
affected. This module owns only that filesystem/git capability; it knows
nothing about sessions, tmux or Pi.

## Public API (`public.mjs`)

- `createWorktree` — `git -C <repo> worktree add -b <branch> <path> [baseRef]`;
  returns the resolved details, throws `WorktreeError` on failure.
- `removeWorktree` — `git -C <repo> worktree remove <path>` then
  `git -C <repo> branch -D <branch>` when a branch is given; throws
  `WorktreeError` carrying the failed step's `operation`.
- `WorktreeError` — named error with `operation`, `command`, `args`,
  `worktreePath`, `branchName`, `stderr` and the original `cause`.

## Invariants

- Every command runs through an injectable `runCommand` (default: real `git` via
  `execFile`); no hidden global state and no effects at import time.
- Required paths and branch names are validated before any command runs.
- `removeWorktree` never deletes the branch after a failed worktree removal, and
  never modifies the main repository beyond unregistering the worktree.

## Allowed imports

Only its own files and `internal/`. It imports no other `lib/` module, so any
consumer (watchdog, runner, future pump) may depend on it without a cycle.

## Where to add something new

New worktree operations get their own `<symbol>.mjs` plus a co-located
`<symbol>.test.mjs` and one line in `public.mjs`. Shared low-level helpers go in
`internal/`.
