import type { Database } from '../server/database.js';
import { expect,it,vi } from 'vitest';
import { deliverEmails } from '../server/mail.js';
import type { SendMailOptions } from 'nodemailer/lib/mailer';

function mailClient(){
  const updates:Record<string,unknown>[]=[];
  const receipt={id:'receipt-1',raffle_title:'Rifa <del curso>',first_name:'Ana',last_name:'Pérez',numbers:[7,23],amount_cents:300000};
  const client={
    rpc:vi.fn(async()=>({data:[{receipt_id:receipt.id,email:'buyer@example.com',attempts:1}],error:null})),
    from:vi.fn(()=>({
      select:()=>({eq:()=>({single:async()=>({data:receipt,error:null})})}),
      update:(data:Record<string,unknown>)=>({eq:async()=>{updates.push(data);return {data:null,error:null};}}),
    })),
  } as unknown as Database;
  return {client,updates};
}
it('envía el comprobante escapado y registra entrega sin alterar pagos',async()=>{
  const {client,updates}=mailClient();const send=vi.fn(async(_message:SendMailOptions)=>({accepted:['buyer@example.com']}));
  expect(await deliverEmails(client,send)).toEqual({sent:1});
  expect(send.mock.calls[0][0]).toMatchObject({to:'buyer@example.com',subject:'Tus números · Rifa <del curso>'});
  expect(String(send.mock.calls[0][0].html)).toContain('Rifa &lt;del curso&gt;');
  expect(updates[0].status).toBe('sent');expect(client.from).not.toHaveBeenCalledWith('tickets');
});
it('un error SMTP mantiene el envío pendiente con reintento y no cambia el pago',async()=>{
  const {client,updates}=mailClient();const send=vi.fn(async()=>{throw new Error('connection failed with private credentials');});
  expect(await deliverEmails(client,send)).toEqual({sent:0});expect(updates[0].status).toBe('pending');
  expect(String(updates[0].last_error)).not.toContain('private credentials');expect(new Date(updates[0].retry_at as string).getTime()).toBeGreaterThan(Date.now());
  expect(client.from).not.toHaveBeenCalledWith('tickets');expect(client.from).not.toHaveBeenCalledWith('payment_attempts');
});
