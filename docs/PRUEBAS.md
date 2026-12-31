# Validación

```powershell
npm run build
npm test
npm run test:ui
npm audit
```

Las pruebas SQL ejecutan las funciones de la migración en PostgreSQL mediante PGlite. El motor local serializa consultas; la carrera real de red se comprueba también contra el servidor y Neon. Las pruebas de navegador interceptan la API y no cobran ni envían correo real. Capturas en `artifacts/`. La instalación en dos celulares físicos queda para la prueba del usuario; no hay dispositivos conectados a esta computadora.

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

## Fecha, correo y actualización

- Crear una rifa a más de 72 horas y otra a menos, cerrando la anterior: reserva común frente a venta con pago.
- Llegar al sorteo: cerrar ventas, conservar historia y conciliar cobros ya iniciados.
- Omitir correo: comprobante solo dentro de la app.
- Agregar correo: llega después de procesar la cola; fallo SMTP mantiene el pago y reintenta el envío.
- Actualizar APK con la misma firma y `versionCode` superior: conservar perfiles. No desinstalar para actualizar.
