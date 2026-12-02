# pi-night-shift

Una cola de trabajo desatendida para Gentle AI. Un bot por repositorio, corriendo ODD en
modo full-delegation, mientras duermes.

## El problema que resuelve

Un agente nocturno que se detiene en una pregunta no avanzó nada. Este runner no le pide
al agente que deje de preguntar: reemplaza el único punto donde ODD permite bloquear —su
paso 3— por una entrada de decisión en el Log del documento de feature, con su racional y
las alternativas descartadas. Todo lo demás de ODD queda intacto.

## Qué no hace

- No reimplementa la orquestación de Gentle AI. El coordinador es el orquestador ODD, el
  registro de tareas es `odd/tasks/<feature>.md`, y la delegación pasa por `subagent_run`
  con los roles `gentle-ai-worker` y `gentle-ai-verify`.
- No mergea, no despliega, no publica, no borra datos. Eso es del humano.
- No corre en `--print`. Gentle AI solo concede modos elevados a una TUI interactiva.

## Estado

Diseño completo, implementación en curso. Ver `odd/tasks/night-shift.md`.
