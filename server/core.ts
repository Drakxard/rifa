import { database, type Database } from './database.js';
import { z } from 'zod';
import { setting } from './configuration.js';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function env(name: string): string {
  const value = setting(name);
  if (!value) throw new AppError(503, 'El servidor todavía no está configurado.');
  return value;
}
export const db = database;
export function check<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) {
    const text = result.error.message;
    const codes: Record<string, number> = { AUTH: 401, FORBIDDEN: 403, CONFLICT: 409, VALIDATION: 400, CONFIG: 503, LIMIT: 429 };
    const match = text.match(/^(AUTH|FORBIDDEN|CONFLICT|VALIDATION|CONFIG|LIMIT):(.+)$/s);
    if (match) throw new AppError(codes[match[1]], match[2]);
    console.error('database_error', { message: text.replace(/https?:\/\/[^\s]+/g, '[url]') });
    throw new AppError(500, 'No se pudo completar la operación. Intentá nuevamente.');
  }
  if(result.data===null||result.data===undefined)throw new AppError(404,'No se encontró el registro solicitado.');
  return result.data as NonNullable<T>;
}
export function optional<T>(result:{data:T;error:{message:string}|null}):T {
  if(result.error)check(result);
  return result.data;
}
export function write(result:{data:unknown;error:{message:string}|null}):void {
  if(result.error)check(result);
}
export async function command(client: Database, actor: string, action: string, data: unknown = {}) {
  return check(await client.rpc('rifa_command', { p_actor: actor, p_action: action, p_data: data }));
}
const uuid = z.uuid();
const numbers = z.array(z.number().int().min(0).max(99)).min(1).max(5).refine(a => new Set(a).size === a.length);
const person = { first_name: z.string().trim().min(1).max(60), last_name: z.string().trim().min(1).max(60) };
const transaction = { numbers, request_id: uuid };
export const schemas: Record<string, z.ZodType> = {
  register: z.object(person).strict(),
  login: z.object({ username: z.literal('admin'), password: z.string().min(1).max(200) }).strict(),
  set_role: z.object({ profile_id: uuid, role: z.enum(['buyer', 'seller']) }).strict(),
  deactivate_profile: z.object({profile_id: uuid}).strict(),
  settings: z.union([z.object({whatsapp_phone:z.string().max(40),whatsapp_message:z.string().max(2000)}).strict(),z.object({whatsapp:z.string().max(300)}).strict()]),
  new_raffle: z.object({ title: z.string().trim().min(1).max(80), price_cents: z.number().int().min(1).max(100000000), draw_at: z.iso.datetime({ offset: true }), release_days:z.number().int().min(0).max(365).default(3) }).strict(),
  update_raffle: z.object({ raffle_id:uuid, title: z.string().trim().min(1).max(80), price_cents: z.number().int().min(1).max(100000000), draw_at: z.iso.datetime({ offset: true }), release_days:z.number().int().min(0).max(365).default(3) }).strict(),
  close_raffle: z.object({ raffle_id: uuid }).strict(),
  update_price: z.object({ raffle_id: uuid, price_cents: z.number().int().min(1).max(100000000) }).strict(),
  reserve: z.object({ ...transaction, raffle_id: uuid, first_name: person.first_name.optional(), last_name: person.last_name.optional(), checkout: z.boolean().optional(), direct_paid: z.boolean().optional(), method: z.enum(['cash','mercadopago']).optional(), seller_id: uuid.optional() }).strict(),
  manual_pay: z.object({ ...transaction, reservation_id: uuid, method: z.enum(['cash','mercadopago']), seller_id: uuid }).strict(),
  cancel: z.object({ ...transaction, reservation_id: uuid }).strict(),
  checkout: z.object({ ...transaction, reservation_id: uuid }).strict(),
  reconcile: z.object({ attempt_id: uuid }).strict(),
  resolve_incident: z.object({ id: uuid }).strict(),
};
export function applicationUrl() {
  const url = new URL(env('APP_URL'));
  if (url.protocol !== 'https:' && process.env.NODE_ENV !== 'development' && url.hostname !== 'localhost') throw new AppError(503, 'El servidor necesita una dirección HTTPS.');
  return url.origin;
}
export const mpConfigured = () => Boolean(setting('MP_ACCESS_TOKEN') && setting('MP_WEBHOOK_SECRET') && setting('MP_COLLECTOR_ID') && process.env.APP_URL);

