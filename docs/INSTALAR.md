# Instalar y probar en dos celulares

1. Abrir el enlace de descarga de la APK desde cada celular Android 8 o superior.
2. Tocar el archivo descargado y permitir «Instalar aplicaciones de esta fuente» cuando Android lo solicite. Instalar **Rifa**.
3. Abrir la app con internet. La conexión a Vercel y Neon ya está incluida; no hay que escribir una URL ni usar la web.
4. En la esquina superior derecha, tocar el icono de acceso y **Registrarme**. Completar Nombre y Apellido. Cada celular conserva su propia identidad.
5. En un celular, entrar como **admin / admin**. Abrir la tuerca → **Nueva rifa**, ingresar título, precio, fecha de sorteo y días de anticipación para liberar impagos, y tocar **Iniciar rifa**.
6. Desde la tuerca → **Vendedores**, buscar el perfil del otro celular y habilitarlo si se quiere probar ese rol.
7. Seleccionar hasta cinco números → **Listo** → revisar las esferas → **Confirmar**. Las reservas aparecerán en ambos celulares en unos segundos.
8. Probar un cobro en efectivo desde admin o vendedor. Los pagados desaparecen de la grilla y se conservan en el historial.

El admin puede cargar el teléfono internacional y el mensaje de WhatsApp, además de configurar Mercado Pago desde la tuerca. Los comprobantes quedan dentro de la app. Los pagos reales requieren las credenciales del organizador y una prueba previa.

Actualización 1.0.1: cuando se importan credenciales desde el plugin oficial, Mercado Pago puede devolver oculta la firma del webhook. En ese caso, la tuerca permite completar solo esa firma sin volver a escribir las claves importadas. La firma completa se revela en el panel de Mercado Pago, aplicación **Rifa Celulares** → **Webhooks**. Hasta guardarla, los pagos online siguen deshabilitados.

La base contiene rifas técnicas cerradas de la verificación. La rifa que se usará se inicia manualmente desde admin. Para actualizar, instalar la nueva APK sobre la existente, sin desinstalar: así se conserva el perfil. La firma original está guardada privadamente en `signing/` en esta computadora.

Actualización 1.0.2: instalar `rifa-1.0.2.apk` sobre la anterior sin desinstalar. La grilla y los modales siguen el nuevo flujo; el acceso al perfil está arriba. General permite editar la rifa actual. Nueva rifa permite cerrar la actual antes de crear otra. En Vendedores, BORRAR desactiva el perfil sin borrar ventas. Se retiró el correo y ya no se solicita antes de pagar.

Actualización 1.0.3: instalar esta APK manualmente una vez, sobre la anterior. Después, las nuevas versiones se detectan y descargan automáticamente con la app abierta. El modal muestra **Existe nueva versión**, **Descargando**, la barra y los MB. Cuando termina aparece **Actualizar**. Android puede pedir permitir instalaciones desde Rifa; habilitarlo y volver para continuar al instalador. Confirmar la instalación del sistema. No desinstalar Rifa ni borrar sus datos.

La actualización es obligatoria: no hay X ni opción para salir del modal. Atrás y Escape no lo cierran. Si se interrumpe la descarga o se reinicia la app, conserva el aviso y ofrece Reintentar hasta poder actualizar.
