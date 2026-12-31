import { useState } from 'react';
import type { useRifa } from './useRifa';

export function IntegrationSettings({provider,app}:{provider:'mercadopago'|'smtp';app:ReturnType<typeof useRifa>}){
  const [open,setOpen]=useState(false);
  const onlySecret=provider==='mercadopago'&&app.state?.integrations.mpNeedsWebhookSecret;
  const saved=Boolean(app.state?.integrations.mercadoPago||onlySecret);
  const submit=async(form:HTMLFormElement)=>{
    const values=new FormData(form);const field=(name:string)=>String(values.get(name)||'');
    const data=provider==='mercadopago'?{provider,...(field('access_token')?{access_token:field('access_token')}:{}),...(field('webhook_secret')?{webhook_secret:field('webhook_secret')}:{}),...(field('collector_id')?{collector_id:field('collector_id')}:{}),...(values.has('live_mode')?{live_mode:field('live_mode')==='true'}:{})}:
      {provider,host:field('host'),port:Number(field('port')),user:field('user'),password:field('password'),from:field('from')};
    await app.mutate('configure_integration',data);form.reset();setOpen(false);app.notify('Configuración guardada para todos los celulares.');
  };
  return <>
    <button className="button secondary" onClick={()=>setOpen(!open)}>{open?'Cerrar configuración':provider==='mercadopago'?'Configurar Mercado Pago':'Configurar correo'}</button>
    {open&&<form className="stack" autoComplete="off" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;void app.run(()=>submit(form));}}>
      {provider==='mercadopago'?<>
        <p className="muted">{onlySecret?'Las credenciales de prueba ya están importadas. Completá únicamente la firma que muestra Mercado Pago en Webhooks. Los cobros se habilitan después de guardarla.':saved?'Las claves actuales quedan guardadas. Completá solo los campos que quieras reemplazar.':'Usá las credenciales de la aplicación Checkout Pro del organizador. Se guardan cifradas en el servidor.'}</p>
        {!onlySecret&&<label>Access Token<input name="access_token" type="password" autoComplete="new-password" required={!saved} placeholder={saved?'Guardado; dejá vacío para conservarlo':''} minLength={8} maxLength={500}/></label>}
        <label>Clave de firma del webhook<input name="webhook_secret" type="password" autoComplete="new-password" required={!app.state?.integrations.mercadoPago} minLength={8} maxLength={500}/></label>
        {!onlySecret&&<><label>ID de la cuenta receptora<input name="collector_id" inputMode="numeric" pattern="[0-9]{1,25}" required={!saved} placeholder={saved?'Guardado':''}/></label>
        <label>Entorno<select name="live_mode" defaultValue={app.state?.integrations.liveMode?'true':'false'}><option value="false">Pruebas</option><option value="true">Cobros reales</option></select></label></>}
        <p className="muted">Notificaciones de pagos: <span style={{overflowWrap:'anywhere'}}>{app.base}/api?action=webhook</span></p>
      </>:<>
        <p className="muted">Ingresá los datos SMTP de tu remitente. Las claves se guardan cifradas en el servidor.</p>
        <label>Servidor SMTP<input name="host" placeholder="smtp.ejemplo.com" required maxLength={253}/></label>
        <label>Puerto<select name="port" defaultValue="465"><option value="465">465 · TLS</option><option value="587">587 · STARTTLS</option></select></label>
        <label>Usuario SMTP<input name="user" required maxLength={254}/></label>
        <label>Contraseña SMTP<input name="password" type="password" autoComplete="new-password" required maxLength={500}/></label>
        <label>Correo del remitente<input name="from" type="email" required maxLength={254}/></label>
      </>}
      <button className="button" disabled={app.busy}>Guardar conexión</button>
    </form>}
  </>;
}
