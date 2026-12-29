# gentle-pi-botify

## Modo autónomo (ON por defecto)

El modo autónomo está **siempre activo por defecto**: inyecta la regla autónoma del paso 3 de
ODD en las sesiones primarias a través de `before_agent_start`. No hay comando `/nightmode` ni
frases de intención en el chat (`"me voy a ir a dormir..."`). Se controla desde la UI web de
la VPS (manteniendo o cerrando sesiones de Pi); no hay notificaciones por Discord/Telegram. La
sesión solo interrumpe por `request_secret`, por el consentimiento propiedad del proveedor o
por un bloqueador irreversible sin un camino seguro; las demás decisiones reversibles se
registran con su racional y alternativas descartadas para revisarlas al cerrar la tarea.

Una cola de trabajo desatendida para Gentle AI. Un bot por repositorio, corriendo ODD en
modo full-delegation, mientras duermes.

## El problema que resuelve

Un agente nocturno que se detiene en una pregunta no avanzó nada. Esta sesión no le pide
al agente que deje de preguntar: reemplaza el único punto donde ODD permite bloquear —su
paso 3— por una entrada de decisión en el Log del documento de feature, con su racional y
las alternativas descartadas. Todo lo demás de ODD queda intacto.

## Qué no hace

- No reimplementa la orquestación de Gentle AI. El coordinador es el orquestador ODD, el
  registro de tareas es `odd/tasks/<feature>.md`, y la delegación pasa por `subagent_run`
  con los roles `gentle-ai-worker` y `gentle-ai-verify` (S22/S24).
- No mergea, no despliega, no publica paquetes y no cierra issues. Entrega solo commit,
  push en rama dedicada y PR; todo lo irreversible queda para el humano (S11/S12/S21).
  Esto se comprueba en código, no en el prompt: la extensión se suscribe a `tool_call` y
  bloquea las invocaciones de `bash` cuyo comando el matcher de `lib/delivery/` reconoce
  como merge (`git merge`, `gh pr merge`), release (`gh release`), publicación de paquete
  (`npm publish`), cierre de issue (`gh issue close`), borrado de rama (`git push --delete`),
  deploy o force-push, y el push directo a `main`/`master`.
- **Límite del guardia:** juzga una sola línea de comando de la tool `bash`. Una forma
  compuesta o envuelta (`cd x && git merge y`, `sh -c "gh pr merge 42"`), un alias, otro
  empaquetador (`cargo publish`) o cualquier otra tool no se bloquean, y el término
  `deploy` se busca en toda la línea, así que un `echo deploy` también se rechaza. Borrar
  datos no lo cubre ningún guardia.
- No auto-responde consentimiento de proveedor, autorización de mantenimiento ni tokens
  opacos (S15). Eso no pasa por `tool_call`: `inspectHumanGate` y `assertNoAutoConsent`
  existen en `lib/delivery/` pero todavía no tienen llamador en el camino nocturno.

## El bucle nocturno

El trabajo corre en la sesión de Pi que el humano ya abrió; la extensión no lanza ningún
proceso. El runner arranca automáticamente al recibir `session_start` o `night_shift_enqueue`,
y avanza al recibir `night_shift_finish` hasta vaciar la cola. No hay topes de coste ni de
presupuesto: `tokenBudget` es metadato opcional, no obligatorio ni aplicado. Para evitar
bucles infinitos, `createLoopGuard` aplica topes anti-bucle (`maxAutoSteps`,
`maxConsecutiveStalls`, `maxItemAttempts`) y emite una escalada clara cuando el runner queda
atascado. Con el modo activo, la sesión recorre la cola con pasos explícitos:

1. `night_shift_next` — reclama el único ítem que esta sesión ahora posee y devuelve su brief.
2. El trabajo se hace en subagentes acotados (`subagent_run`) desde esa sesión; cada ítem
   corre en su propia rama dentro de un worktree dedicado.
3. `night_shift_finish` — registra el resultado del ítem y avanza la cola.

