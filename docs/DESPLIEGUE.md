# Servidor y APK con Neon

La APK de prueba se conecta directamente a https://rifa-celulares-theta.vercel.app. Los usuarios operan desde Android; Vercel y Neon son la infraestructura compartida.

## Crear otro entorno

1. Crear un proyecto Vercel y una base Neon Free en São Paulo (gru1), con autenticación administrada desactivada. La app implementa las identidades de instalación y el admin en su API.
2. Conectar la base al proyecto desde Storage o con la CLI autorizada:

```powershell
npx vercel login
npx vercel link
npx vercel install neon --name rifa-neon --billing-plan free_v3 --meta region=gru1 --meta auth=false --meta realtime=false
```

3. La integración aporta DATABASE_URL privada y DATABASE_URL_UNPOOLED para migraciones. Preparar .env.local a partir del ejemplo sin sobrescribir las variables descargadas. Usar Node 24.

```powershell
npm ci
npm run db:migrate
npm run admin:seed
node --import tsx scripts/prepare-env.ts https://TU-PROYECTO.vercel.app
```

Las migraciones incrementales están en db/migrations/ y se aplican en orden, registrando cada versión. El admin se crea una vez; repetir el script conserva su contraseña. ADMIN_PASSWORD solo se utiliza al sembrar. Los dispositivos nunca reciben la conexión de Neon. Tablas privadas sin permisos públicos; todas las consultas pasan por la API autenticada. Las funciones mutadoras validan roles y serializan sus transacciones mediante un bloqueo de PostgreSQL.

## Variables en Vercel

La integración aporta DATABASE_URL. Añadir APP_URL con la URL estable HTTPS, CRON_SECRET aleatorio, CONFIG_ENCRYPTION_KEY (32 bytes en hexadecimal) y MP_LIVE_MODE=false. `prepare-env.ts` genera y conserva esas claves en .env.local. No usar el prefijo VITE_ para claves privadas. No subir ADMIN_PASSWORD ni la conexión sin pool a la APK.

El admin configura Mercado Pago desde la tuerca de la app. La API cifra las credenciales con AES-256-GCM antes de guardarlas en Neon; CONFIG_ENCRYPTION_KEY permanece en Vercel y debe conservarse para poder leerlas. Las claves guardadas no se devuelven a los celulares. Las variables de entorno MP_* siguen funcionando como alternativa. No se cambia la cuenta de Mercado Pago mientras existan cobros pendientes o incidencias sin resolver.

La configuración de Mercado Pago admite importación de token/receptor en modo de prueba y completar la firma después. Sin la firma no habilita checkout. Las actualizaciones parciales conservan las claves existentes y usan comparación del valor anterior para rechazar cambios concurrentes. Se rechazan claves enmascaradas. El plugin oficial puede registrar el webhook pero devuelve su firma oculta: revelarla en el panel y cargarla desde la APK.

```powershell
npx vercel --prod
```

GET /api?action=health debe devolver configured: true y database: neon. La API debe ser pública sin la pantalla de login de Vercel, pues usa sus propias sesiones. No entrega claves de la base.

La sincronización consulta /api?action=signal cada 2,5 segundos con la app visible; la respuesta solo incluye una revisión. Ante cambios se consulta el estado filtrado por rol. La app actualiza antes de permitir operar tras recuperar conexión. Los tokens se guardan cifrados en Android Keystore; entrar/salir de admin conserva la identidad del celular.

## Mercado Pago

Crear una aplicación Checkout Pro en la cuenta receptora. Configurar su Access Token y el identificador de esa cuenta (`MP_COLLECTOR_ID`) en el servidor.

En Webhooks, seleccionar **Pagos** e ingresar:

```text
https://TU-PROYECTO.vercel.app/api?action=webhook
```

Copiar la firma a `MP_WEBHOOK_SECRET`. Probar primero con las cuentas y procedimiento oficiales del entorno de prueba (`MP_LIVE_MODE=false`). Para cobrar con cuenta y credenciales reales, configurar `MP_LIVE_MODE=true` y verificar el receptor antes de cobrar.

