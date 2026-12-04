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

## Orden de composición

Los módulos de `parches-loon` y estos comparten `extensions/gentle-ai.ts`:

1. `same-clone-worktree-fence` (en `parches-loon`) — el primero.
2. `night-unattended-child-mode` (aquí) — se compone sobre su salida.

El revert va al revés. El tercero (`night-messaging-consent-night-mode`) toca otro
fichero y es independiente del orden.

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
