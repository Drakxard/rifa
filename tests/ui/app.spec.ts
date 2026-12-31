import { test,expect } from '@playwright/test';
import { initialState,mockServer,users } from './fixtures';

test('credenciales importadas permiten completar solo la firma del webhook',async({page,context})=>{
  const shared=initialState();shared.integrations.mercadoPago=false;shared.integrations.mpNeedsWebhookSecret=true;
  const {calls}=await mockServer(context,'admin',shared);await page.goto('/');
  await page.getByRole('button',{name:'Configuración',exact:true}).click();await page.getByRole('button',{name:'Configurar Mercado Pago',exact:true}).click();
  await expect(page.getByLabel('Access Token',{exact:true})).toHaveCount(0);
  await page.getByLabel('Clave de firma del webhook',{exact:true}).fill('complete-private-webhook-signature');
  await page.getByRole('button',{name:'Guardar conexión',exact:true}).click();
  await expect(page.getByLabel('Clave de firma del webhook',{exact:true})).toHaveCount(0);
  expect(calls.find(c=>c.action==='configure_integration')?.data).toEqual({provider:'mercadopago',webhook_secret:'complete-private-webhook-signature'});
});

test('admin configura Mercado Pago desde la app sin volver a mostrar las claves',async({page,context})=>{
  const {calls}=await mockServer(context,'admin');await page.goto('/');
  await page.getByRole('button',{name:'Configuración',exact:true}).click();
  await page.getByRole('button',{name:'Configurar Mercado Pago',exact:true}).click();
  await page.getByLabel('Access Token',{exact:true}).fill('TEST-private-access-token');
  await page.getByLabel('Clave de firma del webhook',{exact:true}).fill('test-private-webhook-secret');
  await page.getByLabel('ID de la cuenta receptora',{exact:true}).fill('12345');
  await page.getByRole('button',{name:'Guardar conexión',exact:true}).click();
  await expect(page.getByLabel('Access Token',{exact:true})).toHaveCount(0);
  expect(calls.find(c=>c.action==='configure_integration')?.data).toEqual({provider:'mercadopago',access_token:'TEST-private-access-token',webhook_secret:'test-private-webhook-secret',collector_id:'12345',live_mode:false});
});

test('grilla de cinco columnas oculta vendidos y revisa esferas con vuelta atrás',async({page,context})=>{
  await mockServer(context);await page.goto('/');
  await expect(page.getByRole('heading',{name:'Un número, un gran viaje'})).toBeVisible();
  await expect(page.locator('.number-button')).toHaveCount(98);
  await expect(page.getByRole('button',{name:/Número 00,/})).toHaveCount(0);
  for(const n of ['07','23','81'])await page.getByRole('button',{name:`Número ${n}, libre`,exact:true}).click();
  await page.getByRole('button',{name:'Listo',exact:true}).click();
  await expect(page.locator('.sphere')).toHaveText(['07','23','81']);
  await expect(page.locator('.app-header')).toHaveCount(0);
  await page.screenshot({path:'artifacts/revision-esferas.png'});
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect(page.locator('.number-button.selected')).toHaveCount(3);
  await page.getByRole('button',{name:'Listo',exact:true}).click();await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Tu reserva'})).toBeVisible();
  await expect(page.getByRole('dialog',{name:'Tu reserva'}).getByRole('button',{name:'Pagar con Mercado Pago',exact:true})).toBeVisible();
});

test('limita a cinco números por operación',async({page,context})=>{
  await mockServer(context);await page.goto('/');
  for(const n of ['01','02','03','04','06','07'])await page.getByRole('button',{name:`Número ${n}, libre`,exact:true}).click();
  await expect(page.locator('.number-button.selected')).toHaveCount(5);await expect(page.getByRole('status')).toContainText('hasta 5');
});

test('registro simple se recuerda y el icono cambia a check',async({page,context})=>{
  await mockServer(context,null);await page.goto('/');
  await page.getByRole('button',{name:'Iniciar sesión o registrarme'}).click();await page.getByRole('button',{name:'Registrarme',exact:true}).click();
  await page.getByLabel('Nombre',{exact:true}).fill('Rafael');await page.getByLabel('Apellido',{exact:true}).fill('Pérez');await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mi perfil e historial'})).toHaveClass(/logged/);
  await page.reload();await expect(page.getByText('Hola, Rafael')).toBeVisible();
});

