# night-unattended-child-mode

Parche sobre gentle-pi 5.1.0 instalado: **un subagente hijo aplica el modo de permiso
asentado de la sesión que lo lanzó** para decidir el cerco de rutas externas, en vez del
`"normal"` fijo que `extensions/gentle-ai.ts` impone a toda llamada no primaria, para que
ese cerco no se quede esperando un confirm que un hijo headless no puede renderizar.

## Síntoma

Una sesión nocturna de Pi lanza subagentes con el humano dormido. Un hijo tocó el cerco
de rutas externas y se quedó colgado para siempre:

```
Allow access outside the session worktree?
read: /home/loonbac/Proyectos/mdm-gestor-agentes/AGENTS.md
```

`lib/child-session.ts:1-4` documenta que un subagente delegado "reports hasUI=true but has
no terminal": el confirm no es que nadie lo responda, es que **no puede renderizarse**. El
hijo no falla rápido: se cuelga.

## Mecanismo exacto

Sobre gentle-pi 5.1.0 instalado en `~/.pi/agent/npm/node_modules/gentle-pi`. **Todos los
números de línea de este README son pistas de lectura sobre el fichero ya parcheado, nunca
coordenadas de upstream**: se mueven con cualquier parche previo y con la versión.

- `extensions/gentle-ai.ts` calcula `primaryToolCall`, que es `false` dentro de un proceso
  hijo de subagente (`GENTLE_PI_AGENTS_CHILD === "1"`).
- su línea de `settledMode` fijaba el modo a `"normal"` en toda llamada no primaria, y de
  ahí `yoloActive` / `superYoloActive` quedaban ambos en `false`.
- la condición del cerco corría cuando `!superYoloActive && (!yoloActive ||
  write/edit)`.

## La decisión (aprobada por el dueño: opción D)

El hijo aplica el modo del **padre**, no inventa ninguno. Si el padre no está en `yolo`
ni en `super-yolo`, el hijo se comporta exactamente como hoy (cerco activo, fail-closed
sin UI). La ausencia de evidencia nunca es autorización (S4).

## Los dos anchors

### 1. `lib/agents-runner.ts`

`lib/agents-runner.ts` es el último escritor antes del spawn: construye el env del hijo.
Ahí se lee el modo asentado de la sesión lanzadora con la **misma función que la política
usa**, `resolvePermissionModePolicy()` de `lib/permission-mode-policy.ts`, que lee el
`permission-mode.json` global de forma **síncrona** y devuelve `"normal"` por defecto. No
hay registro nuevo, ni IPC nuevo, ni segunda fuente de verdad: es el mismo fichero de
política que `yolo.mode()` resuelve.

Dos ediciones:

- un `import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";` a nivel
  de fichero, junto al `gentlePiConfigHome` que ya importa;
- en el bloque que construye el env del hijo, junto a la higiene existente de
  `LOON_ROUTING_PARENT_PROFILE`, la lectura y la inyección:

  ```ts
  {
      const parentMode = resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(request.env) }).mode;
      if (parentMode === "yolo" || parentMode === "super-yolo") env["GENTLE_PI_PARENT_SESSION_MODE"] = parentMode;
      else delete env["GENTLE_PI_PARENT_SESSION_MODE"];
  }
  ```

`gentlePiConfigHome: gentlePiConfigHome(request.env)` es el campo que usa el módulo de
política (`interface PermissionModeOptions { gentlePiConfigHome?: string }`), con el env de
la petición: el mismo home que la política de esa sesión. Solo viajan los dos literales
elevados; cualquier otro modo —o un fichero ausente o malformado— **borra** la variable, así
que un nieto tampoco hereda un modo caducado.

### 2. `extensions/gentle-ai.ts`

Cinco ediciones, todas dentro del handler `tool_call` salvo el helper:

- **Helper** `settledModeFromEnv(value)` a nivel de fichero: acepta solo los literales
  exactos `"yolo"` y `"super-yolo"`; cualquier otra cosa —ausente, vacío, `"normal"`,
  `"auto"`, basura— devuelve `"normal"`.
- **La línea de modo**: la rama primaria queda byte-idéntica; la no primaria pasa a
  `settledModeFromEnv(permissionEnvironment["GENTLE_PI_PARENT_SESSION_MODE"])`.
- **Dos locales solo para el cerco**, insertados justo después de las dos banderas:
  `fenceYoloActive` y `fenceSuperYoloActive`, que **no** llevan `primaryToolCall`.
- **La condición del cerco** lee esos dos locales; el resto de la línea, carácter por
  carácter.

