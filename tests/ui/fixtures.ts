import type { BrowserContext } from '@playwright/test';
import type { Profile, Reservation, State } from '../../src/shared';

export const users={
  buyer:{id:'10000000-0000-4000-8000-000000000001',first_name:'Rafael',last_name:'Pérez',role:'buyer',code:'1000000000'},
  seller:{id:'20000000-0000-4000-8000-000000000002',first_name:'Lucía',last_name:'Gómez',role:'seller',code:'2000000000'},
  other:{id:'30000000-0000-4000-8000-000000000003',first_name:'Mateo',last_name:'López',role:'seller',code:'3000000000'},
  admin:{id:'40000000-0000-4000-8000-000000000004',first_name:'Admin',last_name:'Organizador',role:'admin',code:'4000000000'},
} satisfies Record<string,Profile>;
export function session(profile:Profile){
  const expires=Math.floor(Date.now()/1000)+3600;
  const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url');
  return {access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:profile.id,exp:expires,aud:'authenticated',role:'authenticated'})}.test-signature`,refresh_token:`refresh-${profile.id}`,token_type:'bearer',expires_in:3600,expires_at:expires,user:{id:profile.id,aud:'authenticated',role:'authenticated',email:'',app_metadata:{provider:'anonymous'},user_metadata:{},created_at:new Date().toISOString(),is_anonymous:profile.role!=='admin'}};
}
export function initialState():State{
  const now=Date.now();const raffle_id='50000000-0000-4000-8000-000000000005';
  return {profile:null,raffle:{id:raffle_id,title:'Un número, un gran viaje',price_cents:200000,draw_at:new Date(now+10*86400000).toISOString(),cutoff_at:new Date(now+7*86400000).toISOString(),release_days:3,status:'active',created_at:new Date().toISOString()},tickets:Array.from({length:100},(_,value)=>({raffle_id,value,status:value===0||value===5?'paid':'free',reservation_id:null})),reservations:[],receipts:[],profiles:Object.values(users).map(p=>({...p})),sellers:[users.seller,users.other,users.admin],raffles:[],settings:{whatsapp:'https://wa.me/5491111111111',whatsapp_phone:'5491111111111',whatsapp_message:''},integrations:{mercadoPago:true,liveMode:false},summary:{cash_cents:0,mp_cents:400000,reserved:0,paid:2},incidents:[],server_now:new Date().toISOString()};
}
export async function mockServer(context:BrowserContext,role:keyof typeof users|null='buyer',shared=initialState()){
  const calls:{action:string;data:any}[]=[];
  await context.addInitScript(({profile,admin})=>{
    const base=location.origin;const ns=btoa(base).replace(/[^a-zA-Z0-9]/g,'');
    if(profile)localStorage.setItem(`rifa-${ns}-buyer`,JSON.stringify(profile));
    if(admin){localStorage.setItem(`rifa-${ns}-admin`,JSON.stringify(admin));localStorage.setItem(`rifa-mode-${ns}`,'admin');}
  },{profile:role?session(role==='admin'?users.buyer:users[role]):null,admin:role==='admin'?session(users.admin):null});
  await context.route('**/api?action=*',async route=>{
    const req=route.request();const action=new URL(req.url()).searchParams.get('action')!;
    const data=req.postDataJSON()??{};calls.push({action,data});
    const auth=req.headers().authorization;let profile:Profile|null=null;
    if(auth){try{const payload=JSON.parse(Buffer.from(auth.split('.')[1],'base64').toString());profile=Object.values(users).find(p=>p.id===payload.sub)??null;}catch{}}
    const send=(json:unknown,status=200)=>route.fulfill({json,status});
    if(action==='health'){await send({configured:true,database:'neon'});return;}
    if(action==='signal'){await send({revision:JSON.stringify(shared.tickets)+JSON.stringify(shared.profiles)+JSON.stringify(shared.settings)});return;}
    if(action==='state'){
      await send({...shared,profile,raffles:shared.raffle?[shared.raffle]:[],reservations:shared.reservations.filter(r=>profile&&(profile.role!=='buyer'||r.buyer_id===profile.id)),profiles:profile?.role==='admin'?shared.profiles:[],sellers:profile&&profile.role!=='buyer'?shared.sellers:[],receipts:shared.receipts});return;
    }
    if(action==='login'){await send(data.password==='admin'?{session:session(users.admin)}:{error:'Usuario o contraseña incorrectos.'},data.password==='admin'?200:401);return;}
    if(action==='register'){users.buyer.first_name=data.first_name;users.buyer.last_name=data.last_name;await send({session:session(users.buyer)});return;}
    if(action==='reserve'){
      const prior=shared.reservations.find(r=>(r as any).request_id===data.request_id);if(prior){await send(prior);return;}
      if(data.numbers.some((n:number)=>shared.tickets.find(t=>t.value===n)?.status!=='free')){await send({error:'Otro celular tomó uno de esos números. Revisá tu selección.'},409);return;}
      const res:Reservation={id:crypto.randomUUID(),raffle_id:shared.raffle!.id,buyer_id:profile?.role==='buyer'?profile.id:null,created_by:profile!.id,seller_id:profile?.role==='buyer'?users.admin.id:profile!.id,first_name:data.first_name??profile!.first_name,last_name:data.last_name??profile!.last_name,unit_price_cents:shared.raffle!.price_cents,status:'reserved',created_at:new Date().toISOString(),expires_at:shared.raffle!.cutoff_at,numbers:data.numbers,payment_in_progress:false};
      (res as any).request_id=data.request_id;shared.reservations.push(res);shared.tickets.forEach(t=>{if(data.numbers.includes(t.value)){t.status='reserved';t.reservation_id=res.id;}});await send(res);return;
    }
    if(action==='manual_pay'){
      const res=shared.reservations.find(r=>r.id===data.reservation_id)!;const seller=Object.values(users).find(p=>p.id===data.seller_id)!;
      const receipt={id:crypto.randomUUID(),raffle_id:res.raffle_id,raffle_title:shared.raffle!.title,first_name:res.first_name,last_name:res.last_name,numbers:data.numbers,amount_cents:data.numbers.length*res.unit_price_cents,method:data.method,paid_at:new Date().toISOString(),seller_id:seller.id,seller_name:`${seller.first_name} ${seller.last_name}`,confirmed_by:profile!.id};
      shared.receipts.unshift(receipt);shared.tickets.forEach(t=>{if(data.numbers.includes(t.value))t.status='paid';});shared.reservations=shared.reservations.filter(r=>r.id!==res.id);await send(receipt);return;
    }
    if(action==='set_role'){const person=shared.profiles.find(p=>p.id===data.profile_id)!;person.role=data.role;await send({});return;}
    if(action==='settings'){shared.settings={whatsapp_phone:data.whatsapp_phone,whatsapp_message:data.whatsapp_message,whatsapp:`https://wa.me/${data.whatsapp_phone}?text=${encodeURIComponent(data.whatsapp_message)}`};await send({});return;}
    if(action==='deactivate_profile'){shared.profiles=shared.profiles.filter(p=>p.id!==data.profile_id);await send({});return;}
    if(action==='update_raffle'){Object.assign(shared.raffle!,data,{cutoff_at:new Date(Date.parse(data.draw_at)-data.release_days*86400000).toISOString()});await send(shared.raffle);return;}
    if(action==='close_raffle'){shared.raffle=null;await send({});return;}
    if(action==='new_raffle'){shared.raffle={...data,id:crypto.randomUUID(),status:'active',created_at:new Date().toISOString(),cutoff_at:new Date(Date.parse(data.draw_at)-data.release_days*86400000).toISOString()};await send(shared.raffle);return;}
    if(action==='checkout'){await send({checkout_url:'https://www.mercadopago.com.ar/checkout/test'});return;}
    if(action==='update_price'){shared.raffle!.price_cents=data.price_cents;await send({});return;}
    if(action==='cancel'){shared.tickets.forEach(t=>{if(data.numbers.includes(t.value)){t.status='free';t.reservation_id=null;}});shared.reservations=shared.reservations.filter(r=>r.id!==data.reservation_id);await send({});return;}
    await send({});
  });
  return {shared,calls};
}
