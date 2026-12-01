# Círculos de Estudios 2027 · Colegio Albert Einstein

Aplicación web en español para evaluar la permanencia en los Círculos: rendimiento académico (A), desempeño estudiantil (B) y compromiso institucional y familiar (C). La implementación sigue la [cartilla adjunta](docs/requisitos-cartilla.txt) con el [primer ajuste solicitado](docs/AJUSTE_01_LIBRETAS.md). Abre directamente el panel, sin pantalla de acceso. El [ajuste de identificación](docs/AJUSTE_03_NOMBRE_ARCHIVO.md) obtiene los nombres del archivo PDF, permite corregirlos y no exige código de estudiante.

## Edición web sin instalaciones

La edición para navegador reutiliza la interfaz, las fórmulas y las validaciones, y guarda expedientes y PDF en IndexedDB. Incluye lectura PDF, OCR español, exportación Excel y respaldo/restauración sin depender de Docker ni de un servidor de la aplicación. Consulta [la edición web y su publicación](docs/WEB.md).

Para construirla se ejecuta `npm run build:web`. El resultado `web/index.html` contiene los programas, estilos, logo, workers, WASM y modelo OCR en un único documento. La fuente se conserva en `main`; la distribución para GitHub Pages se publica en la raíz de `gh-pages`. La cuenta propietaria debe activar esa rama en Settings → Pages antes de que exista una dirección pública activa.

Los datos pertenecen al navegador del operador. No se sincronizan automáticamente entre dispositivos: utiliza los respaldos para trasladarlos. El modo privado o borrar los datos del sitio puede eliminar los registros locales.

## Edición de servidor y uso local

La visualización de un archivo `index.html` dentro del chat no ejecuta el servidor Express, SQLite ni el lector PDF. El puerto de la máquina de desarrollo tampoco constituye un enlace accesible desde tu computadora. Publicar el entorno de desarrollo conserva ese entorno; el alojamiento web de la aplicación es una operación distinta.

Para usarla en tu computadora, instala y abre Docker Desktop, descomprime el paquete completo y ejecuta **ABRIR_APP_WINDOWS.bat** en Windows, o `bash abrir-app.sh` en Linux/macOS. El lanzador construye los componentes, espera a que la aplicación esté lista y abre tu navegador. **DETENER_APP_WINDOWS.bat**, o `docker compose stop`, detiene la aplicación sin borrar el volumen de datos. La primera instalación requiere Internet.

El paquete se genera con `python3 scripts/package-release.py` en `entregables/Circulos_2027_Aplicacion.zip`. Usa una lista explícita de archivos y excluye los datos reales, credenciales, Git y caches de desarrollo. Para un enlace web compartido, utiliza el Dockerfile en un alojamiento elegido con almacenamiento persistente en `/app/data`; no se ha realizado ese despliegue.

## Iniciar

Requisitos: **Node.js 24 o superior**, npm, `poppler-utils` (`pdftotext`, `pdfinfo`, `pdftoppm`), `tesseract-ocr`, `curl` y `sha256sum`. Ya están disponibles en este entorno. En Debian/Ubuntu, los paquetes del sistema los instala un administrador con `apt-get install poppler-utils tesseract-ocr curl coreutils`.

```bash
cd /workspace/APLICACIONES-2026
bash scripts/setup.sh
npm run dev
```

El modo desarrollo sirve la interfaz en el puerto **5173**, con proxy de la API al **3001**. `npm run build` comprueba TypeScript y compila la interfaz. Para usar la compilación de producción, detén primero el servidor de desarrollo y ejecuta:

```bash
npm run build
npm start
```

Producción sirve la aplicación y la API en el puerto **3001**. `PORT` cambia ese puerto y `DATA_DIR` cambia el directorio persistente (predeterminado: `data/` dentro del repositorio). No se necesitan cuentas de servicios, claves API ni acceso a servicios de OCR externos.

`scripts/setup-ocr.sh` instala el modelo español de Tesseract en `.tools/tessdata/`, desde una revisión inmutable del repositorio oficial y con verificación SHA-256. Es idempotente y no requiere permisos de administrador. La aplicación puede recurrir al OCR inglés del sistema si ese modelo no está disponible, mostrando una advertencia.

