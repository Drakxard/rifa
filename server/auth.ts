import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Database } from './database.js';
import { AppError, check } from './core.js';

export const hashToken=(token:string)=>createHash('sha256').update(token).digest('hex');
const expiration=()=>new Date(Date.now()+90*86400000).toISOString();
export async function registration(client:Database,first:string,last:string){
  const token=randomBytes(32).toString('base64url');const id=randomUUID();
  // One statement commits the installation identity and its session together.
  await client.execute(`with person as (
    insert into public.profiles(id,first_name,last_name) values($1::uuid,$2,$3) returning id
  ) insert into public.sessions(token_hash,profile_id,expires_at) select $4,id,$5::timestamptz from person`,[id,first,last,hashToken(token),expiration()]);
  check(await client.rpc('rifa_signal'));
  return {session:{access_token:token}};
}
export async function adminLogin(client:Database,password:string){
  const [account]=await client.execute(`select c.*,p.role from public.admin_credentials c join public.profiles p on p.id=c.profile_id where c.username='admin'`);
  const derived=scryptSync(password,account?.salt??'missing-admin-salt',32);
  const expected=account?Buffer.from(account.password_hash,'hex'):Buffer.alloc(32);
  if(!account||expected.length!==derived.length||!timingSafeEqual(derived,expected)||account.role!=='admin')throw new AppError(401,'Usuario o contraseña incorrectos.');
  const token=randomBytes(32).toString('base64url');
  await client.execute('insert into public.sessions(token_hash,profile_id,expires_at) values($1,$2::uuid,$3::timestamptz)',[hashToken(token),account.profile_id,expiration()]);
  return {session:{access_token:token}};
}
export async function authenticate(client:Database,token:string){
  if(!/^[a-zA-Z0-9_-]{43}$/.test(token))throw new AppError(401,'Tu sesión venció. Volvé a identificarte.');
  const [session]=await client.execute(`select s.profile_id,s.last_seen_at from public.sessions s join public.profiles p on p.id=s.profile_id where s.token_hash=$1 and s.expires_at>now() and p.deactivated_at is null`,[hashToken(token)]);
  if(!session)throw new AppError(401,'Tu sesión venció. Volvé a identificarte.');
  if(Date.parse(session.last_seen_at)<Date.now()-86400000)await client.execute('update public.sessions set expires_at=$2::timestamptz,last_seen_at=now() where token_hash=$1',[hashToken(token),expiration()]);
  return session.profile_id as string;
}
export async function revoke(client:Database,token:string){await client.execute('delete from public.sessions where token_hash=$1',[hashToken(token)]);}
