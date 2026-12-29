# Arquitectura modular para edición localizada

Objetivo único: encontrar el archivo exacto, cambiar solo eso y **no romper otra funcionalidad**.
Este archivo contiene solo las convenciones propias de estos proyectos. Las reglas de git,
revisión nativa y entrega están en el `AGENTS.md` global y no se repiten aquí.

## 0. Mapa de este repositorio

- **Stack:** JavaScript/Node ESM. Sin bundler ni transpilador: Pi carga `extension.mjs`
  directamente. Dependencias de desarrollo únicamente; el runtime es el que provee Pi.
- **Comandos:**
  - Prueba de un archivo: `node --test <archivo>.test.mjs`
  - Pruebas completas: `node --test`
  - Lint / tipos: `npx eslint .` (si no hay configuración, no inventar una)
  - Build: no hay. Un paquete de Pi no se compila; se carga tal cual.
- **Checks:** `node --test` (obligatorio). Sin CI remoto por ahora: las pruebas
  corren antes del commit (sección 9).
- **CI local:** no adoptado todavía. Al adoptarlo, copiar el kit de
  `~/plantilla-ci-local/` y escribir `ci/checks` con `node --test`.
- **Módulos:**

  | Ruta | Responsabilidad | API pública |
  | :--- | :--- | :--- |
  | `extension.mjs` | Punto de entrada que Pi carga; registra las 9 tools (siempre activo por defecto, sin comando `/nightmode` ni tool `night_shift_nightmode`; auto-arranca el trabajo en cola vía `session_start`, `night_shift_enqueue` y `night_shift_finish` con `createLoopGuard`) | `register` (default) |
  | `lib/queue/` | Registro de trabajo, claim atómico, transiciones tipadas (T1: S1–S3) | `createRecord`, `readRecord`, `listRecords`, `claimRecord` (`claim`), `transitionRecord` (`transition`), `advanceRecord` |
  | `lib/pump/` | Pasos explícitos para reclamar y terminar un ítem desde la sesión que el humano ya abrió (T2: S4–S5) | `claimNextNightItem`, `finishNightItem`, `createLoopGuard`, `LOOP_GUARD_STATES` |
  | `lib/worktree/` | Rama y worktree dedicados por ítem, para revertir una decisión descartando solo ese worktree (T1: S7, S9) | `createWorktree`, `removeWorktree`, `WorktreeError` |
  | `lib/preamble/` | Preámbulo nocturno, decisiones en `## Log`, reversibilidad y defectos repetidos (T3/T11: S7–S8, S19, S21, S23) | `buildNightPreamble`, `buildOddStep3Replacement`, `buildAutonomousOddPrompt`, `formatDecisionLogEntry`, `parseDecisionLogEntries`, `appendDecisionToFeatureDoc`, `classifyActionReversibility`, `evaluateRepeatedDefects` |
  | `lib/watchdog/` | Tope de rondas, inactividad, consentimiento y avance al bloquear (T4: S9–S10, S15) | `watchItem` (`watch`), `revertItemWorktree`, `runBoundedQueuePass` |
  | `lib/delivery/` | Entrega acotada (commit/push/PR) más un guardia de entrega bloqueado por defecto que pregunta al humano por confirmación interactiva y sigue bloqueado sin UI interactiva (T5: S11–S12, S15) | `deliverWorkUnit`, `assertPermittedDeliveryAction`, `assertSafeDeliveryCommand`, `guardBashDeliveryCommand`, `classifyDeliveryConfirmation`, `inspectHumanGate`, `assertNoAutoConsent` |
  | `lib/report/` | Renderizado determinista del reporte de la mañana (T6: S13, S25) | `renderMorningReport` (`render`), `REPORT_ITEM_STATES` |
  | `lib/coordination/` | Mensajería entre bots por transporte de orquestador y guardia de topología ODD nativa (T7: S14, S22) | `sendBotMessage`, `consultBot`, `assertOddNativeTopology` |
  | `lib/eligibility/` | Comprobación de elegibilidad del repositorio (ruta ejecutable de verificación) (T8: S16) | `detectVerificationPath`, `checkRepositoryEligibility`, `assertRepositoryEligible` |
  | `lib/verification/` | Puerta de cierre de tarea (`Risk:` + veredicto `gentle-ai-verify` con SHA) (T9: S17, S25) | `parseRiskLine`, `validateVerifierVerdict`, `evaluateTaskClose`, `assertTaskCloseVerified` |
  | `lib/orchestration/` | Encuadre de sesión orquestadora ODD por unidades verificables y fan-out acotado (T10: S18, S20, S24) | `buildOddUnitPlan`, `frameWorkerBrief`, `validateFanOutBatch`, `aggregateWorkerResults` |
  | `lib/nightmode/` | Estado explícito ON/OFF (`nightmode.json` atómico; si falta o no se puede parsear, el modo es `on`), lease entre procesos (`nightmode.runner.lock`, `wx`, pid vivo) y una sonda `createNightModeCheckpoint` que lee el archivo antes de cada claim para que OFF detenga los claims. No arranca ningún proceso: la cola la bombea `lib/pump/` (T1: S3–S5) | `readNightMode`, `setNightMode`, `writeNightMode`, `createNightModeCheckpoint` |
  | `odd/tasks/` | Documentos de feature que ODD lee y la delegación exige | — |

