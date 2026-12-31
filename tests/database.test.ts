import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';

let pg:PGlite;
const ids={admin:randomUUID(),seller:randomUUID(),other:randomUUID(),buyer:randomUUID(),buyer2:randomUUID()};
async function query<T=Record<string,unknown>>(sql:string,params:unknown[]=[]){return (await pg.query<T>(sql,params)).rows;}
async function cmd(actor:string,action:string,data:Record<string,unknown>={}){return (await query<{result:any}>('select rifa_command($1::uuid,$2,$3::jsonb) as result',[actor,action,JSON.stringify(data)]))[0].result;}
async function raffle(days=10){return cmd(ids.admin,'new_raffle',{title:'Rifa de prueba',price_cents:150000,draw_at:new Date(Date.now()+days*86400000).toISOString()});}
async function reserve(actor:string,rid:string,numbers:number[],extra:Record<string,unknown>={}){return cmd(actor,'reserve',{raffle_id:rid,numbers,first_name:'Ana',last_name:'Pérez',request_id:randomUUID(),...extra});}
async function checkout(res:any,numbers=res.numbers){return cmd(ids.buyer,'start_checkout',{reservation_id:res.id,numbers,request_id:randomUUID(),collector_id:'12345',live_mode:false});}
async function pay(attempt:any,id='123',extra:Record<string,unknown>={}){
  const data={status:'approved',amount:attempt.amount_cents,currency:'ARS',collector:'12345',live:false,...extra};
  return (await query<{result:any}>('select rifa_apply_payment($1::uuid,$2,$3,$4::bigint,$5,$6,$7) as result',[attempt.id,id,data.status,data.amount,data.currency,data.collector,data.live]))[0].result;
}
beforeAll(async()=>{
  pg=new PGlite();
  await pg.exec('create role visitor;');
  const source=await readFile(new URL('../db/migrations/001_rifa.sql',import.meta.url),'utf8');
  // gen_random_uuid is a core PostgreSQL function. PGlite does not ship pgcrypto.
  await pg.exec(source.replace('create extension if not exists pgcrypto;',''));
},60000);
beforeEach(async()=>{
  await pg.exec('truncate sessions,admin_credentials,profiles,settings,raffles,reservations,tickets,payment_attempts,receipts,receipt_emails,email_preferences,audit_log,incidents,app_signal,login_limits restart identity cascade; insert into app_signal values(true,0);');
  for(const [role,id]of Object.entries(ids)){
    await query('insert into profiles(id,first_name,last_name,role) values($1::uuid,$2,$3,$4)',[id,role,'Prueba',role==='admin'?'admin':['seller','other'].includes(role)?'seller':'buyer']);
  }
  await query('insert into settings(id,organizer_id) values(true,$1::uuid)',[ids.admin]);
});
afterAll(async()=>{await pg?.close();});

