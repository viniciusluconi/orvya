import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, Badge, Button, Checkbox, EmptyState, Icon, IconButton, Pagination, Skeleton, useConfirm, useToast, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { bytes, dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { integrationPath, supportPath } from '../../paths';
import { Compose, type ComposeSeed } from './Compose';
import { LibraryManager } from './LibraryManager';
import { ReplyBox } from './ReplyBox';
import { addrList, KIND, listDate, MAIL_KEY, useMailAction, who, type MailAction, type MailboxPage, type Message } from './mailShared';

const FOLDER_ICON: Record<string, IconName> = { INBOX: 'inbox', 'INBOX.Sent': 'paper-plane', 'INBOX.Junk': 'ban', 'INBOX.Trash': 'trash-alt', 'INBOX.Drafts': 'file-edit' };

interface Overview { api: { connected: boolean; address: string | null } }

/**
 * Super Admin › E-mail: a caixa da plataforma (Mail API da Hostinger) como um cliente de e-mail. Pastas à esquerda,
 * lista com seleção de várias mensagens e ações rápidas, leitura com responder, responder a todos e encaminhar, e a
 * janela de escrever com modelos, assinaturas e anexos.
 */
export default function MailPage() {
  const perms = useSaPerms();
  const overview = useQuery({ queryKey: ['sa', 'integrations', 'email'], queryFn: ({ signal }) => api.get<Overview>('/superadmin/email', undefined, { signal }) });
  const [compose, setCompose] = useState<ComposeSeed | null>(null);
  const [library, setLibrary] = useState(false);
  const address = overview.data?.api.address ?? null;
  return (
    // Tela inteira, como a caixa de conversas do app do Chatwoot: barra de 48 px com o título e as ações e, abaixo, pastas,
    // lista e leitura ocupando o resto da altura.
    <div data-full-bleed className="flex h-[calc(100dvh-var(--shell-header-h))] min-h-[560px] flex-col">
      <header data-slot="page-header" className="mb-0! flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-0 border-b border-solid border-border bg-card px-4 py-1.5">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-sm! leading-5! font-medium">E-mail</h1>
          <p className="m-0 truncate text-xs text-muted-foreground">{address ? `Caixa ${address}, com os aliases suporte@, contato@ e orvya@.` : 'Caixa de e-mail da plataforma.'}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setLibrary(true)}><Icon name="signature" size="sm" aria-hidden />Assinaturas e modelos</Button>
        <Button variant="outline" size="sm" asChild><Link to={integrationPath('smtp')}>Configurações</Link></Button>
      </header>
      {overview.isError ? <div className="p-4"><ErrorCard error={overview.error} onRetry={overview.refetch} /></div>
        : !overview.data ? <div className="p-4"><Skeleton height={400} /></div>
          : !overview.data.api.connected ? (
            <div className="p-4"><EmptyState title="Conecte a API de e-mail da Hostinger" description="A caixa é lida e os e-mails saem pela API conectada em Integrações › E-mail." illustration="inbox" action={<Button asChild><Link to={`${integrationPath('smtp')}?tab=api`}>Conectar</Link></Button>} /></div>
          ) : <Mailbox canWrite={perms.canWrite} address={address} onCompose={setCompose} />}
      {compose && <Compose seed={compose} address={address} onClose={() => setCompose(null)} />}
      {library && <LibraryManager onClose={() => setLibrary(false)} />}
    </div>
  );
}

