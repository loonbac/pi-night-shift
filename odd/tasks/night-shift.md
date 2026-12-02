# Night Shift — unattended Gentle AI work queue

A runner that takes a queue of work items, one per repository, and executes each
inside its own Pi TUI session under Gentle AI in `super-yolo`, unattended, overnight.

The unit of progress is a task record with an explicit state and an artifact per
transition. A blocked task never stops the queue.

## Specs

S1. The queue is a directory of one JSON record per work item. Each record carries
an id, a repository path, an objective, a state, an owner session id, and a token
budget. The record is the single source of truth for that item.

S2. States are exactly: `queued`, `claimed`, `working`, `blocked`, `review`, `failed`,
`done`. A record holds one state, never two flags that can disagree. Transitions are
performed by one function that rejects an illegal transition with a named error.

S3. Claiming is exclusive and atomic. Two runners must never own the same record; the
second claim fails rather than proceeding. The user's rule: "habran multiples bots
para cada repo".

S4. Each item runs in its own Pi session with `cwd` set to the repository, not in a
shared long-lived session. The user's reason: "si pi sigue preguntandome cosas
entonces al dejarle una tarea e irme a dormir al despertar se habra quedado en una
pregunta y no habra avanzado en ningu trabajo".

S5. The session must be a real interactive TUI, because Gentle AI grants elevated
permission only to an interactive primary session. A headless `pi --print` run is
out of scope and must be reported as unsupported rather than silently degraded.

S6. Before the objective, the runner sends `/gentle:mode super-yolo` to the session
and verifies the mode took effect. The user's constraint: "necesito que use gentle pi
si o si es la cosa".

S7. The injected objective preamble forbids `ask_user_choice` and `ask_user_question`.
When the agent needs a decision only the human can make, it must decide.

S8. Every autonomous decision is recorded with its rationale and the alternatives
considered, and must be retractable through git. The user's rule: "que piense mucho y
que tome una decision pero facilmente retractable, como usamos git se puede retroceder
el commit o lo que sea si trabajamos con worktrees, y que luego me presente las
decisiones que tomo y porque lo hizo".

S9. Each item runs on its own branch in a dedicated worktree, so a wrong decision is
reverted by discarding that worktree and nothing else is affected.

S10. A watchdog bounds each item: a repair-round cap and an inactivity timeout. On
exhaustion the item becomes `blocked` or `failed` with the observed cause, and the
runner advances to the next item. The queue never stalls on one item.

S11. Delivery is commit, push and PR. The user's choice: "Commit, push y PR".

S12. Merge, deploy, release and closing issues remain human decisions. The runner
never performs them, and this is enforced outside the prompt.

S13. Each run ends with a morning report listing, per item: final state, branch, PR
url, decisions taken with their rationale, and what still needs the human.

S14. Bots may talk to each other and launch subagents. The user's rule: "podran lanzar
subagentes o hablarse entre si". Cross-bot messages use the existing orchestrator
session transport, never a new ad-hoc channel.

S15. Nothing in the runner may auto-answer provider consent, maintenance
authorization, or opaque-token decisions. Those are the human's, always.

S16. Autonomy is conditional on verifiability. A repository without a working,
executable verification path (a script that builds it, runs its tests and observes its
behavior) is not eligible for the night queue. The runner refuses it with that reason
rather than attempting unverified autonomous work. Basis: Tan's stated limit, "can the
agent verify the work in a way you trust?".

S17. The agent that writes a change never approves it. Verification runs as a separate
agent with read-only intent, and it reports PASS, ISSUES or BLOCKED with the command
output and the commit SHA it observed. A result without the SHA and the method is a gap,
never a pass.

S18. Work is sliced into units that each end in a check. A task is a sequence of
verifiable units, not one large unattended run; each unit is committed after its check
passes, so a wrong decision reverts one unit rather than the night.

S19. A repeated mistake becomes structure, not prose. When the same defect appears in
review three times, the resolution is a lint rule, a type, a check or a script that turns
the build red, not another instruction in the prompt.

S20. Fan-out is bounded and framed before launch. Each worker gets a self-contained
brief naming its slice, its verification method and what it must report; workers that
write get separate worktrees. The parent aggregates and drops unproven results instead
of pasting them through.

S21. The runner distinguishes reversible from irreversible. Code, branches, commits,
local files and PRs are reversible and proceed. Force-push to shared branches, deploy,
release, data deletion, external messages and merges are irreversible and stop for the
human.

## Gentle AI mapping

This runner does not reimplement Gentle AI's process. ODD already provides the
coordination and verification layers that an unattended queue needs; the runner is a
driver around them, and every duplicated responsibility below is a defect, not a design.

| Unattended need | Where Gentle AI already provides it |
| --- | --- |
| Coordinator that writes no code | ODD orchestrator in full-delegation mode; `todo`; the feature document |
| Per-task record with an artifact per transition | `odd/tasks/<feature>.md`: Tasks table plus Log |
| Writer and verifier as different agents | `gentle-ai-worker` and `gentle-ai-verify` via `subagent_run` |
| Independent verification on risk | `Risk:` line naming a high-risk item requires `gentle-ai-verify` |
| Units that each end in a check | ODD work-unit commits with checks before a task is checked off |
| Context protection | Exploration budget and delegated reading |

