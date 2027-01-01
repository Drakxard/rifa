import { expect,it } from 'vitest';
import { parseWhatsapp,whatsappLink } from '../src/whatsapp';

it('normaliza teléfonos y codifica el texto completo sin perder símbolos',()=>{
  const message='Hola, ¿cómo pago? 15 & 20 🎉';
  const link=whatsappLink('+54 (9) 11-1234-5678',message);
  expect(new URL(link).pathname).toBe('/5491112345678');
  expect(new URL(link).searchParams.get('text')).toBe(message);
  expect(parseWhatsapp(link)).toEqual({phone:'5491112345678',message});
  expect(()=>whatsappLink('abc',message)).toThrow('internacional');
  expect(whatsappLink('','')).toBe('');
});
it('recupera mensajes de enlaces anteriores y conserva los no descomponibles',()=>{
  expect(parseWhatsapp('https://api.whatsapp.com/send?phone=5491112345678&text=Hola%20Ana')).toEqual({phone:'5491112345678',message:'Hola Ana'});
  expect(parseWhatsapp('https://wa.me/message/OLD')).toBeNull();
});
