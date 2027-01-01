import { test,expect,type BrowserContext } from '@playwright/test';
import { mockServer } from './fixtures';
import type { UpdateStatus } from '../../src/updates';

const downloading:UpdateStatus={status:'downloading',version:'1.0.4',versionCode:5,downloadedBytes:1_250_000,totalBytes:2_500_000,error:''};
async function mockUpdater(context:BrowserContext,initial:UpdateStatus) {
  await context.addInitScript(value=>{
    const scope=window as unknown as {updateState:UpdateStatus;updateCalls:string[];failInstall:boolean;Capacitor:unknown};
    scope.updateState=value;scope.updateCalls=[];scope.failInstall=false;
    scope.Capacitor={PluginHeaders:[{name:'AppUpdater',methods:['check','getStatus','install'].map(name=>({name,rtype:'promise'}))}],nativePromise:async(_plugin:string,method:string)=>{
      scope.updateCalls.push(method);
      if(method==='install') {if(scope.failInstall)throw new Error('No se pudo abrir el instalador. Reintentá.');return;}
      return {...scope.updateState};
    }};
  },initial);
}

test('descarga automática muestra MB y barra; Actualizar aparece al terminar',async({page,context})=>{
  await mockServer(context);await mockUpdater(context,downloading);await page.goto('/');
  const modal=page.getByRole('dialog',{name:'Existe nueva versión'});await expect(modal).toBeVisible();
  await expect(modal.getByRole('status')).toHaveText('Descargando');
  await expect(modal.getByText('1,25 MB / 2,50 MB')).toBeVisible();
  await expect(modal.getByRole('progressbar')).toHaveAttribute('value','50');
  await expect(modal.getByRole('button',{name:'Actualizar',exact:true})).toHaveCount(0);
  await expect(modal.getByRole('button',{name:'Cerrar',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');await expect(modal).toBeVisible();
  await page.screenshot({path:'artifacts/actualizacion-descargando.png'});
  await page.evaluate(()=>{const scope=window as unknown as {updateState:UpdateStatus};scope.updateState={...scope.updateState,status:'ready',downloadedBytes:2_500_000};});
  await expect(modal.getByRole('button',{name:'Actualizar',exact:true})).toBeVisible();
  await expect(modal.getByRole('progressbar')).toHaveAttribute('value','100');
  await page.screenshot({path:'artifacts/actualizacion-lista.png'});
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {updateCalls:string[]}).updateCalls.includes('install'))).toBe(true);
});

test('sin actualización no abre modal y comprueba de nuevo al recuperar conexión',async({page,context})=>{
  await mockServer(context);await mockUpdater(context,{...downloading,status:'idle',versionCode:0});await page.goto('/');
  await expect(page.getByRole('heading',{name:'NÚMEROS DISPONIBLES'})).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Existe nueva versión'})).toHaveCount(0);
  await page.evaluate(()=>{const scope=window as unknown as {updateState:UpdateStatus};scope.updateState={...scope.updateState,status:'downloading',versionCode:5};window.dispatchEvent(new Event('online'));});
  await expect(page.getByRole('dialog',{name:'Existe nueva versión'})).toBeVisible();
});

test('fallo de descarga permite reintentar y mantiene bloqueada la app',async({page,context})=>{
  await mockServer(context);await mockUpdater(context,{...downloading,status:'error',error:'No se pudo descargar la actualización. Reintentá.'});await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('No se pudo descargar');
  await expect(page.getByRole('button',{name:'Actualizar',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Reintentar',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {updateCalls:string[]}).updateCalls.filter(c=>c==='check').length)).toBeGreaterThan(1);
  await expect(page.getByRole('button',{name:'Cerrar',exact:true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog',{name:'Existe nueva versión'})).toBeVisible();
  await expect(page.locator('#root > div').first()).toHaveAttribute('inert','');
});

test('una APK ya descargada ofrece instalar y permite reintentar el instalador',async({page,context})=>{
  await mockServer(context);await mockUpdater(context,{...downloading,status:'ready',downloadedBytes:2_500_000});await page.goto('/');
  await page.evaluate(()=>{(window as unknown as {failInstall:boolean}).failInstall=true;});
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('No se pudo abrir el instalador');
  await page.evaluate(()=>{(window as unknown as {failInstall:boolean}).failInstall=false;});
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
