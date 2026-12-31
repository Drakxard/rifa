import { AsyncLocalStorage } from 'node:async_hooks';
import { createCipheriv,createDecipheriv,randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Database } from './database.js';
import { AppError,check } from './core.js';

type Values=Record<string,string>;
const context=new AsyncLocalStorage<Values>();
export const setting=(name:string)=>context.getStore()?.[name]??process.env[name];
function key(){const value=process.env.CONFIG_ENCRYPTION_KEY;if(!value||!/^[a-f0-9]{64}$/i.test(value))throw new Error('CONFIG:Falta la clave de configuración del servidor.');return Buffer.from(value,'hex');}
export function seal(provider:string,values:Values){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(provider));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(values),'utf8'),cipher.final()]);
  return [iv,cipher.getAuthTag(),encrypted].map(b=>b.toString('base64url')).join('.');
}
export function unseal(provider:string,value:string):Values{
  const parts=value.split('.').map(s=>Buffer.from(s,'base64url'));if(parts.length!==3)throw new Error('Invalid sealed configuration');
  const decipher=createDecipheriv('aes-256-gcm',key(),parts[0]);decipher.setAAD(Buffer.from(provider));decipher.setAuthTag(parts[1]);
  return JSON.parse(Buffer.concat([decipher.update(parts[2]),decipher.final()]).toString('utf8'));
}
export async function withConfiguration<T>(client:Database,fn:()=>Promise<T>):Promise<T>{
  const rows=await client.execute('select provider,sealed from public.integration_config');
  const values:Values={};for(const row of rows)Object.assign(values,unseal(row.provider,row.sealed));
  return context.run(values,fn);
}
const secret=z.string().trim().min(8).max(500).refine(value=>!/[•…*]/.test(value),'Ingresá la clave completa, sin ocultar.');
export const integrationSchema=z.discriminatedUnion('provider',[
  z.object({provider:z.literal('mercadopago'),access_token:secret.optional(),webhook_secret:secret.optional(),collector_id:z.string().regex(/^\d{1,25}$/).optional(),live_mode:z.boolean().optional()}).strict().refine(value=>Object.keys(value).length>1),
  z.object({provider:z.literal('smtp'),host:z.string().trim().regex(/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i),port:z.union([z.literal(465),z.literal(587)]),user:z.string().trim().min(1).max(254),password:z.string().min(1).max(500),from:z.email().max(254)}).strict(),
]);
export async function configureIntegration(client:Database,actor:string,data:unknown){
  const [profile]=await client.execute('select role from public.profiles where id=$1::uuid',[actor]);
  if(profile?.role!=='admin')throw new AppError(403,'Solo el admin configura las conexiones.');
  const input=integrationSchema.parse(data);
  const [previous]=await client.execute('select sealed from public.integration_config where provider=$1',[input.provider]);
  const stored=previous?unseal(input.provider,previous.sealed):{};
  const values:Values=input.provider==='mercadopago'?{
    MP_ACCESS_TOKEN:input.access_token??stored.MP_ACCESS_TOKEN??setting('MP_ACCESS_TOKEN')??'',
    MP_WEBHOOK_SECRET:input.webhook_secret??stored.MP_WEBHOOK_SECRET??setting('MP_WEBHOOK_SECRET')??'',
    MP_COLLECTOR_ID:input.collector_id??stored.MP_COLLECTOR_ID??setting('MP_COLLECTOR_ID')??'',
    MP_LIVE_MODE:input.live_mode===undefined?(stored.MP_LIVE_MODE??setting('MP_LIVE_MODE')??'false'):String(input.live_mode),
  }:
    {SMTP_HOST:input.host,SMTP_PORT:String(input.port),SMTP_SECURE:String(input.port===465),SMTP_USER:input.user,SMTP_PASSWORD:input.password,SMTP_FROM:input.from};
  if(input.provider==='mercadopago'&&(!values.MP_ACCESS_TOKEN||!values.MP_COLLECTOR_ID))throw new AppError(400,'Primero cargá el Access Token y el ID del receptor.');
  const sealed=seal(input.provider,values);
  // Permission, pending-payment check, settings, audit and signal are atomic.
  try{await client.execute('select public.rifa_configure($1::uuid,$2,$3,$4)',[actor,input.provider,sealed,previous?.sealed??null]);}
  catch(error){check({data:null,error:{message:error instanceof Error?error.message:'Database error'}});}
  return {saved:true};
}