function Mailbox({ canWrite, address, onCompose }: { canWrite: boolean; address: string | null; onCompose: (s: ComposeSeed) => void }) {
  const [folder, setFolder] = useState('INBOX');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({
    queryKey: [...MAIL_KEY, folder, page],
    queryFn: ({ signal }) => api.get<MailboxPage>('/superadmin/email/mailbox', { folder, page: String(page), pageSize: '25' }, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const act = useMailAction((action, uids) => {
    setSelected([]);
    if (open !== null && uids.includes(open) && ['trash', 'spam', 'inbox', 'delete'].includes(action)) setOpen(null);
  });
  useEffect(() => { setSelected([]); }, [folder, page]);
  const pick = (path: string) => { setFolder(path); setPage(1); setOpen(null); };
  const run = async (action: MailAction, uids: number[]) => {
    if (!uids.length) return;
    if (action === 'delete' && !(await confirm({ title: uids.length === 1 ? 'Excluir de vez esta mensagem?' : `Excluir de vez ${uids.length} mensagens?`, message: 'Não dá para desfazer.', danger: true, confirmLabel: 'Excluir de vez' }))) return;
    act.mutate({ folder, uids, action });
  };
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const rows = d?.data ?? [];
  const allChecked = rows.length > 0 && rows.every((r) => selected.includes(r.uid));
  const someChecked = selected.length > 0 && !allChecked;
  const inTrash = folder === 'INBOX.Trash';
  const inSpam = folder === 'INBOX.Junk';
  const selRows = rows.filter((r) => selected.includes(r.uid));
  const anyUnread = selRows.some((r) => r.unseen);
  const anyUnflagged = selRows.some((r) => !r.flagged);

  return (
    <div className="grid min-h-0 min-w-0 flex-1 bg-card lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className={cn('flex flex-col gap-3 border-0 border-solid border-border bg-(--sa-sidebar) p-3 max-lg:border-b lg:border-r', open !== null && 'max-xl:hidden')}>
        {canWrite && <Button className="w-full justify-center" onClick={() => onCompose({ mode: 'new' })}><Icon name="pen-to-square" size="sm" aria-hidden />Escrever</Button>}
        <nav aria-label="Pastas">
          <ul className="m-0 flex list-none gap-0.5 overflow-x-auto p-0 lg:flex-col">
            {(d?.folders ?? [{ path: 'INBOX', label: 'Entrada', total: 0, unread: 0 }]).map((f) => (
              <li key={f.path} className="shrink-0">
                <button type="button" onClick={() => pick(f.path)} aria-current={folder === f.path ? 'page' : undefined}
                  className={cn('group flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 text-left text-sm whitespace-nowrap text-(--sa-slate-11) hover:bg-(--sa-alpha-2) hover:text-foreground', folder === f.path && 'bg-(--sa-alpha-2) font-medium text-foreground')}>
                  <Icon name={FOLDER_ICON[f.path] ?? 'folder'} size="xs" aria-hidden className={folder === f.path ? 'text-primary' : 'text-(--sa-faint)'} />
                  <span className="min-w-0 flex-1 truncate">{f.label}</span>
                  {f.unread > 0 && <span className="text-xs font-semibold">{f.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div className="grid min-h-0 min-w-0 grid-cols-1 xl:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
        <section aria-label="Mensagens" className={cn('flex min-h-0 min-w-0 flex-col border-0 border-solid border-border xl:border-r', open !== null && 'max-xl:hidden')}>
          <div className="flex min-h-12 items-center gap-1 border-0 border-b border-solid border-border px-3 py-1.5">
            <Checkbox aria-label={allChecked ? 'Desmarcar todas' : 'Selecionar todas desta página'} checked={allChecked} indeterminate={someChecked} disabled={!rows.length || !canWrite}
              onCheckedChange={() => setSelected(allChecked ? [] : rows.map((r) => r.uid))} />
            {selected.length > 0 ? (
              <>
                <span className="mr-auto pl-2 text-sm font-medium">{selected.length} {selected.length === 1 ? 'selecionada' : 'selecionadas'}</span>
                <ToolButton icon={anyUnread ? 'envelope-open' : 'envelope'} label={anyUnread ? 'Marcar como lidas' : 'Marcar como não lidas'} onClick={() => run(anyUnread ? 'read' : 'unread', selected)} />
                <ToolButton icon="flag" label={anyUnflagged ? 'Sinalizar' : 'Remover sinal'} onClick={() => run(anyUnflagged ? 'flag' : 'unflag', selected)} />
                {inSpam || inTrash ? <ToolButton icon="inbox" label="Mover para a Entrada" onClick={() => run('inbox', selected)} /> : <ToolButton icon="ban" label="Marcar como spam" onClick={() => run('spam', selected)} />}
                {inTrash ? <ToolButton icon="trash-alt" label="Excluir de vez" danger onClick={() => run('delete', selected)} /> : <ToolButton icon="trash-alt" label="Mover para a Lixeira" onClick={() => run('trash', selected)} />}
              </>
            ) : (
              <>
                <span className="mr-auto pl-2 text-sm text-muted-foreground">{d ? `${d.total.toLocaleString('pt-BR')} ${d.total === 1 ? 'mensagem' : 'mensagens'}` : ''}</span>
                <IconButton label="Atualizar" onClick={() => void qc.invalidateQueries({ queryKey: MAIL_KEY })}><Icon name="sync-alt" size="sm" aria-hidden className={cn(q.isFetching && 'animate-spin')} /></IconButton>
              </>
            )}
          </div>
          {!d ? <div className="p-4"><Skeleton count={8} height={56} /></div> : rows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-8"><EmptyState title="Nenhuma mensagem nesta pasta" illustration="inbox" /></div>
          ) : (
            <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
              {rows.map((m) => {
                const k = m.kind ? KIND[m.kind] : null;
                const active = open === m.uid;
                const checked = selected.includes(m.uid);
                return (
                  // Cartão de conversa do Chatwoot: avatar de 24 px, nome em 15 px, hora apagada à direita e o assunto abaixo.
                  <li key={m.uid} className={cn('group relative flex items-start gap-2 pr-3 pl-2 transition-colors', active || checked ? 'bg-(--sa-alpha-2)' : 'hover:bg-(--sa-alpha-2)')}>
                    <div className="flex h-full items-center pt-4">
                      <Checkbox aria-label={`Selecionar: ${m.subject || '(sem assunto)'}`} checked={checked} disabled={!canWrite}
                        onCheckedChange={() => setSelected((s) => (s.includes(m.uid) ? s.filter((x) => x !== m.uid) : [...s, m.uid]))} />
                    </div>
                    <button type="button" onClick={() => setOpen(m.uid)} aria-current={active ? 'true' : undefined} className="flex min-w-0 flex-1 cursor-pointer gap-3 border-0 bg-transparent px-1 py-4 text-left">
                      <span className="relative pt-0.5">
                        <Avatar name={folder === 'INBOX.Sent' ? who(m.to[0]) : who(m.from)} size="sm" decorative />
                        {m.unseen && <span aria-label="Não lida" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-card bg-primary" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className={cn('truncate text-[15px] text-foreground', m.unseen ? 'font-semibold' : 'font-medium')}>{folder === 'INBOX.Sent' ? `Para: ${who(m.to[0])}` : who(m.from)}</span>
                          <span className={cn('ml-auto shrink-0 text-[13px] group-hover:invisible', m.unseen ? 'font-semibold text-primary' : 'text-(--sa-faint)')}>{listDate(m.date)}</span>
                        </span>
                        <span className={cn('mt-0.5 block truncate text-sm', m.unseen ? 'font-medium text-foreground' : 'text-(--sa-slate-11)')}>{m.subject || '(sem assunto)'}</span>
                        {(k || m.hasAttachments || m.flagged) && (
                          <span className="mt-1.5 flex items-center gap-1.5">
                            {m.flagged && <Icon name="flag" size="xs" className="text-priority-gold" aria-label="Sinalizada" />}
                            {k && <Badge tone={k.tone}>{k.label}</Badge>}
                            {m.hasAttachments && <Icon name="paperclip" size="xs" className="text-muted-foreground" aria-label="Com anexo" />}
                          </span>
                        )}
                      </span>
                    </button>
                    {canWrite && (
                      <div className="absolute top-2 right-2 hidden items-center gap-0.5 rounded-md bg-card/95 shadow-sm ring-1 ring-border group-hover:flex group-focus-within:flex">
                        <ToolButton icon={m.unseen ? 'envelope-open' : 'envelope'} label={m.unseen ? 'Marcar como lida' : 'Marcar como não lida'} onClick={() => run(m.unseen ? 'read' : 'unread', [m.uid])} />
                        <ToolButton icon="flag" label={m.flagged ? 'Remover sinal' : 'Sinalizar'} onClick={() => run(m.flagged ? 'unflag' : 'flag', [m.uid])} />
                        {inTrash ? <ToolButton icon="trash-alt" label="Excluir de vez" danger onClick={() => run('delete', [m.uid])} /> : <ToolButton icon="trash-alt" label="Mover para a Lixeira" onClick={() => run('trash', [m.uid])} />}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {d && d.total > d.pageSize && <div className="border-0 border-t border-solid border-border px-3 py-2"><Pagination page={page} pageSize={d.pageSize} total={d.total} onPage={(p) => { setPage(p); setOpen(null); }} /></div>}
        </section>
        <section aria-label="Leitura" className={cn('flex min-h-0 min-w-0 flex-col overflow-y-auto bg-background', open === null && 'max-xl:hidden')}>
          {open === null
            ? <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground"><span><Icon name="envelope-open" size="xl" className="mx-auto mb-3 block opacity-50" aria-hidden />Escolha uma mensagem para ler</span></div>
            : <Reader key={`${folder}:${open}`} uid={open} folder={folder} address={address} canWrite={canWrite} onBack={() => setOpen(null)} onCompose={onCompose} onAction={(a) => run(a, [open])} />}
        </section>
      </div>
    </div>
  );
}

function ToolButton({ icon, label, onClick, danger }: { icon: IconName; label: string; onClick: () => void; danger?: boolean }) {
  return <IconButton label={label} title={label} onClick={onClick} className={cn(danger && 'text-destructive')}><Icon name={icon} size="sm" aria-hidden /></IconButton>;
}

function Reader({ uid, folder, address, canWrite, onBack, onCompose, onAction }: { uid: number; folder: string; address: string | null; canWrite: boolean; onBack: () => void; onCompose: (s: ComposeSeed) => void; onAction: (a: MailAction) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: [...MAIL_KEY, 'message', folder, uid],
    queryFn: ({ signal }) => api.get<Message>(`/superadmin/email/mailbox/${uid}`, { folder }, { signal }),
    staleTime: 5 * 60_000,
  });
  // Abrir marca como lida: a lista e as contagens das pastas acompanham.
  useEffect(() => {
    if (q.data) void qc.invalidateQueries({ queryKey: MAIL_KEY, predicate: (query) => query.queryKey[3] !== 'message' });
  }, [q.data?.uid]);
  if (q.isError) return <div className="p-4"><ErrorCard error={q.error} onRetry={q.refetch} /></div>;
  const m = q.data;
  if (!m) return <div className="p-6"><Skeleton height={28} /><div className="mt-4"><Skeleton count={6} height={18} /></div></div>;
  const k = m.kind ? KIND[m.kind] : null;
  const inTrash = folder === 'INBOX.Trash';
  const download = (a: Message['attachments'][number]) => {
    api.download(`/superadmin/email/mailbox/${uid}/attachments/${encodeURIComponent(a.id)}`, { folder }, a.filename ?? 'anexo').catch((e) => toast.error(errorMessage(e)));
  };
  const outgoing = folder === 'INBOX.Sent' || folder === 'INBOX.Drafts';
  const contact = outgoing ? m.to[0] ?? null : m.from;
  // Balão de e-mail do Chatwoot: recebido em Slate 4 à esquerda, enviado em azul-claro à direita, com De, Para, Cc e
  // Assunto no alto, separados do corpo por uma linha.
  const bubble = outgoing ? 'mr-12 ml-4 bg-(--sa-bubble-out) [--sa-bubble-line:var(--sa-bubble-out-line)]' : 'mr-4 ml-12 bg-(--sa-bubble-in) [--sa-bubble-line:var(--sa-bubble-in-line)]';
  return (
    <>
      <article className="flex min-w-0 flex-1 flex-col pb-2">
        <div className="sticky top-0 z-10 flex min-h-12 items-center gap-2 border-0 border-b border-solid border-border bg-card px-3 py-1.5">
          <IconButton label="Voltar" className="xl:hidden" onClick={onBack}><Icon name="arrow-left" size="sm" aria-hidden /></IconButton>
          <Avatar name={who(contact)} decorative />
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-sm leading-[18px] font-medium">{who(contact)}</p>
            <p className="m-0 truncate text-xs leading-4 text-(--sa-slate-11)">{outgoing ? 'Enviado' : 'Recebido'} • {m.subject || '(sem assunto)'}</p>
          </div>
          {canWrite && (
            <span className="flex shrink-0 items-center gap-0.5">
              <ToolButton icon="envelope" label="Marcar como não lida" onClick={() => onAction('unread')} />
              <ToolButton icon="flag" label="Sinalizar" onClick={() => onAction('flag')} />
              {folder === 'INBOX.Junk' || inTrash ? <ToolButton icon="inbox" label="Mover para a Entrada" onClick={() => onAction('inbox')} /> : <ToolButton icon="ban" label="Marcar como spam" onClick={() => onAction('spam')} />}
              {inTrash ? <ToolButton icon="trash-alt" label="Excluir de vez" danger onClick={() => onAction('delete')} /> : <ToolButton icon="trash-alt" label="Mover para a Lixeira" onClick={() => onAction('trash')} />}
            </span>
          )}
        </div>
        <div className={cn('mt-4 rounded-xl text-sm', outgoing ? 'rounded-br-sm' : 'rounded-bl-sm', bubble)}>
          <section className="space-y-1 border-0 border-b border-solid border-(--sa-bubble-line) p-3 break-words text-(--sa-slate-11)">
            <p className="m-0 text-(--sa-slate-12)">
              <span className="font-medium">{who(m.from)}</span>
              {m.from?.name.trim() && <span className="ml-1 break-all">&lt;{m.from.address}&gt;</span>}
            </p>
            {m.to.length > 0 && <p className="m-0">Para: {addrList(m.to)}</p>}
            {m.cc.length > 0 && <p className="m-0">Cc: {addrList(m.cc)}</p>}
            <p className="m-0">Assunto: {m.subject || '(sem assunto)'}</p>
            {(k || m.conversationId) && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {k && <Badge tone={k.tone}>{k.label}</Badge>}
                {m.conversationId && <Link to={supportPath(m.conversationId)} className="text-sm font-medium text-primary hover:underline">Abrir a conversa no Atendimento</Link>}
              </div>
            )}
          </section>
          {m.bounce && (
            <div className="border-0 border-b border-solid border-(--sa-bubble-line) px-3 py-2.5">
              <p className="m-0 font-medium text-destructive">E-mail não entregue{m.bounce.email ? ` para ${m.bounce.email}` : ''}{m.bounce.status ? ` (${m.bounce.status})` : ''}</p>
              {m.bounce.detail && <p className="m-0 mt-1 break-words text-muted-foreground">{m.bounce.detail}</p>}
              <p className="m-0 mt-1 text-muted-foreground">{m.bounce.status?.startsWith('5') ? 'O endereço foi bloqueado para os próximos envios do Orvya.' : 'Devolução temporária: o endereço só é bloqueado a partir da terceira em 7 dias.'}</p>
            </div>
          )}
          <div className="p-3">
            {m.html.trim() ? <div className="overflow-hidden rounded-lg bg-white"><HtmlBody html={m.html} /></div> : <pre className="m-0 font-sans text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground">{m.text || '(mensagem sem texto)'}</pre>}
          </div>
          {m.attachments.length > 0 && (
            <ul className="m-0 flex list-none flex-wrap gap-2 px-3 pb-3">
              {m.attachments.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => download(a)} className="flex max-w-64 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm hover:bg-muted">
                    <Icon name="paperclip" size="sm" aria-hidden className="shrink-0 text-muted-foreground" />
                    <span className="min-w-0"><span className="block truncate font-medium">{a.filename ?? 'anexo'}</span><span className="block text-xs text-muted-foreground">{bytes(a.size)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className={cn('m-0 mt-1.5 text-xs text-(--sa-slate-10)', outgoing ? 'mr-12 text-right' : 'mr-4 text-right')}>{dateTime(m.date)}</p>
      </article>
      {canWrite && <ReplyBox key={m.uid} message={m} address={address} onExpand={onCompose} />}
    </>
  );
}

/**
 * Corpo HTML isolado num iframe sem scripts (sandbox), com os links abrindo em outra aba. `allow-same-origin` só para
 * medir a altura do conteúdo: sem `allow-scripts`, nada do e-mail executa.
 */
function HtmlBody({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>html,body{margin:0;padding:0;background:#fff;color:#2b2b2b;font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;line-height:1.55;word-break:break-word}img{max-width:100%;height:auto}table{max-width:100%}a{color:#2781F6}</style></head><body>${html}</body></html>`; // lint-allow-hex: documento isolado no iframe, sem as variáveis do app
  const measure = () => {
    const body = ref.current?.contentDocument?.body;
    if (body) setHeight(Math.min(Math.max(body.scrollHeight + 24, 160), 6000));
  };
  return <iframe ref={ref} title="Conteúdo do e-mail" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} onLoad={measure} className="w-full border-0 bg-white" style={{ height }} />;
}
