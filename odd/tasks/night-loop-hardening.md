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
