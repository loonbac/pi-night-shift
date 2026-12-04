# night-shift-patches

Un ítem nocturno lanzado como subagente no debe quedarse esperando un prompt que
nadie puede responder. Documento de decisión y de tareas; la evidencia va en
`## Log`.

## Specs

S1. En una llamada no primaria (proceso hijo con `GENTLE_PI_AGENTS_CHILD=1`, o
profundidad de subagente > 0), el cerco de rutas externas de
`extensions/gentle-ai.ts` no debe mostrar `ctx.ui.confirm`. Hoy el modo se fuerza
a `"normal"` (`:13763`) y el prompt aparece en una sesión headless.

S2. La decisión del hijo es la del padre, no una nueva: el hijo no inventa
permisos. Si el padre no está en `yolo` ni `super-yolo`, el hijo conserva el
comportamiento actual (cerco activo, y bloqueo fail-closed cuando no hay UI).

S3. La fuente de verdad del modo del padre es una sola y existente. El parche no
introduce un segundo registro de estado ni un protocolo IPC nuevo si el paquete
ya expone uno; si el modo no es legible de forma fiable a mitad de sesión, se
transporta por el env que `agents-runner.ts:773-778` ya reenvía al hijo.

S4. Un hijo sin padre identificable, sin variable y sin UI se comporta como hoy:
nunca se abre a ciegas. La ausencia de evidencia no es autorización.

S5. El parche es de bytes, no una extensión: vive en su directorio de
`parches-loon` con parche + tests contra bytes prístinos + fixtures de digest +
README con su condición de muerte, y `check`/`apply`/`revert` con backup y
verificación de md5 como los demás módulos del repo.

S6. El parche no relaja `isWithinPath`, ni `isTempTarget`, ni la lista blanca de
skills, ni el registro same-clone. Solo cambia qué modo se usa para decidir si el
cerco aplica.

S7. El consentimiento de `orchestrator_send_message`
(`lib/session-messaging-grants.ts`) tiene su propio módulo o su propia spec en
este documento. No se mezcla con S1-S6 en el mismo parche: son ficheros distintos
y dominios distintos.

## Tasks

| ID | Spec | Ruta | Estado |
| :--- | :--- | :--- | :--- |
| T1 | S1-S4, S6 | Parche de modo heredado en llamadas no primarias | done |
| T2 | S5 | Módulo autocontenido con check/apply/revert y fixtures | done |
| T3 | S7 | Decisión sobre el consentimiento de mensajería | done |

## Log

L1. Dueño, textual: «claro yo se que no hay api de pi de eso, pero eso lo genera gentle pi, el parche era para gentle pi ese plugin debe ser parchado desde este plugin».

L2. Dueño, textual, al elegir alcance: «C — Parche global: subagentes heredan super-yolo».

L3. Dueño, tras conocer que el hijo reporta `hasUI=true` sin terminal (`lib/child-session.ts:1-4`) y que ya existe canal de permiso padre-hijo: elige «D — Hijo consulta al padre (mismo resultado, menos riesgo)».

L4. Dueño, textual, sobre el reparto: «hablale a la sesion de parches loon que los parches que mencionaste de lo del worktree y de lo otro que dijiste lo trabajaras tu, ya no el ya que a ti te compete mas que a el».

L5. Hecho verificado: `same-clone-worktree-fence` ya está aplicado (`extensions/gentle-ai.ts: patched`, gentle-pi 5.1.0, md5 `febab79230d8fb833a62807a8a3b5441`). No se toca; el trabajo nuevo es un módulo aparte.

L6. Hecho verificado que motivó D sobre C: el hijo «reports hasUI=true but has no terminal» (`lib/child-session.ts:1-4`), así que el prompt no es que nadie lo conteste, es que no puede renderizarse; y `lib/agents-runner.ts:779` ya crea `GENTLE_PI_AGENTS_PARENT_PERMISSION_FD=3` reutilizable.

L7. Límite declarado: cualquier relajación del cerco en llamadas no primarias amplía lo que un subagente puede leer y escribir sin humano. El README del módulo lo dice explícito, con su condición de muerte.

