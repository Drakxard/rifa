import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCheck, ChevronRight, CircleHelp, CreditCard, Hash, History as HistoryIcon, LoaderCircle, LogIn, LogOut, Mail, MessageCircle, Plus, RefreshCw, Search, Settings, ShieldCheck, Ticket as TicketIcon, Users, WifiOff, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { useRifa } from './useRifa';
import { Modal } from './Modal';
import { AdminPanel } from './AdminPanel';
import { History, NumberChips, ReceiptView } from './History';
import { dateTime, formatNumber, money, type Receipt, type Reservation } from './shared';
import { storage } from './storage';

type Dialog='account'|'register'|'login'|'admin'|'history'|'details'|'email'|'purchase'|'receipt'|'connection'|null;
type Intent='reserve'|'manual_pay'|'cancel'|'checkout';
interface Operation {intent:Intent;request_id:string;numbers:number[];reservation_id?:string;first_name?:string;last_name?:string;method?:'cash'|'mercadopago';seller_id?:string;direct_paid?:boolean;checkout?:boolean}

export function RifaApp(){
  const app=useRifa();const {state}=app;
  const [selected,setSelected]=useState<number[]>([]);const [dialog,setDialog]=useState<Dialog>(null);
  const [review,setReview]=useState<Operation|null>(null);const [pendingIntent,setPendingIntent]=useState<Intent>('reserve');
  const [firstName,setFirstName]=useState('');const [lastName,setLastName]=useState('');
  const [username,setUsername]=useState('admin');const [password,setPassword]=useState('');
  const [server,setServer]=useState('');const [connectionError,setConnectionError]=useState('');
  const [method,setMethod]=useState<'cash'|'mercadopago'>('cash');const [sellerId,setSellerId]=useState('');const [searchSeller,setSearchSeller]=useState(false);const [sellerSearch,setSellerSearch]=useState('');
  const [email,setEmail]=useState('');const [purchase,setPurchase]=useState<Reservation|null>(null);const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [emailTarget,setEmailTarget]=useState<{reservation:Reservation;numbers:number[];reviewFirst:boolean}|null>(null);
  const firstState=useRef(false);const raffleRef=useRef<string|null>(null);
  const profile=state?.profile;const staff=profile?.role==='seller'||profile?.role==='admin';const admin=profile?.role==='admin';
  const selectedTickets=state?.tickets.filter(t=>selected.includes(t.value))??[];
  const reserved=selectedTickets.length>0&&selectedTickets[0].status==='reserved';
  const reservation=state?.reservations.find(r=>r.id===selectedTickets[0]?.reservation_id);
  const serverNow=state?new Date(state.server_now).getTime():Date.now();
  const directOnly=Boolean(state?.raffle&&serverNow>=new Date(state.raffle.cutoff_at).getTime());
  const total=selected.length*(reservation?.unit_price_cents??state?.raffle?.price_cents??0);
  const canRelease=Boolean(reservation&&!reservation.payment_in_progress&&(admin||reservation.created_by===profile?.id||(!staff&&reservation.buyer_id===profile?.id)));
  const canSelect=Boolean(profile&&state?.raffle);

  useEffect(()=>{
    if(!state)return;
    if(firstState.current&&raffleRef.current!==state.raffle?.id){setSelected([]);setReview(null);setDialog(null);setPurchase(null);}
    raffleRef.current=state.raffle?.id??null;firstState.current=true;
    // A real-time update can invalidate a local selection, including while the
    // user is reviewing its spheres. Never silently confirm the changed set.
    if(selected.length&&selected.some(n=>!state.tickets.some(t=>t.value===n&&t.status!=='paid'))){
      setSelected([]);setReview(null);app.notify('Los números cambiaron de estado. La grilla está actualizada.');
    }
    if(purchase){const current=state.reservations.find(r=>r.id===purchase.id);if(current)setPurchase(current);else if(dialog==='purchase'){
      const paid=state.receipts.find(r=>r.numbers.some(n=>purchase.numbers.includes(n))&&r.raffle_id===purchase.raffle_id);
      if(paid){setReceipt(paid);setDialog('receipt');}else setDialog(null);
    }}
  // Only server snapshots should trigger reconciliation of the visible state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[state]);
  useEffect(()=>{void storage.getItem('rifa-email').then(value=>{if(value)setEmail(value);});},[]);
  useEffect(()=>{
    const onBack=(e:PopStateEvent)=>{e.preventDefault();if(review){setReview(null);return;}if(dialog){setDialog(null);return;}setSelected([]);};
    window.addEventListener('popstate',onBack);return()=>window.removeEventListener('popstate',onBack);
  },[review,dialog]);
  const close=()=>{if(!app.busy)setDialog(null);};
  const submit=(fn:()=>Promise<unknown>)=>(event:FormEvent)=>{event.preventDefault();void app.run(fn);};
  const whatsapp=async(numbers:number[],id?:string)=>{
    if(!state?.settings.whatsapp)throw new Error('El organizador todavía no agregó su WhatsApp.');
    const link=new URL(state.settings.whatsapp);
    const text=`Hola, soy ${profile?.first_name??''} ${profile?.last_name??''}. Quiero consultar por ${state.raffle?.title??'la rifa'}${numbers.length?`, números ${numbers.map(formatNumber).join(', ')}`:''}.${id?` Reserva ${id.slice(0,8).toUpperCase()}.`:''}`;
    link.searchParams.set('text',text);await app.openExternal(link.toString());
  };
  const selectNumber=(value:number)=>{
    if(!profile){setDialog('account');return;}
    const ticket=state!.tickets.find(t=>t.value===value)!;
    if(selected.includes(value)){setSelected(selected.filter(n=>n!==value));return;}
    if(ticket.status==='reserved'&&!state!.reservations.some(r=>r.id===ticket.reservation_id)){
      app.notify('Ese número está reservado por otra persona.');return;
    }
    if(selected.length===5){app.notify('Podés elegir hasta 5 números por operación.');return;}
    if(selectedTickets.length&&selectedTickets[0].status!==ticket.status){app.notify('Terminá la selección actual antes de elegir números de otro estado.');return;}
    if(ticket.status==='reserved'&&selectedTickets.length&&selectedTickets[0].reservation_id!==ticket.reservation_id){app.notify('Para cobrar juntos, elegí números de la misma reserva.');return;}
    setSelected([...selected,value].sort((a,b)=>a-b));
  };
  const openEmail=async(res:Reservation,numbers:number[],reviewFirst=false)=>{
    if(res.payment_in_progress){
      if(res.checkout_url){await app.openExternal(res.checkout_url);return;}
      throw new Error('El pago se está verificando. Esperá su actualización.');
    }
    setEmailTarget({reservation:res,numbers,reviewFirst});setDialog('email');
  };
  const executeCheckout=async(res:Reservation,numbers:number[])=>{
    const storageKey=`rifa-checkout-${res.id}-${numbers.join('-')}`;
    let request_id=await storage.getItem(storageKey);
    if(!request_id){request_id=crypto.randomUUID();await storage.setItem(storageKey,request_id);}
    const attempt=await app.mutate('checkout',{reservation_id:res.id,numbers,request_id});
    setDialog('purchase');setPurchase(res);await app.openExternal(attempt.checkout_url);
  };
  const emailChoice=async(value:string)=>{
    if(!emailTarget)return;
    if(value&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw new Error('Ingresá un correo válido o elegí Omitir.');
    await app.mutate('email_preference',{email:value});if(value)await storage.setItem('rifa-email',value);
    if(emailTarget.reviewFirst){setReview({intent:'checkout',numbers:emailTarget.numbers,reservation_id:emailTarget.reservation.id,request_id:crypto.randomUUID()});setDialog(null);}
    else await executeCheckout(emailTarget.reservation,emailTarget.numbers);
  };
  const prepare=()=>{
    if(!profile){setDialog('account');return;}
    if(!selected.length)return;
    if(reserved){
      if(!reservation)return;
      if(reservation.payment_in_progress){setPurchase(reservation);setDialog('purchase');return;}
      if(staff){setPendingIntent('manual_pay');setSellerId(profile.id);setSearchSeller(false);setMethod('cash');setDialog('details');}
      else void app.run(()=>openEmail(reservation,selected,true));
    }else if(staff){setPendingIntent('reserve');setFirstName('');setLastName('');setSellerId(profile.id);setMethod('cash');setSearchSeller(false);setDialog('details');}
    else setReview({intent:'reserve',numbers:selected,request_id:crypto.randomUUID(),checkout:directOnly});
  };
  const confirm=async()=>{
    if(!review||!state?.raffle)return;
    const operation=review;
    if(operation.intent==='checkout'){
      const res=state.reservations.find(r=>r.id===operation.reservation_id);if(!res)throw new Error('La reserva cambió. Volvé a la grilla.');
      await executeCheckout(res,operation.numbers);setReview(null);setSelected([]);return;
    }
    const action=operation.intent==='reserve'?'reserve':operation.intent;
    const payload={...operation};delete (payload as Partial<Operation>).intent;
    const result=await app.mutate(action,operation.intent==='reserve'?{...payload,raffle_id:state.raffle.id}:payload);
    setReview(null);setSelected([]);
    if(operation.intent==='reserve'&&!operation.direct_paid&&!staff){
      const res={...result,numbers:operation.numbers,payment_in_progress:false} as Reservation;setPurchase(res);setDialog('purchase');
      app.notify(directOnly?'Números apartados por 15 minutos para pagar.':'Reserva confirmada.');
      if(directOnly)await openEmail(res,operation.numbers,false);
    }else if(operation.intent==='manual_pay'||operation.direct_paid){
      setReceipt(result as Receipt);setDialog('receipt');app.notify('Pago confirmado. Los números ya están vendidos.');
    }else app.notify(operation.intent==='cancel'?'Números liberados.':'Reserva guardada.');
  };
  const connect=async()=>{setConnectionError('');try{await app.connect(server||app.base);setDialog(null);}catch(error){setConnectionError(error instanceof Error?error.message:'No se pudo conectar.');}};
  const cashOptions=<><label>Medio de pago</label><div className="segmented"><button type="button" className={method==='cash'?'active':''} onClick={()=>setMethod('cash')}>Efectivo</button><button type="button" className={method==='mercadopago'?'active':''} onClick={()=>setMethod('mercadopago')}>Mercado Pago</button></div><p className="muted tiny">{method==='cash'?'Confirmás que el dinero ya fue recibido en mano.':'Verificá que el dinero esté acreditado antes de confirmar.'}</p><label>¿A quién corresponde la venta?</label><div className="segmented"><button type="button" className={!searchSeller?'active':''} onClick={()=>{setSearchSeller(false);setSellerId(profile!.id);}}>Yo</button><button type="button" className={searchSeller?'active':''} onClick={()=>{setSearchSeller(true);setSellerId('');}}>Buscar vendedor</button></div>{searchSeller&&<div className="stack"><label className="search-field"><Search size={18}/><input aria-label="Buscar vendedor" value={sellerSearch} onChange={e=>setSellerSearch(e.target.value)} placeholder="Nombre, apellido o código"/></label><div className="seller-options">{state?.sellers.filter(s=>`${s.first_name} ${s.last_name} ${s.code}`.toLowerCase().includes(sellerSearch.toLowerCase())).map(s=><button type="button" key={s.id} className={`seller-option ${sellerId===s.id?'chosen':''}`} onClick={()=>setSellerId(s.id)}><span><strong>{s.first_name} {s.last_name}</strong><small>{s.code}</small></span>{sellerId===s.id&&<Check size={18}/>}</button>)}</div></div>}</>;

  if(!app.ready)return <div className="loading-screen"><LoaderCircle className="spin" size={30}/><p>Preparando tu rifa…</p></div>;
  if(new URLSearchParams(window.location.search).has('payment')&&!Capacitor.isNativePlatform())return <div className="connection-screen"><div className="brand-mark"><Check size={34}/></div><h1>Volvé a tu rifa</h1><p>La app consultará el resultado de tu pago. Si todavía está pendiente, tus números se mantienen protegidos.</p><a className="button" href="ar.rifa.pruebas://payment">Abrir la app</a><a className="text-button" href="/">Continuar en el navegador</a></div>;
  if(!app.base||!state)return <div className="connection-screen"><div className="brand-mark"><Hash size={34}/></div><span className="eyebrow">BIENVENIDO A RIFA</span><h1>Todo empieza con<br/>un número.</h1><p>Conectá este celular al servidor de tu rifa. Usá la misma dirección en los dos celulares.</p><form className="stack" onSubmit={submit(connect)}><label>Dirección de la rifa<input type="url" required value={server||app.base} onChange={e=>setServer(e.target.value)} placeholder="https://tu-rifa.vercel.app" autoCapitalize="off" autoCorrect="off"/></label>{(connectionError||app.problem)&&<p className="form-error" role="alert">{connectionError||app.problem}</p>}<button className="button" disabled={app.busy}>{app.busy?<LoaderCircle className="spin" size={18}/>:<ArrowRight size={18}/>}Conectar celular</button></form><small>Una conexión compartida. Tus números actualizados.</small>{app.toast&&<div className="toast" role="status">{app.toast}</div>}</div>;

  return <>
    <div className="app-shell" inert={!app.connected||!app.internet||app.busy?true:undefined}>
      <div inert={dialog?true:undefined} aria-hidden={dialog?true:undefined}>
      {review?<main className="review-screen" aria-label="Revisar números"><div className={`spheres count-${review.numbers.length}`}>{review.numbers.map(n=><div className={`sphere ${review.intent==='manual_pay'||review.direct_paid?'will-pay':''}`} key={n}>{formatNumber(n)}</div>)}</div><div className="review-actions"><button className="button secondary" onClick={()=>setReview(null)}>Cancelar</button><button className="button" onClick={()=>void app.run(confirm)}>Confirmar<Check size={20}/></button></div></main>:<>
        <header className="app-header"><div className="wordmark"><span className="brand-mini"><Hash size={23}/></span>rifa<span className="wordmark-dot">.</span></div><div className="header-right"><span className="connection-status"><span className="dot"/>En línea</span>{admin&&<button className="icon-button" aria-label="Configuración" onClick={()=>setDialog('admin')}><Settings size={22}/></button>}</div></header>
        <main className="main-content">
          {profile&&<div className="greeting"><span>Hola, {profile.first_name}</span><span className={`role-badge ${profile.role}`}>{profile.role==='admin'?<ShieldCheck size={12}/>:profile.role==='seller'?<Users size={12}/>:null}{{admin:'Admin',seller:'Vendedor',buyer:'Comprador'}[profile.role]}</span></div>}
          {state.raffle?<>
            <section className="raffle-intro"><span className="eyebrow">CADA NÚMERO, UNA POSIBILIDAD</span><h1>{state.raffle.title}</h1><div className="raffle-meta"><span>{money(state.raffle.price_cents)} <small>por número</small></span><span className="draw-date">Sorteo {dateTime(state.raffle.draw_at)}</span></div></section>
            {directOnly&&<div className="notice compact"><CreditCard size={18}/><span>Últimos días: elegí tus números y completá el pago.</span></div>}
            <section aria-label="Números de la rifa"><div className="grid-heading"><h2>{staff?'Reservá o confirmá un pago':'Elegí tus números'}</h2><span>{state.tickets.filter(t=>t.status==='free').length} libres</span></div><div className="legend"><span><i className="legend-free"/>Libre</span><span><i className="legend-reserved"/>Reservado</span><span><i className="legend-selected"/>Tu selección</span></div><div className="number-grid">{state.tickets.filter(t=>t.status!=='paid').map(t=>{
              const isSelected=selected.includes(t.value);const owned=state.reservations.some(r=>r.id===t.reservation_id);
              return <button key={t.value} className={`number-button ${t.status} ${isSelected?'selected':''} ${owned&&t.status==='reserved'?'own':''}`} aria-label={`Número ${formatNumber(t.value)}, ${t.status==='free'?'libre':'reservado'}${isSelected?', seleccionado':''}`} aria-pressed={isSelected} onClick={()=>selectNumber(t.value)}><span>{formatNumber(t.value)}</span>{isSelected?<Check className="number-state-mark" size={11}/>:owned&&t.status==='reserved'?<span className="owned-dot"/>:null}</button>;
            })}</div>{!state.tickets.some(t=>t.status!=='paid')&&<div className="empty-state"><CheckCheck size={36}/><h3>¡Todos vendidos!</h3><p>Los números pagados están guardados en el historial.</p></div>}</section>
            <p className="grid-footnote">Los vendidos se guardan en el historial.<br/>{!profile?'Identificate para reservar tus números.':'Hasta 5 números por operación.'}</p>
          </>:<div className="empty-state raffle-empty"><TicketIcon size={40}/><span className="eyebrow">UN NUEVO COMIENZO</span><h1>La próxima rifa<br/>está por llegar.</h1><p>{admin?'Iniciá una rifa desde Configuración.':'El organizador todavía no abrió una rifa. Cuando lo haga, aparecerá acá.'}</p>{admin&&<button className="button" onClick={()=>setDialog('admin')}><Plus size={18}/>Nueva rifa</button>}</div>}
        </main>
        <footer className={`bottom-panel ${selected.length?'has-selection':''}`}>
          {selected.length>0?<><div className="selection-information"><div><strong>{selected.length} {selected.length===1?'número':'números'}</strong><span>{selected.map(formatNumber).join(' · ')}</span></div><strong>{money(total)}</strong></div>{reservation&&<div className="reservation-information"><span>{staff?`${reservation.first_name} ${reservation.last_name}`:reservation.payment_in_progress?'Pago en curso':'Tu reserva'}{staff&&reservation.payment_in_progress?' · Pago en curso':''}</span>{canRelease&&<button className="text-button danger" onClick={()=>setReview({intent:'cancel',reservation_id:reservation.id,numbers:selected,request_id:crypto.randomUUID()})}>Liberar</button>}</div>}<div className="selection-actions"><button className="button secondary" onClick={()=>setSelected([])}>Cancelar</button><button className="button" onClick={prepare}>{reserved?(staff?'Confirmar pago':'Pagar'):'Listo'}<ArrowRight size={18}/></button></div></>:<div className="idle-actions"><button className="contact-action" onClick={()=>void app.run(()=>whatsapp([]))}><MessageCircle size={19}/><span>Contactar<br/><strong>vendedor</strong></span></button><button className="contact-action" onClick={()=>{if(!profile)setDialog('account');else if(!state.reservations.length)app.notify('Primero elegí y reservá tus números.');else{setPurchase(state.reservations[0]);setDialog('purchase');}}}><CreditCard size={20}/><span>Pagar con<br/><strong>Mercado Pago</strong></span></button><button className={`account-button ${profile?'logged':''}`} aria-label={profile?'Mi perfil e historial':'Iniciar sesión o registrarme'} onClick={()=>setDialog('account')}>{profile?<Check size={22}/>:<LogIn size={22}/>}</button></div>}
        </footer>
      </>}

      </div>
      {dialog&&<Modal title={{account:profile?'Tu perfil':'Bienvenido',register:'Registrarme',login:'Iniciar sesión',admin:'Configuración',history:'Historial',details:pendingIntent==='reserve'?'¿Para quién reservás?':'Confirmar cobro',email:'Tu comprobante',purchase:'Tu reserva',receipt:'Comprobante',connection:'Conectar otro servidor'}[dialog]} onClose={close} wide={dialog==='admin'}>
        {dialog==='account'&&<div className="stack">{profile?<><div className="profile-heading"><div className="avatar large">{profile.first_name.charAt(0)}{profile.last_name.charAt(0)}</div><h3>{profile.first_name} {profile.last_name}</h3><span className="role-badge">{{admin:'Admin',seller:'Vendedor',buyer:'Comprador'}[profile.role]}</span><small>Código {profile.code}</small></div><button className="menu-row" onClick={()=>setDialog('history')}><HistoryIcon size={21}/><span>Mis números e historial</span><ChevronRight size={18}/></button>{admin?<button className="menu-row" onClick={()=>void app.run(async()=>{await app.logoutAdmin();setDialog(null);setSelected([]);})}><LogOut size={21}/><span>Volver al perfil de este celular</span></button>:<button className="menu-row" onClick={()=>setDialog('login')}><ShieldCheck size={21}/><span>Iniciar como admin</span><ChevronRight size={18}/></button>}<p className="muted tiny">Este perfil está guardado en este celular. Si desinstalás la app, no se recupera ingresando el mismo nombre.</p></>:<><p className="muted">Un nombre para guardar tus números. Sin contraseñas para compradores.</p><button className="button" onClick={()=>setDialog('register')}>Registrarme<ArrowRight size={18}/></button><button className="button secondary" onClick={()=>setDialog('login')}><LogIn size={18}/>Iniciar sesión</button></>}<button className="text-button muted" onClick={()=>{setServer(app.base);setDialog('connection');}}>Cambiar conexión del celular</button></div>}
        {dialog==='register'&&<form className="stack" onSubmit={submit(async()=>{await app.register(firstName,lastName);setDialog(null);app.notify('Perfil guardado. Ya podés elegir tus números.');})}><label>Nombre<input autoComplete="given-name" value={firstName} onChange={e=>setFirstName(e.target.value)} maxLength={60} required/></label><label>Apellido<input autoComplete="family-name" value={lastName} onChange={e=>setLastName(e.target.value)} maxLength={60} required/></label><p className="muted tiny">Recordaremos tu perfil en este celular.</p><button className="button" disabled={app.busy}>Confirmar<Check size={18}/></button></form>}
        {dialog==='login'&&<form className="stack" onSubmit={submit(async()=>{await app.login(username,password);setPassword('');setSelected([]);setDialog(null);app.notify('Sesión de admin iniciada.');})}><label>Usuario<input autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required/></label><label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button className="button" disabled={app.busy}>Iniciar sesión<ArrowRight size={18}/></button></form>}
        {dialog==='admin'&&admin&&<AdminPanel state={state} app={app} onHistory={()=>setDialog('history')}/>}
        {dialog==='history'&&<History state={state} onReceipt={r=>{setReceipt(r);setDialog('receipt');}} onReservation={r=>{setPurchase(r);setDialog('purchase');}}/>}
        {dialog==='receipt'&&receipt&&<ReceiptView receipt={receipt} app={app}/>}
        {dialog==='connection'&&<form className="stack" onSubmit={submit(connect)}><p className="muted">Usá la misma dirección en ambos celulares. Los perfiles de cada servidor se conservan por separado.</p><label>Dirección del servidor<input type="url" required value={server} onChange={e=>setServer(e.target.value)}/></label>{connectionError&&<p className="form-error" role="alert">{connectionError}</p>}<button className="button">Conectar</button></form>}
        {dialog==='details'&&<form className="stack" onSubmit={e=>{e.preventDefault();if((pendingIntent==='manual_pay'||directOnly)&&!sellerId){app.notify('Seleccioná a quién corresponde la venta.');return;}setReview({intent:pendingIntent,numbers:selected,request_id:crypto.randomUUID(),...(pendingIntent==='reserve'?{first_name:firstName,last_name:lastName,direct_paid:directOnly}:{reservation_id:reservation!.id}),...((pendingIntent==='manual_pay'||directOnly)?{method,seller_id:sellerId}:{})});setDialog(null);}}><NumberChips numbers={selected}/>{pendingIntent==='reserve'&&<><label>Nombre del comprador<input value={firstName} onChange={e=>setFirstName(e.target.value)} maxLength={60} required/></label><label>Apellido del comprador<input value={lastName} onChange={e=>setLastName(e.target.value)} maxLength={60} required/></label></>}{pendingIntent==='manual_pay'&&<p className="buyer-name">{reservation?.first_name} {reservation?.last_name}</p>}{(pendingIntent==='manual_pay'||directOnly)&&cashOptions}<div className="row-between total-row"><span>{pendingIntent==='manual_pay'||directOnly?'Total recibido':'Total de la reserva'}</span><strong>{money(total)}</strong></div><button className="button">Listo<ArrowRight size={18}/></button></form>}
        {dialog==='email'&&<div className="stack"><div className="email-illustration"><Mail size={34}/></div><h3>¿Querés recibir el comprobante de tu compra por correo?</h3><p className="muted">También quedará guardado en la app cuando se confirme el pago.</p><form className="stack" onSubmit={submit(()=>emailChoice(email))}><label>Correo electrónico<input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} maxLength={254} placeholder="tu@correo.com"/></label><button className="button">Agregar correo<ArrowRight size={18}/></button></form><button className="button secondary" onClick={()=>void app.run(()=>emailChoice(''))}>Omitir</button></div>}
        {dialog==='purchase'&&purchase&&<div className="stack"><div className="notice"><TicketIcon size={20}/><span>{purchase.payment_in_progress?'Estamos esperando la confirmación del pago.':'Tus números están reservados.'}</span></div><NumberChips numbers={purchase.numbers}/><div className="row-between total-row"><span>Total</span><strong>{money(purchase.numbers.length*purchase.unit_price_cents)}</strong></div><p className="muted tiny">{purchase.first_name} {purchase.last_name}<br/>Reserva {purchase.id.slice(0,8).toUpperCase()}</p>{!staff&&<button className="button" onClick={()=>void app.run(()=>openEmail(purchase,purchase.numbers))}><CreditCard size={19}/>{purchase.payment_in_progress?'Continuar pago':'Pagar con Mercado Pago'}</button>}{staff&&<button className="button" disabled={purchase.payment_in_progress} onClick={()=>{setSelected(purchase.numbers);setPendingIntent('manual_pay');setSellerId(profile!.id);setSearchSeller(false);setDialog('details');}}>Confirmar pago</button>}<button className="button secondary" onClick={()=>void app.run(()=>whatsapp(purchase.numbers,purchase.id))}><MessageCircle size={18}/>Contactar vendedor</button>{!purchase.payment_in_progress&&(admin||purchase.created_by===profile?.id||(!staff&&purchase.buyer_id===profile?.id))&&<button className="text-button danger" onClick={()=>{setSelected(purchase.numbers);setReview({intent:'cancel',reservation_id:purchase.id,numbers:purchase.numbers,request_id:crypto.randomUUID()});setDialog(null);}}>Cancelar esta reserva</button>}<p className="muted tiny">{purchase.payment_in_progress?'No se liberarán estos números mientras el pago siga pendiente.':`Vence ${dateTime(purchase.expires_at)}.`}</p></div>}
      </Modal>}
    </div>
    {(!app.internet||!app.connected)&&<div className="offline-overlay" role="alertdialog" aria-modal="true" aria-label={!app.internet?'Sin internet':'Sin conexión'}><span className="offline-icon"><WifiOff size={33}/></span><h2>{!app.internet?'Sin internet':'No podemos conectar'}</h2><p>Esperá a recuperar la conexión.<br/>Actualizaremos los números antes de continuar.</p><button className="button" onClick={()=>void app.run(async()=>{await app.refresh();app.notify('Conexión recuperada. Números actualizados.');})}><RefreshCw size={18}/>Reintentar</button></div>}
    {app.busy&&<div className="busy-overlay" role="status" aria-label="Procesando"><LoaderCircle className="spin" size={30}/></div>}
    {app.toast&&<div className="toast" role="status">{app.toast}</div>}
  </>;
}
