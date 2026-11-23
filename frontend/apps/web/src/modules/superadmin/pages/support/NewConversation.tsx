import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Avatar, Button, EmptyState, Field, FormModal, Icon, IconButton, MaskedInput, SearchBox, Spinner, TextInput, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useFormErrors } from '@/lib/forms';
import { avatarName, type Agenda, type AgendaContact, type SupportThread } from './types';

/**
 * Nova conversa, como no WhatsApp: a agenda (contatos salvos e conversas, usuários com celular, confirmado ou não, e cadastros
 * em andamento, um por número, em ordem alfabética), o número digitado na busca e o "Novo contato" (nome e celular).
 * Escolher abre a conversa; sem mensagens ela é só o contato, e a primeira mensagem é um modelo aprovado.
 */
const ROW = 'flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left hover:bg-muted disabled:cursor-default';

export function NewConversation({ onBack, onOpen, onOpened }: { onBack: () => void; onOpen: (id: string) => void; onOpened: (thread: SupportThread) => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(40);
  const [starting, setStarting] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '' });
  const { errors, setErrors, apiError, clear } = useFormErrors();
  const agenda = useQuery({
    queryKey: ['sa', 'support', 'contacts', q, limit],
    queryFn: ({ signal }) => api.get<Agenda>('/superadmin/support/contacts', { q: q || undefined, limit }, { signal }),
    placeholderData: keepPreviousData,
  });
  const data = agenda.data ?? { contacts: [], more: false, typed: null };

  /** Abre (ou cria) a conversa do número; com o nome, salva o contato. */
  const start = async (phone: string, name?: string): Promise<boolean> => {
    setStarting(phone);
    try {
      onOpened(await api.post<SupportThread>('/superadmin/support/conversations', { phone, name: name || undefined }));
      return true;
    } catch (e) {
      if (creating) apiError(e);
      else toast.error(errorMessage(e));
      return false;
    } finally {
      setStarting(null);
    }
  };
  const pick = (c: AgendaContact) => {
    if (c.conversationId) onOpen(c.conversationId);
    else if (c.number && !starting) void start(c.number);
  };
  const newContact = () => {
    const digits = q.replace(/\D+/g, '');
    setForm({ name: digits.length >= 8 ? '' : q.trim(), phone: digits.length >= 8 ? q.trim() : '' });
    setErrors({});
    setCreating(true);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pt-3">
        <IconButton label="Voltar para as conversas" onClick={onBack}><Icon name="arrow_back" aria-hidden /></IconButton>
        <p className="m-0 flex-1 font-normal">Nova conversa</p>
      </div>
      <div className="px-4 pt-3 pb-2">
        <SearchBox value={q} onCommit={(value) => { setLimit(40); setQ(value); }} inputLabel="Buscar na agenda" placeholder="Nome, celular ou e-mail" autoFocus />
      </div>
      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 px-2 pb-2">
        <li>
          <button type="button" onClick={newContact} className={ROW}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-action text-primary-foreground"><Icon name="person_add" aria-hidden /></span>
            <span>Novo contato</span>
          </button>
        </li>
        {data.typed && (
          <li>
            <button type="button" disabled={!!starting} aria-busy={starting === data.typed.number} onClick={() => void start(data.typed!.number)} className={cn(ROW, starting === data.typed.number && 'opacity-60')}>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-action text-primary-foreground"><Icon name="chat" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block">Conversar com <span className="whitespace-nowrap">{data.typed.phone}</span></span>
                <span className="block text-sm text-muted-foreground">Número fora da agenda</span>
              </span>
            </button>
          </li>
        )}
        {data.contacts.length > 0 && <li className="px-2 pt-4 pb-2 text-sm font-semibold text-primary-text">Contatos</li>}
        {data.contacts.map((c) => (
          <li key={c.number ?? c.bsuid ?? c.name}>
            <button type="button" disabled={!!starting} aria-busy={!!c.number && starting === c.number} onClick={() => pick(c)} className={cn(ROW, !!c.number && starting === c.number && 'opacity-60')}>
              <Avatar name={avatarName(c.name)} decorative />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{c.name}</span>
                <span className="block truncate text-sm text-muted-foreground">{[c.phone, c.detail].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          </li>
        ))}
        {data.more && <li className="p-3 text-center"><Button size="sm" variant="ghost" loading={agenda.isFetching} onClick={() => setLimit((l) => l + 40)}>Mostrar mais</Button></li>}
        {agenda.isLoading && <li><Spinner label="Carregando a agenda…" /></li>}
        {agenda.isError && <li><ErrorCard title="Não foi possível carregar a agenda." error={agenda.error} onRetry={() => void agenda.refetch()} /></li>}
      </ul>
      {agenda.isSuccess && !data.contacts.length && !data.typed && (
        <EmptyState compact illustration={q ? 'search' : 'contacts'} title={q ? 'Ninguém com esse nome ou número' : 'Agenda vazia'} description="Digite o celular com DDD para conversar com um número novo, ou salve um novo contato." />
      )}

      <FormModal
        open={creating}
        onClose={() => setCreating(false)}
        title="Novo contato"
        confirmLabel="Salvar e abrir a conversa"
        loading={!!starting && creating}
        disabled={!form.name.trim() || form.phone.replace(/\D+/g, '').length < 8}
        onConfirm={async () => { if (await start(form.phone, form.name.trim())) setCreating(false); }}
      >
        <div className="flex flex-col gap-4">
          <Field label="Nome completo" htmlFor="support-new-name" required error={errors.name}>
            <TextInput id="support-new-name" value={form.name} maxLength={120} autoComplete="off" onChange={(e) => { setForm({ ...form, name: e.target.value }); clear('name'); }} />
          </Field>
          <Field label="Celular" htmlFor="support-new-phone" required error={errors.phone} hint="Com DDD. Fora do Brasil, comece com + e o código do país.">
            <MaskedInput id="support-new-phone" mask="phoneWithDdi" type="tel" autoComplete="off" value={form.phone} placeholder="(00) 00000-0000"
              onChange={(phone) => { setForm({ ...form, phone }); clear('phone'); }} />
          </Field>
        </div>
      </FormModal>
    </div>
  );
}
