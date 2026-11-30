# Edición web para navegador

Esta edición ejecuta la aplicación en el navegador, sin Docker, Node.js ni un servidor de base de datos. Reutiliza la interfaz y las fórmulas de la aplicación original. El almacenamiento persistente utiliza IndexedDB del navegador. Los PDF originales, los expedientes, la configuración y el historial permanecen en el dispositivo donde se abren.

## Construcción

Desde el repositorio, ejecuta:

```sh
npm ci
npm run build:web
```

El resultado es `web/index.html`, con JavaScript, estilos y los recursos importados incorporados en el propio documento. No depende del servidor Express ni envía solicitudes a sus rutas `/api/`. La construcción ejecuta `scripts/fetch-ocr-model.sh`, que descarga el modelo español desde una revisión oficial inmutable y comprueba su SHA-256 antes de incluirlo. La construcción no requiere Poppler ni el ejecutable nativo de Tesseract. El operador de la web no necesita instalar programas.

## Persistencia y copias de seguridad

Los datos pertenecen al navegador y al origen del sitio. Abrir la web en otro equipo, otro navegador o una dirección distinta no comparte automáticamente la misma base de estudiantes. El modo privado y borrar los datos de navegación pueden eliminar los registros locales.

Usa **Descargar copia de seguridad** para conservar el estado y los originales PDF en JSON. **Restaurar copia de seguridad** permite trasladarlos a otro navegador o recuperar un respaldo. Los datos ficticios de demostración permanecen separados de los registros reales.

## Publicación

La fuente de la aplicación está en `main`. El HTML compilado y verificado se publica en una rama independiente llamada **gh-pages**, con `index.html` y `.nojekyll` en su raíz. No requiere instalar programas en el equipo del operador ni contratar un servidor de base de datos.

El propietario debe habilitar GitHub Pages desde **Settings → Pages → Build and deployment**: elegir **Deploy from a branch**, seleccionar **gh-pages**, carpeta **/(root)** y pulsar **Save**. Esta activación pertenece a la cuenta de GitHub y no se obtiene únicamente subiendo los archivos. El repositorio debe seguir siendo público para usar esta opción gratuita.

La existencia del HTML o de la rama no demuestra que haya una dirección pública activa. Solo debe darse un enlace de acceso después de que la publicación finalice y se compruebe esa dirección.

El alojamiento estático publica la aplicación. Los registros introducidos permanecen en el navegador del operador.

## Edición compartida

Si quieres guardar la base en tu computadora, sigue la [instalación compartida en Windows](COMPARTIR_WINDOWS.md).

Publica el `Dockerfile` en un servicio con HTTPS y un disco persistente montado en `/app/data`. Usa una sola instancia para mantener una base SQLite y las sesiones de acceso en común. El servicio puede comprobar el estado de la instancia mediante `/api/health`.

La imagen de alojamiento usa la etapa `shared` y requiere estas variables antes de iniciar:

| Variable | Valor |
| --- | --- |
| `CIRCULOS_SHARED_ORIGIN` | Origen HTTPS del nuevo enlace, como `https://circulos.example.org`. |
| `CIRCULOS_ADMIN_PASSWORD` | Contraseña de `administrador`, guardada como secreto. |
| `CIRCULOS_COLLABORATOR_PASSWORD` | Contraseña de `colaborador`, guardada como secreto. |

Genera una contraseña aleatoria distinta para cada cuenta, de 24 a 256 caracteres. Entrega al colaborador únicamente sus credenciales. Cambiar un secreto y reiniciar el servicio cierra las sesiones abiertas.

1. En el navegador original y en **Datos reales**, descarga la copia desde el icono **Descargar copia de seguridad** de la barra superior. El JSON contiene los expedientes y las libretas originales.
2. Abre el nuevo enlace como `administrador`. En la base compartida recién creada, pulsa **Restaurar copia de seguridad**, selecciona el JSON y confirma **Restaurar datos**. Comprueba que figuren tus estudiantes y sus libretas.
3. El `colaborador` usa el mismo enlace con su propia contraseña. Puede consultar el nombre y aula de los estudiantes y registrar la disciplina de aquellos con libreta confirmada. Pulsa **Guardar conducta** al terminar cada ficha.
4. Abre el panel principal como `administrador` y pulsa **Actualizar datos** para ver los cambios guardados. El historial de la ficha identifica los cambios de disciplina del colaborador. La validación final de Desempeño pasa a pendiente para que la administración revise el cambio.

Si dos sesiones intentan guardar la misma ficha, la edición que parta de una revisión anterior pide volver a abrirla y revisar los cambios. La evaluación cerrada bloquea nuevas ediciones de disciplina.
