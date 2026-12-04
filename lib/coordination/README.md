# lib/coordination — inter-bot messaging and ODD topology guard (T7: S14, S22)

Cross-bot messages go **only** through the existing Pi orchestrator session
transport (`orchestrator_list` / `orchestrator_consult` / `orchestrator_send_message`);
no ad-hoc channel (http, socket, file, ...) is accepted (S14). The module also
asserts a night run stays on ODD's native topology: no parallel ledger, no parallel
task record format, no parallel verifier (S22).

## Public API (`public.mjs`)

- `ORCHESTRATOR_TRANSPORT_TOOLS` — frozen list of the orchestrator transport tools.
- `sendBotMessage({ transport, recipientSessionId, recipientTopic, senderSessionId, itemId, message })` → `{ delivered: true, recipientSessionId, transport: "orchestrator" }`. When only `recipientTopic` is given, the peer is resolved via `transport.listSessions()` matching `topic`/`subject`/`workspace`; 0 or >1 matches throw `AmbiguousPeerError` and never ask the human to pick a UID. Ad-hoc transports throw `UnsupportedTransportError`.
- `consultBot({ transport, recipientSessionId, question })` — wraps `orchestrator_consult` with the same transport validation.
- `assertOddNativeTopology({ featureDocPath, writerRole, verifierRole, delegationTool, extraLedgers, customVerifiers })` → `true`, or throws `ParallelProcessViolationError` listing every violation: the feature doc must be `odd/tasks/<name>.md`, delegation `subagent_run`, roles `gentle-ai-worker` / `gentle-ai-verify`, and `extraLedgers` / `customVerifiers` empty.

## Invariants

- Transport validation runs before any send; a rejected transport never sends.
- The sent envelope is structured and traceable: `{ kind: "bot-message", transport: "orchestrator", from, itemId, body, sentAt }`.
- Named errors: `UnsupportedTransportError`, `AmbiguousPeerError`, `InvalidBotMessageError`, `ParallelProcessViolationError`.

## Where to add something new

New transport-contract rules go in `internal/validate-orchestrator-transport.mjs` plus a case in `send-bot-message.test.mjs` / `consult-bot.test.mjs`. New topology rules go in `assert-odd-native-topology.mjs` plus a case in its `.test.mjs`. New steps get their own `<symbol>.mjs` with a co-located `<symbol>.test.mjs`.
