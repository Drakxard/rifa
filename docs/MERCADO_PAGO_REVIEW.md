# Revisión de integración Mercado Pago

Fecha: 31/12/2026, Argentina. Scope: checkout/webhooks/security. API: Checkout Pro Preferences y consulta de Payments. Aplicación: Rifa Celulares, MLA. Fuente: quality_checklist invocado mediante el plugin oficial y conexión OAuth del usuario. No se ejecutaron transferencias, retiros, devoluciones ni cobros reales.

## Campos requeridos de la lista oficial

| # | Campo oficial | Estado | Evidencia |
|---|---|---|---|
| 1 | item_quantity | Implementado | Cantidad exacta de números; server/payments.ts, items.quantity. |
| 2 | item_unit_price | Implementado | Precio fijado en servidor; server/payments.ts, items.unit_price. |
| 3 | statement_descriptor_/_soft_descriptor | Faltante | No se envía statement_descriptor. |
| 4 | back_urls | Implementado | Retornos HTTPS; server/payments.ts, back_urls. |
| 5 | webhooks_ipn | Parcial | URL registrada por save_webhook; falta ingresar firma completa para validar eventos. |
| 6 | external_reference | Implementado | UUID del intento; server/payments.ts. |
| 7 | email | Faltante | El correo es opcional para comprobantes por decisión del usuario; no se envía payer.email. |
| 8 | payer_first_name | Faltante | El nombre se guarda en la reserva, pero no se envía en payer. |
| 9 | payer_last_name | Faltante | El apellido se guarda en la reserva, pero no se envía en payer. |
| 10 | item_category_id | Faltante | No se asignó una categoría del catálogo. |
| 11 | item_description | Faltante | El título identifica rifa y números; falta items.description. |
| 12 | item_id | Implementado | UUID único; server/payments.ts. |
| 13 | item_title | Implementado | Título de rifa y números; server/payments.ts. |
| 14 | back_end_sdk | Faltante | Se usa la API oficial por fetch, sin SDK de backend. |

## Buenas prácticas de la lista oficial

| # | Campo oficial | Estado | Evidencia |
|---|---|---|---|
| 1 | binary_mode | Implementado | Fijado en true conforme al flujo de venta; server/payments.ts. |
| 2 | date_of_expiration | Parcial | No aplica a medios offline: se excluyen ticket y ATM. |
| 3 | marketing_information | Faltante | No se agregan anuncios ni seguimiento publicitario. |
| 4 | expiration | Implementado | Vigencia de 15 minutos y conciliación antes de liberar; server/payments.ts. |
| 5 | max_installments | Implementado | Una cuota; server/payments.ts. |
| 6 | modal | Parcial | APK abre Custom Tabs seguro conforme al plan; no se usa modal web. |
| 7 | logos | Faltante | Se identifica Mercado Pago con texto e icono genérico. |
| 8 | response_messages | Parcial | Errores y estados mostrados; pendiente prueba real del flujo completo. |
| 9 | excluded_payment_methods | Parcial | Se excluyen tipos, no métodos individuales. |
| 10 | excluded_payment_types | Implementado | Se excluyen ticket y ATM; server/payments.ts. |
| 11 | shipment_amount | Parcial | No hay envío físico en esta rifa. |
| 12 | payment_get_or_search_api | Implementado | Consulta autoritativa de pagos y conciliación; server/payments.ts. |
| 13 | chargebacks_api | Parcial | Se registran incidencias de contracargos; la disputa se resuelve fuera de la app. |
| 14 | cancellation_api | Parcial | Se vencen preferencias conciliadas; no se cancelan pagos por API. |
| 15 | refunds_api | Faltante | No hay devolución automática: resolución del admin en Mercado Pago. |
| 16 | settlement | Faltante | Hay resumen de cobros propio; no informe de liquidación del proveedor. |
| 17 | release | Faltante | No se implementa reporte contable de balance del proveedor. |
| 18 | address | Faltante | No se solicita dirección al comprador. |
| 19 | payer_identification | Faltante | No se solicita documento al comprador. |
| 20 | payer_phone | Faltante | No se solicita teléfono al comprador. |
| 21 | payer_identification_mlm | Parcial | No aplica la variante de México: integración Argentina (MLA). |
| 22 | front_end_sdk_pro | Parcial | Se abre init_point en navegador seguro; no se incrusta MercadoPago.js. |

## Seguridad

| # | Comprobación | Estado | Evidencia |
|---|---|---|---|
| 1 | Tokens privados fuera del código | Implementado | server/configuration.ts: cifrado AES-GCM y entorno privado. |
| 2 | Archivos privados ignorados; ejemplo público | Implementado | .gitignore. |
| 3 | Firma HMAC y comparación constante | Implementado | server/payments.ts: verifyWebhook; falta firma de proveedor completa. |
| 4 | URLs HTTPS | Implementado | server/core.ts y server/payments.ts. |
| 5 | Estado de pago verificado en servidor | Implementado | processPayment y reconcileAttempt; retorno nunca acredita. |
| 6 | Idempotencia en creación | Implementado | X-Idempotency-Key y UUID en la base. |
| 7 | Referencia externa única | Implementado | external_reference vinculado al intento. |
| 8 | Credenciales de prueba no incluidas en APK ni Git | Implementado | Configuración privada; archivos .tools ignorados. |
| 9 | URL init_point, sin sandbox_init_point | Implementado | server/payments.ts. |

## Implementation Report

### Verified
- [x] Aplicación de Checkout Pro creada y receptor de pruebas identificable.
- [x] URL de webhook de pruebas registrada para payment.
- [x] Datos de cuenta y claves quedan del lado del servidor.
- [x] Flujos de reservas, idempotencia, permisos y validación de pagos cubiertos por pruebas locales.
- [x] La actualización permite completar únicamente la firma, conservando las credenciales ya importadas.

### Needs attention
- [ ] Completar la firma desde el panel de Mercado Pago: el plugin la devuelve enmascarada.
- [ ] Ejecutar compra de prueba en Checkout Pro y verificar webhook, comprobante y sincronización.
- [ ] Evaluar los campos faltantes del checklist sin hacer obligatorios datos que el usuario decidió omitir.

### Blockers (must fix before production)
- [ ] Firma real del webhook no ingresada: los pagos online siguen deshabilitados.
- [ ] Pago de punta a punta y quality_evaluation aún no realizados; no se afirma aprobación oficial.

### Next steps
1. Instalar APK 1.0.1 sobre la existente y completar la firma desde la tuerca.
2. Completar un pago de prueba; verificar su ID, receptor, importe y comprobante.
3. Reejecutar mp-review y evaluar homologación antes de activar cobros reales.

### Resources used
- Local: server/payments.ts, server/configuration.ts, api/index.ts, db/migrations y pruebas.
- MCP: application_list, create_application, get_credentials, create_test_user, save_webhook, quality_checklist.
- Skills: mp-test-setup, mp-webhooks y mp-review.

**Verdict**: Parcial; configuración y prueba de pago pendientes de la firma completa. El checklist es evidencia de recomendaciones; no equivale a una certificación.
