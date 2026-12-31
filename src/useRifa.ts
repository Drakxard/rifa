import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { App } from '@capacitor/app';
import { Network } from '@capacitor/network';
import { getConnection, normalizeConnection, storage } from './storage';
import type { State } from './shared';

export class ApiError extends Error {constructor(message:string,public status:number){super(message);}}
export function useRifa(){
  const [base,setBase]=useState('');const [ready,setReady]=useState(false);
  const [state,setState]=useState<State|null>(null);const [problem,setProblem]=useState('');
  const [connected,setConnected]=useState(true);const [internet,setInternet]=useState(navigator.onLine);
  const [busy,setBusy]=useState(false);const [toast,setToast]=useState('');
  const [mode,setMode]=useState<'buyer'|'admin'>('buyer');
  const sessions=useRef<{buyer:string|null;admin:string|null}>({buyer:null,admin:null});
  const activeMode=useRef<'buyer'|'admin'>('buyer');const baseRef=useRef('');
  const sequence=useRef(0);const mounted=useRef(true);const pending=useRef(false);
  const revision=useRef<string|null>(null);const lastRefresh=useRef(0);const needsSync=useRef(true);const polling=useRef(false);
  const notify=useCallback((text:string)=>setToast(text),[]);
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),5000);return()=>clearTimeout(timer);},[toast]);

  const request=useCallback(async(action:string,data?:unknown,tokenOverride?:string)=>{
    const token=tokenOverride??sessions.current[activeMode.current];
    let response:Response;
    try{
      response=await fetch(`${baseRef.current}/api?action=${action}`,{
        method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},
        body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(25000),cache:'no-store',
      });
    }catch{if(mounted.current)setConnected(false);needsSync.current=true;throw new ApiError('No pudimos conectar. Revisá internet e intentá nuevamente.',0);}
    const json=await response.json().catch(()=>({error:'El servidor devolvió una respuesta no válida.'}));
    if(!response.ok){
      if(response.status===401&&action==='state'&&token){
        const namespace=btoa(baseRef.current).replace(/[^a-zA-Z0-9]/g,'');
        const expired=activeMode.current;sessions.current[expired]=null;
        await storage.removeItem(`rifa-${namespace}-${expired}`);
        if(expired==='admin'){activeMode.current='buyer';setMode('buyer');await storage.setItem(`rifa-mode-${namespace}`,'buyer');}
        needsSync.current=true;
      }
      throw new ApiError(json.error||'No se pudo completar la operación.',response.status);
    }
    return json;
  },[]);
  const refresh=useCallback(async()=>{
    const id=++sequence.current;
    try{
      const next=await request('state') as State;
      if(id===sequence.current&&mounted.current){setState(next);setConnected(true);setProblem('');lastRefresh.current=Date.now();needsSync.current=false;}
      return next;
    }catch(error){
      if(id===sequence.current&&mounted.current){setConnected(false);setProblem(error instanceof Error?error.message:'No se pudo actualizar.');}
      throw error;
    }
  },[request]);
  const connect=useCallback(async(input:string)=>{
    const address=normalizeConnection(input);
    // Sessions belong to one deployment. Never forward a token to a newly typed
    // host, nor clear a working deployment until the new one has been verified.
    const response=await fetch(`${address}/api?action=health`,{signal:AbortSignal.timeout(12000),cache:'no-store'});
    if(!response.ok)throw new Error('No se pudo conectar con ese servidor.');
    const health=await response.json();
    if(!health.configured)throw new Error('El servidor existe, pero todavía falta conectar la base de datos.');
    const namespace=btoa(address).replace(/[^a-zA-Z0-9]/g,'');
    const load=async(role:string)=>{const raw=await storage.getItem(`rifa-${namespace}-${role}`);try{return raw?JSON.parse(raw).access_token??null:null;}catch{return null;}};
    sessions.current={buyer:await load('buyer'),admin:await load('admin')};revision.current=null;needsSync.current=true;
    baseRef.current=address;setBase(address);await storage.setItem('rifa-server',address);
    const saved=await storage.getItem(`rifa-mode-${namespace}`);
    const current=saved==='admin'&&sessions.current.admin?'admin':'buyer';activeMode.current=current;setMode(current);
    setState(null);sequence.current++;setReady(true);setConnected(true);setProblem('');
    await refresh();
  },[refresh]);
  useEffect(()=>{
    mounted.current=true;
    void getConnection().then(async address=>{if(address)await connect(address);else setReady(true);}).catch(error=>{setProblem(error.message);setReady(true);});
    return()=>{mounted.current=false;};
  },[connect]);
  useEffect(()=>{
    const online=()=>{setInternet(true);if(baseRef.current)void refresh().catch(()=>{});};
    const offline=()=>{setInternet(false);setConnected(false);};
    const visible=()=>{if(!document.hidden)online();};
    window.addEventListener('online',online);window.addEventListener('offline',offline);document.addEventListener('visibilitychange',visible);
    const timer=setInterval(()=>{
      if(!baseRef.current||document.hidden||polling.current)return;
      polling.current=true;
      void (async()=>{
        const signal=await request('signal');const next=String(signal.revision);
        if(revision.current!==next||needsSync.current||Date.now()-lastRefresh.current>30000){await refresh();revision.current=next;}
      })().catch(()=>{needsSync.current=true;setConnected(false);}).finally(()=>{polling.current=false;});
    },2500);
    let removeNative:(()=>void)|undefined;
    if(Capacitor.isNativePlatform()){
      const handles=Promise.all([
        Network.addListener('networkStatusChange',status=>status.connected?online():offline()),
        App.addListener('appStateChange',status=>{if(status.isActive)online();}),
        App.addListener('appUrlOpen',()=>{void Browser.close().catch(()=>{});online();}),
      ]);
      void Network.getStatus().then(s=>{if(!s.connected)offline();});
      removeNative=()=>{void handles.then(h=>Promise.all(h.map(x=>x.remove())));};
    }
    return()=>{clearInterval(timer);window.removeEventListener('online',online);window.removeEventListener('offline',offline);document.removeEventListener('visibilitychange',visible);removeNative?.();};
  },[refresh,request]);
  const run=useCallback(async<T,>(fn:()=>Promise<T>):Promise<T|undefined>=>{
    if(pending.current)return;pending.current=true;setBusy(true);
    try{return await fn();}catch(error){notify(error instanceof Error?error.message:'No se pudo completar la operación.');return undefined;}finally{pending.current=false;setBusy(false);}
  },[notify]);
  const mutate=useCallback(async(action:string,data:unknown)=>{
    if(!connected||!internet)throw new Error('Esperá a recuperar la conexión.');
    let result:Awaited<ReturnType<typeof request>>;
    try{result=await request(action,data);}catch(error){if(error instanceof ApiError&&error.status===409)await refresh().catch(()=>{});throw error;}
    await refresh();return result;
  },[connected,internet,request,refresh]);
  const setActive=useCallback(async(next:'buyer'|'admin')=>{
    activeMode.current=next;setMode(next);setState(null);sequence.current++;
    const namespace=btoa(baseRef.current).replace(/[^a-zA-Z0-9]/g,'');await storage.setItem(`rifa-mode-${namespace}`,next);await refresh();
  },[refresh]);
  const saveSession=useCallback(async(role:'buyer'|'admin',token:string|null)=>{
    const namespace=btoa(baseRef.current).replace(/[^a-zA-Z0-9]/g,'');
    const key=`rifa-${namespace}-${role}`;
    if(token)await storage.setItem(key,JSON.stringify({access_token:token}));else await storage.removeItem(key);
    sessions.current[role]=token;
  },[]);
  const register=useCallback(async(first_name:string,last_name:string)=>{
    if(!baseRef.current)throw new Error('Primero conectá el servidor.');
    const result=await request('register',{first_name,last_name},'');
    await saveSession('buyer',result.session.access_token);await setActive('buyer');
  },[request,setActive,saveSession]);
  const login=useCallback(async(username:string,password:string)=>{
    const result=await request('login',{username,password},'');
    await saveSession('admin',result.session.access_token);await setActive('admin');
  },[request,setActive,saveSession]);
  const logoutAdmin=useCallback(async()=>{
    await request('logout',{});await saveSession('admin',null);await setActive('buyer');
  },[request,setActive,saveSession]);
  const openExternal=useCallback(async(url:string)=>{
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'||!['www.mercadopago.com.ar','wa.me','api.whatsapp.com','www.whatsapp.com'].includes(parsed.hostname))throw new Error('El enlace no es válido.');
    if(Capacitor.isNativePlatform())await Browser.open({url,toolbarColor:'#f7f8fa'});else window.location.assign(url);
  },[]);
  return {base,ready,state,problem,connected,internet,busy,toast,mode,notify,request,refresh,connect,run,mutate,register,login,logoutAdmin,openExternal};
}
