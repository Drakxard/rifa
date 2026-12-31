import nodemailer from 'nodemailer';
import { setting } from './configuration.js';
import type { SendMailOptions } from 'nodemailer/lib/mailer';
import type { Database } from './database.js';
import { check, mailConfigured, write } from './core.js';

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function deliverEmails(client: Database, send?: (message: SendMailOptions)=>Promise<unknown>) {
  if (!send && !mailConfigured()) return {sent:0,pending:true};
  const transport = send ? null : nodemailer.createTransport({
    host:setting('SMTP_HOST'),port:Number(setting('SMTP_PORT') ?? 465),secure:setting('SMTP_SECURE')!=='false',
    auth:{user:setting('SMTP_USER'),pass:setting('SMTP_PASSWORD')},requireTLS:setting('SMTP_SECURE')==='false',connectionTimeout:6000,socketTimeout:8000,greetingTimeout:6000,
  });
  const queue = check(await client.rpc('rifa_claim_emails')) as {receipt_id:string;email:string;attempts:number}[];
  let sent=0;
  for (const job of queue) {
    try {
      const receipt=check(await client.from('receipts').select('*').eq('id',job.receipt_id).single());
      const numbers=receipt.numbers.map((n:number)=>String(n).padStart(2,'0')).join(' · ');
      const total=new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS'}).format(receipt.amount_cents/100);
      const text=`${receipt.raffle_title}\n\n${receipt.first_name} ${receipt.last_name}\nNúmeros pagados: ${numbers}\nTotal: ${total}\nComprobante: ${receipt.id}\n\nConservá este comprobante. No es una factura fiscal.`;
      const message={from:setting('SMTP_FROM'),to:job.email,subject:`Tus números · ${receipt.raffle_title}`,messageId:`<${receipt.id}@rifa.receipts>`,text,html:`<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px"><h1>${escapeHtml(receipt.raffle_title)}</h1><p>${escapeHtml(receipt.first_name)} ${escapeHtml(receipt.last_name)}</p><p style="font-size:32px;color:#167e57;font-weight:bold">${numbers}</p><p>Pagado · ${total}</p><p>Comprobante ${receipt.id}</p><small>No es una factura fiscal.</small></div>`};
      await (send ? send(message) : transport!.sendMail(message));
      write(await client.from('receipt_emails').update({status:'sent',sent_at:new Date().toISOString(),last_error:null}).eq('receipt_id',job.receipt_id)); sent++;
    } catch {
      // Never store provider errors that can include credentials or addresses.
      write(await client.from('receipt_emails').update({status:'pending',last_error:'No se pudo enviar. Se reintentará.',retry_at:new Date(Date.now()+Math.min(3600000,60000*2**Math.min(job.attempts,6))).toISOString()}).eq('receipt_id',job.receipt_id));
    }
  }
  return {sent};
}
