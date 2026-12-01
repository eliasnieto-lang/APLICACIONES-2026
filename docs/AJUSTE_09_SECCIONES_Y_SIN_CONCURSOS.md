# Secciones A–E y estudiantes sin concursos

## Desplegables de aulas

Las opciones actuales son **1.º a 5.º de secundaria**, con secciones **A, B, C, D y E**: 25 combinaciones. La importación y los criterios de Parámetros usan ese catálogo. Los filtros de Estudiantes y Ranking muestran únicamente las aulas A–E presentes en los datos.

Los expedientes y PDF cargados antes de esta corrección no se borran ni se cambian de aula. Los registros históricos F u otras secciones siguen accesibles en Todos y desde su ficha, aunque esas secciones ya no se ofrecen como opciones del desplegable. La identidad y aprobación de esos documentos se conservan. Los ejemplos nuevos de demostración utilizan aulas A–E, sin reescribir una demostración ya guardada.

## No participó en concursos

Cuando la ficha está vacía, **No participó en concursos** permite confirmar la ausencia de participación. La vista muestra **No participó en concursos · PI 0 puntos** y ofrece **Deshacer confirmación**.

La ausencia confirmada vale **0 puntos en PI**. Los registros de concursos en estado «No cumplió», «Justificado» o «No aplica» también valen 0. Un concurso con datos completos aporta **60 puntos si es local, 70 si es regional y 100 si es nacional**. Los expedientes históricos con participación acreditada reciben como mínimo el puntaje local. El mejor puntaje disponible en PI es provisional hasta completar y revisar los registros.

Sin participación confirmada, **C = 0,40 × CF**. Un compromiso familiar de 100 da **40 puntos en Compromiso** y uno de 50 da 20 puntos. Con un concurso local, la ponderación 70/30 da 72 puntos cuando el compromiso familiar es 100. La evaluación familiar pendiente deja C pendiente. Si Compromiso se incluye en la ficha, el ranking exige revisar los registros y validar el ámbito.

Deshacer devuelve la participación vacía a pendiente. Agregar un concurso retira la confirmación y recupera los requisitos normales de tipo, fecha y puesto. Ambas acciones invalidan la revisión final de C hasta confirmarla de nuevo. No se permite guardar simultáneamente la confirmación de ausencia y eventos registrados; no se eliminan concursos existentes automáticamente.

`Student.noContestParticipation` es un campo opcional compatible con respaldos anteriores, cuyo valor ausente equivale a false. Se conserva en guardados antiguos, historial, respaldo, restauración, reinicio y exportación Excel. La aplicación no lo marca automáticamente por encontrar una lista vacía: una lista sin revisar sigue pendiente.