`night_shift_report` construye el reporte determinista de la mañana a partir de los
resultados que `night_shift_finish` dejó grabados, así que existe aunque la sesión se cierre
y se vuelva a abrir. La entrega queda acotada por `lib/delivery/`: commit, push no-force y
PR sí, y el guardia de `tool_call` rechaza con `{ block: true, reason }` los comandos de
merge, release, `npm publish`, cierre de issue, borrado de rama, deploy y force-push,
además del push directo a `main`/`master`. Un comando que el matcher no parsea pasa sin
bloquear: la garantía es exactamente la lista de arriba, no «nada irreversible» en general.

## Tools de Pi (`extension.mjs`)

Al cargarse como extensión ESM de Pi (cero dependencias de runtime y cero efectos al
importar), `extension.mjs` registra 9 tools (sin comando `/nightmode`):

| Tool | Propósito | Specs |
| :--- | :--- | :--- |
| `night_shift_enqueue` | Crea un registro de trabajo `queued` en `queueDir` | S1–S2 |
| `night_shift_list` | Lista registros de `queueDir` (con filtro opcional por estado) | S1 |
| `night_shift_claim` | Reclama atómicamente un ítem `queued` para una sesión | S3 |
| `night_shift_check_eligibility` | Comprueba que el repositorio tenga una ruta ejecutable y verde de verificación | S16 |
| `night_shift_plan_item` | Valida topología ODD nativa, genera el preámbulo nocturno y opcionalmente valida el plan de unidades | S7–S8, S18, S22–S24 |
| `night_shift_verify_close` | Evalúa la puerta de cierre: línea `Risk:` y veredicto independiente `gentle-ai-verify` con SHA | S17, S25 |
| `night_shift_report` | Renderiza el reporte determinista de la mañana en Markdown | S13, S25 |
| `night_shift_next` | Reclama el único ítem que esta sesión ahora posee y devuelve su brief | S5 |
| `night_shift_finish` | Registra el resultado de ese ítem y avanza la cola | S5–S6 |

## Arquitectura modular

Cada capacidad vive en su propia carpeta bajo `lib/` y solo se importa desde fuera por su
barrel `public.mjs`:

- `lib/queue/` — registros JSON de cola, claim atómico y máquina de estados explícita (`queued`, `claimed`, `working`, `blocked`, `review`, `failed`, `done`).
- `lib/pump/` — pasos explícitos `claimNextNightItem`/`finishNightItem` que la sesión usa para reclamar y terminar un ítem.
- `lib/preamble/` — preámbulo nocturno sin preguntas interactivas, reemplazo de ODD paso 3 en `## Log`, clasificación reversible/irreversible y escalado de defectos repetidos.
- `lib/watchdog/` — tope de rondas de reparación, timeout de inactividad, parada inmediata ante consentimiento y avance de cola sin bloqueo; sirve a la sesión dirigida por `lib/pump/`.
- `lib/delivery/` — entrega acotada (commit + push no-force + PR), rechazo de acciones prohibidas fuera del prompt e inspector de puertas humanas; sirve a la sesión dirigida por `lib/pump/`.
- `lib/report/` — renderizado puro y determinista del reporte de la mañana (con regla S25 de degradación a `unverified`).
- `lib/coordination/` — mensajería entre bots exclusivamente por el transporte del orquestador Pi y guardia de topología ODD nativa.
- `lib/eligibility/` — detección y ejecución de la ruta de verificación del repositorio antes de admitir trabajo desatendido.
- `lib/verification/` — parser de `Risk:` y validador de veredictos `gentle-ai-verify` con SHA de commit observado.
- `lib/orchestration/` — plan de unidades verificables, briefs acotados con worktrees disjuntos y agregación de resultados probados.
- `lib/nightmode/` — estado explícito ON/OFF (`nightmode.json`, escrito atómicamente) y lease entre procesos (`nightmode.runner.lock`). No arranca nada: ON solo marca el estado; la cola la bombea `lib/pump/`. `createNightModeCheckpoint` es la sonda pública que una sesión usa para dejar de reclamar cuando el estado pasa a off.

## Verificación

Requiere Node.js `>=22.19.0`. Ejecutar la suite completa:

```bash
node --test
```

Ejecutar solo las pruebas del pump y la extensión de Pi:

```bash
node --test lib/pump/*.test.mjs extension.test.mjs
```

Ver la especificación completa en `odd/tasks/night-shift.md` y las convenciones del
repositorio en `AGENTS.md`.
