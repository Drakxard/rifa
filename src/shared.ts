export type Role = 'buyer' | 'seller' | 'admin';
export type NumberStatus = 'free' | 'reserved' | 'paid';
export interface Profile { id: string; first_name: string; last_name: string; role: Role; code: string }
export interface Raffle { id: string; title: string; price_cents: number; draw_at: string; cutoff_at: string; release_days: number; status: 'active' | 'closed'; created_at: string }
export interface Ticket { raffle_id: string; value: number; status: NumberStatus; reservation_id: string | null }
export interface Reservation {
  id: string; raffle_id: string; buyer_id: string | null; created_by: string; seller_id: string;
  first_name: string; last_name: string; unit_price_cents: number;
  status: 'reserved' | 'paid' | 'canceled' | 'expired'; created_at: string; expires_at: string;
  numbers: number[]; payment_in_progress: boolean; checkout_url?: string;
}
export interface Receipt {
  id: string; raffle_id: string; raffle_title: string; first_name: string; last_name: string;
  numbers: number[]; amount_cents: number; method: 'cash' | 'mercadopago'; paid_at: string;
  seller_id: string; seller_name: string; confirmed_by: string | null;
}
export interface State {
  profile: Profile | null; raffle: Raffle | null; tickets: Ticket[]; reservations: Reservation[];
  receipts: Receipt[]; sellers: Profile[]; profiles: Profile[]; raffles: Raffle[];
  settings: { whatsapp: string; whatsapp_phone: string; whatsapp_message: string }; integrations: { mercadoPago: boolean; mpNeedsWebhookSecret?: boolean; liveMode: boolean };
  summary: { cash_cents: number; mp_cents: number; reserved: number; paid: number };
  incidents: { id: string; kind: string; created_at: string; resolved_at: string | null }[];
  server_now: string;
}
export const formatNumber = (n: number) => String(n).padStart(2, '0');
export const money = (cents: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(cents / 100);
export const dateTime = (iso: string) => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
