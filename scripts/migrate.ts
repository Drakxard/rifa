import { readFile,readdir } from 'node:fs/promises';
import postgres from 'postgres';
import { env } from '../server/core.js';
const sql=postgres(process.env.DATABASE_URL_UNPOOLED||env('DATABASE_URL'),{max:1,ssl:{rejectUnauthorized:true}});
try{
  await sql`create table if not exists public.rifa_migrations (name text primary key, applied_at timestamptz not null default now())`;
  await sql`alter table public.rifa_migrations enable row level security`;
  const directory=new URL('../db/migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(f=>/^\d+_.+\.sql$/.test(f)).sort()){
  const name=file.replace(/\.sql$/,'');
  const applied=await sql`select name from public.rifa_migrations where name=${name}`;
  if(applied.length)console.log('La migración ya está aplicada.');
  else await sql.begin(async tx=>{
    const source=await readFile(new URL(file,directory),'utf8');
    await tx.unsafe(source);await tx`insert into public.rifa_migrations(name) values(${name})`;
    console.log(`Migración ${name} aplicada.`);
  });
  }
}finally{await sql.end();}
