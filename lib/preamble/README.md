# lib/preamble — night objective preamble & decision ledger (T3: S7–S8, S19, S21, S22–S23)

Builds the preamble text prepended to each item's objective so the night session
never asks the human (S7), constrains every tool path to the session worktree
boundary (S7/S15 — reading outside it raises an interactive
"Allow access outside the session worktree?" prompt that no one answers
overnight, so the item would hang until morning), forbids waiting on the
session-messaging consent prompt of `orchestrator_send_message` (S7/S15 — not
covered by Super YOLO; `orchestrator_list` stays allowed as non-prompting
discovery), records retractable autonomous
decisions in the ODD feature document's `## Log` (S8/S23), and enforces the
reversible vs irreversible classification (S21) and repeated-defect escalation
rules (S19). No parallel ledger format (S22): decisions live only in
`odd/tasks/<feature>.md`. It serves the pump-driven session (`lib/pump/`), not a
managed child process.

## Public API (`public.mjs`)

- `buildNightPreamble({ itemId, repositoryPath, branchName, worktreePath, objective, featureDocPath, tokenBudget })` — deterministic preamble text; forbids `ask_user_choice`/`ask_user_question`, keeps every tool target inside the worktree boundary (never wait on the outside-path approval prompt), never waits on the `orchestrator_send_message` consent prompt (not covered by Super YOLO; `orchestrator_list` allowed), requires decisions recorded in the feature doc `## Log`, keeps them retractable via git, and preserves S15/S12 (consent/maintenance/opaque-token → blocked; no merge/deploy/release/close issues).
- `buildOddStep3Replacement({ featureDocPath, branchName, worktreePath })` — the S23 block: only ODD step 3 ("ask with the available compatible tool") is replaced by recording a retractable decision in the feature doc `## Log` with rationale and rejected alternatives; every other ODD rule stays in force unchanged. Integrated into `buildNightPreamble`.
- `buildAutonomousOddPrompt()` — autonomous ODD Step 3 prompt block for `before_agent_start` injection that instructs the primary session on autonomous decision-making behavior: never interrupt mid-task for reversible decisions, only interrupt for credentials/consent/irreversible blockers, and present a summary of decisions at task close.
- `classifyActionReversibility(action)` — S21 classifier using frozen `REVERSIBLE_ACTIONS`/`IRREVERSIBLE_ACTIONS`; unknown actions fail closed as irreversible. Empty/non-string input throws `InvalidActionClassificationError`.
- `evaluateRepeatedDefects(findings, { threshold = 3 })` — S19 detector: groups findings by normalized `signature`; when a signature appears ≥ `threshold` times it emits an escalation `{ signature, count, resolution: "structural-check", suggestedKind, forbidPromptProse: true, summary }`, otherwise it lands in `belowThreshold`. Non-array findings or `threshold < 2` throw `InvalidDefectInputError`.
- `formatDecisionLogEntry(entry)` / `parseDecisionLogEntries(markdown)` / `appendDecisionToFeatureDoc(markdown, entry)` — decision entry markdown format/parser/appender for the `## Log` section.
- Named errors: `InvalidPreambleInputError`, `InvalidDecisionEntryError`, `InvalidActionClassificationError`, `InvalidDefectInputError`.

## Invariants

- `buildNightPreamble` and `buildOddStep3Replacement` are pure and deterministic.
- Classification is fail-closed: anything not explicitly reversible stops for the human.
- Escalation summary is deterministic; `suggestedKind` is derived from the finding `category` ("lint-rule" for style/format, "type" for typing, "test" for tests, else "script").

## Where to add something new

New preamble rules go in `build-night-preamble.mjs`. New action tokens go in the
frozen sets of `classify-action-reversibility.mjs`. New structural-kind mappings go
in `evaluate-repeated-defects.mjs`. Each change gets a case in its co-located
`*.test.mjs`.
