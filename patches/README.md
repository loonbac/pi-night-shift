# Parches de gentle-pi que el night shift necesita

Dos parches de bytes sobre el gentle-pi instalado, sin los cuales el bucle nocturno
se queda esperando prompts que nadie puede responder. Viven aquí y no en
`parches-loon` porque su razón de existir es el night shift: si este plugin se
borra, estos parches también deben irse.

## Qué hay

| Directorio | Cubre | Fichero parcheado |
| :--- | :--- | :--- |
| `night-unattended-child-mode/` | Un subagente aplica el modo del padre en vez de forzar `"normal"`, así que el cerco de rutas no le muestra un `confirm` que no puede pintar. | `lib/agents-runner.ts`, `extensions/gentle-ai.ts` |
| `night-messaging-consent-night-mode/` | En modo nocturno y con `yolo`/`super-yolo`, `orchestrator_send_message` no pide consentimiento humano. | `lib/session-messaging-grants.ts` |

## Por qué no están en `parches-loon`

`parches-loon` es dueño de dos cosas que aquí no aplican:

- **`same-clone-worktree-fence`**, que sigue allí y se queda allí. Ese parche cubre
  un caso general (worktrees hermanos del mismo clon) y no es del night shift.
- **`extensions/gentle-agents.ts`**, que `peer-messaging` patchea. Por eso estos
  dos módulos **no lo tocan**: uno vive en `lib/agents-runner.ts` y el otro en
  `lib/session-messaging-grants.ts`. Ninguno compite por ese fichero.

## Uso

```sh
# desde cada directorio
node --experimental-strip-types <nombre>-patch.ts check
node --experimental-strip-types <nombre>-patch.ts apply
node --experimental-strip-types <nombre>-patch.ts revert
npm test && npm run typecheck
```

`check` sale con código 2 cuando el md5 instalado no es el prístino ni una salida
conocida: se niega a adivinar. `apply` deja backup con manifiesto en
`~/.pi/agent/backups/<nombre>-patch-<fecha>/`.

### `npm test` aquí miente, y hay que saber por qué

Dos trampas distintas, las dos comprobadas:

**Trampa 1 — un skip silencioso no es verde.** Los tests de bytes dependen de encontrar un
`gentle-pi` **prístino** en la máquina. Si el instalado está parcheado, un módulo hermano
se salta sus tests de comportamiento en vez de fallar, y `fail 0` con `skipped 6` parece
verde sin serlo. Lee siempre la línea de `skipped`, no solo `fail`:

```sh
node --test 2>&1 | grep -E '^ℹ (tests|pass|fail|skipped)'
```

En esta máquina el árbol `/home/loonbac/.pi/agent/npm/node_modules/gentle-pi` **sí existe**;
lo que no existe es un árbol *sin tocar*, porque nuestros parches están aplicados. Ese es el
motivo real del skip, y no es el mismo motivo que el de otra máquina. Un módulo que se
defiende de esto con `GENTLE_PI_ROOT` puede apuntar a un backup prístino, y si lo copias a
mano, copia `scripts/` también o todo falla con `Cannot find module`, que parece regresión
y no lo es.

Nuestros dos módulos no se saltan nada: **0 skipped**, porque leen el fichero instalado y
comparan digests en vez de exigir un árbol prístino completo.

**Trampa 2 — nunca borres `$TMPDIR`.** Pasó de verdad: una sesión borró `$TMPDIR`
tratándolo como scratch de un subagente, y la suite se cayó con 98 fallos tras 383 verdes.
**Compara siempre la ruta contra `$TMPDIR` antes de borrar nada bajo `/tmp`.**

Resultado actual en esta máquina: **444 tests, 444 pass, 0 fail, 0 skipped.** Si la cuenta
baja de 48 sin haber tocado los módulos, algo se está saltando.

## Orden de composición

Los módulos de `parches-loon` y estos comparten `extensions/gentle-ai.ts`:

1. `same-clone-worktree-fence` (en `parches-loon`) — el primero.
2. `night-unattended-child-mode` (aquí) — se compone sobre su salida.

El revert va al revés. El tercero (`night-messaging-consent-night-mode`) toca otro
fichero y es independiente del orden.

### Los dos módulos de `gentle-ai.ts` no son independientes en la práctica

Comparten fichero, así que compartan también su diagnóstico y su orden de retirada,
por mucho que los directorios estén separados:

- `apply` o `revert` del nuestro se niega cuando el fichero instalado no es ni prístino
  ni una salida conocida. Tras componerse, el md5 del fichero es el de la composición,
  no el nuestro: quien reancles después tiene que nombrar ese estado, no adivinarlo.
- `same-clone-worktree-fence` lo resuelve con un estado propio, `composed`, que exige
  que cada cabeza de ancla ocurra una vez y que el marcador ocurra exactamente una vez
  por edición. Salió de su lado, no del nuestro.
- **Acoplamiento pendiente:** si algún día movemos nuestro punto de inserción a otra
  línea, su detección de `composed` deja de dispararse y vuelve a un
  `different-version` mudo. No se rompe nada, pero el diagnóstico pierde el nombre.
  Se arregla avisando a la sesión que posee ese módulo y reanclando.

Nuestro lado no detecta composición: nuestro `check` compara digests y no intenta
distinguir «otro módulo escribió aquí» de «esta versión es otra». Es una asimetría
consciente — el que se compone *encima* es quien puede permitirse nombrarlo, porque
sabe cuál era el estado de debajo.

## Límite declarado

Con el padre en `super-yolo` y el modo nocturno encendido:

- Un subagente **escribe sin cerco en clones ajenos**, incluido el repo que le pase
  por delante. La autoaprobación de comandos **no** se hereda: `yoloActive` y
  `superYoloActive` conservan su guarda y solo el cerco consulta los flags nuevos.
- Los mensajes entre sesiones **se envían sin aprobación humana ninguna**.

Ambas cosas son deliberadas y son la razón por la que el dueño las autorizó; no
son efectos colaterales.

## Condición de muerte

Cada módulo muere cuando upstream haga que las llamadas no primarias hereden el
modo del padre, y cuando el consentimiento de mensajería consulte el modo. Antes
de reanclar a una versión nueva de gentle-pi, comprobar eso segundo: un parche que
sobrevive a la corrección upstream miente sobre el estado del paquete.
