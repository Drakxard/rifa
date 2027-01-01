import { registerPlugin } from '@capacitor/core';

export interface UpdateStatus {
  status:'idle'|'checking'|'downloading'|'ready'|'error';
  version:string;versionCode:number;downloadedBytes:number;totalBytes:number;error:string;
}
export interface UpdateClient {
  check():Promise<UpdateStatus>;
  getStatus():Promise<UpdateStatus>;
  install():Promise<void>;
}
export const updater=registerPlugin<UpdateClient>('AppUpdater');
export const emptyUpdate:UpdateStatus={status:'idle',version:'',versionCode:0,downloadedBytes:0,totalBytes:0,error:''};
export const updatePercent=(state:UpdateStatus)=>state.totalBytes>0?Math.max(0,Math.min(100,Math.floor(state.downloadedBytes/state.totalBytes*100))):0;
export const megabytes=(bytes:number)=>`${(Math.max(0,bytes)/1_000_000).toLocaleString('es-AR',{minimumFractionDigits:2,maximumFractionDigits:2})} MB`;