describe('Reservas y roles',()=>{
  it('crea exactamente 00–99 y permite una sola rifa activa',async()=>{
    await raffle();expect((await query('select * from tickets')).length).toBe(100);
    await expect(raffle()).rejects.toThrow('Primero cerrá');
  });
  it('dos operaciones que compiten por el mismo número: solo una gana',async()=>{
    const r=await raffle();
    const results=await Promise.allSettled([reserve(ids.buyer,r.id,[7]),reserve(ids.buyer2,r.id,[7])]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await query("select value,status from tickets where status='reserved'")).toEqual([{value:7,status:'reserved'}]);
  });
  it('rechaza todo el grupo si un solo número ya está reservado',async()=>{
    const r=await raffle();await reserve(ids.buyer,r.id,[7]);
    await expect(reserve(ids.buyer2,r.id,[7,8])).rejects.toThrow('Otro celular');
    expect((await query('select status from tickets where value=8'))[0].status).toBe('free');
  });
  it('limita cantidad, duplicados y rango en la base',async()=>{
    const r=await raffle();for(const nums of [[],[1,1],[1,2,3,4,5,6],[-1],[100]])await expect(reserve(ids.buyer,r.id,nums)).rejects.toThrow('distintos');
  });
  it('los compradores no pueden cobrar ni cancelar reservas ajenas',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[1]);
    await expect(cmd(ids.buyer2,'cancel',{reservation_id:res.id,numbers:[1],request_id:randomUUID()})).rejects.toThrow('otro comprador');
    await expect(cmd(ids.buyer,'manual_pay',{reservation_id:res.id,numbers:[1],request_id:randomUUID(),seller_id:ids.seller,method:'cash'})).rejects.toThrow('Solo vendedores');
  });
  it('vendedor cobra una reserva ajena, atribuye venta y registra quién cobró',async()=>{
    const r=await raffle();const res=await reserve(ids.seller,r.id,[4,5]);
    await expect(cmd(ids.other,'cancel',{reservation_id:res.id,numbers:[4],request_id:randomUUID()})).rejects.toThrow('propias reservas');
    const request_id=randomUUID();const body={reservation_id:res.id,numbers:[4,5],request_id,seller_id:ids.seller,method:'cash'};
    const receipt=await cmd(ids.other,'manual_pay',body);expect(receipt.seller_id).toBe(ids.seller);expect(receipt.confirmed_by).toBe(ids.other);
    expect((await cmd(ids.other,'manual_pay',body)).id).toBe(receipt.id);
    expect(await query('select count(*)::int as total from receipts')).toEqual([{total:1}]);
    await expect(reserve(ids.buyer,r.id,[4])).rejects.toThrow('Otro celular');
  });
  it('un admin habilita y revoca vendedores, sin elevar a otro admin',async()=>{
    await expect(cmd(ids.buyer,'set_role',{profile_id:ids.buyer2,role:'seller'})).rejects.toThrow('Solo el admin');
    await cmd(ids.admin,'set_role',{profile_id:ids.buyer2,role:'seller'});
    expect((await query('select role from profiles where id=$1',[ids.buyer2]))[0].role).toBe('seller');
    await expect(cmd(ids.admin,'set_role',{profile_id:ids.admin,role:'buyer'})).rejects.toThrow('No se puede');
    await expect(cmd(ids.admin,'set_role',{profile_id:ids.buyer,role:'admin'})).rejects.toThrow('Rol inválido');
  });
  it('nombres iguales crean identidades distintas; registro repetido conserva el rol',async()=>{
    const a=randomUUID(),b=randomUUID();
    await cmd(a,'register',{first_name:'Juan',last_name:'Pérez'});await cmd(b,'register',{first_name:'Juan',last_name:'Pérez'});
    const list=await query('select id,code from profiles where first_name=$1',['Juan']);expect(list).toHaveLength(2);expect(list[0].code).not.toBe(list[1].code);
    await cmd(ids.seller,'register',{first_name:'Otro',last_name:'Nombre'});expect((await query('select role from profiles where id=$1',[ids.seller]))[0].role).toBe('seller');
  });
  it('un precio nuevo no modifica el importe de una reserva anterior',async()=>{
    const r=await raffle();const first=await reserve(ids.buyer,r.id,[1]);
    await cmd(ids.admin,'update_price',{raffle_id:r.id,price_cents:200000});
    const second=await reserve(ids.buyer2,r.id,[2]);
    expect(first.unit_price_cents).toBe(150000);expect(second.unit_price_cents).toBe(200000);
    expect((await checkout(first)).amount_cents).toBe(150000);
  });
  it('bloquea lectura privada y funciones de servicio para un rol sin credenciales privadas',async()=>{
    await pg.exec('set role visitor');
    try{await expect(query('select * from profiles')).rejects.toThrow('permission denied');await expect(cmd(ids.admin,'new_raffle',{})).rejects.toThrow('permission denied');await expect(query('select * from app_signal')).rejects.toThrow('permission denied');}finally{await pg.exec('reset role');}
  });
});

