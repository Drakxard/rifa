-- All mutations enter through service-only functions after the API authenticates
-- the actor. A shared transaction lock serializes this small (100-number) raffle.
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (length(trim(first_name)) between 1 and 60),
  last_name text not null check (length(trim(last_name)) between 1 and 60),
  role text not null default 'buyer' check (role in ('buyer','seller','admin')),
  code text generated always as (upper(substr(replace(id::text,'-',''),1,10))) stored,
  created_at timestamptz not null default now()
);
create table public.settings (
  id boolean primary key default true check (id),
  whatsapp text not null default '',
  organizer_id uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
insert into public.settings(id) values (true);
create table public.raffles (
  id uuid primary key default gen_random_uuid(), title text not null check (length(trim(title)) between 1 and 80),
  price_cents integer not null check (price_cents between 1 and 100000000),
  draw_at timestamptz not null, cutoff_at timestamptz not null,
  status text not null default 'active' check (status in ('active','closed')),
  created_at timestamptz not null default now()
);
create unique index only_one_active_raffle on public.raffles(status) where status='active';
create table public.reservations (
  id uuid primary key default gen_random_uuid(), request_id uuid not null unique,
  raffle_id uuid not null references public.raffles(id), buyer_id uuid references public.profiles(id),
  created_by uuid not null references public.profiles(id), seller_id uuid not null references public.profiles(id),
  first_name text not null, last_name text not null,
  unit_price_cents integer not null check (unit_price_cents>0), numbers integer[] not null,
  status text not null default 'reserved' check (status in ('reserved','paid','canceled','expired')),
  expires_at timestamptz not null, created_at timestamptz not null default now()
);
create table public.tickets (
  raffle_id uuid not null references public.raffles(id), value integer not null check (value between 0 and 99),
  status text not null default 'free' check (status in ('free','reserved','paid')),
  reservation_id uuid references public.reservations(id),
  primary key (raffle_id,value),
  check ((status='free' and reservation_id is null) or (status<>'free' and reservation_id is not null))
);
create table public.payment_attempts (
  id uuid primary key, reservation_id uuid not null references public.reservations(id), actor_id uuid not null references public.profiles(id),
  numbers integer[] not null, amount_cents integer not null check(amount_cents>0),
  collector_id text not null, live_mode boolean not null,
  status text not null default 'creating' check(status in ('creating','pending','approved','failed','expired','incident')),
  preference_id text, checkout_url text, payment_id text, creation_claimed_at timestamptz,
  expires_at timestamptz not null default now()+interval '15 minutes',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index one_open_checkout on public.payment_attempts(reservation_id) where status in ('creating','pending');
create table public.receipts (
  id uuid primary key default gen_random_uuid(), request_id uuid unique,
  reservation_id uuid not null references public.reservations(id), raffle_id uuid not null references public.raffles(id),
  raffle_title text not null, buyer_id uuid references public.profiles(id), first_name text not null, last_name text not null,
  numbers integer[] not null, amount_cents integer not null check(amount_cents>0),
  method text not null check(method in ('cash','mercadopago')),
  seller_id uuid not null references public.profiles(id), seller_name text not null,
  confirmed_by uuid references public.profiles(id), payment_id text unique,
  paid_at timestamptz not null default now()
);
create table public.receipt_emails (
  receipt_id uuid primary key references public.receipts(id), email text not null,
  status text not null default 'pending' check(status in ('pending','sending','sent')),
  attempts integer not null default 0, retry_at timestamptz not null default now(),
  claimed_at timestamptz, sent_at timestamptz, last_error text
);
create table public.email_preferences (
  profile_id uuid primary key references public.profiles(id), email text not null
);
create table public.audit_log (
  id bigint generated always as identity primary key, actor_id uuid references public.profiles(id),
  action text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.incidents (
  id uuid primary key default gen_random_uuid(), attempt_id uuid references public.payment_attempts(id),
  kind text not null, details jsonb not null default '{}', created_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid references public.profiles(id)
);
create unique index distinct_incident on public.incidents(attempt_id,kind);
create table public.app_signal (id boolean primary key default true check(id), revision bigint not null default 0);
insert into public.app_signal values(true,0);

create index tickets_reservation_idx on public.tickets(reservation_id);
create index reservations_buyer_idx on public.reservations(buyer_id);
create index attempts_due_idx on public.payment_attempts(expires_at) where status in ('creating','pending');
create index receipts_buyer_idx on public.receipts(buyer_id);

-- Neon is reachable only with private server credentials. No public grants.
revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;

create function public.rifa_signal() returns bigint language sql security definer set search_path=public,pg_temp as $$
  update public.app_signal set revision=revision+1 where id returning revision;
$$;

create function public.rifa_refresh_reservation(p_id uuid,p_terminal text default 'canceled') returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from tickets where reservation_id=p_id and status='reserved') then
    update reservations set status=case when exists(select 1 from tickets where reservation_id=p_id and status='paid') then 'paid' else p_terminal end where id=p_id;
  end if;
end $$;

create function public.rifa_command(p_actor uuid,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  who profiles; r raffles; res reservations; attempt payment_attempts; receipt receipts;
  nums integer[]; n integer; result jsonb; target uuid; seller uuid; rid uuid;
  firstn text; lastn text; req uuid; is_staff boolean; direct_paid boolean;
begin
  perform pg_advisory_xact_lock(1729,1);
  if p_action='register' then
    if length(trim(coalesce(p_data->>'first_name',''))) not between 1 and 60 or length(trim(coalesce(p_data->>'last_name',''))) not between 1 and 60 then
      raise exception 'VALIDATION:Ingresá Nombre y Apellido (hasta 60 caracteres).';
    end if;
    insert into profiles(id,first_name,last_name) values(p_actor,trim(p_data->>'first_name'),trim(p_data->>'last_name')) on conflict(id) do nothing;
    perform rifa_signal();
    select * into who from profiles where id=p_actor;
    return to_jsonb(who);
  end if;
  select * into who from profiles where id=p_actor;
  if who.id is null then raise exception 'AUTH:Primero registrate.'; end if;
  is_staff := who.role in ('admin','seller');
  if (select count(*) from audit_log where actor_id=p_actor and created_at>now()-interval '1 minute')>=60 then raise exception 'LIMIT:Esperá un momento antes de continuar.'; end if;

  if p_action='set_role' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede habilitar vendedores.'; end if;
    if p_data->>'role' not in ('buyer','seller') then raise exception 'VALIDATION:Rol inválido.'; end if;
    target:=(p_data->>'profile_id')::uuid;
    update profiles set role=p_data->>'role' where id=target and role<>'admin';
    if not found then raise exception 'VALIDATION:No se puede modificar ese perfil.'; end if;
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,p_data);
    perform rifa_signal(); return '{}';
  elsif p_action='settings' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede configurar la rifa.'; end if;
    if coalesce(p_data->>'whatsapp','') !~ '^$|^https://(wa.me|api.whatsapp.com|www.whatsapp.com)/[^[:space:]]+$' then raise exception 'VALIDATION:Usá un enlace de WhatsApp válido (https://wa.me/...).'; end if;
    update settings set whatsapp=coalesce(p_data->>'whatsapp',''),updated_at=now() where id;
    perform rifa_signal(); return '{}';
  elsif p_action='new_raffle' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede iniciar una rifa.'; end if;
    update raffles set status='closed' where status='active' and draw_at<=now();
    if exists(select 1 from raffles where status='active') then raise exception 'CONFLICT:Primero cerrá la rifa activa.'; end if;
    if (p_data->>'draw_at')::timestamptz<=now() then raise exception 'VALIDATION:El sorteo debe tener una fecha futura.'; end if;
    insert into raffles(title,price_cents,draw_at,cutoff_at) values(trim(p_data->>'title'),(p_data->>'price_cents')::integer,(p_data->>'draw_at')::timestamptz,(p_data->>'draw_at')::timestamptz-interval '72 hours') returning * into r;
    insert into tickets(raffle_id,value) select r.id,generate_series(0,99);
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,jsonb_build_object('raffle_id',r.id));
    perform rifa_signal(); return to_jsonb(r);
  elsif p_action='update_price' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede cambiar el precio.'; end if;
    update raffles set price_cents=(p_data->>'price_cents')::integer where id=(p_data->>'raffle_id')::uuid and status='active' and draw_at>now();
    if not found then raise exception 'CONFLICT:La rifa ya no está abierta.'; end if;
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,p_data);
    perform rifa_signal(); return '{}';
  elsif p_action='close_raffle' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede cerrar una rifa.'; end if;
    update raffles set status='closed' where id=(p_data->>'raffle_id')::uuid;
    perform rifa_signal(); return '{}';
  elsif p_action='resolve_incident' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede resolver incidencias.'; end if;
    update incidents set resolved_at=now(),resolved_by=p_actor where id=(p_data->>'id')::uuid;
    update payment_attempts a set status=case when exists(select 1 from receipts x where x.payment_id=a.payment_id) then 'approved' else 'expired' end,updated_at=now()
      where a.status='incident' and a.id=(select attempt_id from incidents where id=(p_data->>'id')::uuid)
      and not exists(select 1 from incidents i where i.attempt_id=a.id and i.resolved_at is null);
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,p_data);
    perform rifa_signal(); return '{}';
  elsif p_action='email_preference' then
    if coalesce(p_data->>'email','')='' then delete from email_preferences where profile_id=p_actor;
    else insert into email_preferences(profile_id,email) values(p_actor,p_data->>'email') on conflict(profile_id) do update set email=excluded.email; end if;
    return '{}';
  end if;

  nums:=array(select jsonb_array_elements_text(coalesce(p_data->'numbers','[]'))::integer order by 1);
  n:=cardinality(nums);
  if n not between 1 and 5 or (select count(distinct x) from unnest(nums)x)<>n or exists(select 1 from unnest(nums)x where x not between 0 and 99) then raise exception 'VALIDATION:Elegí entre 1 y 5 números distintos.'; end if;
  req:=(p_data->>'request_id')::uuid;

  if p_action='reserve' then
    select * into res from reservations where request_id=req;
    if found then
      if res.created_by<>p_actor or res.numbers<>nums or res.raffle_id<>(p_data->>'raffle_id')::uuid then raise exception 'CONFLICT:Identificador de operación ya utilizado.'; end if;
      if is_staff and coalesce((p_data->>'direct_paid')::boolean,false) then
        select * into receipt from receipts where request_id=req;
        if found then return to_jsonb(receipt); end if;
      end if;
      return to_jsonb(res);
    end if;
    select * into r from raffles where id=(p_data->>'raffle_id')::uuid and status='active' and draw_at>now();
    if not found then raise exception 'CONFLICT:La rifa ya no está abierta.'; end if;
    direct_paid:=coalesce((p_data->>'direct_paid')::boolean,false);
    if now()>=r.cutoff_at and not (coalesce((p_data->>'checkout')::boolean,false) or (is_staff and direct_paid)) then raise exception 'CONFLICT:En los últimos 3 días solo se permiten ventas con pago.'; end if;
    if (select count(*) from tickets where raffle_id=r.id and value=any(nums) and status='free')<>n then raise exception 'CONFLICT:Otro celular tomó uno de esos números. Revisá tu selección.'; end if;
    firstn:=case when is_staff then trim(p_data->>'first_name') else who.first_name end;
    lastn:=case when is_staff then trim(p_data->>'last_name') else who.last_name end;
    if firstn is null or lastn is null or length(firstn) not between 1 and 60 or length(lastn) not between 1 and 60 then raise exception 'VALIDATION:Ingresá Nombre y Apellido del comprador.'; end if;
    seller:=case when is_staff then p_actor else (select organizer_id from settings where id) end;
    if seller is null then raise exception 'CONFIG:El organizador todavía no está configurado.'; end if;
    insert into reservations(request_id,raffle_id,buyer_id,created_by,seller_id,first_name,last_name,unit_price_cents,numbers,expires_at)
    values(req,r.id,case when is_staff then null else p_actor end,p_actor,seller,firstn,lastn,r.price_cents,nums,
      case when now()<r.cutoff_at then r.cutoff_at else least(now()+interval '15 minutes',r.draw_at) end) returning * into res;
    update tickets set status='reserved',reservation_id=res.id where raffle_id=r.id and value=any(nums);
    insert into audit_log(actor_id,action,details) values(p_actor,'reserve',jsonb_build_object('reservation_id',res.id,'numbers',nums));
    if direct_paid and is_staff then
      result:=rifa_command(p_actor,'manual_pay',p_data || jsonb_build_object('reservation_id',res.id));
      return result;
    end if;
    perform rifa_signal(); return to_jsonb(res);
  end if;

  select * into res from reservations where id=(p_data->>'reservation_id')::uuid;
  if not found then raise exception 'VALIDATION:Reserva inexistente.'; end if;
  select * into r from raffles where id=res.raffle_id;

  if p_action='manual_pay' then
    select * into receipt from receipts where request_id=req;
    if found then
      if receipt.confirmed_by<>p_actor or receipt.reservation_id<>res.id or receipt.numbers<>nums then raise exception 'CONFLICT:Identificador de operación ya utilizado.'; end if;
      return to_jsonb(receipt);
    end if;
  elsif p_action='start_checkout' then
    select * into attempt from payment_attempts where id=req;
    if found then
      if attempt.actor_id<>p_actor or attempt.reservation_id<>res.id or attempt.numbers<>nums then raise exception 'CONFLICT:Identificador de operación ya utilizado.'; end if;
      return to_jsonb(attempt);
    end if;
  end if;
  if not is_staff and res.buyer_id is distinct from p_actor then raise exception 'FORBIDDEN:Esa reserva pertenece a otro comprador.'; end if;
  if exists(select 1 from payment_attempts where reservation_id=res.id and status in ('creating','pending')) then raise exception 'CONFLICT:Hay un pago en curso. Esperá su confirmación.'; end if;
  if res.status<>'reserved' or (select count(*) from tickets where reservation_id=res.id and value=any(nums) and status='reserved')<>n then raise exception 'CONFLICT:Los números seleccionados cambiaron de estado.'; end if;

  if p_action='cancel' then
    if who.role='seller' and res.created_by<>p_actor then raise exception 'FORBIDDEN:Solo podés cancelar tus propias reservas.'; end if;
    update tickets set status='free',reservation_id=null where reservation_id=res.id and value=any(nums) and status='reserved';
    perform rifa_refresh_reservation(res.id);
    insert into audit_log(actor_id,action,details) values(p_actor,'cancel',jsonb_build_object('reservation_id',res.id,'numbers',nums));
    perform rifa_signal(); return '{}';
  end if;
  if r.status<>'active' or r.draw_at<=now() then raise exception 'CONFLICT:La rifa ya no está abierta.'; end if;
  if res.expires_at<=now() then raise exception 'CONFLICT:Esta reserva venció. Actualizá la grilla.'; end if;

  if p_action='manual_pay' then
    if not is_staff then raise exception 'FORBIDDEN:Solo vendedores y admin pueden confirmar cobros.'; end if;
    if p_data->>'method' not in ('cash','mercadopago') then raise exception 'VALIDATION:Elegí Efectivo o Mercado Pago.'; end if;
    seller:=coalesce((p_data->>'seller_id')::uuid,p_actor);
    if not exists(select 1 from profiles where id=seller and role in ('seller','admin')) then raise exception 'VALIDATION:Elegí un vendedor habilitado.'; end if;
    insert into receipts(request_id,reservation_id,raffle_id,raffle_title,buyer_id,first_name,last_name,numbers,amount_cents,method,seller_id,seller_name,confirmed_by)
    select req,res.id,r.id,r.title,res.buyer_id,res.first_name,res.last_name,nums,n*res.unit_price_cents,p_data->>'method',seller,first_name||' '||last_name,p_actor from profiles where id=seller returning * into receipt;
    update tickets set status='paid' where reservation_id=res.id and value=any(nums);
    perform rifa_refresh_reservation(res.id);
    insert into receipt_emails(receipt_id,email) select receipt.id,email from email_preferences where profile_id=res.buyer_id;
    insert into audit_log(actor_id,action,details) values(p_actor,'manual_pay',jsonb_build_object('receipt_id',receipt.id,'seller_id',seller,'method',receipt.method));
    perform rifa_signal(); return to_jsonb(receipt);
  elsif p_action='start_checkout' then
    if nullif(p_data->>'collector_id','') is null then raise exception 'CONFIG:Mercado Pago todavía no está conectado.'; end if;
    insert into payment_attempts(id,reservation_id,actor_id,numbers,amount_cents,collector_id,live_mode,expires_at)
      values(req,res.id,p_actor,nums,n*res.unit_price_cents,p_data->>'collector_id',(p_data->>'live_mode')::boolean,least(now()+interval '15 minutes',r.draw_at)) returning * into attempt;
    perform rifa_signal(); return to_jsonb(attempt);
  end if;
  raise exception 'VALIDATION:Operación desconocida.';
