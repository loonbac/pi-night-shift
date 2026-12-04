# gentle-pi-botify: Autonomous default mode & rebrand
Branch: feat/gentle-pi-botify

## Specs
- `S1`: Missing or unparsable `nightmode.json` defaults to `mode: "on"` in `lib/nightmode/read-night-mode.mjs`; `/nightmode off` and `/nightmode on` (and `night_shift_nightmode`) continue toggling state explicitly.
- `S2`: `buildAutonomousOddPrompt` in `lib/preamble/` (exported via `lib/preamble/public.mjs`) returns the autonomous ODD Step 3 prompt block: never interrupt mid-task (`ask_user_choice` / `ask_user_question`) for reversible design, architecture, naming, or implementation decisions; choose the best reversible option, execute until done, and record what was decided, why, and rejected alternatives; only interrupt mid-task for `request_secret` (credentials), provider-owned consent (`allowCustomResponse: false`), or an unrecoverable/irreversible blocker with no safe reversible path; close with a summary of reversible decisions taken and any pending irreversible actions.
- `S3`: `extension.mjs` registers a `before_agent_start` handler for primary sessions (`process.env.GENTLE_PI_AGENTS_CHILD !== "1"`) that reads `readNightMode({ queueDir: DEFAULT_QUEUE_DIR })` and, when `mode === "on"`, appends `buildAutonomousOddPrompt()` idempotently to `event.systemPromptOptions.appendSystemPrompt`.
- `S4`: Rebrand project identity from `pi-night-shift` to `gentle-pi-botify` in `package.json`, `README.md`, and `AGENTS.md`, while preserving `~/.pi/agent/night-shift/queue`, existing tool names, `/nightmode` command, and `patches/` compatibility.

## Tasks
- `T1` | S1 | route: `gentle-ai-worker` (`lib/nightmode/`) | commit: pending
- `T2` | S2 | route: `gentle-ai-worker` (`lib/preamble/`) | commit: pending
- `T3` | S3 | route: `gentle-ai-worker` (`extension.mjs`, `extension.test.mjs`) | commit: pending
- `T4` | S4 | route: `gentle-ai-worker` (`package.json`, `README.md`, `AGENTS.md`) | commit: pending

## Log
- `L1`: User request verbatim: "dale me gusta, prosigue entonces, y hay que cambiar el branding del proyecto ya no es pi night shift seria mas como gentle pi botify"