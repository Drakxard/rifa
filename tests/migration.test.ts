import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect,it } from 'vitest';

it('actualiza una base con datos previos sin perder identidades, reservas, ventas o colas históricas',async()=>{
  const pg=new PGlite();
  try {
    for(const file of ['001_rifa.sql','002_integrations.sql','003_configuration_updates.sql'])await pg.exec((await readFile(new URL(`../db/migrations/${file}`,import.meta.url),'utf8')).replace('create extension if not exists pgcrypto;',''));
    const admin=crypto.randomUUID(),buyer=crypto.randomUUID();
    await pg.query("insert into profiles(id,first_name,last_name,role) values($1,'Admin','Anterior','admin'),($2,'Ana','Pérez','buyer')",[admin,buyer]);
    await pg.query('update settings set organizer_id=$1,whatsapp=$2',[admin,'https://wa.me/5491112345678?text=Hola%20Ana']);
    const cmd=async(actor:string,action:string,data:unknown)=>(await pg.query<{result:any}>('select rifa_command($1::uuid,$2,$3::jsonb) result',[actor,action,JSON.stringify(data)])).rows[0].result;
    const raffle=await cmd(admin,'new_raffle',{title:'Anterior',price_cents:1200,draw_at:new Date(Date.now()+10*86400000).toISOString()});
    await cmd(buyer,'email_preference',{email:'old@example.com'});
    const reservation=await cmd(buyer,'reserve',{raffle_id:raffle.id,numbers:[1,2],request_id:crypto.randomUUID()});
    await cmd(admin,'manual_pay',{reservation_id:reservation.id,numbers:[1],request_id:crypto.randomUUID(),method:'cash',seller_id:admin});
    const before=(await pg.query('select id,numbers,amount_cents,first_name,last_name from receipts')).rows;
    expect((await pg.query('select * from receipt_emails')).rows).toHaveLength(1);
    await pg.exec(await readFile(new URL('../db/migrations/004_app_flow.sql',import.meta.url),'utf8'));
    expect((await pg.query('select id,numbers,amount_cents,first_name,last_name from receipts')).rows).toEqual(before);
    expect((await pg.query('select * from receipt_emails')).rows).toHaveLength(1);
    expect((await pg.query('select * from rifa_claim_emails()')).rows).toHaveLength(0);
    expect((await pg.query('select * from profiles')).rows).toHaveLength(2);
    expect((await pg.query('select release_days from raffles')).rows).toEqual([{release_days:3}]);
    expect((await pg.query('select status,common_reservation from reservations')).rows).toEqual([{status:'reserved',common_reservation:true}]);
    expect((await pg.query<{whatsapp:string}>('select whatsapp from settings')).rows[0].whatsapp).toContain('text=Hola%20Ana');
    await cmd(admin,'manual_pay',{reservation_id:reservation.id,numbers:[2],request_id:crypto.randomUUID(),method:'cash',seller_id:admin});
    expect((await pg.query('select * from receipts')).rows).toHaveLength(2);
    expect((await pg.query('select * from receipt_emails')).rows).toHaveLength(1);
  } finally { await pg.close(); }
},60000);