L8. Hecho (módulo `night-unattended-child-mode/`, T1+T2): dos anchors —
`extensions/gentle-agents.ts` (md5 prístino `e59c237b1280108848dafec8de994bf0` →
parcheado `7bab19570d8ab3a6dac0b383731d404e`) inyecta el modo asentado de la sesión
lanzadora en `childEnv["GENTLE_PI_PARENT_SESSION_MODE"]` leyendo `readMode()` del
adaptador `gentle:yolo:host-ui` que `registerYoloSessionPolicy` ya publica
(`discoverYoloUiAdapter`, import dinámico dentro del `buildRequest` async), con
`delete` previo del valor heredado como el `LOON_ROUTING_PARENT_PROFILE` de al lado;
`lib/agents-runner.ts:773-778` ya re-expande `...request.env` en el hijo, así que no
hubo IPC nuevo. `extensions/gentle-ai.ts` (prístino `febab79230d8fb833a62807a8a3b5441`
= el md5Patched de `same-clone-worktree-fence`; compone **después** de ese módulo, en
ese orden, y revert en orden inverso → parcheado `e7706e918dd3bcb95308ff2a0822d966`)
cambia solo las tres líneas de modo del `tool_call`: la rama no primaria usa
`settledModeFromEnv(permissionEnvironment["GENTLE_PI_PARENT_SESSION_MODE"])`, que
acepta solo `"yolo"`/`"super-yolo"` y cae a `"normal"` con cualquier otra cosa (S4).
No tocó la condición del cerco, `isWithinPath`, `isTempTarget`, `isIndexedSkillTarget`
ni el registro same-clone (S6). Estrategia de lectura del modo en el spawn elegida:
el `await` dentro de `buildRequest` vía el adaptador publicado, no un fichero de modo
ni un segundo registro (S3); no se tocó `review-session-standing-permission-ipc.ts`.

L9. Verificación observada (T1+T2): RED `cd night-unattended-child-mode && npm test`
→ `ERR_MODULE_NOT_FOUND` del módulo aún no escrito (1 fail, 0 pass). GREEN misma
línea → `tests 10, pass 10, fail 0`; `npm run typecheck` → tsc en verde. Las dos
copias parcheadas se importaron además con jiti en un árbol temporal: `baseline:
true, patched: true` en ambos ficheros. `apply` contra la instalación viva **no** se
ejecutó (es paso del dueño). Scratch usado fuera del worktree y renombrado para que
el dueño lo retire: `/var/tmp/nucm-scratch.handoff`, `/var/tmp/nucm-load-gXQtZ5.handoff`.

L10. Corrección 1 de L8 (diseño cerrado, no re-derivado): el anchor de inyección deja de
ser `extensions/gentle-agents.ts` y pasa a ser `lib/agents-runner.ts`. **Causa:**
`extensions/gentle-agents.ts` es propiedad del módulo `peer-messaging/` en este mismo repo
(`grep` da 20 referencias suyas en `peer-messaging/`), así que dos módulos escribirían el
mismo fichero y ningún `revert` sería seguro (regla del repo). `lib/agents-runner.ts` es el
último escritor antes del spawn y estaba libre. **Qué queda:** el modo ya no se lee del
adaptador `gentle:yolo:host-ui` sino de `resolvePermissionModePolicy({ gentlePiConfigHome:
gentlePiConfigHome(request.env) })` de `lib/permission-mode-policy.ts`, la misma función
síncrona que la política usa para resolver el `permission-mode.json` global (`mode` cae a
`"normal"` por defecto): una sola fuente de verdad y ningún `import()` dinámico. La
inyección pasa a `env["GENTLE_PI_PARENT_SESSION_MODE"]`, con `else delete` para que un
nieto no herede un modo caducado. **md5 nuevos:** `lib/agents-runner.ts` prístino
`a9b02027ba77a718d19a9bf83adf63a9` → parcheado `0792a711e4cb5088c153f9bff720112c`.
`extensions/gentle-agents.ts` (`7bab19570d8ab3a6dac0b383731d404e`) sale del conjunto de
targets: el target list es ahora exactamente `[lib/agents-runner.ts,
extensions/gentle-ai.ts]`, y un test lo fija explícitamente.

L11. Corrección 2 de L8, la grave: las dos banderas **conservan** su `primaryToolCall &&`
y el cerco lee dos locales nuevos que no lo llevan. **Causa:** en L8 el replacement de las
tres líneas de modo quitaba `primaryToolCall` también a `yoloActive`/`superYoloActive`, y
esas dos banderas son las que llegan a `evaluateBashPolicies` (`:13845`, `:13848`): la rama
que devuelve `undefined` con `yoloActive` verdadero (`:3198`) hacía, por tanto, que un hijo
heredara la **autoprobación de comandos bash**, no solo la decisión del cerco. Eso no está
autorizado por S1-S6. **Qué queda:** el anchor del handler es ahora una sola línea (la de
`settledMode`); las dos banderas quedan byte-idénticas; se insertan
`fenceYoloActive`/`fenceSuperYoloActive` (sin `primaryToolCall`) y solo la condición del
cerco las lee. Dos locales y no uno porque `yolo` normal debe seguir pidiendo confirmación
para `write`/`edit` y solo `super-yolo` exime. **md5 nuevos:** `extensions/gentle-ai.ts`
prístino `febab79230d8fb833a62807a8a3b5441` → parcheado
`90b33b931912526a545b4e6b99179b0e`; el `e7706e918dd3bcb95308ff2a0822d966` de L8 pasa a
`md5PatchedV1` (linaje, se reconoce, nunca se produce). Además `check` ahora **se niega con
motivo** (exit 2) cuando el md5 instalado no es ni el prístino ni un output registrado:
imprime encontrado, esperado y el anchor que dejó de resolver.

