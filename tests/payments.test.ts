import { createHmac } from 'node:crypto';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { verifyWebhook, mpFetch, unresolvedPayment } from '../server/payments';
import { schemas } from '../server/core';
import { escapeHtml } from '../server/mail';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('Notificaciones y validación de API',()=>{
  it('valida la firma oficial, rechaza datos alterados y firmas mal formadas',()=>{
    const secret='test-secret',id='123456',request='request-1',ts=String(Date.now());
    const signature=createHmac('sha256',secret).update(`id:${id};request-id:${request};ts:${ts};`).digest('hex');
    expect(verifyWebhook(`ts=${ts},v1=${signature}`,request,id,secret)).toBe(true);
    expect(verifyWebhook(`ts=${ts},v1=${signature}`,request,'999',secret)).toBe(false);
    expect(verifyWebhook('v1=bad,ts=1',request,id,secret)).toBe(false);
    expect(verifyWebhook(`ts=${ts},v1=${signature}`,'',id,secret)).toBe(false);
  });
  it('no permite que el cliente inyecte receptor, entorno o rol',()=>{
    expect(schemas.checkout.safeParse({reservation_id:crypto.randomUUID(),numbers:[1],request_id:crypto.randomUUID(),collector_id:'hijacked'}).success).toBe(false);
    expect(schemas.register.safeParse({first_name:'Ana',last_name:'Pérez',role:'admin'}).success).toBe(false);
  });
  it('una consulta fallida del proveedor no se interpreta como pago rechazado',async()=>{
    vi.stubEnv('MP_ACCESS_TOKEN','private-token');vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('network')));
    await expect(mpFetch('/v1/payments/1')).rejects.toMatchObject({status:503});
  });
  it('escapa datos personales en el comprobante HTML',()=>{expect(escapeHtml('<script>"Juan" & Ana</script>')).toBe('&lt;script&gt;&quot;Juan&quot; &amp; Ana&lt;/script&gt;');});
  it('un estado nuevo o desconocido del proveedor mantiene el bloqueo',()=>{
    expect(unresolvedPayment('pending')).toBe(true);expect(unresolvedPayment('future_unknown_status')).toBe(true);
    expect(unresolvedPayment('rejected')).toBe(false);expect(unresolvedPayment('cancelled')).toBe(false);
  });
});
