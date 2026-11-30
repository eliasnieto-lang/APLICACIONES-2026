# Compartir Círculos de Estudios desde tu computadora

La aplicación y la base de datos funcionan en tu computadora con Windows. Tú y tu colaborador usan el mismo enlace privado mientras tu equipo esté encendido, conectado y con Docker Desktop en ejecución. Las cuentas son `administrador` y `colaborador`.

## Antes de empezar

1. En la computadora y el navegador donde llenaste los registros, abre la página de GitHub Pages. Verifica que estás en **Datos reales** y pulsa **Descargar copia de seguridad** en la barra superior. Guarda el archivo JSON.
2. Instala y abre [Docker Desktop para Windows](https://docs.docker.com/desktop/setup/install/windows-install/) en la computadora que guardará la base.
3. Instala [Tailscale](https://tailscale.com/download) en tu equipo y en el dispositivo de tu colaborador. Cada uno inicia sesión con su propia cuenta. En la [configuración DNS de tu red privada](https://login.tailscale.com/admin/dns), activa **MagicDNS** y **HTTPS Certificates**.

## Crear el enlace privado

1. Descomprime el ZIP en una carpeta permanente. Haz doble clic en `ABRIR_APP_COMPARTIDA_WINDOWS.bat`.
2. Si aparece un enlace de registro de Tailscale, ábrelo con tu cuenta para agregar el dispositivo **circulos-2027**. Vuelve a la ventana de instalación y espera a que se abra la aplicación.
3. En la ventana de instalación aparecen el enlace privado y las dos contraseñas. Guárdalas en un lugar privado. Para volver a verlas, ejecuta `.\ABRIR_APP_COMPARTIDA_WINDOWS.bat -MostrarCredenciales` desde la consola, en la carpeta de la aplicación.
4. En [Machines de Tailscale](https://login.tailscale.com/admin/machines), busca **circulos-2027** y usa **Share** para invitar por correo únicamente a tu colaborador. Si ya existe un dispositivo con ese nombre, identifica el que coincide con el enlace impreso. Comparte con tu colaborador el nuevo enlace, el usuario `colaborador` y su contraseña. [Compartir un dispositivo en Tailscale](https://tailscale.com/docs/features/sharing).

## Recuperar tus registros y trabajar juntos

1. Entra por el enlace nuevo con `administrador`. Pulsa **Restaurar copia de seguridad**, elige el JSON del navegador original y confirma **Restaurar datos**. Verifica que aparezcan los estudiantes y las libretas.
2. Confirma en **Importar libretas** las libretas que sigan pendientes. Esto habilita el registro de conducta de esos estudiantes.
3. El colaborador elige un estudiante en **Registro de conducta**, llena las incidencias y pulsa **Guardar conducta**. La ficha confirma el guardado.
4. Para continuar, pulsa **Actualizar datos** en tu panel principal y abre la ficha en **Desempeño → Disciplina**. El historial identifica los cambios del colaborador. La validación final de Desempeño queda pendiente de revisión tras un cambio.

El archivo `DETENER_APP_COMPARTIDA_WINDOWS.bat` detiene la aplicación conservando la base y las libretas. Para volver a habilitar el acceso, abre Docker Desktop y ejecuta de nuevo `ABRIR_APP_COMPARTIDA_WINDOWS.bat`. Guarda respaldos periódicos desde la cuenta de administración.
