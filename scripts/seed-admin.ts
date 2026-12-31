import postgres from 'postgres';
import { randomBytes,randomUUID,scryptSync } from 'node:crypto';
import { env } from '../server/core.js';
const sql=postgres(process.env.DATABASE_URL_UNPOOLED||env('DATABASE_URL'),{max:1,ssl:{rejectUnauthorized:true}});
try{
  await sql.begin(async tx=>{
    await tx`select pg_advisory_xact_lock(1729,1)`;
    const existing=await tx`select username from public.admin_credentials where username='admin'`;
    if(existing.length){console.log('El admin ya existe; se conservó su contraseña.');return;}
    const id=randomUUID(),salt=randomBytes(32).toString('hex');
    const passwordHash=scryptSync(process.env.ADMIN_PASSWORD||'admin',salt,32).toString('hex');
    await tx`insert into public.profiles(id,first_name,last_name,role) values(${id},'Admin','Organizador','admin')`;
    await tx`insert into public.admin_credentials(username,profile_id,salt,password_hash) values('admin',${id},${salt},${passwordHash})`;
    await tx`update public.settings set organizer_id=${id} where id=true`;
    await tx`select public.rifa_signal()`;
    console.log('Admin de prueba creado; usuario admin y contraseña configurada.');
  });
}finally{await sql.end();}
