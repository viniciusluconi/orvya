import { router, type Href } from 'expo-router';
import { Linking } from 'react-native';
import { useToast } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { whatsAppNumber } from '@/features/mensagens/whatsapp';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm, showMenu } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { joined, phoneType } from './labels';
import type { ContactListItem, Phone } from './types';

const digitsOf = (number: string) => number.replace(/\D/g, '');

/** Com um item, vai direto; com vários, pergunta qual. */
function pick<T>(items: T[], label: (item: T) => string, title: string, run: (item: T) => void) {
  if (items.length === 1) run(items[0]);
  else
    showMenu(
      items.map((item) => ({ label: label(item), onPress: () => run(item) })),
      { title },
    );
}

const phoneLabel = (phone: Phone) => joined(phone.number, phoneType(phone));

/**
 * O que dá para fazer com um contato, na lista e na ficha. Falta a ação que a pessoa não pode fazer ou para a qual o
 * cadastro não tem o dado.
 */
export function useContactActions(contact: ContactListItem) {
  const perms = usePerms();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const { id, name } = contact;
  const phones = contact.phones.filter(({ type, number }) => type !== 'FAX' && digitsOf(number));
  const chats = phones.filter(({ number }) => whatsAppNumber(number));
  const emails = contact.emails.filter(({ address }) => address);
  const open = (url: string, failure: string) => void Linking.openURL(url).catch(() => toast.error(failure));
  // Mensagens passam pelo Orvya, que as guarda no histórico. Só para consulta, nada pode ser gravado: abre o aplicativo.
  const compose = (canal?: string, para?: string) =>
    openForm('/contatos/mensagem', { contact: { id, label: name } }, { canal, para });

  const restore = async () => {
    const notice = toast.loading('Restaurando…');
    try {
      await api.post(`/trash/CONTACT/${id}/restore`);
      void refresh('contacts');
      toast.success(`"${name}" foi restaurado.`, { id: notice });
    } catch (error) {
      toast.error(error, { id: notice });
    }
  };

  const call = () =>
    pick(phones, phoneLabel, 'Ligar', ({ number }) =>
      open(
        `tel:${number.trim().startsWith('+') ? '+' : ''}${digitsOf(number)}`,
        'Este aparelho não faz ligações.',
      ),
    );

  const whatsapp = () =>
    perms.readOnly
      ? pick(chats, phoneLabel, 'WhatsApp', ({ number }) =>
          open(`https://wa.me/${whatsAppNumber(number)}`, 'Não foi possível abrir o WhatsApp.'),
        )
      : compose('whatsapp', chats.length === 1 ? chats[0].number : undefined);

  const email = () =>
    perms.readOnly
      ? pick(
          emails,
          ({ address }) => address,
          'E-mail',
          ({ address }) => open(`mailto:${address}`, 'Não foi possível abrir o aplicativo de e-mail.'),
        )
      : compose('email');

  /** `true` quando excluiu. */
  const remove = async () => {
    const sure = await confirm({
      title: 'Excluir contato',
      message: `Confirma a exclusão do contato ${name}? Contatos vinculados a processos ativos não podem ser excluídos.`,
      confirmLabel: 'Excluir',
      destructive: true,
    });
    if (!sure) return false;
    const notice = toast.loading('Excluindo contato…');
    try {
      await api.del(`/contacts/${id}`);
      void refresh('contacts');
      toast.success('O contato foi excluído.', {
        id: notice,
        action: { label: 'Desfazer', onPress: () => void restore() },
      });
      return true;
    } catch (error) {
      toast.error(error, { id: notice });
      return false;
    }
  };

  return {
    call: phones.length ? call : undefined,
    whatsapp: chats.length ? whatsapp : undefined,
    email: emails.length ? email : undefined,
    message: perms.readOnly ? undefined : () => compose(),
    edit:
      contact.canEdit && !perms.readOnly ? () => router.push(`/contatos/${id}/editar` as Href) : undefined,
    remove: contact.canDelete && !perms.readOnly ? remove : undefined,
  };
}
