import { useEffect,useState,type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Modal } from './Modal';
import { emptyUpdate,megabytes,updater,updatePercent } from './updates';

export function AppUpdates({children}:{children:ReactNode}) {
  const [state,setState]=useState(emptyUpdate);
  const [installing,setInstalling]=useState(false);
  const [problem,setProblem]=useState('');
  useEffect(()=>{
    if(!Capacitor.isPluginAvailable('AppUpdater'))return;
    let active=true,polling=false;
    const apply=(value:typeof emptyUpdate)=>{if(active)setState(value);};
    const check=()=>{void updater.check().then(apply).catch(()=>{});};
    const resume=()=>{if(!document.hidden)check();};
    const poll=async()=>{
      if(polling||document.hidden)return;
      polling=true;try{apply(await updater.getStatus());}catch{/* Keep the last valid native state. */}finally{polling=false;}
    };
    check();
    const progress=window.setInterval(()=>void poll(),500);
    const versions=window.setInterval(()=>{if(!document.hidden)check();},5*60_000);
    document.addEventListener('visibilitychange',resume);window.addEventListener('online',resume);
    const nativeListener=Capacitor.isNativePlatform()?App.addListener('appStateChange',event=>{if(event.isActive)resume();}):null;
    return()=>{active=false;clearInterval(progress);clearInterval(versions);document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',resume);void nativeListener?.then(listener=>listener.remove()).catch(()=>{});};
  },[]);
  const visible=state.versionCode>0&&state.status!=='idle';
  useEffect(()=>{
    if(!visible||!Capacitor.isNativePlatform())return;
    const listener=App.addListener('backButton',()=>{});
    return()=>{void listener.then(handle=>handle.remove()).catch(()=>{});};
  },[visible]);
  const percent=updatePercent(state);
  const install=async()=>{
    setInstalling(true);setProblem('');
    try{await updater.install();}catch(error){setProblem(error instanceof Error?error.message:'No se pudo abrir el instalador. Reintentá.');}
    finally{setInstalling(false);}
  };
  return <>
    <div inert={visible?true:undefined} aria-hidden={visible?true:undefined}>{children}</div>
    {visible&&<div className="update-overlay"><Modal title="Existe nueva versión" dismissible={false} onClose={()=>{}}>
      <div className="update-content">
        <p className="update-stage" role="status">{state.status==='error'?'No se pudo completar la descarga':state.status==='ready'?'Descarga completa':'Descargando'}</p>
        <progress className="update-progress" aria-label="Descarga de la actualización" max="100" value={percent}/>
        <div className="update-amount"><span>{megabytes(state.downloadedBytes)} / {megabytes(state.totalBytes)}</span><strong>{percent}%</strong></div>
        {(state.error||problem)&&<p className="form-error" role="alert">{problem||state.error}</p>}
        {state.status==='ready'&&<button autoFocus className="button" disabled={installing} onClick={()=>void install()}>Actualizar</button>}
        {state.status==='error'&&<button autoFocus className="button secondary" onClick={()=>{setProblem('');void updater.check().then(setState).catch(()=>setProblem('No se pudo descargar. Reintentá.'));}}>Reintentar</button>}
      </div>
    </Modal></div>}
  </>;
}
