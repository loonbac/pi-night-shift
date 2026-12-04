# lib/delivery — automated delivery, hard-bounded (T5: S11, S12, S15)

Delivery is exactly **commit + push (non-force, item branch) + PR creation** (S11).
It now serves the pump-driven session (`lib/pump/`), not a managed child process.
Merge, deploy, release, closing issues and force-push are refused **in code, outside
the prompt** (S12), and provider-consent / maintenance / opaque-token gates are
passed through to the human, never auto-answered (S15).

## Public API (`public.mjs`)

- `PERMITTED_DELIVERY_ACTIONS` / `FORBIDDEN_DELIVERY_ACTIONS` / `DEFAULT_BRANCHES` — frozen lists.
- `deliverWorkUnit({ worktreePath, branchName, baseBranch, commitMessage, prTitle, prBody, riskLine, runCommand })` → `{ commitSha, branchName, prUrl }`. `runCommand` is injectable and defaults to `execFile`; every command passes through `assertSafeDeliveryCommand` first.
- `assertPermittedDeliveryAction(action)` — throws `ForbiddenDeliveryActionError` (`{ action, reason }`) for anything outside the permitted list.
- `assertSafeDeliveryCommand(command, args)` — throws `ForbiddenDeliveryActionError` for `gh pr merge`, `git merge`, `gh release`, `gh issue close`, `npm publish`, deploy commands, any force-push flag, and direct pushes to `main`/`master`.
- `guardBashDeliveryCommand(command)` → `{ block: true, reason }` | `undefined` — the `tool_call` driver. It calls `assertSafeDeliveryCommand` (never a second matcher) and converts only `ForbiddenDeliveryActionError` into the documented Pi block result; empty, non-string or unrecognized commands return `undefined` so a guard bug can never throw inside `tool_call`.
- `inspectHumanGate(promptOrEvent)` → `null | { gateKind, detail }` for `provider-consent`, `maintenance-authorization`, `opaque-token`.
- `assertNoAutoConsent(actionOrEvent)` — throws `HumanConsentRequiredError` (`{ gateKind, detail }`) on any gate; never returns an answer token.
- Named errors: `ForbiddenDeliveryActionError`, `HumanConsentRequiredError`, `InvalidDeliveryInputError`.

## Invariants

- All validation (branch not default, `riskLine` present and embedded in the commit
  message, PR body free of `Closes/Fixes/Resolves #N` auto-close keywords) happens
  **before any command runs**.
- The push is always `git push -u origin <itemBranch>`, never forced.
- A PR body containing GitHub auto-close keywords is rejected with
  `ForbiddenDeliveryActionError` so opening a PR cannot close an issue on merge.

## Where to add something new

New forbidden command shapes go in `assert-safe-delivery-command.mjs` plus a case in
its `.test.mjs`; `guard-bash-delivery-command.mjs` picks them up automatically because
it reuses that matcher. New human-gate patterns go in the `HUMAN_GATES` table of
`inspect-human-gate.mjs` plus a case in its `.test.mjs`. New delivery steps get their
own `<symbol>.mjs` with a co-located `<symbol>.test.mjs`.

## What the guard does not reach

The matcher judges **one command line**. A compound or wrapped line (`cd x && git merge
y`, `sh -c "gh pr merge 42"`, `\git merge`) is not detected, and the `deploy` word is
matched anywhere in the line, so `echo deploy` is refused too. `extension.mjs`
subscribes to `tool_call` for the `bash` tool only.
