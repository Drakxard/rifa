create table if not exists public.integration_config (
  provider text primary key check(provider in ('mercadopago','smtp')),
  sealed text not null, updated_at timestamptz not null default now(),
  updated_by uuid not null references public.profiles(id)
);
alter table public.integration_config enable row level security;
revoke all on public.integration_config from public;
do $$ declare t text; begin
  foreach t in array array['profiles','settings','raffles','reservations','tickets','payment_attempts','receipts','receipt_emails','email_preferences','audit_log','incidents','app_signal'] loop
    execute format('alter table public.%I enable row level security',t);
  end loop;
end $$;

create function public.rifa_configure(p_actor uuid,p_provider text,p_sealed text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(1729,1);
  if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'FORBIDDEN:Solo el admin configura las conexiones.';end if;
  if p_provider='mercadopago' and exists(select 1 from payment_attempts where status in ('creating','pending','incident')) then raise exception 'CONFLICT:Primero conciliá los cobros pendientes antes de cambiar la cuenta.';end if;
  insert into integration_config(provider,sealed,updated_by) values(p_provider,p_sealed,p_actor)
  on conflict(provider) do update set sealed=excluded.sealed,updated_at=now(),updated_by=p_actor;
  insert into audit_log(actor_id,action,details) values(p_actor,'configure_integration',jsonb_build_object('provider',p_provider));
  perform rifa_signal();
end $$;
revoke all on function public.rifa_configure(uuid,text,text) from public;