- **No editar a mano:** nada generado. `odd/tasks/*.md` los escribe el agente como parte
  de ODD, no se regeneran con un comando.

Si el mapa está incompleto o es incorrecto, corregirlo en el mismo cambio que lo descubre.

## 1. Dónde está cada cosa

- Un módulo por capacidad del producto: `src/modules/<modulo>/`. Arranque, rutas y registro
  de dependencias en `src/app/`.
- **Un archivo por unidad exportada con lógica propia** (caso de uso, componente, hook,
  transformación, adaptador). El archivo se llama como su símbolo: `search-catalog.*` exporta
  `searchCatalog`; `CatalogItemCard.*` exporta `CatalogItemCard`.
- Una exportación principal por archivo. Los auxiliares privados viven en el mismo archivo,
  debajo de la exportación. Si dos archivos del mismo módulo los necesitan, van a
  `<modulo>/internal/<concepto>.*`.
- La prueba va al lado y se llama igual: `search-catalog.test.*` (o la convención del stack).
- **Dentro de un módulo se organiza por caso de uso, no por capa técnica.** Cada caso de uso
  es una rebanada: `<modulo>/<caso-de-uso>.*`, o la carpeta `<modulo>/<caso-de-uso>/` cuando
  tiene su propio adaptador o componente, con su lógica, su E/S y su prueba juntas. Prohibidas
  las carpetas horizontales `services/`, `repositories/`, `controllers/`, `handlers/`. Lo que
  comparten varias rebanadas (tipos y reglas del módulo) va en `<modulo>/domain.*`.
- Desde fuera de un módulo solo se importa su `public.*` (o `index`/`mod.rs`/equivalente).
- `shared/` solo con dos o más módulos que ya lo consumen. `shared/` no importa módulos.
- **Nombres únicos en el repo.** Buscar un símbolo debe devolver su definición y sus usos,
  nada más. Prohibidos `utils`, `helpers`, `common`, `data`, `handle`, `process`, `manager`
  como nombres de archivo o símbolo exportado. Prohibido construir dinámicamente nombres de
  funciones, eventos, rutas o claves: si el nombre no aparece literal, no se puede buscar.

**Cómo localizar:** mapa (sección 0) → módulo → búsqueda del símbolo → archivo. Si esos
pasos no bastan, el defecto está en el mapa o en el nombre: corregirlo.

### Interfaces que revelan intención

El nombre y la firma de lo exportado deben bastar para decidir si usarlo o cambiarlo **sin
leer su cuerpo**. Si hay que leer la implementación para saber qué hace, la interfaz está mal.

- **El nombre dice el efecto o el propósito, en el lenguaje del dominio, no el mecanismo:**
  `reserveSeat`, no `updateSeatRow`; `findOverdueInvoices`, no `filterInvoices`.
