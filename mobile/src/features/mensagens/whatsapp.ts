import { Linking } from 'react-native';
import { confirm } from '@/lib/dialogs';

/** Número no formato do WhatsApp, com a mesma regra do servidor: 10 ou 11 dígitos são do Brasil; sem DDD, `null`. */
export function whatsAppNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length >= 12 && digits.length <= 15 ? digits : null;
}

/** Abre a conversa no WhatsApp, ou no navegador de quem não o tem. A mensagem já registrada não se perde se falhar. */
export async function openConversation(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    const again = await confirm({
      title: 'Abrir o WhatsApp',
      message: 'A mensagem foi registrada. Abra a conversa para enviar.',
      confirmLabel: 'Abrir conversa',
    });
    if (again) await Linking.openURL(url).catch(() => undefined);
  }
}
