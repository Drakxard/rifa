-- Preserve identities, reservations, receipts and historical email data.
alter table public.profiles add column deactivated_at timestamptz;
alter table public.raffles add column release_days integer not null default 3 check(release_days between 0 and 365);
alter table public.reservations add column common_reservation boolean not null default true;
update public.reservations x set common_reservation=x.created_at<r.cutoff_at from public.raffles r where r.id=x.raffle_id;
alter table public.settings add column whatsapp_phone text not null default '';
alter table public.settings add column whatsapp_message text not null default '';
-- Encoded legacy messages are decoded by the API until the next save.
update public.settings set whatsapp_phone=substring(whatsapp from '^https://wa\.me/([1-9][0-9]{7,14})/?$') where whatsapp ~ '^https://wa\.me/[1-9][0-9]{7,14}/?$';
create or replace function public.rifa_command(p_actor uuid,p_action text,p_data jsonb default '{}') returns jsonb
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
    if who.deactivated_at is not null then raise exception 'AUTH:Este perfil fue desactivado.'; end if;
    return to_jsonb(who);
  end if;
  select * into who from profiles where id=p_actor;
  if who.id is null or who.deactivated_at is not null then raise exception 'AUTH:Primero registrate.'; end if;
  is_staff := who.role in ('admin','seller');
  if (select count(*) from audit_log where actor_id=p_actor and created_at>now()-interval '1 minute')>=60 then raise exception 'LIMIT:Esperá un momento antes de continuar.'; end if;

  if p_action='set_role' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede habilitar vendedores.'; end if;
    if p_data->>'role' not in ('buyer','seller') then raise exception 'VALIDATION:Rol inválido.'; end if;
    target:=(p_data->>'profile_id')::uuid;
    update profiles set role=p_data->>'role' where id=target and role<>'admin' and deactivated_at is null;
    if not found then raise exception 'VALIDATION:No se puede modificar ese perfil.'; end if;
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,p_data);
    perform rifa_signal(); return '{}';
  elsif p_action='deactivate_profile' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede borrar perfiles.'; end if;
    target:=(p_data->>'profile_id')::uuid;
    update profiles set deactivated_at=now() where id=target and role<>'admin' and deactivated_at is null;
    if not found then raise exception 'VALIDATION:No se puede borrar ese perfil.'; end if;
    delete from sessions where profile_id=target;
    insert into audit_log(actor_id,action,details) values(p_actor,p_action,p_data);
    perform rifa_signal(); return '{}';
  elsif p_action='settings' then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede configurar la rifa.'; end if;
    if p_data ? 'whatsapp_phone' then
      firstn:=regexp_replace(coalesce(p_data->>'whatsapp_phone',''),'[[:space:]()+-]','','g');
      lastn:=coalesce(p_data->>'whatsapp_message','');
      if (firstn<>'' and firstn !~ '^[1-9][0-9]{7,14}$') or (firstn='' and lastn<>'') or length(lastn)>2000 then raise exception 'VALIDATION:Ingresá el número internacional y un mensaje de hasta 2000 caracteres.'; end if;
      update settings set whatsapp_phone=firstn,whatsapp_message=lastn,whatsapp='',updated_at=now() where id;
    else
      if coalesce(p_data->>'whatsapp','') !~ '^$|^https://(wa.me|api.whatsapp.com|www.whatsapp.com)/[^[:space:]]+$' then raise exception 'VALIDATION:Usá un enlace de WhatsApp válido.'; end if;
      update settings set whatsapp=coalesce(p_data->>'whatsapp',''),whatsapp_phone='',whatsapp_message='',updated_at=now() where id;
    end if;
    perform rifa_signal(); return '{}';
  elsif p_action in ('new_raffle','update_raffle') then
    if who.role<>'admin' then raise exception 'FORBIDDEN:Solo el admin puede configurar la rifa.'; end if;
    if length(trim(coalesce(p_data->>'title',''))) not between 1 and 80 or coalesce((p_data->>'price_cents')::integer,0) not between 1 and 100000000 or coalesce(p_data->>'release_days','3') !~ '^[0-9]{1,3}$' or coalesce((p_data->>'release_days')::integer,3) not between 0 and 365 then raise exception 'VALIDATION:Revisá nombre, precio y días de liberación.'; end if;
    if (p_data->>'draw_at') is null or (p_data->>'draw_at')::timestamptz<=now() then raise exception 'VALIDATION:El sorteo debe tener una fecha futura.'; end if;
    if p_action='new_raffle' then
      update raffles set status='closed' where status='active' and draw_at<=now();
      if exists(select 1 from raffles where status='active') then raise exception 'CONFLICT:Primero cerrá la rifa activa.'; end if;
      insert into raffles(title,price_cents,draw_at,cutoff_at,release_days) values(trim(p_data->>'title'),(p_data->>'price_cents')::integer,(p_data->>'draw_at')::timestamptz,(p_data->>'draw_at')::timestamptz-make_interval(days=>coalesce((p_data->>'release_days')::integer,3)),coalesce((p_data->>'release_days')::integer,3)) returning * into r;
      insert into tickets(raffle_id,value) select r.id,generate_series(0,99);
    else
      select * into r from raffles where id=(p_data->>'raffle_id')::uuid and status='active' and draw_at>now();
      if not found then raise exception 'CONFLICT:La rifa ya no está abierta.'; end if;
      if r.draw_at is distinct from (p_data->>'draw_at')::timestamptz or r.release_days is distinct from (p_data->>'release_days')::integer then
        update reservations x set expires_at=(p_data->>'draw_at')::timestamptz-make_interval(days=>(p_data->>'release_days')::integer)
        where x.raffle_id=r.id and x.status='reserved' and x.common_reservation;
      end if;
      update raffles set title=trim(p_data->>'title'),price_cents=(p_data->>'price_cents')::integer,draw_at=(p_data->>'draw_at')::timestamptz,release_days=(p_data->>'release_days')::integer,cutoff_at=(p_data->>'draw_at')::timestamptz-make_interval(days=>(p_data->>'release_days')::integer) where id=r.id returning * into r;
      perform rifa_expire();
    end if;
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
    if now()>=r.cutoff_at and not (coalesce((p_data->>'checkout')::boolean,false) or (is_staff and direct_paid)) then raise exception 'CONFLICT:Se alcanzó el límite de reservas: solo se permiten ventas con pago.'; end if;
    if (select count(*) from tickets where raffle_id=r.id and value=any(nums) and status='free')<>n then raise exception 'CONFLICT:Otro celular tomó uno de esos números. Revisá tu selección.'; end if;
    firstn:=case when is_staff then trim(p_data->>'first_name') else who.first_name end;
    lastn:=case when is_staff then trim(p_data->>'last_name') else who.last_name end;
    if firstn is null or lastn is null or length(firstn) not between 1 and 60 or length(lastn) not between 1 and 60 then raise exception 'VALIDATION:Ingresá Nombre y Apellido del comprador.'; end if;
    seller:=case when is_staff then p_actor else (select organizer_id from settings where id) end;
    if seller is null then raise exception 'CONFIG:El organizador todavía no está configurado.'; end if;
    insert into reservations(request_id,raffle_id,buyer_id,created_by,seller_id,first_name,last_name,unit_price_cents,numbers,expires_at,common_reservation)
    values(req,r.id,case when is_staff then null else p_actor end,p_actor,seller,firstn,lastn,r.price_cents,nums,
      case when now()<r.cutoff_at then r.cutoff_at else least(now()+interval '15 minutes',r.draw_at) end,now()<r.cutoff_at) returning * into res;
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
    if not exists(select 1 from profiles where id=seller and role in ('seller','admin') and deactivated_at is null) then raise exception 'VALIDATION:Elegí un vendedor habilitado.'; end if;
    insert into receipts(request_id,reservation_id,raffle_id,raffle_title,buyer_id,first_name,last_name,numbers,amount_cents,method,seller_id,seller_name,confirmed_by)
    select req,res.id,r.id,r.title,res.buyer_id,res.first_name,res.last_name,nums,n*res.unit_price_cents,p_data->>'method',seller,first_name||' '||last_name,p_actor from profiles where id=seller returning * into receipt;
    update tickets set status='paid' where reservation_id=res.id and value=any(nums);
    perform rifa_refresh_reservation(res.id);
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

create or replace function public.rifa_apply_payment(p_attempt uuid,p_payment_id text,p_status text,p_amount_cents bigint,p_currency text,p_collector_id text,p_live_mode boolean) returns jsonb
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
  insert into audit_log(action,details) values('automatic_payment',jsonb_build_object('receipt_id',rec.id,'attempt_id',a.id));
  perform rifa_signal(); return to_jsonb(rec);
end $$;

-- Old workers cannot claim retained historical email jobs.
create or replace function public.rifa_claim_emails() returns setof public.receipt_emails language sql security definer set search_path=public,pg_temp as $$
  select * from receipt_emails where false;
$$;