## Flujo de trabajo

1. Revisa **Parámetros**: año, áreas y competencias, descuentos aprobados, pesos, tratamiento de “No aplica” y actividades de referencia. Los desplegables ofrecen 1.º a 5.º de secundaria, secciones A, B, C, D y E: 25 aulas. Los registros antiguos de otras secciones se conservan sin cambiarles el aula. Los listados y rankings se filtran por grado y sección juntos. Los cinco grupos necesarios para Ciencias y Letras son obligatorios. Agrega las demás áreas elegibles de la libreta para que G refleje el catálogo institucional completo.
2. Carga varios PDF a la vez en **Importar libretas**. Se procesan en lotes de diez y se conserva cada original. Los apellidos y nombres proceden prioritariamente del nombre del archivo PDF, junto con el aula cuando está indicada allí. La lista se genera antes de confirmar y no requiere código ni periodo. El casillero **Apellidos y nombres** permite corregir el resultado o completar un nombre que no pudo reconocerse. La revisión conserva **Confirmar libreta** y **Eliminar libreta**. Una libreta antigua con nombre de archivo reconocible se identifica sin volver a ejecutar OCR. Los duplicados se detectan por SHA-256 y los reemplazos mantienen trazabilidad.
3. Contrasta identidad y notas con el PDF y pulsa **Confirmar libreta**. Se abren Académico, Desempeño y Compromiso; solo Académico se carga y calcula automáticamente, usando I, II y III. Las notas se leen del PDF y se muestran de solo lectura. Si faltan, el sistema reintenta el escaneo y permite usar **Volver a escanear notas**. El texto extraído se conserva. **Eliminar libreta** elimina el estudiante y todas sus versiones de PDF, previa confirmación.
4. Completa asistencia, días formalmente eximidos, puntualidad y disciplina. “Sin incidencias” requiere confirmación expresa. Cada incidencia se verifica con categoría, fecha y descripción; medida y evidencia son opcionales.
5. Desempeño y Compromiso comienzan vacíos. Participación institucional solo admite **CONCURSOS ACADÉMICOS**. Local aporta 60 puntos, regional 70 y nacional 100. Basta con tipo de evento, fecha y ubicación/puesto para validar; los demás datos son opcionales. PI toma el mejor resultado. Asistencia y disciplina se registran manualmente; los compromisos familiares se validan con actividad, fecha y estado, dejando observación y evidencia opcionales. La pauta de referencia no crea registros automáticamente.
6. Valida cada dimensión. Los cambios guardados recalculan puntajes e invalidan las confirmaciones afectadas. El historial conserva el antes y el después. La aprobación institucional de los criterios se realiza explícitamente en Parámetros.
7. **Generar ranking consolidado** descarga un XLSX con **RANKING**, **DETALLE**, **PENDIENTES** y **CONFIGURACIÓN**. Grado y sección definen cohortes comparables con posiciones independientes. Los empates a dos decimales comparten posición. Los expedientes pendientes aparecen únicamente en PENDIENTES.
8. El cierre bloquea la edición de registros y criterios. Reabrir exige confirmación explícita. Los resultados apoyan la revisión institucional y no emiten una decisión automática de exclusión.
9. Al terminar las pruebas o el proceso, **Eliminar estudiante** al final de la ficha borra ese expediente y sus libretas. **Eliminar todos los datos de evaluación**, en el panel principal, vacía el espacio seleccionado y conserva los parámetros. Ambas acciones piden confirmación y funcionan también después del cierre; la limpieza total exige escribir `ELIMINAR TODO`. El diálogo permite descargar un respaldo antes de continuar. Consulta [el ajuste de eliminación](docs/AJUSTE_06_ELIMINACION.md).

La API conserva por compatibilidad la importación Excel/CSV de asistencia con las columnas `codigo,dias,eximidos,asistencias,puntuales`; `dias` son días lectivos brutos y `eximidos` se restan para obtener días exigibles. La asistencia se completa manualmente en la ficha; esta importación por código queda como compatibilidad de la API. Las filas erróneas se informan sin inventar datos.

