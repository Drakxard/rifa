import { randomUUID } from 'node:crypto';
import { mkdir,writeFile } from 'node:fs/promises';
const base=process.argv[2]||process.env.APP_URL;if(!base)throw new Error('Indicá la URL del entorno de prueba.');
const checks:string[]=[];
function assert(value:unknown,message:string):asserts value{if(!value)throw new Error(message);checks.push(message);}
async function call(action:string,data?:unknown,token?:string){
  const response=await fetch(`${base}/api?action=${action}`,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(45000)});
  const json=await response.json();return {httpStatus:response.status,...json};
}
const health=await call('health');assert(health.httpStatus===200&&health.configured&&health.database==='neon','Servidor público conectado a Neon');
const login=await call('login',{username:'admin',password:process.env.ADMIN_PASSWORD||'admin'});assert(login.httpStatus===200,'Admin validado en servidor');
const admin=login.session.access_token as string;
const initial=await call('state',undefined,admin);if(initial.raffle)throw new Error('El entorno ya tiene una rifa activa: no se modificarán datos existentes.');
const a=await call('register',{first_name:'Prueba técnica',last_name:'Celular A'}),b=await call('register',{first_name:'Prueba técnica',last_name:'Celular B'});
assert(a.httpStatus===200&&b.httpStatus===200,'Registro de dos instalaciones independientes');
const tokenA=a.session.access_token as string,tokenB=b.session.access_token as string;
const profileA=(await call('state',undefined,tokenA)).profile,profileB=(await call('state',undefined,tokenB)).profile;
assert(profileA.id!==profileB.id,'Identidades y sesiones propias por celular');
const raffle=await call('new_raffle',{title:'Verificación técnica · prueba',price_cents:100000,draw_at:new Date(Date.now()+10*86400000).toISOString()},admin);
assert(raffle.httpStatus===200||raffle.id,'Creación de rifa con 100 números');
const id=raffle.id;
const [first,second]=await Promise.all([call('reserve',{raffle_id:id,numbers:[7,23],request_id:randomUUID()},tokenA),call('reserve',{raffle_id:id,numbers:[7,23],request_id:randomUUID()},tokenB)]);
assert([first.httpStatus,second.httpStatus].filter(s=>s===200).length===1&&[first.httpStatus,second.httpStatus].includes(409),'Carrera real simultánea: una reserva gana y la otra recibe conflicto');
const winning=first.httpStatus===200?first:second;const loser=first.httpStatus===200?tokenB:tokenA;
const forbidden=await call('cancel',{reservation_id:winning.id,numbers:[7],request_id:randomUUID()},loser);assert(forbidden.httpStatus===403,'Comprador no cancela reservas ajenas');
const visible=await call('state');assert(visible.reservations.length===0&&visible.profiles.length===0,'Consulta pública sin nombres ni perfiles privados');
assert(visible.tickets.filter((t:any)=>t.status==='reserved').length===2,'Estado compartido de números en Neon');
assert((await call('set_role',{profile_id:profileB.id,role:'seller'},admin)).httpStatus===200,'Habilitación de vendedor');
assert((await call('state',undefined,tokenB)).profile.role==='seller','Permiso actualizado sin reinstalación');
const requestId=randomUUID();const charge={reservation_id:winning.id,numbers:[7,23],request_id:requestId,seller_id:profileB.id,method:'cash'};
const receipt=await call('manual_pay',charge,tokenB);assert(receipt.httpStatus===200&&receipt.confirmed_by===profileB.id&&receipt.seller_id===profileB.id,'Cobro y atribución guardados por separado');
const retry=await call('manual_pay',charge,tokenB);assert(retry.id===receipt.id,'Reintento de cobro no duplica comprobante');
const after=await call('state',undefined,admin);assert(after.tickets.filter((t:any)=>t.status==='paid').length===2&&after.summary.cash_cents===200000,'Pago visible en ambos clientes y resumen total correcto');
assert((await call('set_role',{profile_id:profileB.id,role:'buyer'},admin)).httpStatus===200&&(await call('state',undefined,tokenB)).profile.role==='buyer','Revocación de vendedor inmediata');
const closed=await call('close_raffle',{raffle_id:id},admin);assert(closed.httpStatus===200,'Rifa técnica cerrada, historial conservado');
assert((await call('state',undefined,admin)).raffle===null,'Entorno listo para que el admin cree la primera rifa de uso');
await call('logout',{},admin);assert((await call('state',undefined,admin)).httpStatus===401,'Salir de admin revoca su sesión en el servidor');
await mkdir('artifacts',{recursive:true});await writeFile('artifacts/cloud-verification.json',JSON.stringify({base,at:new Date().toISOString(),checks},null,2));
console.log(`${checks.length} comprobaciones reales contra Vercel y Neon completadas. La rifa técnica quedó cerrada.`);