S22. The runner must not introduce a second process system. Task state lives in the
feature document that ODD already reads, and delegation goes through `subagent_run` with
the existing Gentle AI roles. A parallel ledger, a parallel record format or a parallel
verifier is a defect.

S23. The one point where ODD permits blocking is step 3, "ask with the available
compatible tool". The night preamble replaces exactly that point: the session records the
decision in the feature document's Log with its rationale and rejected alternatives, then
continues. Every other ODD rule stays in force unchanged.

S24. The session runs as an ODD orchestrator, so each task is delegated to a bounded
writer and verified separately. The runner never asks the agent to implement inline,
because inline work is what removes the writer/verifier separation.

S25. The `Risk:` line is mandatory in the night report. A task whose commit has no `Risk:`
line, or whose `Risk:` names a high-risk item without an independent verifier verdict
carrying the observed commit SHA, is reported as unverified rather than done.

## Tasks

| ID | Specs | Route | Commit |
| --- | --- | --- | --- |
| T1 | S1 S2 S3 | writer: record model, atomic claim, transition function, tests | 2244967 |
| T2 | S4 S5 S6 | writer: session launcher (tmux + TUI), mode verification, worktree per item | a2d16bf |
| T3 | S7 S8 | writer: night preamble, decision ledger format | d5b4f0c |
| T4 | S9 S10 | writer: watchdog, repair cap, inactivity, advance-on-block | 10d3898 |
| T5 | S11 S12 S15 | writer: delivery (commit/push/PR), merge refusal, consent passthrough | 8eae86b, 41e139d |
| T6 | S13 | writer: morning report renderer | 14c2787 |
| T7 | S14 S22 | writer: inter-bot messaging through the orchestrator transport; assert no parallel ledger | a7bf19d |
| T8 | S16 | writer: repository eligibility check (verification path exists and runs) | 0df24fc |
| T9 | S17 S25 | writer: require `Risk:` + verifier verdict with SHA in the task close, not a new verifier | 3e724b4 |
| T10 | S18 S20 S24 | writer: ODD orchestrator session per item; unit slicing stays ODD's | c7b6ac8 |
| T11 | S19 S21 S23 | writer: night preamble replacing ODD step 3 with a Log decision; reversible/irreversible classifier | 200aef2 |

## Log

L1. "pasa que quiero agregar un plugin para gentle pi para pi harness que me permita
usarlo como si fuera un grok bot para que por las noches vaya haciendo mis trabajos o
dejarle trabajo constantemente, pero la cosa es que si pi sigue preguntandome cosas
entonces al dejarle una tarea e irme a dormir al despertar se habra quedado en una
pregunta y no habra avanzado en ningu trabajo, necesito que use gentle pi si o si es
la cosa"

L2. "me molesta que salga a cada rato esto teniendo el modo super yolo activado de
gentle pi, revisa que hacer para que no haga esa clase de preguntas"

L3. Decision on blocking: "que piense mucho y que tome una decision pero facilmente
retractable, como usamos git se puede retroceder el commit o lo que sea si trabajamos
con worktrees, y que luego me presente las decisiones que tomo y porque lo hizo"

L4. Delivery scope: "Commit, push y PR"

L5. Topology: "habran multiples bots para cada repo y podran lanzar subagentes o
hablarse entre si, investiga como funciona grok bot en internet si quieres"

L6. "investiga tambien como lauren tan logra usar sus bots para hacer esta clase de
trabajo completamente, es perfecto y funciona bien y hacen todo su trabajo mientras
duerme"

L7. Evidence from Tan's published system (interview with Matt Pocock, Grok Bot
engineering write-ups, and the pstack skills repository) that changed this design:
verification comes before autonomy; the writer never approves its own work; a repeated
review finding becomes a build-breaking rule; autonomy applies only where the change is
verifiable and reversible, and she states she has no answer for irreversible domains.

L8. Tracking close. End-to-end plugin wiring commit: `fef00e8` (`lib/runner/`,
`extension.mjs`, `extension.test.mjs`, `AGENTS.md`, `README.md`). Full test suite
evidence: `node --test` -> 330 tests, 330 pass, 0 fail (no eslint config installed per
AGENTS.md §0). Independent `gentle-ai-verify` verdicts for high-risk units: T1
(`2244967`, `Risk: item 4` concurrency): PASS (48 unit tests + 25-way in-process and 5x5
cross-process race probes). T5 (`8eae86b` -> `41e139d`, `Risk: item 2` security/guard
boundary): initial BLOCKED on git push refspec bypass (`+HEAD:main`, `:main`), fixed in
`41e139d`, re-verified PASS (40 unit tests + 28 adversarial probes). Delivery slice
boundary recorded: branch `feature/work-queue` holds 15 work-unit commits from `main`
(`3b47a0f`) through `fef00e8` (delivery: commit, push, PR #1; merge remains human
decision per S12).
