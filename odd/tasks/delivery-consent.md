# delivery-consent: the delivery guard asks instead of refusing
Branch: feat/delivery-consent

## Specs
- `S1`: `lib/delivery/` exposes a pure `classifyDeliveryConfirmation({ verdict })` that maps the outcome of a human confirmation to `{ allowed, reason }`: `"granted"` → permitted, `"denied"` → refused with a reason naming the human refusal, `"unavailable"` → refused with a reason naming the missing interactive UI. It never performs I/O.
- `S2`: `guardBashDeliveryCommand` in `lib/delivery/guard-bash-delivery-command.mjs` keeps its current signature and verdict for a refused command (`{ block: true, reason }`) and gains an optional confirmation port: when the command is a forbidden delivery action and the port is supplied, it asks first and blocks only when the answer is not `"granted"`. With no port supplied it blocks, exactly as before.
- `S3`: `extension.mjs` wires that port to `ctx.ui.confirm` in the `tool_call` handler, guarded by `ctx.hasUI`: with a UI, the human is shown the exact refused command and can allow it; without a UI (`ctx.hasUI !== true`), the port reports `"unavailable"` and the command stays blocked. The confirmation answer is never inferred from the model's text, the session mode, or an environment variable: only a live human answer grants it.

## Tasks
- `T1` | S1, S2 | route: `gentle-ai-worker` (`lib/delivery/classify-delivery-confirmation.mjs` + test, `lib/delivery/guard-bash-delivery-command.mjs` + test, `lib/delivery/public.mjs`, `lib/delivery/README.md`) | commit: pending
- `T2` | S3 | route: `gentle-ai-worker` (`extension.mjs`, `extension.test.mjs`) | commit: pending
- `T3` | docs | route: `gentle-ai-worker` (`lib/delivery/README.md`, `AGENTS.md`) | commit: pending

## Log
- `L1`: User request verbatim: "si quiero el 1, planificalo para hacerlo" — authorizing the delivery-guard change previously proposed as: block `merge`/`release`/`publish`/`deploy`/force-push only for unattended work, letting an authorized interactive session merge.
- `L2`: User correction verbatim: "hacer que si yo digo que se mergee la ia tenga permiso para hacer esa accion". Changes the mechanism: the guard must not decide from the session mode but ASK the human when the model attempts a forbidden delivery action, and allow it when the human says yes.
- `L3`: Design chosen from `L2`: do not infer authorization from the model's chat text (the model can claim anything); ask through `ctx.ui.confirm`, which is answered by the human. Fail-safe: no interactive UI means no grant, so unattended runs stay blocked.
- `L4`: Doc evidence: `docs/extensions.md:2845` (`await ctx.ui.confirm("Delete?", "...")` → boolean), `docs/extensions.md:82-86` (async `tool_call` handler awaiting `confirm` then returning `{ block: true, reason }`), `docs/extensions.md:1176` (`ctx.hasUI` false in print/JSON mode), `docs/extensions.md:2876-2879` (`confirm()` returns `false` on timeout). The docs do NOT specify what an unguarded `confirm` does in print mode, which is why the port checks `hasUI` explicitly.
- `L5`: Prior work merged in PR #28 (issue #27): autonomous ODD by default and the `gentle-pi-botify` rebrand. This document covers only the delivery-guard consent change.
