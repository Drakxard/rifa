# Validación

```powershell
npm run build
npm test
npm run test:ui
npm audit
```

Las pruebas SQL ejecutan las funciones de la migración en PostgreSQL mediante PGlite. El motor local serializa consultas; la carrera real de red se comprueba también contra el servidor y Neon. Las pruebas de navegador interceptan la API y no cobran dinero real. Capturas en `artifacts/`. La instalación en dos celulares físicos queda para la prueba del usuario; no hay dispositivos conectados a esta computadora.

## Dos celulares

1. Registrar nombres distintos; reiniciar ambas apps y verificar perfiles persistentes.
2. Entrar como admin en uno y habilitar el perfil del segundo como vendedor; comprobar el cambio de vista.
3. Crear una rifa. Reservar el mismo número simultáneamente: una operación completa debe rechazarse, sin reservar los otros números de su grupo.
4. Revisar de 1 a 5 esferas. Cancelar vuelve conservando la selección; cancelar en la grilla la limpia.
5. Reservar como vendedor para otra persona. Cobrar en efectivo, atribuyendo a un vendedor encontrado con el buscador. Verificar vendedor y actor del cobro por separado.
6. Vendedor no cancela reservas ajenas, pero sí las cobra. Comprador solo modifica sus reservas.
7. Vendidos desaparecen en ambos celulares y siguen verdes en el historial.
8. Cambiar precio y WhatsApp; comprobar propagación y que reservas anteriores conservan su precio.
9. Desactivar internet: se bloquea toda operación. Reconectar actualiza antes de habilitar.

## Pagos

Usar cuentas de prueba oficiales antes de dinero real.

- Aprobado: un comprobante, números pagados y ocultos de la grilla.
- Rechazado/pendiente: no acredita; protege el checkout hasta conciliar.
- Cerrar app antes de pagar: el webhook actualiza igual.
- Reenviar webhook: no duplica venta ni comprobante.
- Agregar `status=approved` al retorno: no acredita.
- Fallo del proveedor: no libera números.
- Vencimiento: concilia y deshabilita el checkout antes de liberar.
- Pago tardío tras reasignación: crea incidencia sin quitar números al nuevo titular.

## Fecha, administración y actualización

- Crear rifas con 0, 1, 3 y 365 días de anticipación; comprobar la fecha calculada y el paso a venta con pago.
- Editar fecha y plazo: recalcula reservas comunes; no cambia precios acordados ni libera pagos en curso.
- Nuevo límite pasado: pide confirmación y libera solamente impagos sin checkout.
- Llegar al sorteo: cerrar ventas, conservar historia y conciliar cobros ya iniciados.
- Pagar sin preguntas de correo: comprobante dentro de la app, sin tareas de envío.
- BORRAR revoca sesiones y oculta el perfil; conserva sus ventas y no permite nuevas atribuciones.
- WhatsApp abre el teléfono y el texto del admin sin sustituirlos por un mensaje genérico.
- Revisar grilla, selección, nombre completo, esferas y reserva en 393×852 y 320×480; modales también en 1280×900.
- Actualizar APK con la misma firma y `versionCode` superior: conservar perfiles. No desinstalar para actualizar.

## Actualizador Android

- APK instalada con la versión más reciente: no aparece un modal de actualización.
- Versión superior publicada: descarga automática, barra, porcentaje y MB; Actualizar no aparece antes de validar el archivo.
- Descargar y cerrar la app: una descarga completa válida vuelve a ofrecer Actualizar al abrirla.
- Cortar internet durante la descarga: muestra error y Reintentar; no instala archivos incompletos.
- Permiso de instalaciones desconocidas denegado: permite volver a intentar desde Actualizar. Concederlo y volver abre el instalador.
- Cancelar en el instalador conserva la descarga; instalar conserva perfil y sesiones.
- Archivo con tamaño/hash incorrecto, paquete diferente, firma diferente o versión no superior: no se instala.
- La APK compilada no contiene carpetas `assets/public/descargas/` ni `assets/public/updates/`.
- El modal de actualización es obligatorio: sin X, Escape y Atrás no lo cierran; la app queda bloqueada y solo ofrece Reintentar o Actualizar según el estado.

Las pruebas de interfaz simulan el puente nativo para comprobar el modal. El permiso del sistema y la instalación efectiva requieren un teléfono o emulador Android.

Ejecutar las pruebas y la compilación en GitHub Actions, no en la PC. El workflow corre TypeScript/Vite, Vitest, Playwright y la compilación Android con la firma original. Consultar su resultado y descargar `rifa-android-release` para publicar la APK y su manifiesto juntos. La firma se restaura exclusivamente desde los secretos `ANDROID_KEYSTORE_BASE64` y `ANDROID_SIGNING_PROPERTIES_BASE64`, sin incluirla en repositorio, capturas o artefactos.