La preferencia usa una referencia UUID interna, precio del servidor y vencimiento de 15 minutos. El comprador paga en navegador seguro; la app no recibe datos de tarjetas.

El webhook verifica su firma, consulta `/v1/payments/{id}` y valida estado, referencia, importe completo, ARS, receptor y entorno. El retorno `?status=approved` no acredita una compra. Un webhook repetido no crea otra venta.

Se excluyen los medios offline de pago diferido y se solicita flujo binario para reducir pagos tardíos. Si el proveedor informa pendiente, se mantiene el bloqueo hasta conciliar. Pagos tardíos, cobros duplicados, reembolsos y contracargos generan incidencias; no se reasignan números ni se reembolsa automáticamente.

## Mantenimiento

Los comprobantes se conservan dentro de la app. No se configuran ni ejecutan envíos de correo. La migración 004 conserva sus datos históricos sin generar o reclamar tareas de envío.

Configurar `CRON_SECRET` aleatorio en Vercel. `vercel.json` contiene un cron diario a las 06:00 UTC, compatible con Hobby. La ruta acepta GET o POST con `Authorization: Bearer CRON_SECRET`.

Cada consulta y operación aplica los vencimientos en PostgreSQL. Con actividad, el servidor obtiene una lease de un minuto y ejecuta conciliaciones mediante `waitUntil`. Los webhooks funcionan con las apps cerradas y disparan ese mantenimiento.

No se promete conciliación cada minuto sin actividad: Vercel Hobby admite cron una vez al día. Los pagos inciertos mantienen bloqueados sus números hasta verificar el proveedor. Para una frecuencia garantizada independiente de actividad, conectar un programador externo autenticado a la misma ruta. Las reservas comunes vencidas se liberan antes de la próxima consulta u operación sin esperar al cron.

## APK conectada

La URL puede ingresarse en el primer inicio. Para incorporarla directamente:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-android.ps1 -ApiUrl https://TU-PROYECTO.vercel.app
```

Compartir solo la APK; guardar privadamente `signing/` y `.env.local`. Los planes gratuitos tienen límites y pueden pausar proyectos inactivos. No se habilitan cargos automáticamente.

## Actualización 1.0.2

Aplicar la migración 004 antes de activar el nuevo despliegue. Preserva los perfiles, reservas y ventas existentes; incorpora desactivación, contacto estructurado y días de liberación. Actualizar la APK sobre la anterior con la misma firma y versionCode 3. Las APK antiguas con pasos de correo deben actualizarse para usar el flujo de pago nuevo.

Después del despliegue, ejecutar `node --env-file=.env.local --import tsx scripts/verify-release.ts`. Verifica API, privacidad del estado público, acceso admin, retirada del correo y coincidencia SHA-256 de la APK publicada. No crea rifas, reservas ni cobros; guarda el resultado en `artifacts/release-verification.json`.

## Publicar actualizaciones Android desde 1.0.3

1. Incrementar `package.json` y `android/app/build.gradle`: mismo nombre de versión y un `versionCode` superior. Conservar la firma original de `signing/`.
2. Ejecutar `scripts/build-android.ps1` con la URL estable. El script excluye APKs anteriores de los archivos internos de Android, compila, copia la APK a `public/descargas/` y genera `public/updates/android.json` con identificador, versión, código, URL, tamaño y SHA-256. No editar el manifiesto a mano.
3. Desplegar APK y manifiesto juntos en Vercel y ejecutar `scripts/verify-release.ts`. El manifiesto se sirve sin caché. Los encabezados de descarga se aplican también a versiones futuras.

El actualizador usa exclusivamente `https://rifa-celulares-theta.vercel.app/updates/android.json`, independientemente del servidor de rifas elegido por el usuario. Comprueba paquete, versión superior, tamaño, hash y firma antes de ofrecer la instalación. Guarda la descarga completa en archivos privados; una interrupción se reintenta desde cero. Al reiniciar recupera una descarga completa válida y elimina la que ya se instaló. El permiso y la confirmación final pertenecen a Android; no se promete instalación silenciosa. No requiere cambios en la base de datos.
