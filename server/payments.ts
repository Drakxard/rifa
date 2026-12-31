import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from './database.js';
import { AppError, applicationUrl, check, command, env, mpConfigured, optional, write } from './core.js';
import { setting } from './configuration.js';

export interface Attempt {
  id: string; reservation_id: string; actor_id: string; numbers: number[]; amount_cents: number;
  collector_id: string; live_mode: boolean; status: string; preference_id: string | null;
  checkout_url: string | null; expires_at: string; creation_claimed_at: string | null;
}
export interface ProviderPayment { id: number | string; external_reference: string; status: string; transaction_amount: number; currency_id: string; collector_id: number | string; live_mode: boolean }
export function verifyWebhook(signature: string, requestId: string, dataId: string, secret: string): boolean {
  const fields = Object.fromEntries(signature.split(',').map(part=>part.trim().split('=')));
  if (!/^[a-f\d]{64}$/i.test(fields.v1 ?? '') || !/^\d+$/.test(fields.ts ?? '') || !requestId || !dataId) return false;
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${fields.ts};`;
  const expected = createHmac('sha256',secret).update(manifest).digest();
  const received = Buffer.from(fields.v1,'hex');
  return received.length===expected.length && timingSafeEqual(expected,received);
}
export async function mpFetch(path: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(`https://api.mercadopago.com${path}`, {
      ...options, headers:{ Authorization:`Bearer ${env('MP_ACCESS_TOKEN')}`, 'Content-Type':'application/json', ...options.headers },
      signal:AbortSignal.timeout(12000),
    });
  } catch { throw new AppError(503,'No pudimos consultar Mercado Pago. Tus números siguen protegidos; reintentá.'); }
  if (!response.ok) {
    console.error('mercadopago_error',{ status:response.status, operation:path.split('?')[0] });
    throw new AppError(503,'Mercado Pago no pudo completar la consulta. Reintentá en un momento.');
  }
  return response.json();
}
export async function createCheckout(client: Database, actor: string, data: Record<string, unknown>) {
  if (!mpConfigured()) throw new AppError(503,'El organizador todavía no conectó Mercado Pago.');
  const attempt = await command(client,actor,'start_checkout',{...data,collector_id:env('MP_COLLECTOR_ID'),live_mode:setting('MP_LIVE_MODE')==='true'}) as Attempt;
  if (attempt.checkout_url && new Date(attempt.expires_at).getTime()>Date.now() && ['creating','pending'].includes(attempt.status)) return attempt;
  if (!['creating','pending'].includes(attempt.status) || new Date(attempt.expires_at).getTime()<=Date.now()) throw new AppError(409,'Ese intento de pago terminó. Actualizá tus números antes de continuar.');
  // A lease prevents two requests for the same operation creating two checkouts.
  const lease = check(await client.from('payment_attempts').update({creation_claimed_at:new Date().toISOString()}).eq('id',attempt.id)
    .or(`creation_claimed_at.is.null,creation_claimed_at.lt.${new Date(Date.now()-120000).toISOString()}`).select('id'));
  if (!lease.length) throw new AppError(409,'El enlace de pago se está preparando. Reintentá en unos segundos.');
  const reservation = check(await client.from('reservations').select('raffle_id,unit_price_cents').eq('id',attempt.reservation_id).single());
  const raffle = check(await client.from('raffles').select('title').eq('id',reservation.raffle_id).single());
  const base = applicationUrl();
  // If a previous request timed out, recover its preference by our stable UUID.
  const existing = await mpFetch(`/checkout/preferences/search?external_reference=${encodeURIComponent(attempt.id)}`);
  let preference = (existing.elements ?? []).find((p: {external_reference:string})=>p.external_reference===attempt.id);
  if (preference && !preference.init_point) preference = await mpFetch(`/checkout/preferences/${encodeURIComponent(preference.id)}`);
  if (!preference) {
    preference = await mpFetch('/checkout/preferences',{
      method:'POST', headers:{'X-Idempotency-Key':attempt.id}, body:JSON.stringify({
        items:[{id:attempt.id,title:`${raffle.title} · ${attempt.numbers.map(n=>String(n).padStart(2,'0')).join(', ')}`,quantity:attempt.numbers.length,unit_price:reservation.unit_price_cents/100,currency_id:'ARS'}],
        external_reference:attempt.id, notification_url:`${base}/api?action=webhook`,
        back_urls:{success:`${base}/?payment=return`,pending:`${base}/?payment=return`,failure:`${base}/?payment=return`},
        auto_return:'approved', binary_mode:true,
        expires:true,expiration_date_from:new Date().toISOString(),expiration_date_to:attempt.expires_at,
        payment_methods:{excluded_payment_types:[{id:'ticket'},{id:'atm'}],installments:1},
        metadata:{reservation_id:attempt.reservation_id},
      }),
    });
  }
  if (!preference.init_point || !String(preference.init_point).startsWith('https://www.mercadopago.com.ar/')) throw new AppError(503,'Mercado Pago devolvió un enlace no válido.');
  write(await client.from('payment_attempts').update({preference_id:String(preference.id),checkout_url:preference.init_point,status:'pending',updated_at:new Date().toISOString()}).eq('id',attempt.id).eq('status','creating'));
  check(await client.rpc('rifa_signal'));
  return {...attempt,preference_id:String(preference.id),checkout_url:preference.init_point};
}
export async function processPayment(client: Database, payment: ProviderPayment) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payment.external_reference ?? '')) return { ignored:true };
  const attempt: Attempt | null = optional(await client.from('payment_attempts').select('*').eq('id',payment.external_reference).maybeSingle());
  if (!attempt) return { ignored:true };
  const amount = Math.round(Number(payment.transaction_amount)*100);
  if (!Number.isSafeInteger(amount) || amount<0) throw new AppError(502,'El proveedor devolvió un importe no válido.');
  return check(await client.rpc('rifa_apply_payment',{
    p_attempt:attempt.id,p_payment_id:String(payment.id),p_status:payment.status,p_amount_cents:amount,
    p_currency:payment.currency_id,p_collector_id:String(payment.collector_id),p_live_mode:payment.live_mode,
  }));
}
export async function webhookPayment(client: Database, id: string) {
  if (!/^\d+$/.test(id)) throw new AppError(400,'Identificador de pago inválido.');
  return processPayment(client,await mpFetch(`/v1/payments/${id}`));
}
export const unresolvedPayment=(status:string)=>!['approved','rejected','cancelled','refunded','charged_back'].includes(status);
async function searchPayments(reference:string):Promise<ProviderPayment[]> {
  const result=await mpFetch(`/v1/payments/search?external_reference=${encodeURIComponent(reference)}&sort=date_created&criteria=desc&limit=100`);
  if(!Array.isArray(result.results)||!Number.isInteger(result.paging?.total)||result.paging.total>100)throw new AppError(503,'El cobro requiere revisión del organizador.');
  const authoritative=await Promise.all(result.results.map(async(p:{id:unknown})=>{
    if(!/^\d+$/.test(String(p.id)))throw new AppError(503,'No pudimos verificar el cobro.');
    const payment:ProviderPayment=await mpFetch(`/v1/payments/${p.id}`);
    if(payment.external_reference!==reference||typeof payment.status!=='string')throw new AppError(503,'No pudimos verificar el cobro.');
    return payment;
  }));
  return authoritative;
}
export async function reconcileAttempt(client: Database, attempt: Attempt) {
  const payments=await searchPayments(attempt.id);
  for(const payment of payments)await processPayment(client,payment);
  const current: Attempt = check(await client.from('payment_attempts').select('*').eq('id',attempt.id).single());
  if (current.status==='approved' || current.status==='incident') return current;
  const pending = payments.some(p=>unresolvedPayment(p.status));
  if (pending || Date.now()<new Date(current.expires_at).getTime()+30000) return current;
  // Disable the checkout before releasing a single number. Failed network/API
  // requests leave its reservation protected for a later maintenance run.
  const recovered=current.preference_id?null:await mpFetch(`/checkout/preferences/search?external_reference=${encodeURIComponent(current.id)}`);
  if(recovered&&!Array.isArray(recovered.elements))throw new AppError(503,'No pudimos verificar el vencimiento del enlace.');
  const preferences: {id:string}[] = current.preference_id ? [{id:current.preference_id}] : recovered.elements;
  for (const preference of preferences) {
    let resource=await mpFetch(`/checkout/preferences/${encodeURIComponent(preference.id)}`);
    if(resource.external_reference!==current.id)throw new AppError(503,'El enlace requiere revisión.');
    const expired=()=>resource.expires===true&&Number.isFinite(Date.parse(resource.expiration_date_to))&&Date.parse(resource.expiration_date_to)<=Date.now();
    if(!expired()){
      await mpFetch(`/checkout/preferences/${encodeURIComponent(preference.id)}`,{method:'PUT',body:JSON.stringify({expires:true,expiration_date_to:current.expires_at})});
      resource=await mpFetch(`/checkout/preferences/${encodeURIComponent(preference.id)}`);
      if(!expired())throw new AppError(503,'El enlace todavía no pudo cerrarse.');
    }
  }
  // Re-query after closing, so a payment started during reconciliation is kept.
  const finalPayments=await searchPayments(current.id);
  for(const p of finalPayments)await processPayment(client,p);
  if(finalPayments.some(p=>p.status==='approved'||unresolvedPayment(p.status)))return current;
  write(await client.from('payment_attempts').update({status:'expired',updated_at:new Date().toISOString()}).eq('id',current.id).in('status',['creating','pending','failed']));
  check(await client.rpc('rifa_expire'));
  check(await client.rpc('rifa_signal'));
  return {...current,status:'expired'};
}
