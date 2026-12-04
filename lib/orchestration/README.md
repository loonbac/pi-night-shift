# lib/orchestration — ODD orchestrator session framing (T10: S18, S20, S24)

Frames one item's ODD orchestrator session: work is sliced into verifiable
units (S18), fan-out worker briefs are bounded, disjoint and separate-worktree
(S20), and the night session always delegates writing to a worker rather than
implementing inline (S24).

## Public API (`public.mjs`)

- `frameWorkerBrief({ taskId, featureDocPath, specs, sliceTitle,
  allowedEditSurfaces, worktreePath, verificationCommand, reportFields })` —
  validates every required field (feature doc under `odd/tasks/`, non-empty
  `S#` specs, repository-relative bounded edit surfaces, a writing worktree,
  a verification command, report fields defaulting to
  `coveredSpecs/verificationOutput/commitSha/riskLine`) and returns a frozen,
  self-contained brief plus a rendered prompt ready for `subagent_run` with
  agent `"gentle-ai-worker"`. Missing/unbounded fields throw
  `InvalidWorkerBriefError`.
- `validateFanOutBatch(briefs, { maxConcurrency = 4 })` — enforces the
  concurrency cap, distinct `worktreePath` per writing worker and disjoint
  `allowedEditSurfaces` (exact collisions, path-prefix and glob overlaps like
  `lib/queue/**` vs `lib/queue/claim.mjs`); throws `FanOutConflictError` with
  the exact violations, else returns a frozen copy.
- `aggregateWorkerResults(results)` — accepts a result only when it proves
  `{ taskId, status: "completed", verificationCommand, observedOutput,
  exitCode: 0, commitSha }` (or `diffEvidence` instead of a SHA). Anything
  unproven is moved to `dropped` with concrete reasons, never into `accepted`.
  Returns `{ accepted, dropped, allProven }`.
- `buildOddUnitPlan({ itemId, featureDocPath, units, inlineImplementation })` —
  `inlineImplementation: true` or any unit with `delegate: false` / a
  non-worker `writerRole` throws `InlineImplementationForbiddenError` (S24);
  a unit missing `verificationCommand` or not setting `commitPerUnit: true`
  throws `InvalidUnitPlanError` (S18). Returns a frozen ordered unit plan.
- Named errors: `InvalidWorkerBriefError`, `FanOutConflictError`,
  `InlineImplementationForbiddenError`, `InvalidUnitPlanError`.

## Invariants

- Every returned plan/brief/aggregate is frozen and self-contained; no shared
  mutable global state.
- Unproven worker results are never pasted into `accepted` — they are dropped
  with a reason.
- Inline implementation is structurally impossible: any delegation override is
  rejected before the unit plan is built.

## Where to add something new

New orchestrator behaviors get their own `<symbol>.mjs` + co-located
`<symbol>.test.mjs`; shared validation (spec lists) lives in `internal/`.