```ts
const settledMode = primaryToolCall ? await yolo.mode(ctx, {...}) : settledModeFromEnv(permissionEnvironment["GENTLE_PI_PARENT_SESSION_MODE"]);
const yoloActive = primaryToolCall && settledMode === "yolo";            // intacta
const superYoloActive = primaryToolCall && settledMode === "super-yolo"; // intacta
const fenceYoloActive = settledMode === "yolo";                          // nueva
const fenceSuperYoloActive = settledMode === "super-yolo";               // nueva
if (!fenceSuperYoloActive && (!fenceYoloActive || write || edit) && isRecord(event.input)) { ... }
```

**Por qué dos locales y no uno:** `yolo` normal sigue teniendo que pedir confirmación para
`write`/`edit`, y solo `super-yolo` la exime del todo. Colapsarlos en un único booleano
eximiría `write`/`edit` bajo `yolo` normal en silencio, que no está autorizado.

## Qué NO se toca

`yoloActive`, `superYoloActive`, la llamada a `evaluateBashPolicies` que recibe
`yoloActive`, `isWithinPath`, `isTempTarget`, `isIndexedSkillTarget` ni el registro
same-clone. **Solo se hereda la decisión del CERCO de rutas.**

## Autoprobación de comandos bash: NO se hereda, y aquí está la línea

Esto es deliberado y es el límite más importante del parche:

- `yoloActive` y `superYoloActive` **conservan su `primaryToolCall &&`**. Siguen siendo
  `false` en toda llamada no primaria.
- Esas dos banderas son las que llegan a las políticas de comandos
  (`evaluateBashPolicies(..., yoloActive, ...)`): la rama que devuelve `undefined` en un
  `yoloActive` verdadero sigue sin alcanzarse en un hijo.
- Por tanto un hijo **nunca** hereda la autoprobación de comandos bash del padre. Lo único
  que hereda es si el cerco de rutas externas se aplica o no.

## Límite declarado (no suavizar)

Con este parche, **cualquier subagente lanzado de noche escribe sin cerco en clones
ajenos, incluido el repo que le pase por delante.** Ese es el límite declarado y está
expresado con las palabras acordadas con el dueño y con la otra sesión de parches: no se
suaviza. Aplica cuando la sesión lanzadora está en `super-yolo`; bajo `yolo` normal el hijo
deja de estar cercado para `read`, pero `write` y `edit` siguen pidiendo confirmación, igual
que en la sesión primaria. Eso amplía lo que un proceso nocturno sin humano puede tocar: es
exactamente la decisión D aprobada —el hijo hereda el modo del padre, nunca inventa uno— y
no una relajación accidental.

Si el padre no está en `yolo`/`super-yolo`, el hijo queda exactamente como antes: cerco
activo y fail-closed sin UI. Un valor ausente, vacío o malformado en
`GENTLE_PI_PARENT_SESSION_MODE` nunca abre nada.

## Composición con `same-clone-worktree-fence`

`extensions/gentle-ai.ts` ya está parcheado por `same-clone-worktree-fence`
(md5 `febab79230d8fb833a62807a8a3b5441`, su `md5Patched`). Este módulo declara ese md5 como
su **prístino**: los anchors están escritos contra ese texto y `patchText` trata ese fichero
ya parcheado como prístino.

**Orden soportado, único:**

```sh
node --experimental-strip-types same-clone-worktree-fence/same-clone-worktree-fence-patch.ts apply
node --experimental-strip-types night-unattended-child-mode/night-unattended-child-mode-patch.ts apply
```

`same-clone-worktree-fence` primero, este módulo después. Al revés, el md5 de
`gentle-ai.ts` no es el prístino de este módulo y `apply` se niega (`different-version`) sin
escribir nada. `revert` va en orden inverso: primero este módulo, después
`same-clone-worktree-fence`; al revés, el `revert` de ese módulo se negaría porque el
instalado no es ninguno de sus outputs.

## Aplicar

```sh
node --experimental-strip-types night-unattended-child-mode/night-unattended-child-mode-patch.ts check
node --experimental-strip-types night-unattended-child-mode/night-unattended-child-mode-patch.ts apply
```

`check` informa del estado de cada target y **se niega con el motivo** (exit 2) cuando el
md5 instalado no es ni el prístino registrado ni un output que este parche haya escrito:
imprime el md5 encontrado, el esperado, y qué anchor dejó de resolver. `apply` comprueba
que cada anchor aparece exactamente una vez, valida cada copia parcheada importándola en un
proceso hijo con **jiti** (el loader de Pi) antes de escribir, guarda los originales en
`~/.pi/agent/backups/night-unattended-child-mode-patch-<timestamp>/` con su `manifest.json`
(md5 prístino y md5 parcheado), y escribe de forma atómica. Versión pineada: gentle-pi
**5.1.0**.