- **Consultas y comandos separados.** Las consultas (`get`, `find`, `list`, `count`, `is`,
  `has`, `can`) no tienen efectos observables. Los comandos usan un verbo de efecto
  (`reserve`, `cancel`, `publish`) y su resultado no es su propósito principal. Una función
  que consulta y modifica a la vez lo dice en su nombre (`takeNextJob`) o se divide.
- **Si cambia lo que hace, cambia su nombre.** Un nombre que ya no describe el comportamiento
  es un contrato roto (sección 2). Renombrar hace que el compilador y la búsqueda listen a
  todos los consumidores que hay que revisar.
- **La firma también revela intención:** tipos del dominio en vez de primitivos cuando llevan
  una regla (`Email`, `Money`, `SeatId`); un objeto de opciones con nombre en vez de
  booleanos posicionales; errores con el nombre de su causa (`SeatAlreadyReserved`), no
  `Error("failed")`.
- **Los efectos que no se pueden evitar se declaran:** precondiciones, postcondiciones e
  invariantes como aserciones en el código o como pruebas con nombre propio.
- **Diseñar desde el consumidor:** escribir primero la llamada en la prueba, como la leería
  quien la usa, y después la implementación.

Lo que de esta sección y de la regla de nombres únicos se pueda comprobar con lint (nombres
prohibidos, prefijos de booleanos, formato por tipo de símbolo) se lleva a lint según el
paso 2 de la sección 7. La prosa queda solo para lo que requiere criterio.

### Estados explícitos: sin máquinas de estado implícitas

Un agente que «arregla» un caso tiende a añadir una bandera, un campo opcional o un «si existe
el archivo X, haz A». Cada uno es un estado escondido, y juntos forman una máquina de estados
que nadie escribió: combinaciones imposibles que el código permite y transiciones repartidas
en `if` por todo el repo. Es la fuente más común de «arreglé una cosa y rompí otra».

**Señales de una máquina de estados implícita:**
- Dos o más booleanos que describen la misma cosa (`isLoading`, `hasError`, `isDone`).
- Un campo opcional cuya presencia indica una fase (`paid_at != null` significa «pagado»).
- La existencia de un archivo, lock o marcador como estado (`if exists(".done")`).
- Un estado en texto comparado en varios lugares (`status == "sent"`).
- Banderas de «ya pasó» (`alreadyRan`, `retried`, `initialized`) u orden obligatorio de
  llamadas («llamar a `init` antes de `run`»).
- Condiciones combinadas sobre el mismo concepto (`if a && !b && c`).

**Qué hacer:**
1. **Un solo tipo con todos los estados,** con los datos de cada uno: `enum` de Rust con
   payload, unión discriminada en TypeScript. Así no se puede representar una combinación
   imposible (no hay `Pagado` sin fecha de pago).
2. **Una sola función de transición** `(estado, evento) → nuevo estado | error`. Es el único
   lugar que cambia el estado. Una transición no válida devuelve un error con nombre; nunca se
   ignora en silencio.
3. **`match`/`switch` exhaustivos, sin comodín** (`_ =>`, `default`) sobre el tipo de estado:
   cuando se añade un estado, el compilador lista cada lugar que debe decidir qué hacer con él.
4. **El estado persistido se guarda explícito:** una columna o campo con el valor del tipo,
   escrito de forma atómica, no deducido de qué archivos o campos existen. Si un sistema externo
   impone marcadores en disco, una sola función los lee y devuelve el tipo de estado.
5. **Una prueba por transición,** incluidas las prohibidas.

**Reglas para el agente:**
- **Antes de añadir una bandera,** un opcional-como-fase o un chequeo de existencia de archivo
  para un concepto que ya tiene estado: no. Se añade un estado o un evento al tipo existente.
  Si el estado todavía es implícito, hacerlo explícito es parte de la tarea.
- **Al tocar código que ramifica sobre estado,** buscar las señales de arriba en ese módulo.
- **Después de editar,** revisar el diff buscando banderas, opcionales y chequeos de archivos
  nuevos. Cada uno se justifica como independiente o se convierte en estado del tipo.
