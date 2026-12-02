# lib/verification — task-close verification gate (T9: S17, S25)

Decides whether a commit/task may close as verified: a canonical `Risk:` line is
required on every task, and a high-risk item (1–6) requires an independent
read-only `gentle-ai-verify` verdict carrying the observed commit SHA, method and
command output. Per S22, this module only VALIDATES verdicts from Gentle AI's
existing `gentle-ai-verify`; it does not invent a new verifier.

## Public API (`public.mjs`)

- `parseRiskLine(commitMessage)` — canonical `Risk:` line. `Risk: none` → low risk;
  `Risk: item N (reason)` (N in 1..6) → high risk; missing line, out-of-range item,
  or missing reason → invalid.
- `validateVerifierVerdict(verdict, { expectedCommitSha, writerAgentId })` — validates
  a `gentle-ai-verify` verdict. Rejects a wrong role, non-read-only verdict, writer
  self-approval, bad status, missing/mismatched SHA (prefix only at ≥7 chars), and
  missing method or command output.
- `evaluateTaskClose({ commitMessage, commitSha, writerAgentId, verifierVerdict })` —
  evaluates the gate: `{ verified, finalState, risk, verdict?, verdictStatus?, gaps? }`.
  High-risk needs a PASS verdict matching `commitSha`; a provided ISSUES/BLOCKED/invalid
  verdict never passes, even for `Risk: none`.
- `assertTaskCloseVerified(options)` — throws `UnverifiedTaskCloseError` carrying
  `{ finalState: "unverified", gaps }` when unverified, else returns the result.
- `VERIFIER_STATUSES` — frozen `["PASS", "ISSUES", "BLOCKED"]`.
- Named error: `UnverifiedTaskCloseError`.

## Invariants

- Pure and deterministic; no I/O, no clock.
- A result without the SHA or method is a gap, never a pass (S17).
- The writer never approves its own work (S17).
- A task with no `Risk:` line or an unverified verdict is `unverified`, never `done` (S25).

## Where to add something new

New `Risk:` formats go in `parse-risk-line.mjs` (+ test). Verdict rules live in
`validate-verifier-verdict.mjs`; the gate and its gaps in `evaluate-task-close.mjs`.
New named errors get their own `<symbol>.mjs` re-exported from `public.mjs`.
