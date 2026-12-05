import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { EmptyState, Field, FormModal, Spinner, Textarea, useConfirm, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ApiError, api, errorMessage, qs } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { supportInboxesPath, supportReportsPath, whatsappPath } from '../../paths';
import { useSaPerms } from '../../ui';
import { OutreachDrawer } from './OutreachDrawer';
import { ConversationList } from './ConversationList';
import { ConversationThread, type ThreadBusy } from './ConversationThread';
import { NewConversation } from './NewConversation';
import { LabelsDrawer } from './LabelsDrawer';
import { QuickRepliesDrawer } from './QuickRepliesDrawer';
import { SettingsDrawer } from './SettingsDrawer';
import { SUPPORT_COUNTS_KEY } from './supportCounts';
import { TemplateDrawer } from './TemplateDrawer';
import type { ItemReactions, QuickReply, SupportCounts, SupportFilter, SupportItem, SupportLabel, SupportList, SupportThread } from './types';

const LIST_EVERY_MS = 10_000;
const THREAD_EVERY_MS = 4_000;
const PAGE = 40;

const ORDER: Record<SupportItem['kind'], number> = { in: 0, out: 1, event: 2, note: 3 };
/** `seq` é um número em texto (bigint): compara pelo tamanho e depois pelos dígitos. */
const compareSeq = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
/** Mesma ordem do servidor: hora, depois recebida, enviada e evento no mesmo instante, depois o `seq`. */
const compareItems = (a: SupportItem, b: SupportItem) => Date.parse(a.at) - Date.parse(b.at) || ORDER[a.kind] - ORDER[b.kind] || compareSeq(a.seq, b.seq);

/** Última mensagem mostrada (o cursor `after` da atualização); eventos e notas não têm `seq`. */
export function lastSeq(items: SupportItem[]): string | null {
  let last: string | null = null;
  for (const i of items) if (i.kind !== 'event' && i.kind !== 'note' && (last === null || compareSeq(i.seq, last) > 0)) last = i.seq;
  return last;
}

/**
 * Junta o que chegou à conversa da tela: itens novos pela chave, as mensagens que mudaram (`updates`) no lugar e o
 * cabeçalho sempre o mais recente. As mensagens anteriores já carregadas ficam. `full` é a resposta com as últimas
 * mensagens (abrir, assumir, devolver…); `after`, só o que é novo.
 */
export function mergeThread(current: SupportThread | null, incoming: SupportThread, mode: 'full' | 'after'): SupportThread {
  if (!current || current.conversation.id !== incoming.conversation.id) return { ...incoming, items: [...incoming.items].sort(compareItems), updates: undefined };
  const byKey = new Map<string, SupportItem>(current.items.map((i) => [i.key, i]));
  for (const i of incoming.items) byKey.set(i.key, i);
  for (const u of incoming.updates ?? []) if (byKey.has(u.key)) byKey.set(u.key, u);
  const keys = new Set(incoming.items.map((i) => i.key));
  const hasMore = mode === 'after' || current.items.some((i) => !keys.has(i.key)) ? current.hasMore : incoming.hasMore;
  return { ...incoming, items: [...byKey.values()].sort(compareItems), hasMore, updates: undefined };
}

type Action =
  | { kind: 'send'; text: string }
  | { kind: 'media'; file: File; caption: string }
  | { kind: 'contact'; name: string }
  | { kind: 'take' }
  | { kind: 'release' }
  | { kind: 'close' }
  | { kind: 'labels'; labelIds: string[] }
  | { kind: 'note'; text: string }
  | { kind: 'snooze'; until: string | null };

/**
 * Super Admin › Atendimento: as conversas do WhatsApp do Orvya e dos widgets de site e app (caixas de entrada). O chat ocupa a área toda do
 * conteúdo, sem título visível nem espaçamento (`data-full-bleed`): ficam só o menu lateral e o cabeçalho do painel.
 * Duas colunas a partir de `lg` (lista e conversa); no celular, uma de cada vez, com o botão de voltar. Sem SSE no
 * painel, a tela consulta: a lista a cada 10 s e a conversa aberta a cada 4 s, só com a aba visível, pedindo só o que é
 * novo. `?conversation=` abre a conversa (link do aviso por e-mail).
 */
