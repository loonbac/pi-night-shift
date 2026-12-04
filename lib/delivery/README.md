# lib/delivery — automated delivery, hard-bounded (T5: S11, S12, S15)

Delivery by the agent is still **commit + push (non-force, item branch) + PR creation**
(S11), BUT a forbidden action that the human explicitly authorizes through the
interactive confirmation is allowed to run (S2/S3). No forbidden action can ever be
auto-authorized — every one of them (merge, deploy, release, issue close, force-push,
push to a default branch) goes through the human question; permitted actions never
reach the question and run without prompting.
It now serves the pump-driven session (`lib/pump/`), not a managed child process.
Forbidden actions are refused **in code, outside the prompt** (S12) unless the human
allows the exact command interactively (see below), and provider-consent / maintenance /
opaque-token gates are passed through to the human, never auto-answered (S15).

## Human consent for a forbidden action (S2/S3)

- **Trigger:** `guardBashDeliveryCommand` matches a forbidden delivery command while a
  `confirm` port is supplied — `extension.mjs` wires it to `ctx.ui.confirm` only when
  `ctx.hasUI === true`.
- **Prompt:** the human is shown the exact refused command line and can allow or deny it.
- **Consent:** only a live `true` from `ctx.ui.confirm` (a `"granted"` verdict) allows
  the command. Model text, the session mode, an environment variable, or a timeout
  resolving `false` do **not** count as consent.
- **Fail-safe:** without an interactive UI (`ctx.hasUI !== true` — print/JSON mode or a
  child agent) the port reports `"unavailable"` and the command stays blocked; a
  `confirm` that throws or rejects also stays blocked. The block reason carries both
  the original refusal and the confirmation outcome.

## Public API (`public.mjs`)

- `PERMITTED_DELIVERY_ACTIONS` / `FORBIDDEN_DELIVERY_ACTIONS` / `DEFAULT_BRANCHES` — frozen lists.
- `deliverWorkUnit({ worktreePath, branchName, baseBranch, commitMessage, prTitle, prBody, riskLine, runCommand })` → `{ commitSha, branchName, prUrl }`. `runCommand` is injectable and defaults to `execFile`; every command passes through `assertSafeDeliveryCommand` first.
- `assertPermittedDeliveryAction(action)` — throws `ForbiddenDeliveryActionError` (`{ action, reason }`) for anything outside the permitted list.
- `assertSafeDeliveryCommand(command, args)` — throws `ForbiddenDeliveryActionError` for `gh pr merge`, `git merge`, `gh release`, `gh issue close`, `npm publish`, deploy commands, any force-push flag, and direct pushes to `main`/`master`.
- `guardBashDeliveryCommand(command, { confirm } = {})` → `{ block: true, reason }` | `undefined` — the `tool_call` driver. It calls `assertSafeDeliveryCommand` (never a second matcher) and converts only `ForbiddenDeliveryActionError` into the documented Pi block result; empty, non-string or unrecognized commands return `undefined` so a guard bug can never throw inside `tool_call`. Optional `confirm` port (`async () => "granted" | "denied" | "unavailable"`): when supplied, a forbidden command asks the human first and passes only on a live `"granted"`; without it the block is exactly as before.
- `classifyDeliveryConfirmation({ verdict })` → `{ allowed, reason }` — pure mapping (S1): `"granted"` → allowed, `"denied"`/`"unavailable"` → refused with a reason, any other verdict throws `InvalidDeliveryInputError`. No I/O.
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
- The confirmation port is fail-safe (S2): only a live `"granted"` answer allows
  a forbidden command. `"denied"`, `"unavailable"` (no interactive UI to ask, so
  unattended runs stay blocked) and a `confirm` that throws or rejects all keep
  the block, with the original refusal and the confirmation outcome both in the
  reason. The answer is never inferred from the model's text, session mode or an
  environment variable.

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
