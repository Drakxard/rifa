import { test,expect } from '@playwright/test';
import { initialState,mockServer,users } from './fixtures';

test('flujo visual, nombre completo y vuelta atrás conservan los datos',async({page,context})=>{
  const {calls}=await mockServer(context,'seller');await page.goto('/');
  await expect(page.locator('.bottom-panel')).toHaveCount(0);
  await page.screenshot({path:'artifacts/flujo-01-grilla.png'});
  await page.getByRole('button',{name:'Número 15, libre',exact:true}).click();
  await expect(page.locator('.selection-information')).toContainText('Cantidad de números 1');
  await page.screenshot({path:'artifacts/flujo-02-seleccion.png'});
  await page.getByRole('button',{name:'Listo',exact:true}).click();
  await page.getByLabel('Nombre completo').fill('Ana María Pérez');
  await page.screenshot({path:'artifacts/flujo-03-comprador.png'});
  await page.getByRole('button',{name:'Listo',exact:true}).click();
  await page.screenshot({path:'artifacts/flujo-04-confirmacion.png'});
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect(page.getByLabel('Nombre completo')).toHaveValue('Ana María Pérez');
  await page.getByRole('button',{name:'Listo',exact:true}).click();
  await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  expect(calls.find(c=>c.action==='reserve')?.data).toMatchObject({first_name:'Ana',last_name:'María Pérez',numbers:[15]});
  await page.getByRole('button',{name:'Número 15, reservado',exact:true}).click();
  await expect(page.getByRole('button',{name:'LIBERAR NÚMERO',exact:true})).toBeVisible();
  await expect(page.locator('.reservation-information')).toContainText('RESERVADO PARA');
  await page.screenshot({path:'artifacts/flujo-05-reserva.png',style:'.toast { visibility: hidden; }'});
  await page.getByRole('button',{name:'LIBERAR NÚMERO',exact:true}).click();
  await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Número 15, libre',exact:true})).toBeVisible();
});

test('WhatsApp genera y abre exactamente el mensaje configurado',async({page,context})=>{
  const {calls}=await mockServer(context,'admin');await context.route('https://wa.me/**',r=>r.fulfill({body:'WhatsApp'}));
  await page.goto('/');await page.getByRole('button',{name:'Configuración',exact:true}).click();
  await page.getByLabel('Número internacional').fill('+54 (9) 11-1234-5678');
  const message='Hola, ¿cómo pago? 15 & 20 🎉';await page.getByLabel('Mensaje de WhatsApp').fill(message);
  await page.getByRole('button',{name:'Guardar contacto',exact:true}).click();
  expect(calls.find(c=>c.action==='settings')?.data).toEqual({whatsapp_phone:'5491112345678',whatsapp_message:message});
  await page.getByRole('button',{name:'Cerrar',exact:true}).click();
  await page.getByRole('button',{name:'Mi perfil e historial'}).click();
  await page.getByRole('button',{name:'Contactar organizador',exact:true}).click();
  await page.waitForURL('https://wa.me/**');
  expect(new URL(page.url()).searchParams.get('text')).toBe(message);
});

test('admin asigna, degrada y confirma el borrado de un perfil',async({page,context})=>{
  const {calls}=await mockServer(context,'admin');await page.goto('/');
  await page.getByRole('button',{name:'Configuración',exact:true}).click();await page.getByRole('button',{name:'Vendedores',exact:true}).click();
  await page.getByRole('textbox',{name:'Buscar perfil'}).fill('Rafael');
  await page.getByRole('button',{name:'ASIGNAR VENDEDOR',exact:true}).click();
  await page.getByRole('button',{name:'DEGRADAR VENDEDOR',exact:true}).click();
  expect(calls.filter(c=>c.action==='set_role').map(c=>c.data.role)).toEqual(['seller','buyer']);
  await page.getByRole('button',{name:'BORRAR',exact:true}).click();
  expect(calls.filter(c=>c.action==='deactivate_profile')).toHaveLength(0);
  await page.getByRole('button',{name:'Sí, borrar',exact:true}).click();
  expect(calls.find(c=>c.action==='deactivate_profile')?.data.profile_id).toBe(users.buyer.id);
  await expect(page.getByRole('button',{name:'BORRAR',exact:true})).toHaveCount(0);
});