export default function SupportRoute() {
  const me = useMe();
  // Só com a chave do servidor: o painel é servido antes de a API nova entrar no ar.
  const { canClients } = useSaPerms();
  if (me.features?.support !== true) return <NotFoundPage />;
  return canClients ? <SupportPage /> : <Navigate to={whatsappPath()} replace />;
}

function SupportPage() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const param = params.get('conversation');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<SupportFilter>('all');
  const [label, setLabel] = useState<string | null>(null);
  const [inbox, setInbox] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [panel, setPanel] = useState<'list' | 'new'>('list');
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [busy, setBusy] = useState<ThreadBusy>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [drawer, setDrawer] = useState<'template' | 'replies' | 'settings' | 'outreach' | 'delete' | 'labels' | null>(null);
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const current = useRef<string | null>(null);
  const threadId = thread?.conversation.id ?? null;

  const list = useQuery({
    queryKey: ['sa', 'support', 'list', q, limit, filter, label, inbox],
    queryFn: ({ signal }) => api.get<SupportList>('/superadmin/support/conversations', { q: q || undefined, limit, filter: filter === 'all' ? undefined : filter, label: label ?? undefined, inbox: inbox ?? undefined }, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_EVERY_MS,
    refetchIntervalInBackground: false,
  });
  const publish = useCallback((counts: SupportCounts) => queryClient.setQueryData(SUPPORT_COUNTS_KEY, counts), [queryClient]);
  const refreshList = useCallback(() => void queryClient.invalidateQueries({ queryKey: ['sa', 'support', 'list'] }), [queryClient]);
  useEffect(() => {
    if (list.data) publish(list.data.counts);
  }, [list.data, publish]);

  const setUrl = useCallback((id: string | null) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (id) next.set('conversation', id);
      else next.delete('conversation');
      return next;
    }, { replace: true });
  }, [setParams]);

  // ---------------------------------------------------------------- conversa aberta
  const show = useCallback((data: SupportThread, mode: 'full' | 'after') => {
    current.current = data.conversation.id;
    setThread((t) => mergeThread(t, data, mode));
    publish(data.counts);
  }, [publish]);

  const open = useCallback(async (id: string) => {
    setPanel('list');
    if (current.current === id && thread) return;
    current.current = id;
    setOpening(id);
    setThread(null);
    setUrl(id);
    try {
      const data = await api.get<SupportThread>(`/superadmin/support/conversations/${id}`);
      if (current.current !== id) return;
      show(data, 'full');
      queryClient.setQueriesData<SupportList>({ queryKey: ['sa', 'support', 'list'] }, (old) => old && { ...old, conversations: old.conversations.map((r) => (r.id === id ? { ...r, unread: 0 } : r)) });
    } catch (e) {
      if (current.current !== id) return;
      current.current = null;
      setUrl(null);
      toast.error(e instanceof ApiError && e.status === 404 ? 'Conversa não encontrada: ela pode ter sido excluída.' : errorMessage(e));
    } finally {
      setOpening((o) => (o === id ? null : o));
    }
  }, [queryClient, setUrl, show, thread, toast]);

  const back = () => {
    current.current = null;
    setThread(null);
    setUrl(null);
  };

  // Link com ?conversation= (aviso por e-mail, outra aba) abre a conversa. Só a mudança do endereço dispara: sem isso,
  // voltar para a lista (que tira o parâmetro um instante depois) abriria a conversa de novo.
  const openLatest = useRef(open);
  useLayoutEffect(() => { openLatest.current = open; });
  useEffect(() => {
    if (param && param !== current.current) void openLatest.current(param);
  }, [param]);

  /** Conversa aberta pela agenda ou pelo primeiro modelo enviado. */
  const opened = (data: SupportThread) => {
    current.current = data.conversation.id;
    setThread(null);
    show(data, 'full');
    setPanel('list');
    setUrl(data.conversation.id);
    refreshList();
  };

  // Atualização da conversa aberta: só o que é novo (`after`) e o que mudou desde a última (`since`).
  const cursor = useRef<{ id: string; after: string | null; since: string | null } | null>(null);
  useEffect(() => {
    cursor.current = thread ? { id: thread.conversation.id, after: lastSeq(thread.items), since: thread.since ?? null } : null;
  }, [thread]);
  const poll = useQuery({
    queryKey: ['sa', 'support', 'poll', threadId],
    queryFn: ({ signal }) => {
      const c = cursor.current;
      if (!c || c.id !== threadId) return null;
      return api.get<SupportThread>(`/superadmin/support/conversations/${c.id}`, { after: c.after ?? undefined, since: c.after ? (c.since ?? undefined) : undefined }, { signal });
    },
    enabled: !!threadId && !busy && !loadingOlder,
    initialData: null,
    staleTime: THREAD_EVERY_MS,
    gcTime: 0,
    refetchInterval: THREAD_EVERY_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  useEffect(() => {
    const data = poll.data;
    if (!data || data.conversation.id !== current.current) return;
    setThread((t) => (t && t.conversation.id === data.conversation.id ? mergeThread(t, data, cursor.current?.after ? 'after' : 'full') : t));
    publish(data.counts);
  }, [poll.data, publish]);

  const older = async () => {
    const t = thread;
    const first = t?.items.find((i) => i.kind !== 'event');
    if (!t || !first) return;
    setLoadingOlder(true);
    try {
      const data = await api.get<SupportThread>(`/superadmin/support/conversations/${t.conversation.id}`, { before: first.seq });
      setThread((cur) => {
        if (!cur || cur.conversation.id !== t.conversation.id) return cur;
        const keys = new Set(cur.items.map((i) => i.key));
        return { ...cur, items: [...data.items.filter((i) => !keys.has(i.key)), ...cur.items].sort(compareItems), hasMore: data.hasMore };
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoadingOlder(false);
    }
  };

  /** Ações da conversa: `send` e `media` devolvem só o que é novo; as outras, a conversa com as últimas mensagens. */
  const act = async (a: Action): Promise<string | null> => {
    const t = thread;
    if (!t) return null;
    const id = t.conversation.id;
    const path = `/superadmin/support/conversations/${id}`;
    setBusy(a.kind);
    try {
      if (a.kind === 'send') show(await api.post<SupportThread>(`${path}/messages`, { text: a.text }), 'after');
      else if (a.kind === 'note') show(await api.post<SupportThread>(`${path}/notes`, { text: a.text }), 'after');
      else if (a.kind === 'labels') show(await api.put<SupportThread>(`${path}/labels`, { labelIds: a.labelIds }), 'after');
      else if (a.kind === 'snooze') {
        show(await api.post<SupportThread>(`${path}/snooze`, { until: a.until }), 'after');
        toast.success(a.until ? 'Conversa adiada: ela volta para a fila na hora marcada, ou antes se a pessoa escrever.' : 'Conversa reativada: voltou para a fila.');
      }
      else if (a.kind === 'media') {
        const form = new FormData();
        form.append('file', a.file);
        if (a.caption.trim()) form.append('caption', a.caption.trim());
        show(await api.upload<SupportThread>(`${path}/files`, form), 'after');
      } else if (a.kind === 'contact') {
        show(await api.put<SupportThread>(`${path}/contact`, { name: a.name.trim() || null }), 'full');
        toast.success(a.name.trim() ? 'Contato salvo.' : 'O contato voltou para o nome do cadastro.');
      } else {
        show(await api.post<SupportThread>(`${path}/${a.kind}`), 'full');
        toast.success(a.kind === 'take' ? 'Você assumiu a conversa: o atendimento automático para nela.' : a.kind === 'release' ? 'Conversa devolvida para o atendimento automático.' : 'Atendimento encerrado.');
      }
      refreshList();
      return null;
    } catch (e) {
      const message = errorMessage(e);
      if (a.kind !== 'media') toast.error(message);
      // Janela fechada ou canal desligado no meio do caminho: a conversa volta a mostrar o motivo e o "Enviar modelo".
      if (e instanceof ApiError && e.code === 'SUPPORT_REPLY_BLOCKED') void api.get<SupportThread>(path).then((data) => show(data, 'full')).catch(() => undefined);
      return message;
    } finally {
      setBusy(null);
    }
  };

  const closeService = async () => {
    if (!thread) return;
    const ok = await confirm({
      title: 'Encerrar o atendimento?',
      message: thread.conversation.channel === 'WEBSITE'
        ? 'Com a avaliação ligada na caixa, a pessoa recebe no chat o pedido de nota de 1 a 5. Uma nova mensagem dela abre outro atendimento.'
        : thread.conversation.windowOpen
          ? 'A pessoa recebe o pedido de nota de 1 a 5 para este atendimento. Uma nova mensagem dela abre outro atendimento.'
          : 'A janela de 24 h está fechada: o pedido de nota não é enviado. Uma nova mensagem da pessoa abre outro atendimento.',
      confirmLabel: 'Encerrar atendimento',
    });
    if (ok) await act({ kind: 'close' });
  };

  const deleteContact = async () => {
    const contact = thread?.conversation.contact;
    if (!contact) return;
    setDeleting(true);
    try {
      await api.del(`/superadmin/support/contacts/${contact.id}${qs({ reason: reason.trim() || undefined })}`);
      toast.success('Dados do contato excluídos: o contato, as conversas, as mensagens e os arquivos.');
      setDrawer(null);
      back();
      refreshList();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  const typing = () => {
    if (thread?.conversation.windowOpen) void api.post(`/superadmin/support/conversations/${thread.conversation.id}/typing`).catch(() => undefined);
  };

  const savedLabels = (labels: SupportLabel[]) => {
    queryClient.setQueriesData<SupportList>({ queryKey: ['sa', 'support', 'list'] }, (old) => old && { ...old, labels });
    if (label && !labels.some((l) => l.id === label)) setLabel(null);
    refreshList();
  };

  const savedReplies = (replies: QuickReply[]) => {
    queryClient.setQueriesData<SupportList>({ queryKey: ['sa', 'support', 'list'] }, (old) => old && { ...old, quickReplies: replies });
  };

  const data = list.data;
  const rows = (data?.conversations ?? []).map((r) => (r.id === threadId && thread ? { ...r, ...thread.conversation, unread: 0 } : r));
  const replies = data?.quickReplies ?? [];
  const ready = data?.channel.ready ?? false;
  const labels = data?.labels ?? [];
  const team = data?.team ?? [];

  return (
    <div data-full-bleed className="flex h-[calc(100dvh-var(--shell-header-h))] min-h-[520px] flex-col">
      {/* Sem título na tela: o `h1` fica só para o leitor de tela. */}
      <h1 className="sr-only">Atendimento</h1>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 overflow-hidden bg-card lg:grid-cols-[340px_1fr]">
        <aside aria-label="Lista de conversas" className={cn('min-h-0 flex-col border-border lg:flex lg:border-r', thread || opening ? 'hidden' : 'flex')}>
          {panel === 'new'
            ? <NewConversation onBack={() => setPanel('list')} onOpen={(id) => void open(id)} onOpened={opened} />
            : (
              <ConversationList
                rows={rows}
                more={!!data?.more}
                loading={list.isLoading}
                fetching={list.isFetching}
                failure={list.isError && !data ? { error: list.error, retry: () => void list.refetch() } : undefined}
                q={q}
                openId={threadId ?? opening}
                opening={opening}
                me={perms.userId}
                canReply={perms.canSupportReply}
                ready={ready}
                outreach={data?.outreach}
                counts={data?.counts}
                labels={labels}
                filter={filter}
                label={label}
                onFilter={(next) => { setLimit(PAGE); setFilter(next); }}
                onLabel={(next) => { setLimit(PAGE); setLabel(next); }}
                onLabels={() => setDrawer('labels')}
                inboxes={data?.inboxes}
                inbox={inbox}
                onInbox={(next) => { setLimit(PAGE); setInbox(next); }}
                onInboxes={() => navigate(supportInboxesPath())}
                onSearch={(value) => { setLimit(PAGE); setQ(value); }}
                onMore={() => setLimit((l) => l + PAGE)}
                onOpen={(id) => void open(id)}
                onNew={() => setPanel('new')}
                onReplies={() => setDrawer('replies')}
                onReports={() => navigate(supportReportsPath)}
                onWhatsApp={perms.canPlatform ? () => navigate(whatsappPath(undefined, threadId)) : undefined}
                onSettings={() => setDrawer('settings')}
                onOutreach={() => setDrawer('outreach')}
              />
            )}
        </aside>
        {thread
          ? (
            <ConversationThread
              thread={thread}
              me={perms.userId}
              busy={busy}
              loadingOlder={loadingOlder}
              replies={replies}
              labels={labels}
              team={team}
              onLabels={async (labelIds) => (await act({ kind: 'labels', labelIds })) === null}
              onNote={async (text) => (await act({ kind: 'note', text })) === null}
              onSnooze={(until) => void act({ kind: 'snooze', until })}
              onManageLabels={() => setDrawer('labels')}
              onBack={back}
              onOlder={() => void older()}
              onSend={async (text) => (await act({ kind: 'send', text })) === null}
              onMedia={(file, caption) => act({ kind: 'media', file, caption })}
              onContact={async (name) => (await act({ kind: 'contact', name })) === null}
              onTemplate={() => setDrawer('template')}
              onReplies={() => setDrawer('replies')}
              onTyping={typing}
              onReact={async (id, emoji) => {
                const t = thread;
                if (!t) return;
                try {
                  const r = await api.post<{ reactions: ItemReactions }>(`/superadmin/support/conversations/${t.conversation.id}/messages/${id}/reaction`, { emoji });
                  setThread((cur) => cur && { ...cur, items: cur.items.map((i) => ((i.kind === 'in' || i.kind === 'out') && i.id === id ? { ...i, reactions: r.reactions } : i)) });
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }}
              onTake={() => void act({ kind: 'take' })}
              onRelease={() => void act({ kind: 'release' })}
              onCloseService={() => void closeService()}
              onDeleteContact={() => { setReason(''); setDrawer('delete'); }}
            />
          )
          : (
            <div className={cn('items-center justify-center bg-background', opening ? 'flex' : 'hidden lg:flex')}>
              {opening
                ? <Spinner label="Abrindo a conversa…" />
                : <EmptyState compact illustration="consultations" title="Escolha uma conversa" />}
            </div>
          )}
      </div>

      {drawer === 'template' && thread && <TemplateDrawer conversation={thread.conversation} onClose={() => setDrawer(null)} onSent={(data) => { show(data, lastSeq(thread.items) ? 'after' : 'full'); refreshList(); }} />}
      {drawer === 'labels' && <LabelsDrawer labels={labels} canEdit={perms.canSupportReply} onClose={() => setDrawer(null)} onSaved={savedLabels} />}
      {drawer === 'replies' && <QuickRepliesDrawer replies={replies} canEdit={perms.canSupportReply} onClose={() => setDrawer(null)} onSaved={savedReplies} />}
      {drawer === 'settings' && <SettingsDrawer canEdit={perms.canWrite} onClose={() => setDrawer(null)} />}
      {drawer === 'outreach' && <OutreachDrawer canEdit={perms.canWrite} onClose={() => setDrawer(null)} onOpenConversation={(id) => { setDrawer(null); void open(id); }} />}
      <FormModal
        open={drawer === 'delete' && !!thread?.conversation.contact}
        onClose={() => setDrawer(null)}
        title="Excluir os dados do contato?"
        confirmLabel="Excluir os dados"
        danger
        loading={deleting}
        onConfirm={() => void deleteContact()}
      >
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm">
            Apaga de vez o contato de {thread?.conversation.title}, as conversas, as mensagens e os arquivos (pedido do titular). O histórico de quem atendeu fica, sem o conteúdo das mensagens.
          </p>
          <Field label="Motivo" htmlFor="support-delete-reason" hint="Opcional. Fica no histórico de alterações.">
            <Textarea id="support-delete-reason" value={reason} rows={2} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      </FormModal>
    </div>
  );
}