test('vendedor reserva y cobra atribuyendo la venta mediante buscador',async({page,context})=>{
  const {calls}=await mockServer(context,'seller');await page.goto('/');
  for(const n of ['07','08'])await page.getByRole('button',{name:`Número ${n}, libre`,exact:true}).click();
  await page.getByRole('button',{name:'Listo',exact:true}).click();
  await page.getByLabel('Nombre del comprador').fill('Ana');await page.getByLabel('Apellido del comprador').fill('Pérez');
  await page.getByRole('button',{name:'Listo',exact:true}).last().click();await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await page.getByRole('button',{name:'Número 07, reservado',exact:true}).click();await page.getByRole('button',{name:'Número 08, reservado',exact:true}).click();
  await expect(page.locator('.reservation-information')).toContainText('Ana Pérez');
  await page.getByRole('button',{name:'Confirmar pago',exact:true}).click();
  await page.getByRole('button',{name:'Buscar vendedor',exact:true}).click();await page.getByRole('textbox',{name:'Buscar vendedor'}).fill('Mateo');
  await page.getByRole('button',{name:/Mateo López/}).click();await page.getByRole('button',{name:'Listo',exact:true}).click();await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Comprobante'})).toContainText('Mateo López');
  expect(calls.find(c=>c.action==='manual_pay')!.data).toMatchObject({seller_id:users.other.id,method:'cash',numbers:[7,8]});
  await page.getByRole('button',{name:'Cerrar',exact:true}).click();await expect(page.getByRole('button',{name:/Número 07,/})).toHaveCount(0);
});

test('la sesión admin conserva el perfil comprador del celular',async({page,context})=>{
  await mockServer(context);await page.goto('/');await page.getByRole('button',{name:'Mi perfil e historial'}).click();await page.getByRole('button',{name:'Iniciar como admin'}).click();
  await page.getByLabel('Contraseña').fill('admin');await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
  await expect(page.getByRole('button',{name:'Configuración',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Mi perfil e historial'}).click();await page.getByRole('button',{name:'Volver al perfil de este celular'}).click();
  await expect(page.getByText('Hola, Rafael')).toBeVisible();await expect(page.getByRole('button',{name:'Configuración',exact:true})).toHaveCount(0);
});

test('configuración y gestión de vendedores solo aparecen para admin',async({page,context})=>{
  await mockServer(context,'admin');await page.goto('/');await page.getByRole('button',{name:'Configuración',exact:true}).click();
  await page.getByRole('button',{name:'Vendedores',exact:true}).click();await page.getByRole('textbox',{name:'Buscar perfil'}).fill('Rafael');
  await expect(page.getByRole('button',{name:'Habilitar vendedor a Rafael Pérez'})).toBeVisible();
  await page.getByRole('button',{name:'General',exact:true}).click();await expect(page.getByText('Configurado · modo de prueba')).toBeVisible();
});

test('sin internet se bloquea la interacción y al reconectar actualiza',async({page,context})=>{
  const {calls}=await mockServer(context);await page.goto('/');await expect(page.locator('.number-button')).toHaveCount(98);
  await context.setOffline(true);await expect(page.getByRole('alertdialog',{name:'Sin internet'})).toBeVisible();
  await expect(page.locator('.app-shell')).toHaveAttribute('inert','');
  const before=calls.filter(c=>c.action==='reserve').length;await context.setOffline(false);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);expect(calls.filter(c=>c.action==='reserve')).toHaveLength(before);
});

test('volver de Mercado Pago con approved en la URL no acredita nada',async({page,context})=>{
  const {calls,shared}=await mockServer(context);await page.goto('/?payment=return&status=approved');
  await expect(page.getByRole('heading',{name:'Volvé a tu rifa'})).toBeVisible();
  expect(shared.receipts).toHaveLength(0);expect(calls.some(c=>c.action==='manual_pay')).toBe(false);
});

test('dos pantallas comparten estado; un conflicto no confirma otra reserva',async({browser})=>{
  const a=await browser.newContext({viewport:{width:393,height:852}}),b=await browser.newContext({viewport:{width:393,height:852}});
  try{
    const shared=initialState();await mockServer(a,'buyer',shared);await mockServer(b,'seller',shared);
    const pa=await a.newPage(),pb=await b.newPage();await Promise.all([pa.goto('http://127.0.0.1:5173/'),pb.goto('http://127.0.0.1:5173/')]);
    await pa.getByRole('button',{name:'Número 07, libre',exact:true}).click();await pb.getByRole('button',{name:'Número 07, libre',exact:true}).click();
    await pa.getByRole('button',{name:'Listo',exact:true}).click();await pb.getByRole('button',{name:'Listo',exact:true}).click();
    await pb.getByLabel('Nombre del comprador').fill('Otra');await pb.getByLabel('Apellido del comprador').fill('Persona');await pb.getByRole('button',{name:'Listo',exact:true}).last().click();
    await pa.getByRole('button',{name:'Confirmar',exact:true}).click();await pb.getByRole('button',{name:'Confirmar',exact:true}).click();
    await expect(pb.getByRole('status')).toContainText('Otro celular');expect(shared.reservations).toHaveLength(1);
    await pa.getByRole('button',{name:'Cerrar',exact:true}).click();await pa.screenshot({path:'artifacts/grilla-comprador.png'});
  }finally{await a.close();await b.close();}
});