describe('Cobros, vencimientos y comprobantes',()=>{
  it('no admite reservas comunes en los últimos tres días, sí venta cobrada',async()=>{
    const r=await raffle(2);await expect(reserve(ids.buyer,r.id,[1])).rejects.toThrow('últimos 3 días');
    const receipt=await reserve(ids.seller,r.id,[2],{direct_paid:true,method:'cash',seller_id:ids.other});
    expect(receipt.method).toBe('cash');expect((await query('select status from tickets where value=2'))[0].status).toBe('paid');
    const res=await reserve(ids.buyer,r.id,[3],{checkout:true});expect(new Date(res.expires_at).getTime()-Date.now()).toBeLessThanOrEqual(900000);
  });
  it('pago aprobado genera un comprobante y webhook duplicado no repite la venta',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[7,23,81]);const a=await checkout(res);
    const receipt=await pay(a);expect(receipt.numbers).toEqual([7,23,81]);expect(receipt.amount_cents).toBe(450000);expect(receipt.seller_id).toBe(ids.admin);
    expect((await pay(a)).id).toBe(receipt.id);expect(await query('select count(*)::int as total from receipts')).toEqual([{total:1}]);
  });
  it('pago pendiente o rechazado protege los números hasta conciliar el checkout',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[1]);const a=await checkout(res);
    await pay(a,'123',{status:'pending'});
    await query("update reservations set expires_at=now()-interval '1 minute' where id=$1",[res.id]);
    await query('select rifa_expire()');expect((await query('select status from tickets where value=1'))[0].status).toBe('reserved');
    await pay(a,'124',{status:'rejected'});await query('select rifa_expire()');expect((await query('select status from tickets where value=1'))[0].status).toBe('reserved');
    await expect(cmd(ids.admin,'manual_pay',{reservation_id:res.id,numbers:[1],request_id:randomUUID(),seller_id:ids.admin,method:'cash'})).rejects.toThrow('pago en curso');
  });
  it('un pago con importe, moneda, receptor o entorno distinto no acredita',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[1]);const a=await checkout(res);
    expect((await pay(a,'wrong',{collector:'different'})).incident).toBe('payment_mismatch');
    expect(await query('select * from receipts')).toHaveLength(0);expect((await query('select status from tickets where value=1'))[0].status).toBe('reserved');
  });
  it('libera impagos sin checkout y un pago tardío nunca roba números reasignados',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[9]);const a=await checkout(res);
    await query("update payment_attempts set status='expired' where id=$1",[a.id]);await query("update reservations set expires_at=now()-interval '1 minute' where id=$1",[res.id]);
    await query('select rifa_expire()');const newer=await reserve(ids.buyer2,r.id,[9]);
    expect((await pay(a,'late')).incident).toBe('late_payment');expect((await query('select reservation_id from tickets where value=9'))[0].reservation_id).toBe(newer.id);
  });
  it('pago parcial de una selección conserva los otros números reservados',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[1,2,3]);const a=await checkout(res,[1,2]);await pay(a);
    expect(await query('select value,status from tickets where value in (1,2,3) order by value')).toEqual([{value:1,status:'paid'},{value:2,status:'paid'},{value:3,status:'reserved'}]);
    expect((await query('select status from reservations where id=$1',[res.id]))[0].status).toBe('reserved');
  });
  it('correo omitido no crea envío; correo elegido crea una sola tarea',async()=>{
    const r=await raffle();let res=await reserve(ids.buyer,r.id,[1]);let a=await checkout(res);await pay(a,'a');expect(await query('select * from receipt_emails')).toHaveLength(0);
    await cmd(ids.buyer,'email_preference',{email:'buyer@example.com'});res=await reserve(ids.buyer,r.id,[2]);a=await checkout(res);await pay(a,'b');await pay(a,'b');expect(await query('select * from receipt_emails')).toHaveLength(1);
    expect(await query('select * from rifa_claim_emails()')).toHaveLength(1);expect(await query('select * from rifa_claim_emails()')).toHaveLength(0);
  });
  it('reembolso no devuelve automáticamente un número a la venta',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[1]);const a=await checkout(res);await pay(a);await pay(a,'123',{status:'refunded'});
    expect((await query('select status from tickets where value=1'))[0].status).toBe('paid');expect((await query('select kind from incidents'))[0].kind).toBe('refunded');
  });
  it('cierra al llegar el sorteo y conserva ventas al iniciar otra rifa',async()=>{
    const r=await raffle();const res=await reserve(ids.buyer,r.id,[7]);await pay(await checkout(res));await query("update raffles set draw_at=now()-interval '1 minute' where id=$1",[r.id]);await query('select rifa_expire()');
    await expect(reserve(ids.buyer,r.id,[8])).rejects.toThrow('ya no está abierta');const next=await raffle();expect(next.id).not.toBe(r.id);expect(await query('select * from receipts')).toHaveLength(1);
  });
});