end $$;

-- Provider verification happens in the API. This function rechecks the fixed
-- expected money/recipient/environment and the current ownership atomically.
create function public.rifa_apply_payment(p_attempt uuid,p_payment_id text,p_status text,p_amount_cents bigint,p_currency text,p_collector_id text,p_live_mode boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare a payment_attempts; res reservations; rec receipts; problem text;
begin
  perform pg_advisory_xact_lock(1729,1);
  select * into a from payment_attempts where id=p_attempt;
  if not found then raise exception 'VALIDATION:Cobro desconocido.'; end if;
  if p_amount_cents is null or p_currency is null or p_collector_id is null or p_live_mode is null or p_amount_cents<>a.amount_cents or p_currency<>'ARS' or p_collector_id<>a.collector_id or p_live_mode<>a.live_mode then
    insert into incidents(attempt_id,kind,details) values(a.id,'payment_mismatch',jsonb_build_object('payment_id',p_payment_id)) on conflict(attempt_id,kind) do nothing;
    update payment_attempts set status='incident',updated_at=now() where id=a.id;
    perform rifa_signal(); return jsonb_build_object('incident','payment_mismatch');
  end if;
  select * into rec from receipts where payment_id=p_payment_id;
  if found then
    if p_status in ('refunded','charged_back') then
      insert into incidents(attempt_id,kind,details) values(a.id,p_status,jsonb_build_object('payment_id',p_payment_id)) on conflict(attempt_id,kind) do nothing;
      perform rifa_signal();
    end if;
    return to_jsonb(rec);
  end if;
  if p_status<>'approved' then
    if a.status not in ('approved','incident') then
      -- Even a rejected attempt leaves the checkout itself usable until it is
      -- disabled/reconciled. Do not let another request free its numbers yet.
      update payment_attempts set status='pending',payment_id=p_payment_id,updated_at=now() where id=a.id;
    end if;
    perform rifa_signal(); return '{}';
  end if;
  select * into res from reservations where id=a.reservation_id;
  if p_amount_cents<>a.amount_cents or p_currency<>'ARS' or p_collector_id<>a.collector_id or p_live_mode<>a.live_mode then problem:='payment_mismatch';
  elsif a.status='approved' then problem:='duplicate_charge';
  elsif (select count(*) from tickets where reservation_id=res.id and value=any(a.numbers) and status='reserved')<>cardinality(a.numbers) then problem:='late_payment';
  end if;
  if problem is not null then
    insert into incidents(attempt_id,kind,details) values(a.id,problem,jsonb_build_object('payment_id',p_payment_id)) on conflict(attempt_id,kind) do nothing;
    update payment_attempts set status='incident',updated_at=now() where id=a.id;
    perform rifa_signal(); return jsonb_build_object('incident',problem);
  end if;
  insert into receipts(reservation_id,raffle_id,raffle_title,buyer_id,first_name,last_name,numbers,amount_cents,method,seller_id,seller_name,payment_id)
    select res.id,res.raffle_id,r.title,res.buyer_id,res.first_name,res.last_name,a.numbers,a.amount_cents,'mercadopago',res.seller_id,p.first_name||' '||p.last_name,p_payment_id
    from raffles r,profiles p where r.id=res.raffle_id and p.id=res.seller_id returning * into rec;
  update tickets set status='paid' where reservation_id=res.id and value=any(a.numbers);
  update payment_attempts set status='approved',payment_id=p_payment_id,updated_at=now() where id=a.id;
  perform rifa_refresh_reservation(res.id);
  insert into receipt_emails(receipt_id,email) select rec.id,email from email_preferences where profile_id=res.buyer_id;
  insert into audit_log(action,details) values('automatic_payment',jsonb_build_object('receipt_id',rec.id,'attempt_id',a.id));
  perform rifa_signal(); return to_jsonb(rec);
end $$;

-- Expiration only frees reservations with NO unresolved checkout. A pending or
-- unknown provider state can never be turned into a free number by a timer.
create function public.rifa_expire() returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare res reservations; changed integer:=0;
begin
  perform pg_advisory_xact_lock(1729,1);
  update raffles set status='closed' where status='active' and draw_at<=now();
  if found then changed:=changed+1; end if;
  for res in select * from reservations r where r.status='reserved' and r.expires_at<=now()
    and not exists(select 1 from payment_attempts a where a.reservation_id=r.id and a.status in ('creating','pending','incident')) loop
    update tickets set status='free',reservation_id=null where reservation_id=res.id and status='reserved';
    perform rifa_refresh_reservation(res.id,'expired'); changed:=changed+1;
    insert into audit_log(action,details) values('expire',jsonb_build_object('reservation_id',res.id));
  end loop;
  if changed>0 then perform rifa_signal(); end if;
  return changed;
end $$;

-- Lease the email before sending; concurrent webhooks/maintenance cannot both
-- send it. A crashed SMTP worker is eligible for retry after ten minutes.
create function public.rifa_claim_emails() returns setof public.receipt_emails language sql security definer set search_path=public,pg_temp as $$
  update receipt_emails set status='sending',claimed_at=now(),attempts=attempts+1
  where receipt_id in (
    select receipt_id from receipt_emails where (status='pending' and retry_at<=now()) or (status='sending' and claimed_at<now()-interval '10 minutes')
    order by retry_at limit 2 for update skip locked
  ) returning *;
$$;

revoke all on function public.rifa_command(uuid,text,jsonb),public.rifa_apply_payment(uuid,text,text,bigint,text,text,boolean),public.rifa_expire(),public.rifa_refresh_reservation(uuid,text),public.rifa_claim_emails(),public.rifa_signal() from public;

create function public.rifa_summary(p_raffle uuid) returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'cash_cents',coalesce((select sum(amount_cents) from receipts where raffle_id=p_raffle and method='cash'),0),
    'mp_cents',coalesce((select sum(amount_cents) from receipts where raffle_id=p_raffle and method='mercadopago'),0),
    'reserved',(select count(*) from tickets where raffle_id=p_raffle and status='reserved'),
    'paid',(select count(*) from tickets where raffle_id=p_raffle and status='paid')
  );
