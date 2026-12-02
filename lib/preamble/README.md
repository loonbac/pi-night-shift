# lib/preamble — night objective preamble & decision ledger (T3: S7–S8, S22–S23)

Two capabilities: the preamble text the runner prepends to each item's objective
so the night session never asks the human and instead records retractable
autonomous decisions, and the formatter/parser for those decision entries inside
the ODD feature document's `## Log` section. No parallel ledger format (S22):
decisions live only in `odd/tasks/<feature>.md`.

## Public API (`public.mjs`)

- `buildNightPreamble({ itemId, repositoryPath, branchName, worktreePath, objective, featureDocPath, tokenBudget })` — deterministic preamble text; forbids `ask_user_choice`/`ask_user_question`, requires decisions to be recorded in the feature doc `## Log` and kept retractable via git commits on the item's branch/worktree, and preserves S15 (consent/maintenance/opaque-token → blocked) and S12 (no merge/deploy/release/close issues). Throws `InvalidPreambleInputError` on missing/empty `itemId`, `branchName` or `objective`.
- `formatDecisionLogEntry(entry)` / `parseDecisionLogEntries(markdown)` — decision entry markdown format and parser for the `## Log` section. Required fields: `id`, `question`, `decision`, `rationale`, non-empty `alternativesConsidered`, `retractableVia`, `recordedAt` (ISO, defaults to now). Invalid entries throw `InvalidDecisionEntryError`.
- `appendDecisionToFeatureDoc(markdown, entry)` — appends an entry under `## Log` without touching `## Specs`/`## Tasks`.
- Named errors: `InvalidPreambleInputError`, `InvalidDecisionEntryError`.

## Invariants

- `buildNightPreamble` is pure and deterministic: same input, identical text.
- `parseDecisionLogEntries(formatDecisionLogEntry(e))` round-trips `e` exactly.
- Entry field values are single-line strings; multi-line values are rejected so
  the format stays trivially parseable.
- `parseDecisionLogEntries` reads only the `## Log` section when present
  (other Log prose is ignored); without a `## Log` heading it parses the whole
  input so bare formatted entries round-trip.
- `appendDecisionToFeatureDoc` is pure and only normalizes trailing blank lines
  inside the `## Log` section itself.

## Where to add something new

New preamble rules go in the template of `build-night-preamble.mjs` plus a case
in `build-night-preamble.test.mjs`. New entry fields go in
`internal/validate-decision-entry.mjs`, `format-decision-log-entry.mjs` and
`parse-decision-log-entries.mjs` together, with round-trip tests in each
co-located `*.test.mjs`.