| Fichero | md5 prístino (lee) | md5 parcheado (escribe) |
| :--- | :--- | :--- |
| `lib/agents-runner.ts` | `a9b02027ba77a718d19a9bf83adf63a9` | `0792a711e4cb5088c153f9bff720112c` |
| `extensions/gentle-ai.ts` | `febab79230d8fb833a62807a8a3b5441` (ya parcheado por same-clone-worktree-fence) | `90b33b931912526a545b4e6b99179b0e` |

Los md5 parcheados de la primera versión de este módulo quedan como linaje, nunca como
output: `gentle-ai.ts` `e7706e918dd3bcb95308ff2a0822d966` (relajaba `yoloActive` para el
hijo, heredando la autoprobación de bash) y `extensions/gentle-agents.ts`
`7bab19570d8ab3a6dac0b383731d404e` (ese fichero es de `peer-messaging/` y ya no es target).

## Revertir

```sh
node --experimental-strip-types night-unattended-child-mode/night-unattended-child-mode-patch.ts revert
```

`revert` se niega si el fichero instalado no es uno de los md5 que este parche escribió,
restaura desde el backup verificado y comprueba el md5 al terminar. Para desactivar el
módulo del todo: `revert` en orden inverso a `same-clone-worktree-fence` y luego borrar
este directorio.

## Tests

```sh
cd night-unattended-child-mode
npm install   # una vez, para tsc y @types/node
npm test      # node --experimental-strip-types --test tests/*.test.ts
npm run typecheck
```

Los tests ejercitan solo las funciones puras del parche (`md5`, `classify`,
`anchorsResolve`, `patchText`, `verifyPatched`, `settledModeFromEnv`) y la línea de
comandos `check`/`revert` sobre copias en un directorio temporal; nunca tocan la instalación
viva. Los prístinos se resuelven en tiempo de ejecución —backup registrado primero, la
instalación después mientras esté sin parchear— y se verifican por SHA-256 contra
`tests/fixtures/night-unattended-child-mode.fixture.json`; un prístino ausente es un skip
visible con motivo, y unos bytes que no hashean al registro son un fallo.

Cubren: el conjunto cerrado de targets (ninguno es `extensions/gentle-agents.ts`); cada
anchor exactamente una vez; idempotencia y marker-guard; md5 parcheado de cada target;
que deshacer los replacements devuelve los bytes prístinos exactos; que las dos banderas
siguen byte-idénticas con su `primaryToolCall &&`; que el segmento que pasa `yoloActive` a
las políticas de comandos es byte-idéntico; que la condición del cerco solo cambia sus dos
lecturas; la validación del modo; las decisiones del hijo (super-yolo exime el cerco,
yolo normal sigue pidiendo confirmación en write/edit, y ningún otro valor abre nada); la
inyección en el env del runner; el rechazo de `check` ante un build desconocido; el
`revert` que se niega ante bytes ajenos y restaura los suyos; y la composición con
`same-clone-worktree-fence`.

## Por qué es un parche de bytes y no una extensión

El modo vive dentro del paquete: `yolo.mode()` es un closure de `registerYoloSessionPolicy`
y el cerco de `extensions/gentle-ai.ts` lee variables locales del handler que ninguna
extensión externa puede alcanzar sin reescribirlo. El `package.json` de gentle-pi no tiene
`exports`/`main` que expongan esos internos, así que la única ruta honesta es el parche
verificado sobre los bytes instalados.

## Defecto segundo, fuera de alcance (S7)

El consentimiento de `orchestrator_send_message` en `lib/session-messaging-grants.ts` no
depende de este parche: es un dominio distinto (fichero distinto) y necesita su propio
módulo; no se mezcla aquí.

## Condición de muerte

Este módulo **se borra, no se reancla**, cuando upstream haga que las llamadas no primarias
hereden el modo de la sesión padre (p. ej. que la línea de `settledMode` en
`extensions/gentle-ai.ts` deje de ser `"normal"` fijo cuando `primaryToolCall` es false, o
que el runner propague el modo por un canal propio). Comprobar antes de reanclar contra una
versión nueva de gentle-pi: si los anchors de este módulo ya no existen porque upstream
propaga el modo, el defecto está corregido y este directorio se borra entero.