- **No sobreaplicarlo:** un booleano realmente independiente (un ajuste on/off) es solo un
  booleano. El criterio: hay combinaciones que no deberían existir, o la misma condición se
  repite en dos o más lugares.
- **Llevarlo a lint** (sección 7, paso 2): `@typescript-eslint/switch-exhaustiveness-check`
  en TypeScript; `clippy::wildcard_enum_match_arm` en Rust, sobre los tipos de estado.

## 2. Antes de editar: medir el radio de impacto

1. **Listar los archivos que se van a tocar.**
2. **Buscar los usos de cada símbolo exportado que cambie** y clasificar el cambio:
   - **Local:** cambia la implementación, no el comportamiento observable.
   - **De contrato:** cambia la firma, el resultado, los errores o los efectos. Todos los
     consumidores encontrados entran en el alcance de la tarea.
3. **Si la unidad no tiene prueba,** escribir primero una que fije su comportamiento actual.
   Después cambiarla.
4. **Si lo que necesita un consumidor rompería a otro,** no añadir un parámetro booleano ni
   un `if` para ese caso en la función compartida. En este orden:
   1. Resolverlo en el lado del consumidor.
   2. Crear una función nueva con nombre propio.
   3. Cambiar el contrato y actualizar a todos los consumidores. Es obligatorio si la regla
      de negocio debe ser la misma para todos.

## 3. Durante la edición: contención

- Editar solo los archivos de la lista. Si aparece otro, añadirlo y justificarlo en el reporte.
- No tocar los internos de otro módulo para arreglar el propio. Solo su `public.*`, y si
  hace falta cambiarlo, es un cambio de contrato (paso 2.2).
- No mezclar el arreglo con renombres, reformateos, movimientos de archivos ni limpiezas
  «de paso».
- **Funcionalidad nueva = archivos nuevos + una línea de registro** en `src/app/`. No añadir
  ramas a funciones existentes que ya sirven a otros consumidores.
- Sin estado global mutable ni efectos al importar un archivo. Las dependencias entran por
  parámetro o constructor.
- No borrar, saltar ni debilitar pruebas para que pasen. Si falla una prueba ajena, o se
  rompió algo o el contrato cambió: decidir cuál y declararlo.

## 4. Después de editar: comprobar que no se rompió nada más

1. `git diff --stat` contra la lista del paso 2.1. Cada archivo extra se justifica o se revierte.
   En el diff, ninguna bandera, opcional-como-fase o chequeo de archivo nuevo sin justificar
   (sección 1, «Estados explícitos»).
2. Ejecutar con `ci/ci-local` (sección 9); si el repo todavía no lo tiene, correr en el host
   elegible del pool (`nixos-pc` libre → `nixos-laptop` → fallback acotado; desde la VPS con
   `dev-pool build -- <cmd>`):
   - las pruebas de los archivos tocados;
   - las pruebas de los consumidores encontrados en el paso 2.2;
   - lint y tipos del repo completo (los tipos detectan consumidores rotos).
3. Si cambió un contrato o algo en `shared/`, ejecutar la suite completa.
4. Reportar: archivos tocados, contratos cambiados, consumidores verificados y qué no se
   pudo verificar.

## 5. Mantener el repo localizable

- Cada módulo no trivial tiene un `README.md` de 10–30 líneas: responsabilidad, API pública,
  qué módulos puede importar, invariantes y **dónde añadir** algo nuevo.
- Al tocar un archivo que tiene varias exportaciones independientes, o que mezcla UI, red y
  almacenamiento, separarlo como parte de esa tarea. No hacer barridos de reorganización
  fuera del alcance.

## 6. Correcciones bajo revisión nativa

Cuando la revisión nativa devuelve una corrección, el orden es obligatorio:

1. Registrar el forecast de líneas de corrección **antes de editar**.
2. Aplicar únicamente el fix aceptado, dentro de ese presupuesto.
3. Ejecutar y capturar la validación dirigida del fix.
4. Finalizar la revisión; solo entonces validar y commitear el árbol aprobado.

No editar entre la recepción del hallazgo y el forecast: invalida el binding del candidato
congelado y bloquea la revisión.

## 7. Cuando el agente se equivoca: árbol de corrección

