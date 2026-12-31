-- Compare the previous ciphertext while holding the same transaction lock as
-- checkout creation. Partial settings cannot overwrite a concurrent update.
create function public.rifa_configure(p_actor uuid,p_provider text,p_sealed text,p_previous text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare current_value text;
begin
  perform pg_advisory_xact_lock(1729,1);
  if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'FORBIDDEN:Solo el admin configura las conexiones.';end if;
  select sealed into current_value from integration_config where provider=p_provider;
  if current_value is distinct from p_previous then raise exception 'CONFLICT:Otra sesión cambió la configuración. Actualizá y volvé a guardar.';end if;
  perform rifa_configure(p_actor,p_provider,p_sealed);
end $$;
revoke all on function public.rifa_configure(uuid,text,text,text) from public;
