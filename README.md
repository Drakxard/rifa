# Rifa · Android y servidor

Una grilla compartida de 00 a 99, reservas y cobros con comprador, vendedor y admin. React/TypeScript, Capacitor 9, Vercel y Neon PostgreSQL.

## Probar en dos celulares

1. El servidor de prueba ya está conectado a Neon: `https://rifa-celulares-theta.vercel.app`. Para reproducirlo, seguir [la guía de despliegue](docs/DESPLIEGUE.md).
2. Instalar `artifacts/rifa-1.0.3.apk` en ambos Android 8 o superiores. Android pedirá permitir instalaciones de esa fuente.
3. La APK entregada incluye esa dirección y se conecta directamente. No hace falta abrir la web ni escribir configuraciones. Una compilación propia puede apuntar a otro servidor.
4. Registrarse con Nombre y Apellido en cada instalación. Desde el icono superior derecho, entrar como `admin` / `admin` en uno de los celulares y abrir la tuerca para iniciar una rifa y habilitar vendedores.
5. Reservar un número en un celular y comprobar su cambio en el otro. Intentar reservar el mismo número a la vez: una operación debe rechazarse completa.

Sin un servidor configurado, la APK muestra la conexión inicial. **No simula reservas compartidas ni pagos reales.** Sin conexión se bloquean las operaciones.

## Desarrollo

Requiere Node 24, JDK 25 y Android SDK 37. El script admite las herramientas portables de `.tools/` cuando existen, sin cambiar instalaciones globales.

```powershell
npm ci
Copy-Item .env.example .env.local
# Completar .env.local con la configuración del servidor.
npm run dev
npm run build
npm test
npm run test:ui
npm run android:build
```

Las pruebas de interfaz usan Google Chrome y una API interceptada. Las pruebas SQL ejecutan la migración en PostgreSQL mediante PGlite. No sustituyen una prueba real de Mercado Pago ni una instalación física en los celulares.

## Firma y actualizaciones

El primer `android:build` crea una firma persistente en **`signing/`**. Esa carpeta y su contraseña quedan fuera de Git. Conservar una copia privada: las próximas APK deben usar esa firma, el identificador `ar.rifa.pruebas` y un `versionCode` superior para actualizar sin desinstalar.

Los tokens Android se cifran con AES-GCM y una clave no exportable de Android Keystore. El perfil comprador se conserva al entrar y salir de admin. Desinstalar elimina esa identidad; repetir el nombre no recupera la cuenta.

El admin inicial es una **cuenta de prueba**. Su contraseña se define al sembrar con `ADMIN_PASSWORD`, se almacena con scrypt y sal aleatoria en Neon y se verifica en el servidor. Los tokens de sesión son aleatorios y solo sus hashes se guardan en la base. Cambiar la contraseña antes de distribuir fuera del grupo de prueba.

La sincronización usa un contador de cambios sin datos personales, consultado cada 2,5 segundos con la app visible. Un cambio provoca una consulta autenticada de los datos permitidos. No hay credenciales de Neon dentro de la APK. Los vencimientos se evalúan antes de operar; el mantenimiento concilia pagos en segundo plano, con un cron diario de respaldo compatible con Vercel Hobby.

El admin configura Mercado Pago desde la tuerca; sus credenciales se guardan cifradas en el servidor y no vuelven a mostrarse. Para usar pagos automáticos hace falta cargar esas credenciales reales y validar primero un pago de prueba. Las reservas y cobros en efectivo ya se pueden probar sin ellas.

## Comportamiento

- Una rifa activa, iniciada manualmente; 100 números independientes del historial anterior.
- Cinco números por operación. Los vendidos se ocultan de la grilla y siguen verdes en comprobantes e historial.
- Los grupos de cobro corresponden a una misma reserva para no mezclar compradores; se puede cobrar parte de sus números.
- El precio se fija al reservar; sus cambios solo afectan reservas nuevas.
- Reservas comunes hasta el plazo elegido por el admin (de 0 a 365 días antes; inicialmente 3 días). Después, pago directo con bloqueo de 15 minutos.
- Un pago pendiente/desconocido mantiene el bloqueo hasta conciliar; un contador local nunca libera números.
- Los vendedores cobran cualquier reserva y cancelan solo las propias. Se guardan por separado vendedor atribuido y persona que cobró.
- Realtime publica una señal de actualización sin nombres ni importes. La API entrega datos según el rol.
- Comprobantes dentro de la app; sin envío de correo, facturación fiscal ni sorteo automático.
- WhatsApp del organizador configurado con teléfono internacional y mensaje; enlace generado para todos los perfiles.
- Edición de nombre, precio, sorteo y días de liberación desde General. El cambio de plazo recalcula reservas comunes y protege pagos pendientes.
- Una sola rifa activa: Nueva rifa permite cerrar la actual y luego crear la siguiente.
- Borrar un perfil desactiva su acceso y conserva el historial.

Ver [la guía de validación](docs/PRUEBAS.md) para probar los flujos reales.

Desde 1.0.3, Android busca nuevas versiones al abrir o volver a la app y cada cinco minutos mientras está visible. Descarga automáticamente la APK oficial y muestra un modal con barra, porcentaje y MB. Al terminar aparece **Actualizar**, que abre el instalador de Android y solicita el permiso de instalar desde Rifa si hace falta. La primera instalación de 1.0.3 es manual; las versiones anteriores no incluyen este mecanismo. La sesión y el perfil se conservan al actualizar sin desinstalar.

La actualización detectada es obligatoria: el modal no tiene X, no se cierra con Escape o Atrás y bloquea la app hasta actualizar. Si falla la descarga, permite reintentar. Las pruebas y compilaciones se ejecutan en GitHub Actions mediante `.github/workflows/android-release.yml`; la APK firmada y el manifiesto quedan como artefactos de esa ejecución.
