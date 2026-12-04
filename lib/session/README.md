# lib/session — per-item interactive Pi sessions (T2: S4–S6)

One work item = one dedicated git worktree + one unique `tmux` session running
an interactive `pi` TUI in that worktree. Headless `pi --print` runs are refused
outright, and `/gentle:mode super-yolo` is sent and verified **before** the
objective is ever delivered to the session.

## Public API (`public.mjs`)

- `launchSession` (alias `launch`) — orchestrates: headless refusal → tmux
  availability → worktree → `tmux new-session -d -s <name> -c <worktree> pi ...piArgs`
  (worktree cwd set by tmux `-c <worktree>`; `-c`/`--continue` is a boolean flag
  in pi, never passed to it)
  → TUI readiness → `/gentle:mode super-yolo` + Enter → capture-pane verification
  → objective. On verification failure it kills the session, removes the
  worktree and throws `ModeVerificationError`; the objective is never sent unverified.
- `createWorktree` / `removeWorktree` — dedicated branch+worktree per item (S9);
  they now live in `lib/worktree/` and are re-exported here for compatibility.
- `verifySuperYoloMode` — bounded `tmux capture-pane` poll for the super-yolo marker.
- Named errors: `HeadlessSessionUnsupportedError`, `TmuxUnavailableError`,
  `ModeVerificationError`, `WorktreeError`.

## Invariants

- Every command runs through an injectable `runCommand` (default: real binaries
  via `execFile`); `sleep` is injectable for polling. No hidden global state.
- tmux session names are derived per item id (`night-shift-<id>`); no shared
  long-lived session is reused.
- Headless validation happens before any side effect: zero commands run when
  refusing `--print`/`-p`/`headless: true`/`mode: "print"`.
- Failure after worktree creation always cleans up (kill-session + worktree
  remove) and reports the cleanup in the thrown error.

## Where to add something new

New launch steps get their own `<symbol>.mjs` + co-located `<symbol>.test.mjs`;
shared internals (default runner, sleep, session naming) go in `internal/`.
