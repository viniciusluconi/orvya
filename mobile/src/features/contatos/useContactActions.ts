import { router, type Href } from 'expo-router';
import { Linking } from 'react-native';
import type { MenuAction, MenuContent } from '@/components/Menu';
import { useToast } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { whatsAppNumber } from '@/features/mensagens/whatsapp';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { phoneType } from './labels';
import type { ContactListItem, Phone } from './types';

const digitsOf = (number: string) => number.replace(/\D/g, '');

/** Um item por número, com o tipo dele embaixo. */
const eachPhone = (phones: Phone[], run: (number: string) => void): MenuAction[] =>
  phones.map((phone) => ({
    label: phone.number,
    description: phoneType(phone) ?? undefined,
    onPress: () => run(phone.number),
  }));

/** Botão de ligar ou escrever: com um item, o toque já vai; com vários, a lista deles sai do botão. Sem nenhum, nada. */
export const buttonOf = (items: MenuAction[]): { onPress?: () => void; menu?: MenuContent } =>
  items.length > 1 ? { menu: { actions: items } } : { onPress: items[0]?.onPress };

/**
 * O que dá para fazer com um contato, na lista e na ficha. Falta a ação que a pessoa não pode fazer. `call`, `whatsapp` e
 * `email` trazem um item por número ou endereço, e nenhum quando o cadastro não tem o dado.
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

  const call = eachPhone(phones, (number) =>
    open(
      `tel:${number.trim().startsWith('+') ? '+' : ''}${digitsOf(number)}`,
      'Este aparelho não faz ligações.',
    ),
  );

  // Pelo Orvya, há um item só: o número ou o endereço se escolhe no formulário da mensagem.
  const whatsapp: MenuAction[] = perms.readOnly
    ? eachPhone(chats, (number) =>
        open(`https://wa.me/${whatsAppNumber(number)}`, 'Não foi possível abrir o WhatsApp.'),
      )
    : chats.length > 0
      ? [
          {
            label: 'WhatsApp',
            onPress: () => compose('whatsapp', chats.length === 1 ? chats[0].number : undefined),
          },
        ]
      : [];

  const email: MenuAction[] = perms.readOnly
    ? emails.map(({ address }) => ({
        label: address,
        onPress: () => open(`mailto:${address}`, 'Não foi possível abrir o aplicativo de e-mail.'),
      }))
    : emails.length > 0
      ? [{ label: 'E-mail', onPress: () => compose('email') }]
      : [];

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
    call,
    whatsapp,
    email,
    message: perms.readOnly ? undefined : () => compose(),
    edit:
      contact.canEdit && !perms.readOnly ? () => router.push(`/contatos/${id}/editar` as Href) : undefined,
    remove: contact.canDelete && !perms.readOnly ? remove : undefined,
  };
}
