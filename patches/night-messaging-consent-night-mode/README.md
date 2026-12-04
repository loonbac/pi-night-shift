# night-messaging-consent-night-mode

Parche sobre gentle-pi 5.1.0 instalado: **en `SessionMessagingGrants.authorize`, una
sesión lanzadora en `yolo`/`super-yolo` con el marcador de night-shift activo autoriza
el envío de mensajes entre sesiones (`orchestrator_send_message`) SIN prompt
interactivo**, para que un ítem nocturno no se quede colgado para siempre en un
consentimiento que un humano dormido no puede responder.

## Síntoma

`orchestrator_send_message` pide consentimiento humano interactivo y nunca consulta el
modo de permiso. Con el humano dormido, un ítem nocturno cuelga para siempre. Verificado
sobre gentle-pi 5.1.0 instalado en `~/.pi/agent/npm/node_modules/gentle-pi`:

- `lib/session-messaging-grants.ts:66-117` — `SessionMessagingGrants.authorize` exige
  `ctx.hasUI` y muestra `ctx.ui.select(title, [ALLOW_ONCE, ALLOW_SESSION, DENY])`;
  headless falla cerrado (`"Cross-orchestrator communication requires interactive human
  consent before sending."`).
- `lib/session-messaging-grants.ts:3-4` — el `reason` debe medir 8..512 bytes UTF-8.
- El caller es `extensions/gentle-agents.ts:3409`, que este módulo **no** toca (ver
  abajo).

## Mecanismo exacto

Sobre gentle-pi 5.1.0 instalado. **Los números de línea son pistas de lectura sobre el
fichero ya parcheado, nunca coordenadas de upstream.**

- `lib/session-messaging-grants.ts` es el único target del parche.
- Dentro de `authorize`, **antes** de cualquier `ctx.ui.select` y **antes** del retorno
  fail-closed headless, se inserta:

  ```ts
  if (nightUnattendedMessagingAllowed(process.env)) return;
  ```

  que devuelve con la misma forma de éxito que la ruta de grant de sesión existente
  (`if (this.grants.get(id)?.has(recipient)) return;`): sin prompt.
- El helper puro `nightUnattendedMessagingAllowed(env)`, a nivel de fichero, lee:
  1. el modo de la sesión lanzadora con la **misma fuente de verdad que el módulo
     hermano `night-unattended-child-mode`**:
     `resolvePermissionModePolicy({ gentlePiConfigHome: gentlePiConfigHome(env) }).mode`
     de `lib/permission-mode-policy.ts` (imports `resolvePermissionModePolicy` de
     `./permission-mode-policy.ts`, `gentlePiConfigHome` de `./agent-home.ts`), que lee
     el `permission-mode.json` global de forma **síncrona** y devuelve `"normal"` por
     defecto; solo `"yolo"` o `"super-yolo"` pasan;
  2. el marcador de night-shift persistido por el plugin `pi-night-shift` (ver abajo);
  3. devuelve `true` solo si ambos aplican. Cualquier fallo —fichero de política
     ausente/malformado (el resolver cae a `"normal"`), marcador ausente/ilegible/
     malformado o `mode` distinto de exactamente `"on"`— devuelve `false`.

**Regla 3: la ausencia de evidencia nunca es autorización.** Una política malformada cae
al prompt, nunca a un grant.

## El marcador night-shift (dependencia declarada)

El plugin `pi-night-shift` (repo `/home/loonbac/Proyectos/pi-loon/pi-night-shift`) ya
persiste el estado de night mode. Este parche lee **ese fichero existente**, no inventa
ninguna fuente de estado nueva:

- **Ruta:** `~/.pi/agent/night-shift/queue/nightmode.json` — el `DEFAULT_QUEUE_DIR` de
  `extension.mjs:24` (`<homedir>/.pi/agent/night-shift/queue`, con el agent home
  `GENTLE_PI_AGENT_HOME || PI_CODING_AGENT_DIR || ~/.pi/agent`) más el nombre que
  `lib/nightmode/internal/nightmode-path.mjs` (`nightModePath`) fija:
  `<queueDir>/nightmode.json`.
- **Campo JSON leído:** `mode`, y solo el valor exacto `"on"` está activo (igual que
  `lib/nightmode/read-night-mode.mjs`: `parsed.mode === "on" ? "on" : "off"`).
- **Override para tests:** la variable de entorno
  `NIGHT_MESSAGING_CONSENT_NIGHT_MODE_QUEUE_DIR` apunta a otra queue dir; sin ella se
  resuelve la ruta por defecto del plugin.

**Dependencia declarada:** el parche no puede depender de que el plugin esté instalado:
la ruta del marcador se resuelve best-effort y cualquier fallo (ausente, ilegible,
JSON malformado, `mode` no exactamente `"on"`) es marcador inactivo —nunca un error y
nunca un grant. Sin `pi-night-shift` instalado el parche simplemente nunca aplica.

## Por qué NO se toca `extensions/gentle-agents.ts`

El caller (`extensions/gentle-agents.ts:3409`) es propiedad del módulo `peer-messaging/`
de este mismo repo (20 referencias suyas en `peer-messaging/`). Dos módulos no pueden
escribir con seguridad un mismo fichero: ningún `revert` sería seguro. Cualquier anchor
ahí sería un fallo de diseño. Este módulo intercepta en `lib/` en vez de ahí.

## Los tres anchors (sobre `lib/session-messaging-grants.ts`, md5 prístino `5eebff86ca098a5cd891036cddebac20`)

1. **Import:** junto al `import type { ExtensionContext } ...` existente se añaden
   `import { gentlePiConfigHome } from "./agent-home.ts";` y
   `import { resolvePermissionModePolicy } from "./permission-mode-policy.ts";` (más los
   `node:fs`/`node:os`/`node:path` que el helper usa, con alias `__nmcnm*` para no
   chocar con nada).
