import type { Database } from './database.js';
import type { Profile, State, Reservation, Ticket } from '../src/shared.js';
import { check, optional, mailConfigured, mpConfigured } from './core.js';
import { setting } from './configuration.js';

export async function getState(client: Database, actor?: string): Promise<State> {
  check(await client.rpc('rifa_expire'));
  const profile: Profile | null = actor ? optional(await client.from('profiles').select('id,first_name,last_name,role,code').eq('id', actor).maybeSingle()) : null;
  const staff = profile?.role === 'seller' || profile?.role === 'admin';
  const admin = profile?.role === 'admin';
  const [activeResult, settingsResult] = await Promise.all([
    client.from('raffles').select('*').eq('status', 'active').maybeSingle(),
    client.from('settings').select('whatsapp').eq('id', true).single(),
  ]);
  const raffle = optional(activeResult);
  const tickets: Ticket[] = raffle ? check(await client.from('tickets').select('raffle_id,value,status,reservation_id').eq('raffle_id',raffle.id).order('value')) : [];
  let reservations: Reservation[] = [];
  let receipts: State['receipts'] = [];
  if (profile) {
    let q = client.from('reservations').select('*').eq('status','reserved');
    if (raffle) q = q.eq('raffle_id',raffle.id); else q = q.eq('raffle_id','00000000-0000-0000-0000-000000000000');
    if (!staff) q = q.eq('buyer_id',actor!);
    const list: Reservation[] = check(await q.order('created_at',{ ascending: false }));
    const ids = list.map(x => x.id);
    const attempts: {reservation_id:string;status:string;checkout_url:string|null}[] = ids.length ? check(await client.from('payment_attempts').select('reservation_id,status,checkout_url').in('reservation_id',ids).in('status',['creating','pending','incident'])) : [];
    reservations = list.map(x => ({ ...x, numbers: tickets.filter(t => t.reservation_id === x.id && t.status === 'reserved').map(t=>t.value), payment_in_progress: attempts.some(a=>a.reservation_id===x.id), checkout_url: attempts.find(a=>a.reservation_id===x.id)?.checkout_url ?? undefined }));
    let rq = client.from('receipts').select('id,raffle_id,raffle_title,first_name,last_name,numbers,amount_cents,method,paid_at,seller_id,seller_name,confirmed_by').order('paid_at',{ascending:false}).limit(300);
    if (!staff) rq = rq.eq('buyer_id',actor!);
    receipts = check(await rq);
    const emailRows: {receipt_id:string;status:string}[] = receipts.length ? check(await client.from('receipt_emails').select('receipt_id,status').in('receipt_id',receipts.map(x=>x.id))) : [];
    receipts = receipts.map(r=>({...r,email_status:emailRows.find(e=>e.receipt_id===r.id)?.status}));
  }
  const sellers = staff ? check(await client.from('profiles').select('id,first_name,last_name,role,code').in('role',['seller','admin']).order('first_name')) : [];
  const profiles = admin ? check(await client.from('profiles').select('id,first_name,last_name,role,code').order('created_at',{ascending:false}).limit(500)) : [];
  const raffles = profile ? check(await client.from('raffles').select('*').order('created_at',{ascending:false}).limit(50)) : [];
  const incidents = admin ? check(await client.from('incidents').select('id,kind,created_at,resolved_at').is('resolved_at',null).order('created_at',{ascending:false}).limit(100)) : [];
  // Totals are computed by the database over ALL receipts, never over a paged UI.
  const summary = staff && raffle ? check(await client.rpc('rifa_summary',{ p_raffle: raffle.id })) : { cash_cents:0, mp_cents:0, reserved:0, paid:0 };
  return {
    profile, raffle, tickets, reservations, receipts, sellers, profiles, raffles,
    settings:check(settingsResult), integrations:{ mercadoPago:mpConfigured(), mpNeedsWebhookSecret:Boolean(setting('MP_ACCESS_TOKEN')&&setting('MP_COLLECTOR_ID')&&!setting('MP_WEBHOOK_SECRET')), mail:mailConfigured(), liveMode:setting('MP_LIVE_MODE')==='true' },
    summary, incidents, server_now:new Date().toISOString(),
  };
}
