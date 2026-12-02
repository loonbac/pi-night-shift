# lib/eligibility — repository eligibility check (T8: S16)

Enforces S16: autonomy is conditional on verifiability. A repository without a
working, executable verification path (a script that builds it, runs its tests
and observes its behavior) is refused with an explicit reason rather than
attempting unverified autonomous work.

## Public API (`public.mjs`)

- `detectVerificationPath(repositoryPath, { verificationCommand })` — resolves the
  verification path in priority order: explicit `verificationCommand`, executable
  `ci/checks`, executable `scripts/verify`/`scripts/test`, `package.json` with a real
  non-placeholder `scripts.test` (npm's default `echo "Error: no test specified" && exit 1`
  is rejected), or a `Makefile` with a `test:`/`check:` target. Returns
  `{ found: true, kind, command, args, source }` or `{ found: false, reason }`.
- `checkRepositoryEligibility({ repositoryPath, verificationCommand, runCommand, timeoutMs })` —
  validates the repository path, resolves the verification path, and actually runs it
  in the repository via `runCommand` (default d `execFile` with a timeout). Returns
  `{ eligible: true, verificationPath, observedOutput, exitCode: 0 }` on success, or
  an ineligible object with a reason, observed output and exit code otherwise.
- `assertRepositoryEligible(options)` — wraps `checkRepositoryEligibility`; throws
  `IneligibleRepositoryError` carrying `{ repositoryPath, reason, exitCode }` when
  ineligible, else returns the eligibility evidence.
- `IneligibleRepositoryError` — the named domain error for the refusal.

## Invariants

- Detection order is fixed: explicit command first, then `ci/checks`, scripts,
  `package.json`, `Makefile`.
- `runCommand` resolves (never rejects) with `{ stdout, stderr, exitCode }`; timeout and
  spawn errors are carried as `timedOut`/`spawnError` with `exitCode: null`.
- An ineligible result always carries `verificationPath: null` when nothing was found.
- `assertRepositoryEligible` never returns ineligible evidence; it throws instead.

## Where to add something new

New verification sources extend `detect-verification-path.mjs` (and its test). Changes
to execution semantics live in `check-repository-eligibility.mjs`; the injectable runner
lives in `internal/default-run-command.mjs`.
