# lib/report — morning report renderer (T6: S13, S25)

Pure, deterministic Markdown renderer for the end-of-run report. One run in,
one Markdown string out; zero side effects, no I/O, no clock.

## Public API (`public.mjs`)

- `renderMorningReport` (alias `render`) — `({ runId, startedAt, finishedAt, items })` → Markdown string.
- `REPORT_ITEM_STATES` — frozen list of the eight final states (the seven queue
  states plus report-only `unverified`).
- Named error: `InvalidReportInputError` — thrown when `items` is not an array,
  an item is not an object, or an item misses `id`/`state` (or has an unknown state).

## Invariants

- S25: an item with `state: "done"` is rendered as `unverified` when its
  `riskLine` is missing or `verification.status === "unverified"`; the `Risk:`
  line then renders as `Risk: MISSING — unverified` and the gap lands in the
  item's "Needs human" list.
- Summary counts use the effective (post-S25) state and always list all eight
  states, plus highlight counts for items needing human attention and unverified items.
- Every item section shows repository, branch and PR (`none` when absent), the
  `Risk:` line, every decision with rationale, rejected alternatives and the
  git retraction handle, and an explicit "Needs human" bullet list (human
  actions, merge reminder when a PR exists, blocked/failed cause, unverified gap).

## Where to add something new

Rendering changes go in `render-morning-report.mjs` with cases in
`render-morning-report.test.mjs`; new item fields get their own render helper
in the same file. New error kinds get their own `<symbol>.mjs` re-exported from
`public.mjs`.
