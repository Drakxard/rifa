import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID,scryptSync } from 'node:crypto';
import { beforeAll,afterAll,expect,it } from 'vitest';
import { Database } from '../server/database.js';
import { registration,adminLogin,authenticate,revoke,hashToken } from '../server/auth.js';
import { configureIntegration,seal,unseal,withConfiguration,setting } from '../server/configuration.js';
import { getState } from '../server/state.js';

let pg:PGlite,client:Database;const adminId=randomUUID();
beforeAll(async()=>{
  pg=new PGlite();const source=await readFile(new URL('../db/migrations/001_rifa.sql',import.meta.url),'utf8');
  await pg.exec(source.replace('create extension if not exists pgcrypto;',''));
  await pg.exec(await readFile(new URL('../db/migrations/002_integrations.sql',import.meta.url),'utf8'));
  await pg.exec(await readFile(new URL('../db/migrations/003_configuration_updates.sql',import.meta.url),'utf8'));
  await pg.exec(await readFile(new URL('../db/migrations/004_app_flow.sql',import.meta.url),'utf8'));
  process.env.CONFIG_ENCRYPTION_KEY='ab'.repeat(32);
  client=new Database(async(text,params=[]) => (await pg.query(text,params)).rows as Record<string,any>[]);
  await client.execute("insert into profiles(id,first_name,last_name,role) values($1,'Admin','Prueba','admin')",[adminId]);
  await client.execute("insert into admin_credentials values('admin',$1,'test-salt',$2)",[adminId,scryptSync('admin','test-salt',32).toString('hex')]);
  await client.execute('update settings set organizer_id=$1',[adminId]);
},60000);
afterAll(async()=>{await pg?.close();});
it('registra identidades distintas y conserva únicamente hashes de sesión',async()=>{
  const first=await registration(client,'Ana','Pérez');const second=await registration(client,'Ana','Pérez');
  const a=first.session.access_token,b=second.session.access_token;
  expect(a).toHaveLength(43);expect(a).not.toBe(b);
  const idA=await authenticate(client,a),idB=await authenticate(client,b);expect(idA).not.toBe(idB);
  const [stored]=await client.execute('select token_hash from sessions where profile_id=$1',[idA]);
  expect(stored.token_hash).toBe(hashToken(a));expect(stored.token_hash).not.toBe(a);
  await expect(authenticate(client,a.slice(0,-1)+'!')).rejects.toMatchObject({status:401});
  await revoke(client,a);await expect(authenticate(client,a)).rejects.toMatchObject({status:401});
  expect(await authenticate(client,b)).toBe(idB);
});
it('desactivar revoca autenticación, oculta listas y mantiene el historial',async()=>{
  const {session}=await registration(client,'Perfil','Borrado');const actor=await authenticate(client,session.access_token);
  await client.rpc('rifa_command',{p_actor:adminId,p_action:'deactivate_profile',p_data:{profile_id:actor}});
  await expect(authenticate(client,session.access_token)).rejects.toMatchObject({status:401});
  expect((await getState(client,adminId)).profiles.some(p=>p.id===actor)).toBe(false);
  expect((await client.execute('select id from profiles where id=$1',[actor]))).toHaveLength(1);
});
it('estado entrega a todos los roles el teléfono y el mensaje del organizador',async()=>{
  const message='Hola, ¿pago el 15? & gracias 🎉';
  await client.execute('update settings set whatsapp=$1,whatsapp_phone=$2,whatsapp_message=$2',[`https://api.whatsapp.com/send?phone=5491112345678&text=${encodeURIComponent(message)}`,'']);
  for(const actor of [undefined,adminId]){
    const state=await getState(client,actor);
    expect(new URL(state.settings.whatsapp).searchParams.get('text')).toBe(message);
    expect(state.settings.whatsapp_phone).toBe('5491112345678');
    expect(state.settings.whatsapp_message).toBe(message);
    expect(state.integrations).not.toHaveProperty('mail');
  }
});
it('solo el admin guarda conexiones; las claves quedan cifradas y el contexto se aísla',async()=>{
  const registered=await registration(client,'Cliente','Privado');const buyer=await authenticate(client,registered.session.access_token);
  const input={provider:'mercadopago',access_token:'private-password',collector_id:'12345'};
  await expect(configureIntegration(client,buyer,input)).rejects.toMatchObject({status:403});
  await configureIntegration(client,adminId,input);
  const [saved]=await client.execute("select sealed from integration_config where provider='mercadopago'");
  expect(saved.sealed).not.toContain('private-password');expect(unseal('mercadopago',saved.sealed).MP_ACCESS_TOKEN).toBe('private-password');
  expect(()=>unseal('smtp',saved.sealed)).toThrow();
  const changed=saved.sealed.split('.');changed[1]=Buffer.alloc(16).toString('base64url');expect(()=>unseal('mercadopago',changed.join('.'))).toThrow();
  expect(seal('mercadopago',{secret:'same'})).not.toBe(seal('mercadopago',{secret:'same'}));
  const original=process.env.MP_COLLECTOR_ID;
  expect(await withConfiguration(client,async()=>setting('MP_COLLECTOR_ID'))).toBe('12345');
  expect(process.env.MP_COLLECTOR_ID).toBe(original);expect(setting('MP_COLLECTOR_ID')).toBe(original);
  await expect(configureIntegration(client,adminId,{provider:'smtp'})).rejects.toThrow();
});
it('importa credenciales sin firma y la completa sin devolver ni perder las claves guardadas',async()=>{
  await configureIntegration(client,adminId,{provider:'mercadopago',access_token:'test-private-token',collector_id:'12345',live_mode:false});
  expect(await withConfiguration(client,async()=>Boolean(setting('MP_WEBHOOK_SECRET')))).toBe(false);
  await configureIntegration(client,adminId,{provider:'mercadopago',webhook_secret:'test-private-signature'});
  expect(await withConfiguration(client,async()=>[setting('MP_ACCESS_TOKEN'),setting('MP_WEBHOOK_SECRET'),setting('MP_COLLECTOR_ID'),setting('MP_LIVE_MODE')])).toEqual(['test-private-token','test-private-signature','12345','false']);
  await expect(configureIntegration(client,adminId,{provider:'mercadopago',webhook_secret:'abc1234********'})).rejects.toThrow();
  await expect(client.execute('select rifa_configure($1::uuid,$2,$3,$4)',[adminId,'mercadopago','ignored','stale-ciphertext'])).rejects.toThrow('Otra sesión');
});
it('no cambia el receptor durante un checkout y la lease evita creaciones simultáneas',async()=>{
  const {session}=await registration(client,'Compra','Checkout');const buyer=await authenticate(client,session.access_token);
  const input={provider:'mercadopago',access_token:'private-token',webhook_secret:'private-signature',collector_id:'12345',live_mode:false};
  await configureIntegration(client,adminId,input);
  const raffle=await client.rpc('rifa_command',{p_actor:adminId,p_action:'new_raffle',p_data:{title:'Checkout',price_cents:1000,draw_at:new Date(Date.now()+10*86400000).toISOString()}});
  const res=await client.rpc('rifa_command',{p_actor:buyer,p_action:'reserve',p_data:{raffle_id:raffle.data.id,numbers:[1],request_id:randomUUID()}});
  const attempt=await client.rpc('rifa_command',{p_actor:buyer,p_action:'start_checkout',p_data:{reservation_id:res.data.id,numbers:[1],request_id:randomUUID(),collector_id:'12345',live_mode:false}});
  expect(attempt.error).toBeNull();
  await expect(configureIntegration(client,adminId,{...input,collector_id:'99999'})).rejects.toMatchObject({status:409});
  const claim=()=>client.from('payment_attempts').update({creation_claimed_at:new Date().toISOString()}).eq('id',attempt.data.id).or(`creation_claimed_at.is.null,creation_claimed_at.lt.${new Date(Date.now()-120000).toISOString()}`).select('id');
  expect((await claim()).data).toHaveLength(1);expect((await claim()).data).toHaveLength(0);
});
it('valida admin/admin en servidor y rechaza contraseña incorrecta y sesiones vencidas',async()=>{
  await expect(adminLogin(client,'incorrecta')).rejects.toMatchObject({status:401});
  const {session}=await adminLogin(client,'admin');expect(await authenticate(client,session.access_token)).toBe(adminId);
  await client.execute("update sessions set expires_at=now()-interval '1 minute' where token_hash=$1",[hashToken(session.access_token)]);
  await expect(authenticate(client,session.access_token)).rejects.toMatchObject({status:401});
});
it('el adaptador parametriza valores y soporta filtros, lease, upsert y RPC',async()=>{
  const name="Ana'; delete from profiles; --";const {session}=await registration(client,name,'Segura');
  const id=await authenticate(client,session.access_token);
  const found=await client.from('profiles').select('id,first_name').eq('first_name',name).single();
  expect(found.error).toBeNull();expect(found.data.id).toBe(id);
  const changed=await client.from('profiles').update({first_name:'Nueva'}).eq('id',id).select('id,first_name');
  expect(changed.data).toEqual([{id,first_name:'Nueva'}]);
  const filtered=await client.from('profiles').select('id').in('id',[id,adminId]).order('first_name').limit(2);
  expect(filtered.data).toHaveLength(2);
  expect((await client.from('profiles').select('id').in('id',[])).data).toEqual([]);
  expect((await client.from('profiles').select('id').eq('id',randomUUID()).maybeSingle()).data).toBeNull();
  expect(()=>client.from('profiles; drop table profiles')).toThrow();
  expect(()=>client.from('profiles').select('id; drop table profiles')).toThrow();
  expect(()=>client.from('profiles').or('true')).toThrow();
  expect((await client.rpc('unlisted_function')).error).toBeTruthy();
  const result=await client.rpc('rifa_command',{p_actor:adminId,p_action:'settings',p_data:{whatsapp:'https://wa.me/5491111111111'}});
  expect(result.error).toBeNull();
  expect((await client.from('settings').select('whatsapp').eq('id',true).single()).data.whatsapp).toContain('54911');
});