2. **Inserción al tope del cuerpo de `authorize`:** el check modo+marcador con el
   comentario que nombra este módulo, antes del fail-closed headless y del select.
3. **Declaración de clase:** justo antes de `export class SessionMessagingGrants {` se
   define el helper puro `nightUnattendedMessagingAllowed(env)`.

El resto de `authorize` queda **byte-idéntico**: la comprobación de grant de sesión, el
retorno fail-closed `ctx.hasUI`, el `ctx.ui.select` con sus tres decisiones, los reasons
de denegación. Un test lo fija segmento a segmento contra los bytes prístinos.

## Límite declarado (no suavizar)

**Mientras night mode esté en `on` y el modo sea `yolo`/`super-yolo`, los mensajes entre
sesiones se envían con CERO aprobación humana.** Ese es el límite declarado, dicho así a
propósito: es exactamente lo que permite que un ítem nocturno no cuelgue, y amplía lo
que un proceso nocturno sin humano puede enviar a otra sesión de Pi. No aplica en ningún
otro modo, ni con el marcador inactivo, ni con la política malformada.

## Composición con los otros módulos

Orden de composición hoy: `same-clone-worktree-fence` → `night-unattended-child-mode` →
este módulo. Este toca un fichero distinto (`lib/session-messaging-grants.ts`) que
ninguno de los otros dos, así que es independiente de ellos; se declara el orden y el
`revert` va en orden inverso.

```sh
node --experimental-strip-types same-clone-worktree-fence/same-clone-worktree-fence-patch.ts apply
node --experimental-strip-types night-unattended-child-mode/night-unattended-child-mode-patch.ts apply
node --experimental-strip-types night-messaging-consent-night-mode/night-messaging-consent-night-mode-patch.ts apply
```

## Aplicar

```sh
node --experimental-strip-types night-messaging-consent-night-mode/night-messaging-consent-night-mode-patch.ts check
node --experimental-strip-types night-messaging-consent-night-mode/night-messaging-consent-night-mode-patch.ts apply
```

`check` informa del estado del target y **se niega con el motivo** (exit 2) cuando el md5
instalado no es ni el prístino registrado ni un output que este parche haya escrito.
`apply` comprueba que cada anchor aparece exactamente una vez, valida la copia parcheada
importándola en un proceso hijo con **jiti** (el loader de Pi) antes de escribir, guarda
el original en `~/.pi/agent/backups/night-messaging-consent-night-mode-patch-<timestamp>/`
con su `manifest.json` (md5 prístino y md5 parcheado), y escribe de forma atómica.
Versión pineada: gentle-pi **5.1.0**.

| Fichero | md5 prístino (lee) | md5 parcheado (escribe) |
| :--- | :--- | :--- |
| `lib/session-messaging-grants.ts` | `5eebff86ca098a5cd891036cddebac20` | `75c35f7cd7721161499cb21eb2b72782` |

## Revertir

```sh
node --experimental-strip-types night-messaging-consent-night-mode/night-messaging-consent-night-mode-patch.ts revert
```

`revert` se niega si el fichero instalado no es uno de los md5 que este parche escribió,
restaura desde el backup verificado y comprueba el md5 al terminar. Para desactivar el
módulo del todo: `revert` en orden inverso a los otros dos módulos y luego borrar este
directorio.

## Tests

```sh
cd night-messaging-consent-night-mode
npm install   # una vez, para tsc y @types/node
npm test      # node --experimental-strip-types --test tests/*.test.ts
npm run typecheck
```

Los tests ejercitan las funciones puras del parche (`md5`, `classify`, `anchorsResolve`,
`patchText`, `verifyPatched`, `nightUnattendedMessagingAllowed`, `nightMarkerActive`,
`nightModeMarkerPath`), el modelo de decisión de `authorize` con un `ctx` falso que
registra cada llamada a `ui.select`, y la línea de comandos `check`/`revert` sobre copias
en un directorio temporal; nunca tocan la instalación viva. Los prístinos se resuelven en
tiempo de ejecución —backup registrado primero, la instalación después mientras esté sin
parchear— y se verifican por SHA-256 contra
`tests/fixtures/night-messaging-consent-night-mode.fixture.json`; un prístino ausente es
un skip visible con motivo, y unos bytes presentes que no hashean al registro son un
fallo.

Cubren: el conjunto cerrado de targets (único, y ninguno referencia
`extensions/gentle-agents.ts`); cada anchor exactamente una vez; idempotencia y
marker-guard; md5 parcheado; que deshacer los replacements devuelve los bytes prístinos
exactos; que el resto de `authorize` es byte-idéntico segmento a segmento; que el retorno
nocturno queda ANTES del fail-closed headless y del check de grant; super-yolo/yolo +
marcador on → grant sin select; normal/auto + on → select; super-yolo + marcador
ausente/off/malformado → select; política malformada + on → select; headless en todos
los casos no-grantados → fail-closed con el reason existente; grant de sesión existente
sigue cortocircuitando; rechazo de `check` ante un build desconocido; `revert` que se
niega ante bytes ajenos y restaura los suyos.

## Condición de muerte

Este módulo **se borra, no se reancla**, cuando upstream haga que el consentimiento de
mensajería entre sesiones consulte el modo de permiso (p. ej. que
`SessionMessagingGrants.authorize` ya no exija `ctx.hasUI` sin consultar el modo, o que
considere `yolo`/`super-yolo` por sí solo). Comprobar antes de reanclar contra una
versión nueva de gentle-pi: si los anchors ya no existen porque upstream corrigió el
defecto, este directorio entero se borra.