L12. Verificación observada de L10+L11: RED `cd night-unattended-child-mode && npm test`
contra una copia scratch del parche con la lógica v1 (sin locales de cerco, banderas sin
`primaryToolCall` y `check` sin rechazo) → `tests 22, pass 15, fail 7`: fallan los siete
que fijan las correcciones (md5 de fixture, md5 parcheado, banderas byte-idénticas,
condición del cerco, transcripción del modelo del hijo, y los dos de `check`: rechazo de
build desconocido y reconocimiento de su propio output). GREEN sobre el repo →
`tests 22, pass 22, fail 0, skipped 0`; `npm run typecheck` → tsc en verde. Las dos copias
parcheadas se importaron con jiti sobre una copia completa del paquete en un directorio
temporal (`baseline: true, patched: true` en ambos ficheros). `apply` contra la instalación
viva **no** se ejecutó (es paso del dueño). Scratch usado fuera del worktree y renombrado
para que el dueño lo retire: `/var/tmp/nucm-red.AsAwEX.handoff`.

L13. Hecho (módulo `night-messaging-consent-night-mode/`, T3/S7): parche de un solo
fichero, `lib/session-messaging-grants.ts` (md5 prístino `5eebff86ca098a5cd891036cddebac20`
→ parcheado `75c35f7cd7721161499cb21eb2b72782`; sha256 prístino
`7efba0968a787f7c998003bbcecbd8a46dc9101eea9e9fe8ed5f1cf3a7a0f154`), con tres anchors —
import (`gentlePiConfigHome` de `./agent-home.ts` + `resolvePermissionModePolicy` de
`./permission-mode-policy.ts`), inserción al tope del cuerpo de `authorize` justo antes
del fail-closed headless y del `ctx.ui.select`
(`if (nightUnattendedMessagingAllowed(process.env)) return;`), y el helper puro a nivel
de fichero antes de la clase. El helper exige modo exactamente `"yolo"`/`"super-yolo"`
leído por el resolver de la política (malformado/ausente → `"normal"`) Y marcador
`~/.pi/agent/night-shift/queue/nightmode.json` (el `DEFAULT_QUEUE_DIR` de
`pi-night-shift/extension.mjs:24` + `nightModePath` de
`lib/nightmode/internal/nightmode-path.mjs`) con campo `mode` exactamente `"on"`; todo
fallo es inactivo, nunca grant. `extensions/gentle-agents.ts` (el caller, `:3409`) **no**
es target: es de `peer-messaging/`; un test fija que ningún anchor ni replacement lo
referencia. El resto de `authorize` queda byte-idéntico (test segmento a segmento contra
los bytes prístinos). Verificación observada: RED `cd night-messaging-consent-night-mode
&& npm test` sin el módulo → `ERR_MODULE_NOT_FOUND` (fail 1); GREEN → `tests 26, pass 26,
fail 0, skipped 0`; `npm run typecheck` → tsc en verde. La copia parcheada se importó
con jiti sobre una copia completa del paquete en `/var/tmp` (`baseline: true, patched:
true`, estilo probe del `apply`). `apply` contra la instalación viva **no** se ejecutó
(es paso del dueño). Scratch usado fuera del worktree: `/var/tmp/nmcnm-load-2zFzqC.handoff`
(el worker lo retiró al terminar; si queda algo, es de una corrida interrumpida).

## Slice boundaries (delivery shape)

Repo convention is one module = one directory that carries its patch, tests, fixtures
and README together. A byte patch split across commits would leave a commit whose
`check` cannot pass alone, so the delivery unit here is the whole module, not ~400 lines.

- `add6433` — T1 `night-unattended-child-mode/` (801 patch lines, 566 test lines).
- `2ec07e2` — T3 `night-messaging-consent-night-mode/` (840 patch lines, 669 test lines).

Both exceed the ~400-line guidance deliberately: the split is by patchable capability,
which is also the revocability boundary. Declared here instead of faking a split that
would break each commit's own verification.

## Log

L13. Moved both modules from `parches-loon` into `pi-night-shift/patches/`. Reason: their
reason to exist is the night shift; if this plugin goes, its patches must go with it.
`same-clone-worktree-fence` stays in `parches-loon` because it covers a general case and
is not night-shift work. Both re-tested in the new home: 22/22 and 26/26.

L14. Applied both to the live gentle-pi 5.1.0 and verified: `lib/agents-runner.ts`
0792a711, `extensions/gentle-ai.ts` 90b33b93, `lib/session-messaging-grants.ts` 75c35f7c.
Pi starts and answers; a subagent read a file in a different clone with no prompt and no
hang. Note: `same-clone-worktree-fence`'s own `check` now fails because its anchor is the
`session_start` handler plus the following line, and T1 inserts lines between them. Its
code still runs (`registerSameCloneWorktrees` at `:13263`); reported to its owning
session. Re-anchoring is that module's call, not ours.
