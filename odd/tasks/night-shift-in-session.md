# Night shift inside the session the human already opened

Feature: the night queue is worked by the Pi session the human opened, not by a process the
plugin spawns. Removes tmux, the PTY host and the headless/TUI mode verification.
Branch: feature/in-session-night (from main bdeefa2). Risk declared: item 3 (the plugin's tool
surface changes: tools are removed and added) and item 4 (claim/lease concurrency across
sessions).

## Specs

S1. The night work runs in the Pi session the human already opened. The plugin must not spawn a
`pi` process, must not create a tmux session, and must not host a TUI. The human's own words:
"abro la terminal que he desarrollado llamado PORT, luego entro a la carpeta donde quiero
trabajar, ahi abro una sesion de pi, si me voy a dormir le digo al agente me voy a ir a dormir,
termina este trabajo de x cosa, y ya nada mas, NADA MAS, DONDE MIERDA ENTRA TMUX?".

S2. Night mode turns on in that same session, by command or by intent. The human's words: "si
quiero obvio tambien puedo activar con el comando el night mode". `/nightmode on` keeps working
exactly as specified today (S2 of odd/tasks/nightmode.md), and `/nightmode off` stops new claims
after the item in progress finishes.

S3. Items are worked through bounded subagents from that session, which is the ODD delegation
mechanism the harness already uses. The session coordinates; subagents write. A night run must
never require the user to confirm a question (S7 of odd/tasks/night-shift.md stays in force).

S4. Queue semantics are preserved unchanged: atomic claim, explicit states, one owner per item.
Two sessions that turn night mode on for the same queue must not work the same item. The
cross-process lease in `lib/nightmode/` stays as the arbiter.

S5. The queue is pumped through explicit steps instead of one blocking call:
`night_shift_next` returns the brief of the one item this session now owns, and
`night_shift_finish` records that item's outcome and advances the queue. A step never blocks for
the duration of the work, because the work happens in the session, not inside a tool call.

S6. The morning report is built from the outcomes recorded by `night_shift_finish`, so it exists
even if the session is closed and reopened. `night_shift_report` keeps its current output shape.

S7. Each item still runs on its own branch in a dedicated worktree, so a wrong decision is
reverted by discarding that worktree and nothing else is affected (S9 of
odd/tasks/night-shift.md). Worktree creation and removal stay, without tmux.

S8. Delivery guards are unchanged: commit and push are permitted, merge, deploy, release and
force-push stay blocked by `lib/delivery/` and appear in the decisions list.

S9. Removed with this change: `lib/session/` (tmux launcher, pane capture, TUI readiness marker,
super-yolo mode verification, headless rejection), `lib/runner/internal/poll-tmux-session.mjs`,
and the `night_shift_run` tool. Their specs (S4/S5/S6 wording about "its own Pi session" and the
"real interactive TUI" requirement) are superseded by S1 and S3 of this document, because the
session that now works is already interactive and already primary.

S10. `tokenBudget` stays recorded on the item and reported, but the plugin no longer enforces it
as a wall-clock/process cap: the session owns its own budget. Removing the field is not part of
this change.

## Tasks

- T1 — S7, S9 — writer: `lib/worktree/` (move `createWorktree`/`removeWorktree` and their error
  out of `lib/session/`, no behavior change), tests first.
- T2 — S4, S5, S10 — writer: `lib/pump/` with `claimNextNightItem` and `finishNightItem`,
  composing `lib/queue` + `lib/nightmode` lease, unit tests first.
- T3 — S1, S2, S5, S6 — writer: `extension.mjs` registers `night_shift_next` and
  `night_shift_finish`, drops `night_shift_run`, and wires `onUpdate` progress (the second
  remaining API gap) so a step reports which item it moved.
- T4 — S1, S9 — writer: delete `lib/session/`, `poll-tmux-session` and the runner's launch step;
  rewrite `lib/runner/run-night-shift.mjs` or replace it with the pump so no tmux reference stays.
- T5 — S3, S6, S8 — writer: night preamble points at the pump and delegation; README, AGENTS.md
  section 0 map, `lib/runner/README.md`, `lib/session/README.md` removed.

## Log

L1. The human's correction, verbatim: "no se de que hablas, te cuento el flujo correcto de
trabajo, abro la terminal que he desarrollado llamado PORT, luego entro a la carpeta donde quiero
trabajar, ahi abro una sesion de pi, si me voy a dormir le digo al agente me voy a ir a dormir,
termina este trabajo de x cosa, y ya nada mas, NADA MAS, DONDE MIERDA ENTRA TMUX?".

L2. The human's confirmation, verbatim: "si quiero obvio tambien puedo activar con el comando el
night mode".

L3. Diagnosis accepted: S4 of odd/tasks/night-shift.md ("each item runs in its own Pi session")
was justified by the concern "if pi keeps asking me questions, I will wake up and it will be
stuck on a question". That concern is answered by forbidding questions (S7) and super-yolo, not
by spawning a process per item. tmux was a consequence of that misstep, never a requirement of
the human.

L4. T1 executed: `lib/worktree/` created and `create-worktree.mjs`, `create-worktree.test.mjs`,
`remove-worktree.mjs`, `remove-worktree.test.mjs` and `worktree-error.mjs` moved out of
`lib/session/` byte-identical (only import paths in the moved tests changed). Moved helper:
`lib/session/internal/default-run-command.mjs` → `lib/worktree/internal/default-run-command.mjs`
(copied, not relocated: `launch-session.mjs` and `verify-super-yolo-mode.mjs` still import the
`lib/session/internal/` copy). Left in place: `default-sleep.mjs` (used only by the tmux/readiness
pieces) and `tmux-session-name.mjs` (tmux-only, dies in T4). `lib/session/public.mjs` re-exports
`createWorktree`, `removeWorktree` and `WorktreeError` from `lib/worktree/public.mjs`, so
`lib/watchdog/revert-item-worktree.mjs` keeps working unchanged. Commit: pending (parent owns it).

L5. Slice plan: T1 (fa60f4e) plus T2 (f1b9bfa) are slice one at roughly 848 lines, so delivery
uses chained PRs; T3 is slice two.

L6. T3 committed as f7fb07b (extension registers `night_shift_next`/`night_shift_finish` and drops
`night_shift_run`). T4 committed as 476f172 (4091 deletions: removes `lib/session/`,
`poll-tmux-session.mjs` and the runner's launch step). T5 is this doc slice (README, AGENTS.md
section 0 map, and the module READMEs) — no commit SHA yet, the parent owns it. Leftover decisions:
(a) `createNightModeCheckpoint` stays exported and is documented in `lib/nightmode/README.md` as the
public probe a session uses to stop claiming between steps when OFF is written — it is the clean way
for the pump-driven session to stop between `night_shift_next` steps. (b) `lib/watchdog` and
`deliverWorkUnit` in `lib/delivery` stay in the tree with no non-test consumer for now — open
decision, not deleted, because they are the bounded guardrails the pump-driven session still relies
on; defer deleting until a consumer is confirmed.