Basado en *All code is slop (except mine)*, de Lauren Tan.
**Cada corrección se convierte en una comprobación, no en otra línea de este archivo.**

Cuando el usuario corrige un error del agente (un bug, un mal patrón, una suposición
equivocada), arreglar el caso concreto y además responder estas preguntas **en orden**.
Aplicar la primera que diga «sí»:

1. **¿El código puede hacerlo imposible?** → **Rediseñar.** Una API que no permita el uso
   incorrecto, tipos que no admitan el estado inválido, o prohibir el patrón en el código
   del producto.
2. **¿Lo puede detectar un lint, los tipos, el compilador, una prueba o CI?** →
   **Añadir el check** con un mensaje de error que diga qué hacer en lugar de eso, y
   eliminar el patrón viejo en todo el repo.
   - **Si el repo no tiene linter o no admite esa regla, instalarlo y configurarlo es parte
     de este paso**, no un motivo para bajar al paso 4. Usar el linter estándar del stack
     (y su plugin o regla personalizada cuando la regla no exista), con su comando en la
     sección 0 y en CI si el repo tiene CI.
   - Una regla nueva nace en modo error, no advertencia. Si hay demasiados casos viejos
     para limpiarlos en el mismo cambio, limitarla a los archivos nuevos o tocados y
     declarar la deuda pendiente en el reporte.
   - Solo bajar al paso 4 si ninguna herramienta del stack puede expresar el check.
     Decirlo en una frase.
3. **¿Se detecta ejecutando la app?** → **Verificar.** Añadir la prueba e2e o el paso de
   verificación (ejecutar la app, captura, salida observable) a la comprobación de la
   sección 4, con evidencia en el reporte.
4. **¿Es una decisión de criterio que nada de lo anterior detecta?** → **Escribir una regla**
   en la sección 8: una línea, no un párrafo.
5. **¿Nada de lo anterior?** → **Revisión humana.** Declararlo en el reporte como riesgo
   que solo el usuario puede revisar.

Reglas de aplicación:

- Los pasos 1 y 2 tocan código fuera de la tarea. Hacerlos como **cambio aparte** (commit o
  PR propio), no mezclados con el arreglo (sección 3). Si el usuario no lo pidió, proponerlo
  con la capa elegida y el check concreto, y esperar su respuesta. Instalar un linter o
  añadir una dependencia de desarrollo entra en esta misma propuesta.
- Antes de escribir una regla (paso 4), justificar en una frase por qué los pasos 1–3 no
  sirven.
- Si una regla de la sección 8 pasa a estar cubierta por un check, se borra de la sección 8.

## 8. Reglas aprendidas (paso 4 del árbol)

Una línea por regla: `- <regla> — <incidente que la originó>`.

- Un fallo masivo de pruebas justo después de un commit verde se diagnostica como entorno antes que como regresión: comprobar `$TMPDIR` y que exista. — destruí el `TMPDIR` de la sesión con `rm -rf` sobre una ruta que un subagente reportó como scratch, y 98 pruebas fallaron tras pasar 383.
- Nunca `rm -rf` en `/tmp` sin comparar la ruta contra `$TMPDIR`, y nunca tratar como basura un archivo que solo un subagente llamó scratch. — el mismo incidente, dos veces en una sesión.
- Los tests de extensión afirman la forma exacta que documenta la API de Pi, no la que acepta el `pi` falso. — `onUpdate` y `sendMessage` se implementaron con firmas inventadas y el fake las bendijo; dos defectos publicados con suite verde.

## 9. CI local con atestación firmada

**Las comprobaciones corren antes del commit y antes del PR, en el pool de runners (`nixos-pc`,
`nixos-laptop` o fallback local acotado). CI no las vuelve a ejecutar: solo verifica, en
segundos, una atestación firmada de que corrieron y pasaron sobre ese árbol exacto.** Nunca
mandar trabajo a un runner remoto que tarda decenas de minutos para «ver si pasa»: es lento y
casi imposible de depurar.