test('admin edita primero la rifa actual y crea la siguiente después del cierre',async({page,context})=>{
  const {calls}=await mockServer(context,'admin');await page.goto('/');
  await page.getByRole('button',{name:'Configuración',exact:true}).click();
  await expect(page.locator('.settings-card').first()).toContainText('Rifa actual');
  await page.getByLabel('Nombre de la rifa').fill('Rifa actualizada');
  await page.getByLabel('Días antes del sorteo para liberar reservas').fill('2');
  await page.getByRole('button',{name:'Guardar rifa',exact:true}).click();
  expect(calls.find(c=>c.action==='update_raffle')?.data).toMatchObject({title:'Rifa actualizada',release_days:2});
  await page.getByRole('button',{name:'Nueva rifa',exact:true}).click();
  await expect(page.getByLabel('Nombre de la rifa')).toHaveCount(0);
  await expect(page.getByText('Solo puede haber una rifa activa a la vez')).toBeVisible();
  await page.getByRole('button',{name:'Cerrar rifa',exact:true}).click();await page.getByRole('button',{name:'Sí, cerrar rifa',exact:true}).click();
  await expect(page.getByLabel('Nombre de la rifa')).toBeVisible();
  await page.getByLabel('Nombre de la rifa').fill('La siguiente');await page.getByLabel('Precio por número').fill('2500');
  await page.getByLabel('Días antes del sorteo para liberar reservas').fill('0');
  await page.getByRole('button',{name:'Iniciar rifa',exact:true}).click();
  await expect(page.locator('.app-header h1')).toHaveText('La siguiente');
  expect(calls.find(c=>c.action==='new_raffle')?.data).toMatchObject({title:'La siguiente',price_cents:250000,release_days:0});
});

test('un nuevo límite pasado requiere confirmar antes de liberar reservas',async({page,context})=>{
  const {calls}=await mockServer(context,'admin');await page.goto('/');await page.getByRole('button',{name:'Configuración',exact:true}).click();
  await page.getByLabel('Días antes del sorteo para liberar reservas').fill('30');
  await page.getByRole('button',{name:'Guardar rifa',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('El nuevo límite ya pasó');
  expect(calls.filter(c=>c.action==='update_raffle')).toHaveLength(0);
  await page.getByRole('button',{name:'Guardar y liberar impagos',exact:true}).click();
  expect(calls.filter(c=>c.action==='update_raffle')).toHaveLength(1);
});

test('checkout directo sin correo y sin tareas de envío',async({page,context})=>{
  const shared=initialState();shared.raffle!.cutoff_at=new Date(Date.now()-86400000).toISOString();
  const {calls}=await mockServer(context,'buyer',shared);
  await context.route('https://www.mercadopago.com.ar/**',r=>r.fulfill({body:'Checkout'}));
  await page.goto('/');await page.getByRole('button',{name:'Número 15, libre',exact:true}).click();
  await page.getByRole('button',{name:'Listo',exact:true}).click();await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await page.waitForURL('https://www.mercadopago.com.ar/**');
  expect(calls.some(c=>c.action==='checkout')).toBe(true);
  expect(calls.some(c=>/email|receipt/.test(c.action))).toBe(false);
});

test('uno a cinco números caben en revisión, incluso en pantalla baja',async({page,context})=>{
  await mockServer(context);await page.setViewportSize({width:320,height:480});await page.goto('/');
  for(let count=1;count<=5;count++){
    await page.getByRole('button',{name:`Número ${String(count===5?6:count).padStart(2,'0')}, libre`,exact:true}).click();
    await page.getByRole('button',{name:'Listo',exact:true}).click();
    await expect(page.locator('.sphere')).toHaveCount(count);
    for(const sphere of await page.locator('.sphere').all())await expect(sphere).toBeInViewport({ratio:1});
    await expect(page.getByRole('button',{name:'Confirmar',exact:true})).toBeInViewport({ratio:1});
    await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  }
});

test('modal centrado en móvil, teclado y escritorio conserva cierre y foco',async({page,context})=>{
  await mockServer(context,'seller');await page.goto('/');await page.getByRole('button',{name:'Número 15, libre',exact:true}).click();await page.getByRole('button',{name:'Listo',exact:true}).click();
  for(const viewport of [{width:393,height:852},{width:393,height:420},{width:1280,height:900}]){
    await page.setViewportSize(viewport);
    await expect(page.getByRole('dialog')).toBeInViewport({ratio:1});
    const box=await page.getByRole('dialog').boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.y+box!.height).toBeLessThanOrEqual(viewport.height);
    expect(Math.abs(box!.x+box!.width/2-viewport.width/2)).toBeLessThan(2);
    await page.getByLabel('Nombre completo').focus();await expect(page.getByLabel('Nombre completo')).toBeFocused();
    await page.getByRole('button',{name:'Listo',exact:true}).scrollIntoViewIfNeeded();await expect(page.getByRole('button',{name:'Listo',exact:true})).toBeInViewport();
  }
  await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('bienvenida conecta el celular y conserva la conexión al recargar',async({page,context})=>{
  await mockServer(context,null);let available=false;
  await context.route('**/api?action=health',async route=>{await route.fulfill({json:{configured:available,database:'neon'}});});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Todo empieza con un número.'})).toBeVisible();
  await page.getByLabel('Dirección de la rifa').fill('http://127.0.0.1:5173');
  await page.screenshot({path:'artifacts/flujo-06-conexion.png'});
  available=true;await page.getByRole('button',{name:'Conectar celular',exact:true}).click();
  await expect(page.getByRole('heading',{name:'NÚMEROS DISPONIBLES'})).toBeVisible();
  await page.reload();await expect(page.getByRole('heading',{name:'NÚMEROS DISPONIBLES'})).toBeVisible();
});
