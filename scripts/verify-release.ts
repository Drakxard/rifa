import { createHash } from 'node:crypto';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { parseWhatsapp } from '../src/whatsapp.js';

const base=process.argv[2]||process.env.APP_URL;
if(!base)throw new Error('Indicá la URL del despliegue.');
const checks:string[]=[];
function assert(ok:unknown,message:string):asserts ok {if(!ok)throw new Error(message);checks.push(message);}
async function call(action:string,data?:unknown,token?:string){
  const response=await fetch(`${base}/api?action=${action}`,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(45000)});
  return {status:response.status,body:await response.json()};
}
const health=await call('health');assert(health.status===200&&health.body.configured,'API pública conectada a la base');
const publicState=await call('state');assert(publicState.status===200,'Estado público disponible');
assert(!publicState.body.profile&&!publicState.body.profiles.length&&!publicState.body.reservations.length&&!publicState.body.receipts.length,'Estado público sin información privada');
assert(typeof publicState.body.settings.whatsapp_phone==='string'&&typeof publicState.body.settings.whatsapp_message==='string','Contacto estructurado disponible');
assert(!('mail' in publicState.body.integrations),'Correo retirado del estado');
if(publicState.body.raffle)assert(Number.isInteger(publicState.body.raffle.release_days),'Rifa incluye días configurables');
const denied=await call('deactivate_profile',{profile_id:crypto.randomUUID()});assert(denied.status===401,'Administración protegida');
const login=await call('login',{username:'admin',password:process.env.ADMIN_PASSWORD||'admin'});
assert(login.status===200,'Acceso admin validado');const token=login.body.session.access_token;
try {
  const state=await call('state',undefined,token);assert(state.status===200&&state.body.profile.role==='admin','Estado admin disponible');
  if(state.body.settings.whatsapp){const parsed=parseWhatsapp(state.body.settings.whatsapp);if(parsed)assert(parsed.message===state.body.settings.whatsapp_message,'Mensaje del organizador conservado');}
  for(const action of ['email_preference','send_receipt'])assert((await call(action,{},token)).status===404,`Operación ${action} retirada`);
} finally {await call('logout',{},token);}
const version=JSON.parse(await readFile('package.json','utf8')).version;
const local=await readFile(`artifacts/rifa-${version}.apk`);
const response=await fetch(`${base}/descargas/rifa-${version}.apk`,{signal:AbortSignal.timeout(60000)});
assert(response.status===200&&response.headers.get('content-type')?.includes('android.package-archive'),'Descarga APK disponible');
const remote=Buffer.from(await response.arrayBuffer());const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
assert(hash(remote)===hash(local),'APK publicada idéntica a la firmada');
const manifestResponse=await fetch(`${base}/updates/android.json`,{cache:'no-store'});
assert(manifestResponse.status===200&&manifestResponse.headers.get('cache-control')?.includes('no-store'),'Manifiesto de actualización disponible sin caché');
const manifest=await manifestResponse.json();
const localManifest=JSON.parse(await readFile('public/updates/android.json','utf8'));
assert(JSON.stringify(manifest)===JSON.stringify(localManifest),'Manifiesto publicado coincide con la versión local');
assert(manifest.version===version&&manifest.applicationId==='ar.rifa.pruebas'&&manifest.sha256===hash(local)&&manifest.size===local.length,'Versión, tamaño y hash de actualización correctos');
await mkdir('artifacts',{recursive:true});
await writeFile(`artifacts/rifa-${version}.apk.sha256`,`${hash(local)}  rifa-${version}.apk\n`);
await writeFile('artifacts/release-verification.json',JSON.stringify({base,version,at:new Date().toISOString(),checks,sha256:hash(local)},null,2));
console.log(`${checks.length} verificaciones del despliegue completadas. APK ${version} verificada.`);
