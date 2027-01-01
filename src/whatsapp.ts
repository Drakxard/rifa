export function whatsappNumber(value: string) {
  return value.replace(/[\s()+-]/g, '');
}
export function whatsappLink(phone: string, message: string) {
  const number = whatsappNumber(phone);
  if (!number && !message.trim()) return '';
  if (!/^[1-9]\d{7,14}$/.test(number)) throw new Error('Ingresá un número internacional con código de país, por ejemplo +54 9 11 1234 5678.');
  return `https://wa.me/${number}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}
export function parseWhatsapp(value: string) {
  try {
    const url = new URL(value);
    const phone = url.hostname === 'wa.me' ? url.pathname.slice(1) : url.searchParams.get('phone') ?? '';
    const message = url.searchParams.get('text') ?? '';
    return /^[1-9]\d{7,14}$/.test(phone) ? {phone, message} : null;
  } catch { return null; }
}
