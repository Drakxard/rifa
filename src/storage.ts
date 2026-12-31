import { Capacitor, registerPlugin } from '@capacitor/core';
interface SecureVaultPlugin { get(options:{key:string}):Promise<{value:string|null}>;set(options:{key:string;value:string}):Promise<void>;remove(options:{key:string}):Promise<void> }
const native=registerPlugin<SecureVaultPlugin>('SecureVault');
export const storage={
  async getItem(key:string):Promise<string|null>{return Capacitor.isNativePlatform()?(await native.get({key})).value:localStorage.getItem(key);},
  async setItem(key:string,value:string){if(Capacitor.isNativePlatform())await native.set({key,value});else localStorage.setItem(key,value);},
  async removeItem(key:string){if(Capacitor.isNativePlatform())await native.remove({key});else localStorage.removeItem(key);},
};
export async function getConnection(){return (await storage.getItem('rifa-server'))||import.meta.env.VITE_API_BASE_URL||(!Capacitor.isNativePlatform()?window.location.origin:'');}
export function normalizeConnection(input:string){
  const url=new URL(input.trim());
  if(url.protocol!=='https:'&&!(import.meta.env.DEV&&!Capacitor.isNativePlatform()&&url.protocol==='http:'))throw new Error('Usá una dirección que comience con https://');
  if(url.username||url.password||url.search||url.hash)throw new Error('Usá solamente la dirección del servidor, sin claves ni parámetros.');
  return url.origin;
}
