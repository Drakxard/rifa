import { useState } from 'react';
import { CircleDollarSign, MessageCircle, Plus, Search } from 'lucide-react';
import type { Raffle, State } from './shared';
import { dateTime, money } from './shared';
import { whatsappLink, whatsappNumber } from './whatsapp';
import type { useRifa } from './useRifa';
import { IntegrationSettings } from './IntegrationSettings';

type Controller=ReturnType<typeof useRifa>;
const localDate=(iso:string)=>new Date(Date.parse(iso)-3*3600000).toISOString().slice(0,16);
function RaffleForm({raffle,app}:{raffle?:Raffle;app:Controller}) {
  const [title,setTitle]=useState(raffle?.title??'');
  const [price,setPrice]=useState(raffle?String(raffle.price_cents/100):'');
  const [draw,setDraw]=useState(localDate(raffle?.draw_at??new Date(Date.now()+10*86400000).toISOString()));
  const [days,setDays]=useState(String(raffle?.release_days??3));
  const [warning,setWarning]=useState(false);
  const cutoff=Date.parse(`${draw}:00-03:00`)-Number(days)*86400000;
  const save=async(confirmed=false)=>{
    const price_cents=Math.round(Number(price.replace(',','.'))*100),release_days=Number(days);
    if(!Number.isFinite(price_cents)||price_cents<=0)throw new Error('Ingresá un precio válido.');
    if(!Number.isInteger(release_days)||release_days<0||release_days>365)throw new Error('Ingresá entre 0 y 365 días enteros.');
    const draw_at=new Date(`${draw}:00-03:00`).toISOString();
    const changed=raffle&&(Date.parse(draw_at)!==Date.parse(raffle.draw_at)||release_days!==raffle.release_days);
    if(changed&&cutoff<=Date.now()&&!confirmed){setWarning(true);return;}
    await app.mutate(raffle?'update_raffle':'new_raffle',{...(raffle?{raffle_id:raffle.id}:{}),title,price_cents,draw_at,release_days});
    setWarning(false);app.notify(raffle?'Rifa actualizada. Las reservas conservan su precio.':'La rifa ya está abierta en todos los celulares.');
  };
  return <form className="settings-card raffle-form" onSubmit={e=>{e.preventDefault();void app.run(()=>save());}}>
    <h3>{raffle?'Rifa actual':'Nueva rifa'}</h3>
    <label>Nombre de la rifa<input value={title} onChange={e=>{setTitle(e.target.value);setWarning(false);}} maxLength={80} required/></label>
    <label>Precio por número<input inputMode="decimal" value={price} onChange={e=>{setPrice(e.target.value);setWarning(false);}} required/></label>
    <label>Fecha y hora del sorteo<input type="datetime-local" value={draw} onChange={e=>{setDraw(e.target.value);setWarning(false);}} required/><small>Horario de Argentina.</small></label>
    <label>Días antes del sorteo para liberar reservas<input type="number" min="0" max="365" step="1" value={days} onChange={e=>{setDays(e.target.value);setWarning(false);}} required/></label>
    {Number.isFinite(cutoff)&&<p>Las reservas impagas se liberan el {dateTime(new Date(cutoff).toISOString())}. Después solo se aceptan ventas con pago.</p>}
    {raffle&&<p>Los cambios de fecha y plazo actualizan las reservas impagas. Los precios acordados y los pagos en curso se conservan.</p>}
    {warning?<div className="notice warning" role="alert"><p>El nuevo límite ya pasó. Al guardar se liberarán las reservas impagas sin pagos en curso.</p><button type="button" className="button danger-button" disabled={app.busy} onClick={()=>void app.run(()=>save(true))}>Guardar y liberar impagos</button><button type="button" className="text-button" onClick={()=>setWarning(false)}>Volver</button></div>:<button className="button" disabled={app.busy}>{raffle?'Guardar rifa':'Iniciar rifa'}</button>}
  </form>;
}
export function AdminPanel({state,app,onHistory}:{state:State;app:Controller;onHistory:()=>void}) {
  const [tab,setTab]=useState<'general'|'new'|'people'>('general');
  const [search,setSearch]=useState('');const [closing,setClosing]=useState(false);const [deleting,setDeleting]=useState<string|null>(null);
  const [phone,setPhone]=useState(state.settings.whatsapp_phone);const [message,setMessage]=useState(state.settings.whatsapp_message);
  let preview='';try{preview=whatsappLink(phone,message);}catch{/* Show validation when saving. */}
  return <>
    <div className="tabs"><button className={tab==='general'?'active':''} onClick={()=>setTab('general')}>General</button><button className={tab==='people'?'active':''} onClick={()=>setTab('people')}>Vendedores</button><button className={tab==='new'?'active':''} onClick={()=>setTab('new')}>Nueva rifa</button></div>
    {tab==='general'&&<div className="stack">
      {state.raffle?<RaffleForm key={state.raffle.id} raffle={state.raffle} app={app}/>:<div className="settings-card"><h3>Rifa actual</h3><p>No hay una rifa abierta.</p><button className="button" onClick={()=>setTab('new')}><Plus size={18}/>Nueva rifa</button></div>}
      <div className="summary-grid"><div><span>Efectivo</span><strong>{money(state.summary.cash_cents)}</strong></div><div><span>Mercado Pago</span><strong>{money(state.summary.mp_cents)}</strong></div></div>
      <form className="settings-card" onSubmit={e=>{e.preventDefault();void app.run(async()=>{whatsappLink(phone,message);await app.mutate('settings',{whatsapp_phone:whatsappNumber(phone),whatsapp_message:message});app.notify('Contacto del organizador actualizado en todos los celulares.');});}}>
        <h3><MessageCircle size={18}/>Contacto del organizador</h3><label>Número internacional<input type="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+54 9 11 1234 5678" maxLength={40}/><small>Incluí el código de país.</small></label>
        <label>Mensaje de WhatsApp<textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={2000} rows={3}/></label>
        {preview&&<p className="contact-preview">Enlace generado: <a href={preview} target="_blank" rel="noreferrer">{preview}</a></p>}
        {!phone&&state.settings.whatsapp&&<p className="contact-preview">Contacto anterior: {state.settings.whatsapp}. Se conserva hasta guardar los nuevos datos.</p>}
        <button className="button secondary" disabled={app.busy}>Guardar contacto</button>
      </form>
      <div className="settings-card"><h3><CircleDollarSign size={18}/>Mercado Pago</h3><div className={`status-label ${state.integrations.mercadoPago?'good':''}`}><span className="dot"/>{state.integrations.mercadoPago?(state.integrations.liveMode?'Configurado · cobros reales':'Configurado · modo de prueba'):'Pendiente de conexión'}</div><p>El total se calcula automáticamente con los números elegidos.</p><IntegrationSettings provider="mercadopago" app={app}/></div>
      {state.incidents.length>0&&<div className="settings-card"><h3>Pagos para revisar</h3>{state.incidents.map(i=><div className="person-row" key={i.id}><div className="grow"><strong>{{late_payment:'Pago recibido después de liberar números',duplicate_charge:'Posible cobro duplicado',payment_mismatch:'Datos del pago diferentes',refunded:'Pago reembolsado',charged_back:'Contracargo'}[i.kind]??'Revisar pago'}</strong><small>{dateTime(i.created_at)} · {i.id.slice(0,8)}</small></div><button className="text-button" onClick={()=>void app.run(async()=>{await app.mutate('resolve_incident',{id:i.id});app.notify('Incidencia marcada como revisada.');})}>Revisado</button></div>)}<p>Revisá el cobro en Mercado Pago antes de marcarlo como resuelto.</p></div>}
      <button className="button secondary" onClick={onHistory}>Ver historial de rifas y cobros</button>
    </div>}
    {tab==='new'&&<div className="stack">{state.raffle?<div className="settings-card"><h3>Solo puede haber una rifa activa a la vez</h3><p>{state.raffle.title}</p>{closing?<div className="notice warning"><p>Se detendrán las ventas. El historial se conserva y los pagos en curso se seguirán verificando.</p><button className="button danger-button" disabled={app.busy} onClick={()=>void app.run(async()=>{await app.mutate('close_raffle',{raffle_id:state.raffle!.id});setClosing(false);app.notify('Rifa cerrada. Ya podés crear la siguiente.');})}>Sí, cerrar rifa</button><button className="text-button" onClick={()=>setClosing(false)}>Volver</button></div>:<button className="button danger-button" onClick={()=>setClosing(true)}>Cerrar rifa</button>}</div>:<RaffleForm app={app}/>}</div>}
    {tab==='people'&&<div className="stack"><p className="muted">Asigná vendedores a los perfiles registrados. Borrar desactiva el acceso y conserva su historial.</p><label className="search-field"><Search size={18}/><input aria-label="Buscar perfil" placeholder="Buscar por nombre o código" value={search} onChange={e=>setSearch(e.target.value)}/></label><div className="people-list">{state.profiles.filter(p=>`${p.first_name} ${p.last_name} ${p.code}`.toLowerCase().includes(search.toLowerCase())).map(p=><div className="person-row" key={p.id}><div className="grow"><strong>{p.first_name} {p.last_name}</strong><small>{p.code} · {{admin:'Admin',seller:'Vendedor',buyer:'Comprador'}[p.role]}</small></div>{p.role!=='admin'&&<div className="person-actions">{deleting===p.id?<><p>¿Borrar este perfil? Su historial se conserva.</p><button className="button danger-button" disabled={app.busy} onClick={()=>void app.run(async()=>{await app.mutate('deactivate_profile',{profile_id:p.id});setDeleting(null);app.notify('Perfil borrado. Historial conservado.');})}>Sí, borrar</button><button className="text-button" onClick={()=>setDeleting(null)}>Cancelar</button></>:<><button className="small-button danger" disabled={app.busy} onClick={()=>setDeleting(p.id)}>BORRAR</button><button className="small-button primary" disabled={app.busy} onClick={()=>void app.run(async()=>{await app.mutate('set_role',{profile_id:p.id,role:p.role==='seller'?'buyer':'seller'});app.notify(p.role==='seller'?'Permiso de vendedor retirado.':'Vendedor habilitado.');})}>{p.role==='seller'?'DEGRADAR VENDEDOR':'ASIGNAR VENDEDOR'}</button></>}</div>}</div>)}</div></div>}
  </>;
}
