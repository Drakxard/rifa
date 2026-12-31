import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AppError, check, command, db, env, mailConfigured, mpConfigured, schemas, optional, write } from '../server/core.js';
import { getState } from '../server/state.js';
import { createCheckout, reconcileAttempt, verifyWebhook, webhookPayment, type Attempt } from '../server/payments.js';
import { adminLogin, registration, authenticate, revoke } from '../server/auth.js';
import { maintenance, scheduleMaintenance } from '../server/maintenance.js';
import { withConfiguration,configureIntegration,setting } from '../server/configuration.js';

function header(req: IncomingMessage,name:string) { const value=req.headers[name]; return Array.isArray(value)?value[0]:value??''; }
function reply(res:ServerResponse,status:number,data:unknown) {
  res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data));
}
async function readBody(req:IncomingMessage & {body?:unknown}) {
  if (req.body!==undefined) {
    const text=typeof req.body==='string'?req.body:JSON.stringify(req.body);
    if (Buffer.byteLength(text)>32768) throw new AppError(413,'Solicitud demasiado grande.');
    try { return JSON.parse(text); } catch { throw new AppError(400,'Solicitud inválida.'); }
  }
  const chunks:Buffer[]=[];let size=0;
  for await (const raw of req) { const chunk=Buffer.from(raw);size+=chunk.length;if(size>32768)throw new AppError(413,'Solicitud demasiado grande.');chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString()||'{}'); } catch { throw new AppError(400,'Solicitud inválida.'); }
}
export default async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse) {
  const origin=header(req,'origin');
  const originOf=(value:string)=>{try{return new URL(value).origin;}catch{return '';}};
  const allowed=new Set(['https://localhost','capacitor://localhost',originOf(process.env.APP_URL??''),...(process.env.ALLOWED_ORIGINS??'').split(',').map(s=>originOf(s.trim()))]);
  if (process.env.NODE_ENV!=='production') { allowed.add('http://localhost:5173');allowed.add('http://127.0.0.1:5173'); }
  if (origin) {
    res.setHeader('Vary','Origin');
    if (!allowed.has(origin)) { reply(res,403,{error:'Origen no permitido.'});return; }
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  }
  if(req.method==='OPTIONS'){res.statusCode=204;res.end();return;}
  try {
    const url=new URL(req.url??'/api','https://localhost');const action=url.searchParams.get('action')??'health';
    if (action==='health') {
      if(req.method!=='GET')throw new AppError(405,'Método no permitido.');
      const configured=Boolean(process.env.DATABASE_URL);
      if(configured)check(await db().from('app_signal').select('revision').eq('id',true).single());
      reply(res,200,{configured,database:'neon',serverNow:new Date().toISOString()});return;
    }
    const client=db();
    return await withConfiguration(client,async()=>{
    if(action==='webhook'){
      if(req.method!=='POST')throw new AppError(405,'Método no permitido.');
      const payload=await readBody(req);
      const id=url.searchParams.get('data.id')??String(payload.data?.id??'');
      if(!setting('MP_WEBHOOK_SECRET')||!verifyWebhook(header(req,'x-signature'),header(req,'x-request-id'),id,env('MP_WEBHOOK_SECRET')))throw new AppError(401,'Notificación no válida.');
      if((payload.type??url.searchParams.get('type'))==='payment')await webhookPayment(client,id);
      scheduleMaintenance(client);
      reply(res,200,{received:true});return;
    }
    if(action==='maintenance'){
      if(!['GET','POST'].includes(req.method??''))throw new AppError(405,'Método no permitido.');
      const supplied=Buffer.from(header(req,'authorization'));const expected=Buffer.from(`Bearer ${env('CRON_SECRET')}`);
      if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))throw new AppError(401,'Acceso no válido.');
      reply(res,200,await maintenance(client));return;
    }
    if(action==='signal'){
      if(req.method!=='GET')throw new AppError(405,'Método no permitido.');
      check(await client.rpc('rifa_expire'));
      const signal=check(await client.from('app_signal').select('revision').eq('id',true).single());
      scheduleMaintenance(client);reply(res,200,signal);return;
    }
    if(action==='register'){
      if(req.method!=='POST')throw new AppError(405,'Método no permitido.');
      const data=schemas.register.parse(await readBody(req)) as {first_name:string;last_name:string};
      const ip=header(req,'x-vercel-forwarded-for')||header(req,'x-forwarded-for')||req.socket.remoteAddress||'local';
      if(!check(await client.rpc('rifa_login_gate',{p_key:createHash('sha256').update('register:'+ip).digest('hex')})))throw new AppError(429,'Demasiados registros. Probá de nuevo en 15 minutos.');
      reply(res,200,await registration(client,data.first_name,data.last_name));return;
    }
    if(action==='login'){
      if(req.method!=='POST')throw new AppError(405,'Método no permitido.');
      const credentials=schemas.login.parse(await readBody(req)) as {username:string;password:string};
      const ip=header(req,'x-vercel-forwarded-for')||header(req,'x-forwarded-for')||req.socket.remoteAddress||'local';
      if(!check(await client.rpc('rifa_login_gate',{p_key:createHash('sha256').update(ip).digest('hex')})))throw new AppError(429,'Demasiados intentos. Probá de nuevo en 15 minutos.');
      reply(res,200,await adminLogin(client,credentials.password));return;
    }
    let actor:string|undefined;
    const token=header(req,'authorization').replace(/^Bearer\s+/i,'');
    if(token)actor=await authenticate(client,token);
    if(action==='logout'){
      if(req.method!=='POST'||!actor)throw new AppError(401,'Acceso no válido.');
      await revoke(client,token);reply(res,200,{ok:true});return;
    }
    if(action==='state'){
      if(req.method!=='GET')throw new AppError(405,'Método no permitido.');scheduleMaintenance(client);reply(res,200,await getState(client,actor));return;
    }
    if(!actor)throw new AppError(401,'Primero registrate o iniciá sesión.');
    if(req.method!=='POST')throw new AppError(405,'Método no permitido.');
    if(action==='configure_integration'){reply(res,200,await configureIntegration(client,actor,await readBody(req)));return;}
    if(!schemas[action])throw new AppError(404,'Operación desconocida.');
    const data=schemas[action].parse(await readBody(req)) as Record<string,unknown>;
    if(action==='checkout'){reply(res,200,await createCheckout(client,actor,data));return;}
    if(action==='reconcile'){
      const attempt:Attempt=check(await client.from('payment_attempts').select('*').eq('id',data.attempt_id).single());
      const profile=optional(await client.from('profiles').select('role').eq('id',actor).maybeSingle());
      if(attempt.actor_id!==actor&&!['seller','admin'].includes(profile?.role))throw new AppError(403,'Ese pago pertenece a otro comprador.');
      reply(res,200,await reconcileAttempt(client,attempt));return;
    }
    if(action==='send_receipt'){
      const receipt=check(await client.from('receipts').select('buyer_id').eq('id',data.receipt_id).single());
      const profile=optional(await client.from('profiles').select('role').eq('id',actor).maybeSingle());
      if(receipt.buyer_id!==actor&&!['seller','admin'].includes(profile?.role))throw new AppError(403,'Ese comprobante pertenece a otra persona.');
      const existing=optional(await client.from('receipt_emails').select('status').eq('receipt_id',data.receipt_id).maybeSingle());
      if(existing?.status==='sending')throw new AppError(409,'El comprobante se está enviando.');
      write(await client.from('receipt_emails').upsert({receipt_id:data.receipt_id,email:data.email,status:'pending',retry_at:new Date().toISOString(),last_error:null},{onConflict:'receipt_id'}));
      scheduleMaintenance(client);reply(res,200,{queued:true,configured:mailConfigured()});return;
    }
    reply(res,200,await command(client,actor,action,data));
    });
  }catch(error){
    if(error instanceof z.ZodError){reply(res,400,{error:'Revisá los datos ingresados.'});return;}
    if(error instanceof AppError){reply(res,error.status,{error:error.message});return;}
    console.error('unexpected_error',{name:error instanceof Error?error.name:'Unknown'});
    reply(res,500,{error:'No pudimos completar la operación. Intentá nuevamente.'});
  }
}