$$;
revoke all on function public.rifa_summary(uuid) from public;

create table public.login_limits (key text primary key, window_at timestamptz not null, attempts integer not null);
alter table public.login_limits enable row level security;
revoke all on public.login_limits from public;
create function public.rifa_login_gate(p_key text) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare total integer;
begin
  insert into login_limits values(p_key,now(),1)
  on conflict(key) do update set attempts=case when login_limits.window_at<=now()-interval '15 minutes' then 1 else login_limits.attempts+1 end,
    window_at=case when login_limits.window_at<=now()-interval '15 minutes' then now() else login_limits.window_at end
  returning attempts into total;
  delete from login_limits where window_at<now()-interval '1 day';
  return total<=10;
end $$;
revoke all on function public.rifa_login_gate(text) from public;

-- Installation identities use opaque random tokens; only their SHA-256 hashes
-- are stored in the database. Admin credentials use salted scrypt.
create table public.sessions (token_hash text primary key, profile_id uuid not null references profiles(id), expires_at timestamptz not null, last_seen_at timestamptz not null default now());
create index sessions_expiration_idx on public.sessions(expires_at);
create table public.admin_credentials (username text primary key check(username='admin'), profile_id uuid not null unique references profiles(id), salt text not null, password_hash text not null);
create table public.maintenance_lease (id boolean primary key default true check(id), claimed_at timestamptz not null default '-infinity');
insert into public.maintenance_lease(id) values(true);
revoke all on public.sessions,public.admin_credentials,public.maintenance_lease from public;
alter table public.sessions enable row level security;
alter table public.admin_credentials enable row level security;
alter table public.maintenance_lease enable row level security;
