// Punto de entrada que Pi carga. El registro de tools se completa en T1-T11 de
// odd/tasks/night-shift.md; mientras no exista una tool real, este módulo no
// registra nada y Pi lo carga sin efecto.
//
// Una tool registrada sin implementación es peor que ninguna: el modelo la ve,
// la llama, y falla. Este archivo crece solo cuando su tarea correspondiente
// está cerrada y verificada.
export default function register() {}