Si un estudiante no participó en ningún concurso, **No participó en concursos** confirma esa situación con **PI = 0**. El compromiso familiar aporta hasta 40 puntos a C. Con CF de 100, el total de Compromiso es 40. Se puede deshacer; agregar un concurso retira esa confirmación. Los compromisos familiares y la validación final de C siguen siendo necesarios cuando C está incluida. Consulta [el ajuste de secciones y ausencia de participación](docs/AJUSTE_09_SECCIONES_Y_SIN_CONCURSOS.md).

## Fórmulas y datos faltantes

El motor compartido está en [`shared/calculations.ts`](shared/calculations.ts), utilizado por la interfaz, el servidor y la exportación. No se redondean cálculos intermedios. AD/A/B/C equivalen a 4/3/2/1; primero se promedian competencias por área y bimestre y después se asigna el mismo peso a cada área.

- `A = 0,40 G + 0,40 R + 0,20 P` inicialmente; sus pesos internos son configurables.
- `B = 0,60 AP + 0,40 D` inicialmente. Una tardanza no se vuelve a descontar en disciplina.
- Con participación en concursos, `C = 0,70 PI + 0,30 CF` es la propuesta que requiere aprobación institucional. Con ausencia confirmada, `C = 0,40 × CF`.
- `TOTAL = 0,50 A + 0,25 B + 0,25 C` inicialmente. Los pesos se ajustan en Parámetros, suman 100 % y Académico tiene el mayor peso.
- Cada ficha permite excluir Compromiso si no se mide: `TOTAL = (0,50 A + 0,25 B) / 0,75`, equivalente a 66,67 % Académico y 33,33 % Desempeño. No exige registros ni validación de C; sus datos existentes se conservan.

Solo se evalúan I, II y III, con **25 % para I, 25 % para II y 50 % para III** en el promedio de cada área; G y R utilizan esos promedios ponderados. En R, Ciencias pesa 60 % y Letras 40 % inicialmente. La progresión compara I–II frente a III en la escala común C–B–A: solo para medir el cambio, AD se considera A por celda. El nivel real del III mantiene AD=4, sin atribuirle una mejora adicional por su incorporación a la escala. Las notas históricas de IV en respaldos se conservan, pero no participan en el cálculo. Las tres dimensiones permanecen bloqueadas hasta confirmar la libreta.

Las casillas vacías permanecen pendientes. Una dimensión incompleta impide calcular el total; un puntaje calculable pero sin revisión se presenta provisional y no clasifica. El avance mide casillas/registros validados, independientemente del puntaje. Un avance del 100 % todavía requiere las tres confirmaciones finales y criterios aprobados.

Cuando **Indaga mediante métodos científicos** de Ciencia y Tecnología está completamente vacía en I–III, se considera no cursada en cualquier aula admitida y no afecta los promedios ni agrega pendientes. Las otras competencias deben estar completas y el área requiere validación manual. Si Indaga tiene alguna nota de I–III, sus casillas faltantes siguen siendo obligatorias.

Los promedios de cada área se presentan sobre **100 puntos**. La escala interna AD=4, A=3, B=2 y C=1 expresa niveles de logro, no bimestres. Primero se promedian las competencias de cada bimestre, luego se aplica 25/25/50 y se multiplica por 25. A–A–AD produce 87,50 puntos por área; A–A–A conserva 75,00. La ficha permite registrar manualmente **Pendiente**, **Permanece** o **No permanece**; el ranking no asigna esta decisión. Consulta [el ajuste bimestral y de progresión](docs/AJUSTE_10_BIMESTRES_Y_PROGRESION.md).

Cuando PI o CF no tienen obligaciones exigibles, se muestra “No aplica”. Por defecto C permanece pendiente. La institución puede aprobar una regla común que use el otro subcomponente si solo uno no aplica. Si ambos no aplican, C permanece pendiente. Cero asistencias tampoco genera automáticamente una puntualidad artificial; requiere resolver esa excepción.

## Persistencia, respaldo y demostración

SQLite guarda expedientes, configuración, historial y PDF originales en `data/circulos.sqlite`. El navegador solo representa los datos; cerrar o recargar no borra los registros. Conserva el directorio `data/` en un volumen persistente al desplegar. No borres la base para actualizar la aplicación.

