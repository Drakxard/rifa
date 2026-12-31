import { waitUntil } from '@vercel/functions';
import type { Database } from './database.js';
import { check,mpConfigured } from './core.js';
import { deliverEmails } from './mail.js';
import { reconcileAttempt,type Attempt } from './payments.js';

export async function maintenance(client:Database){
  const started=Date.now();let reconciled=0,deferred=0;
  check(await client.rpc('rifa_expire'));
  if(mpConfigured()){
    const due:Attempt[]=check(await client.from('payment_attempts').select('*').in('status',['creating','pending']).lt('expires_at',new Date().toISOString()).order('expires_at').limit(10));
    for(const attempt of due){if(Date.now()-started>26000)break;try{await reconcileAttempt(client,attempt);reconciled++;}catch{deferred++;}}
  }
  const mail=Date.now()-started<35000?await deliverEmails(client):{deferred:true};
  await client.execute('delete from public.sessions where expires_at<now()');
  return {reconciled,deferred,mail};
}
export function scheduleMaintenance(client:Database){
  const task=(async()=>{
    const rows=await client.execute("update public.maintenance_lease set claimed_at=now() where id=true and claimed_at<now()-interval '1 minute' returning id");
    if(rows.length)await maintenance(client);
  })().catch(()=>{console.error('maintenance_deferred');});
  waitUntil(task);
}
