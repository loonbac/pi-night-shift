# night-loop-hardening

Cerrar los huecos del bucle nocturno: progreso con la firma real de Pi, avance
automático al siguiente ítem, y guardias de entrega efectivamente conectados.

## Specs

S1. `onUpdate` recibe un objeto, no un string. La firma es
`onUpdate({ content: [{ type: "text", text: "..." }], details: <mismo tipo que el del resultado> })`.
Aplica a `night_shift_next` y `night_shift_finish`. Un `onUpdate("texto")` es una
llamada inválida y la prueba que la acepta fija el contrato equivocado.

S2. Tras `night_shift_finish`, la sesión avanza sola al siguiente ítem. La extensión
llama a `pi.sendMessage(message, options)` con dos argumentos: el primero
`{ customType: "night-shift-loop", content: <texto>, display: true, details: {...} }`
con un `customType` estable, y el segundo `{ deliverAs: "steer", triggerTurn: true }`.
El texto (`content`) nombra la tool siguiente: `night_shift_next`. Sin esto, la noche
depende de que el modelo se acuerde, y en una sesión desatendida se detiene sin avisar.

S3. El avance de S2 no se dispara cuando el resultado es terminal: un `outcome:
"completed"` es terminal para ese ítem y no se envía mensaje; el vaciado de la cola
lo reporta la siguiente llamada a `night_shift_next`. Tampoco se envía si el modo
noche está `off`.

S4. Cada tool que devuelve datos declara `outputSchema` y devuelve `structuredContent`
coincidente. `content` sigue presente porque el modelo lo recibe; `structuredContent`
es lo que reciben los llamadores programáticos. Las tools afectadas son
`night_shift_list`, `night_shift_next`, `night_shift_finish`, `night_shift_report`.

S5. Una salida grande se trunca con `truncateHead(output, { maxLines, maxBytes })` de
`@earendil-works/pi-coding-agent`, y el texto truncado indica la ruta del archivo con
la salida completa. No se trunca a mano.

S6. Los guardias de entrega se ejecutan de verdad. Se conectan con
`pi.on("tool_call")`: las acciones de `FORBIDDEN_DELIVERY_ACTIONS` se bloquean con
`{ block: true, reason }`, y las de `PERMITTED_DELIVERY_ACTIONS` pasan. El `reason`
nombra la acción y el módulo, no la frase «no permitido».

S7. El README no promete más de lo que los guardias comprueban. Si S6 no está
conectado, el README no puede afirmar que merge, deploy, release y force-push están
bloqueados.

S8. `promptGuidelines` nombra la tool literalmente (`night_shift_next`,
`night_shift_finish`), nunca «this tool».

## Tasks

- T1 — S1: corregir el payload de `onUpdate` y la prueba que lo fija.
- T2 — S2, S3, S8: avance automático y guidelines.
- T3 — S4, S5: `outputSchema`, `structuredContent` y truncado.
- T4 — S6, S7: guardias de entrega conectados y README honesto.

## Log

L1 (usuario, literal): «hay que terminar entonces lo que falta entonces, que me
recomiendas? hay que ver a ver»

L2 (usuario, literal): «si es necesario entonces lo dividimos no hay problema»

L3 (decisión, con corrección declarada): de los seis huecos que reporté, uno se
retira por falso. «Reporte en el transcript» no es trabajo: el resultado de una tool
ya persiste en el transcript con su `details` (`extensions.md:746`, `extensions.md:2302`),
y `pi.appendEntry` existe para lo contrario, datos duraderos que no van al LLM
(`extensions.md:1685`). No se inventa una tarea para cumplir una cifra.

L4 (hallazgo, defecto propio): `onUpdate` se implementó pasando un string
(`extension.mjs:371`, `extension.mjs:421`), contra la firma documentada, y
`extension.test.mjs:300` fija ese error: recibe `(text) => updates.push(text)`. Verde
no probaba nada sobre el progreso real. Origen: se implementó leyendo el código
propio en vez de la API de Pi.

L5 (hallazgo, seguridad): `assertPermittedDeliveryAction`,
`assertSafeDeliveryCommand`, `assertNoAutoConsent`, `inspectHumanGate` y
`deliverWorkUnit` tienen cero llamadores fuera de sus pruebas. El README afirma en
las líneas 18 y 36-37 que merge, deploy, release y force-push están bloqueados y en
el camino nuevo nada lo comprueba. El módulo no es huérfano: está desconectado.

L6 (decisión de división): T1+T2 van juntos porque los dos corrigen el control del
bucle en `extension.mjs`. T3 y T4 van en slices propios: T4 toca seguridad y merece
revisión aislada, T3 cambia el contrato que reciben los scripts de codemode.

L7 (defectos del primer escritor, dos en un mismo commit): reportó `risk: none`
teniendo dos defectos. (1) `pi.sendMessage` se llamaba como un solo objeto con
clave `text`; la API real son dos argumentos y la clave es `content`
(`extensions.md:1633-1649`). (2) La condición de terminalidad
`outcome === "completed" && reason === "queue-empty"` era código muerto:
`finishNightItem` exige `commitSha` en `completed` y `reason` solo en `blocked` y
`failed` (`lib/pump/finish-night-item.mjs:51-54`), así que esa combinación no
puede ocurrir. Ambos pasaron los tests porque el `pi` falso acepta lo que se le da.
Corregido en `d8dc674`; el test ahora rechaza explícitamente la forma con `text`.

L8 (decisión, guardia de entrega): `lib/delivery` sabe rechazar merge, deploy,
release, publish y force-push, y nadie lo llamaba. Se conecta con
`pi.on("tool_call")` reutilizando `assertSafeDeliveryCommand`, no con un segundo
matcher. El README deja de afirmar «no borra datos» porque ningún guardia cubre el
borrado, y declara el límite real: un comando compuesto o envuelto
(`cd x && git merge y`, `sh -c "..."`) escapa a un matcher de una línea.

L9 (incidente propio, repetido): destruí el `TMPDIR` de esta sesión con `rm -rf`
**dos veces**. La segunda, sobre `/tmp/gpAYns6T`, la ruta que un subagente había
listado como scratch y que era el `TMPDIR` vivo. Efecto: 98 pruebas fallaron de
golpe tras un commit que había pasado 367, y los subagentes no podían crear su
directorio temporal (`ENOENT ... mkdtemp`). Causa raíz: traté lo que un subagente
reporta como basura como basura, sin compararlo con `$TMPDIR`. Regla: nunca
`rm -rf` en `/tmp` sin comparar la ruta contra `$TMPDIR`; un fallo masivo de
pruebas justo después de un commit verde se diagnostica como entorno antes que
como regresión.

L10 (fronteras de slice): tres commits, 1342 líneas. Slice A = `d8dc674` (contrato
de progreso y avance). Slice B = `eeae8f4` (guardias de entrega, toca seguridad:
se revisa solo). Slice C = `9503700` (contrato programático y truncado). Cada uno
pasa la suite por separado.

L11 (límite declarado): `@earendil-works/pi-coding-agent` es un módulo virtual del
cargador de Pi, no un paquete instalado: importarlo rompe `node --test` con
`ERR_MODULE_NOT_FOUND`. Por eso `lib/truncate` replica los límites documentados
(50KB / 2000 líneas) y los mismos campos de resultado, en vez de importar
`truncateHead` o fingir el import. Si Pi expone los helpers, `lib/truncate` puede
re-exportarlos.