El icono **Copia de seguridad** descarga JSON con el estado y todos los originales en base64. **Restaurar** valida el esquema, las referencias y los checksums antes de reemplazar el espacio seleccionado en una transacción. Descarga siempre un respaldo actual antes de restaurar. Reabre una evaluación cerrada antes de restaurar. Los respaldos reales y de demostración no se pueden mezclar. El espacio tiene un límite de respaldo de 512 MB: una operación que lo excedería se rechaza antes de guardarse, para conservar la posibilidad de restauración.

**Explorar demostración** usa un espacio independiente con ocho estudiantes ficticios. Sus fichas quedan pendientes de libreta y no tienen Desempeño ni Compromiso precargados. La base real comienza vacía y sin criterios aprobados.

La ausencia de inicio de sesión responde a la cartilla. Para datos personales reales, sirve la aplicación en una red institucional controlada o detrás del control de acceso de la infraestructura. No hay autorización por usuario ni identidad de operador en el historial; este registra fecha y valores modificados.

## Reconocimiento PDF y límites

El lector combina Poppler y OCR local en español. Reconoce metadatos etiquetados, nombres/alias de áreas del catálogo y filas de competencias con tres o cuatro niveles explícitos; solo importa I–III. Las filas desconocidas, repetidas o ilegibles quedan para revisión. **No se ha recibido una libreta escolar real para validar su diagramación institucional**: el parser genérico no garantiza extracción perfecta en cualquier plantilla. La identidad se obtiene primero del nombre del archivo y el nombre puede editarse manualmente si es necesario. La confirmación no depende del reconocimiento de un código o del año. El lector admite campos con/sin dos puntos, encabezados en columnas y etiquetas/valores en líneas separadas; recupera encabezados escaneados mediante OCR incluso si ya reconoció notas. Las calificaciones de Académico son de solo lectura; la recuperación se hace escaneando nuevamente el original. Se conservan las áreas adicionales detectadas sin modificar automáticamente las áreas elegibles de los parámetros. Consulta los ajustes de [concursos y escaneo](docs/AJUSTE_04_CONCURSOS_Y_ESCANEO.md) y de [áreas cursadas y validación mínima](docs/AJUSTE_05_AREAS_Y_VALIDACION.md).

Límites por documento: 20 MB, 20 páginas de texto u 8 páginas para OCR y 3 minutos de reconocimiento. El PDF se procesa en la máquina; no se envía a un proveedor externo. Las evidencias de asistencia, incidencias y compromisos se registran como referencias documentales o enlaces; el respaldo integra los PDF escolares subidos, no los documentos alojados en esos enlaces externos.

## Verificación

```bash
npm test
npm run build
```

Las pruebas incluyen todos los ejemplos numéricos de la cartilla, incompletos, empates, no aplicabilidad, criterios de cohorte, persistencia tras reinicio, diez PDF simultáneos, duplicados, PDF escaneado con OCR real, exportación Excel y respaldo/restauración con integridad. Las fixtures son ficticias.

También existe una prueba de navegador en `tests/browser-smoke.cjs`, para una instancia de prueba abierta con base vacía. Playwright está fijado como dependencia de desarrollo y el entorno ya proporciona Chromium. Inicia una instancia con `DATA_DIR` temporal y ejecuta `APP_URL=<dirección de la instancia> npm run test:browser`; `CHROMIUM_PATH` permite indicar otra instalación de Chromium. Crea y limpia un estudiante ficticio, comprueba las tres dimensiones, autoguardado, recarga, filtros, descargas y navegación a 390 px. No la ejecutes sobre datos institucionales.

## Organización

- `src/`: panel, listado, fichas, importación, ranking y parámetros.
- `shared/`: tipos, cálculos y datos de demostración.
- `server/`: API, validación, SQLite, PDF/OCR y XLSX.
- `scripts/`: instalación repetible y modelo OCR verificado.
- `tests/`: aceptación matemática, integración API y navegador.

La publicación de la fuente y la distribución en GitHub no equivale por sí sola a habilitar un sitio web. El estado de acceso debe comprobarse después de activar el alojamiento. La edición de servidor y sus herramientas locales se conservan como alternativa para una base central compartida.