**Montar o cambiar CI, o cuando el proyecto pasa a ser serio** (usuarios reales, despliegue, datos
o dinero ajenos, varias personas o agentes): cargar antes la skill `ci-rapido`
(`~/.agents/skills/ci-rapido/SKILL.md`). Fija la meta (veredicto en menos de 1 min de mediana y
menos de 2 en el p95), las reglas para que el CI no mienta y el método: medir, atacar el tramo
más lento, un PR por mejora con números de antes y después.

### Dónde corren

1. **`nixos-pc`** (`loonbac@100.73.247.39` por Tailscale), prioridad #1 si `host-health` lo
   reporta elegible (online, sin juego activo, RAM ≥ 2 GiB, disco ≥ 15 GB). Si se ejecuta
   desde el propio `nixos-pc`, corre en local sin SSH.
2. **`nixos-laptop`** (`loonbac@100.81.168.104` por Tailscale), prioridad #2 cuando `nixos-pc`
   está ocupado (`gaming: true`) u offline y el laptop es elegible según `host-health`.
3. **Fallback local:** si ninguno está disponible o elegible, `ci/ci-local` cae a la máquina
   actual (`host local:<nombre>`, pasando por `vps-safe-build` si existe en la VPS) y lo deja
   escrito en la atestación. Decirlo en el reporte.
- Se puede forzar un host concreto con `CI_LOCAL_HOST=<user@ip>` o forzar ejecución local con
  `--local`.
- **Sudo en hosts remotos:** nunca `sudo -S` ni contraseñas en comandos. Si un check necesita
  sudo en otro host, detenerse y pedírselo al usuario.

### Flujo, en este orden

1. `git add` del trabajo.
2. `ci/ci-local`: comprueba el árbol **staged** en una copia limpia y, si todo pasa, firma la
   atestación. Los cambios sin stage no se comprueban.
3. `git commit`. El commit tiene el mismo árbol, así que la atestación vale para él. Cualquier
   cambio posterior (amend, rebase con conflictos) cambia el árbol: volver al paso 2.
4. `ci/ci-local --push <remote>` y después el push de la rama. El hook `pre-push` rechaza una
   rama cuyo último commit no tenga atestación válida.
5. PR. El job `attestation` de CI verifica la firma, el árbol y que corrió `ci/checks`
   completo.

### Reglas

- **`ci/checks` es la única lista de comprobaciones**, una por línea: lint, tipos, pruebas y
  build. Lo que hoy corre en un workflow y no está en `ci/checks` es un hueco: moverlo.
- **Un check falla:** depurar aquí, con el log `.git/ci-local/logs/<árbol>.log`. Nunca empujar
  para que CI lo descubra.
- **Prohibido:** firmar o editar notas `refs/notes/ci-local` a mano, `git push --no-verify`
  para saltarse el hook, y cambiar `ci/allowed_signers` en el mismo PR que necesita esa llave
  (CI confía solo en las llaves de la rama base).
- **Lo que no puede correr en Linux** (instalador Windows, firma de release, macOS) se queda en
  CI como empaquetado o release, nunca como puerta del PR. Anotarlo en la sección 0.
- **Límite declarado:** la atestación prueba que el dueño de la llave corrió esos checks sobre
  ese árbol. No protege contra el dueño de la llave: por eso solo `ci/ci-local` firma.

### Adoptarlo en un repo (cambio aparte, propuesto al usuario)

1. Copiar el kit de `~/plantilla-ci-local/`: `ci-local` y `verify-attestation` a `ci/`,
   `pre-push` a `ci/hooks/`, `attestation.yml` a `.github/workflows/`.
2. Escribir `ci/checks` con los comandos que corren hoy los workflows y que funcionan en Linux.
   Opcional: `ci/env` (prefijo, p. ej. `nix develop -c`) y `ci/keep` (cachés entre corridas).
3. `ci/allowed_signers`: `loonbac namespaces="ci-local" <contenido de ~/.ssh/id_ed25519.pub>`.
4. `git config core.hooksPath ci/hooks` (revisar antes si el repo ya usa otros hooks).
5. Correr el flujo completo una vez, con evidencia. Después, quitar de los workflows viejos
   los jobs que ya están en `ci/checks` y marcar `attestation` como check requerido.

