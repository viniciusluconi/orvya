import { TabPanel, ModalActions } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { ErrorCard } from '@/components/ErrorCard';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  Icon, Avatar, Badge, Button, Dropdown, EmptyState, Field, IconButton, Kpi, KpiRow, Modal, PageTitle, Select, PageLoading, Skeleton, Tabs, TextInput,
  useConfirm, useToast,
} from '@orvya/ui';
import {
  CONTACT_NOTIFICATION_TYPE_LABEL, CONTACT_TREATMENT_LABEL, MARITAL_STATUS_LABEL, MATTER_STATUS_LABEL, MATTER_TYPE_LABEL, formatCnj,
} from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime, money } from '@/lib/format';
import { useQuickAdd } from '@/app/quickAdd';
import { addressLabel, CONTACT_TABS, docLabel, emailTypeLabel, phoneLabel, type Contact, type ContactSummary, type ContactTab } from './types';
import { ContactSignaturesTab } from '@/modules/odsign/ContactSignaturesTab';
import { useOdsignEnabled } from '@/modules/odsign/api';
import { ContactChargesTab } from '@/modules/charges/ContactChargesTab';
import { useContactChargesEnabled } from '@/modules/charges/api';
import { previewDocument } from '@/modules/documents/openDocument';
import type { DocumentItem } from '@/modules/documents/types';

const label = (rec: Record<string, string>, v?: string | null) => (v ? rec[v] ?? v : null);
const join = (...v: (string | null | undefined)[]) => v.filter(Boolean).join(' · ') || null;
const HON_STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'info' | 'neutral' }> = {
  TO_BILL: { label: 'A faturar', tone: 'warning' },
  BILLED: { label: 'Faturado', tone: 'info' },
  RECEIVED: { label: 'Recebido', tone: 'success' },
  CANCELED: { label: 'Cancelado', tone: 'neutral' },
  TO_REIMBURSE: { label: 'A reembolsar', tone: 'warning' },
  REIMBURSED: { label: 'Reembolsado', tone: 'success' },
};
const statusBadge = (st: string) => {
  const x = HON_STATUS[st] ?? { label: st, tone: 'neutral' as const };
  return <Badge tone={x.tone}>{x.label}</Badge>;
};

function useRelated<T>(id: string, kind: string, enabled = true) {
  return useQuery({ queryKey: ['contacts', 'related', id, kind], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<T[]>(`/contacts/${id}/related/${kind}`, undefined, { signal }), enabled });
}

/** Detalhe do contato com 8 abas (doc 01 §3.7, crawl_notas_parte8). */
export default function ContactDetailPage() {
  const { id = '', tab = 'data' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const odsignEnabled = useOdsignEnabled();
  // Cobranças (Asaas e Efí) ficam com quem acessa o financeiro, como o módulo Cobranças, e só com conta credenciada.
  const canCharges = useContactChargesEnabled(perms.can('financial.access')) && perms.can('financial.access');
  const contact = useQuery({ queryKey: ['contacts', 'detail', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Contact>(`/contacts/${id}`, undefined, { signal }), retry: false });
  const summary = useQuery({ queryKey: ['contacts', 'summary', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ContactSummary>(`/contacts/${id}/summary`, undefined, { signal }), enabled: !!contact.data });

  const del = useMutation({
    mutationFn: () => api.del(`/contacts/${id}`),
    onMutate: () => toast.loading('Excluindo contato…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('O contato foi excluído.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      navigate('/app/contacts');
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  if (!CONTACT_TABS.includes(tab as ContactTab)) return <Navigate to={`/app/contacts/${id}/data`} replace />;
  if (contact.isLoading) return <PageLoading />;
  if (contact.isError) return <ErrorCard error={contact.error} onRetry={() => contact.refetch()} />;
  if (!contact.data) return <EmptyState illustration="not-found" title="Contato não encontrado" description="O contato pode ter sido excluído." action={<Button onClick={() => navigate('/app/contacts')}>Voltar para contatos</Button>} />;
  const c = contact.data;
  const sm = summary.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['contacts', 'summary', id] });
    qc.invalidateQueries({ queryKey: ['contacts', 'related', id] });
  };
  const ctx = { contactId: c.id, contactLabel: c.name, onSaved: refresh };
  const canMoney = perms.can('honoraries.access');
  // Contador das abas (o mesmo das demais abas do app): só aparece com itens.
  const count = (n?: number | null) => n || undefined;

  const sideTab: ContactTab = tab === 'data' ? 'matters' : (tab as ContactTab);
  const removeContact = async () => {
    if (await confirm({ title: 'Excluir contato', message: `Confirma a exclusão do contato ${c.name}?`, confirmLabel: 'Excluir', danger: true })) del.mutate();
  };
  const doc = docLabel(c.documents);

  return (
    // Padrão do detalhe de contato do Chatwoot: coluna central estreita com o perfil e o cadastro; os vínculos ficam
    // no painel lateral com abas (abaixo do cadastro em telas menores que 1280 px).
    <div className="flex flex-col items-stretch gap-6 xl:flex-row xl:items-start">
      <div className="min-w-0 flex-1">
        <div className="mx-auto flex w-full max-w-[40.625rem] flex-col gap-8">
          {/* A trilha (Contatos › nome) já fica no topo do aplicativo; as ações ficam ao lado do avatar. */}
          <section data-slot="page-header" aria-label="Resumo" className="flex flex-col items-start gap-3">
            <div className="flex w-full flex-wrap items-start justify-between gap-3">
              <Avatar name={c.name} decorative tooltip={false} size="lg" className="size-[72px] data-[size=lg]:size-[72px]" fallbackClassName="text-2xl" />
              <div className="flex flex-wrap items-center gap-2">
                {c.canEdit && (
                  <Button size="sm" variant="secondary" icon={<Icon name="edit" />} onClick={() => navigate(`/app/contacts/${id}/edit`)}>
                    Editar
                  </Button>
                )}
                <Dropdown
                  align="end"
                  trigger={(p) => (
                    <Button size="sm" icon={<Icon name="plus" />} iconRight={<Icon name="angle-down" />} {...p}>
                      Adicionar ao contato
                    </Button>
                  )}
                  items={[
                    { label: 'Processo', onClick: () => quickAdd('MATTER', ctx) },
                    { label: 'Atendimento', onClick: () => quickAdd('CONSULTATION', ctx) },
                    { label: 'Documento', onClick: () => quickAdd('DOCUMENT_FILE', ctx) },
                    { separator: true, hidden: !canMoney },
                    { label: 'Honorário', onClick: () => quickAdd('HONORARY', ctx), hidden: !canMoney },
                    { label: 'Despesa', onClick: () => quickAdd('EXPENSE', ctx), hidden: !canMoney },
                  ]}
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <PageTitle className="text-lg leading-7 font-medium">{c.name}</PageTitle>
              <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                {doc && (
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="id-card" className="size-4 shrink-0" />
                    {c.documents?.cpf ? 'CPF' : 'CNPJ'} {doc}
                  </span>
                )}
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <Icon name="history" className="size-4 shrink-0" />
                  Criado em {date(c.createdAt)}{c.createdByName ? ` por ${c.createdByName}` : ''}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* O perfil é um selo, como a situação nas demais páginas de detalhe. */}
              <Badge tone={c.isClient ? 'info' : 'neutral'}>{c.isClient ? 'Cliente' : 'Contato'}</Badge>
              <Badge tone="neutral">{c.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica'}</Badge>
              {c.isDeceased && <Badge tone="neutral">Falecido</Badge>}
              {!!sm?.counts.notifications && (
                <Badge tone="warning">
                  <Icon name="bell" className="size-3" />
                  {sm.counts.notifications} {sm.counts.notifications === 1 ? 'notificação' : 'notificações'}
                </Badge>
              )}
            </div>
          </section>

          <DataTab c={c} />

          {c.canDelete && (
            <section aria-labelledby="contact-delete-title" className="flex flex-col items-start gap-4 border-t border-border pt-6">
              <div className="flex flex-col gap-2">
                <h2 id="contact-delete-title" className="m-0 text-base font-medium text-foreground">Excluir contato</h2>
                <p className="m-0 text-sm text-muted-foreground">Remove o contato do escritório. Contatos vinculados a processos ativos não podem ser excluídos.</p>
              </div>
              <Button variant="destructive" onClick={() => void removeContact()} loading={del.isPending}>
                Excluir contato
              </Button>
            </section>
          )}
        </div>
      </div>

      <aside aria-label="Vínculos do contato" className="flex w-full min-w-0 flex-col gap-4 rounded-xl bg-card p-4 border border-border sm:p-6 xl:w-[30rem] xl:shrink-0 dark:border-ink-neutral/10">
        <Tabs<ContactTab>
          value={sideTab} renderLink={(item, props, content) => <Link to={`/app/contacts/${id}/${item.key}`} {...props}>{content}</Link>}
          ariaLabel="Abas do contato"
          items={[
            { key: 'matters', label: 'Processos', count: count(sm?.counts.matters) },
            { key: 'consultations', label: 'Atendimentos', count: count(sm?.counts.consultations) },
            { key: 'documents', label: 'Documentos', count: count(sm?.counts.documents) },
            { key: 'notifications', label: 'Notificações', count: count(sm?.counts.notifications) },
            { key: 'honoraries', label: 'Honorários', count: count(sm?.counts.honoraries), hidden: !canMoney },
            { key: 'expenses', label: 'Despesas', count: count(sm?.counts.expenses), hidden: !canMoney },
            { key: 'charges', label: 'Cobranças', hidden: !canCharges },
            { key: 'signatures', label: 'Assinaturas', hidden: !odsignEnabled },
          ]}
        />
        <div className="flex flex-col gap-4">
          {sideTab === 'documents' && <DocumentsTab id={id} onAdd={() => quickAdd('DOCUMENT_FILE', ctx)} />}
          {sideTab === 'consultations' && <ConsultationsTab id={id} onAdd={() => quickAdd('CONSULTATION', ctx)} />}
          {sideTab === 'matters' && <MattersTab id={id} onAdd={() => quickAdd('MATTER', ctx)} />}
          {sideTab === 'expenses' && canMoney && <ExpensesTab id={id} sm={sm} onAdd={() => quickAdd('EXPENSE', ctx)} />}
          {sideTab === 'honoraries' && canMoney && <HonorariesTab id={id} sm={sm} onAdd={() => quickAdd('HONORARY', ctx)} />}
          {sideTab === 'charges' && canCharges && <ContactChargesTab contactId={id} />}
          {sideTab === 'notifications' && <NotificationsTab c={c} onChange={refresh} />}
          {sideTab === 'signatures' && odsignEnabled && <ContactSignaturesTab contactId={id} />}
        </div>
      </aside>
    </div>
  );
}

/** Só as linhas preenchidas, nas seções opcionais (as que o formulário recolhe). */
const filled = (items: [ReactNode, ReactNode][]) => items.filter(([, v]) => v !== null && v !== undefined && v !== '');

function DataTab({ c }: { c: Contact }) {
  const d = c.documents ?? {};
  const pf = c.kind === 'PERSON';
  const ba = c.bankAccount ?? {};
  // Mesma ordem do formulário: identificação e documentos principais, contato, dados complementares e demais documentos.
  const identity: [ReactNode, ReactNode][] = pf
    ? [
        ['Apelido', c.nickname],
        [d.cnpj && !d.cpf ? 'CNPJ' : 'CPF', docLabel(d)],
        ['RG', join(d.rg?.number, d.rg?.issuer, d.rg?.issuedAt ? `emissão ${date(d.rg.issuedAt)}` : null)],
        ['Nascimento', date(c.birthDate)],
        ['Tratamento', label(CONTACT_TREATMENT_LABEL, c.treatment)],
        ['Estado civil', label(MARITAL_STATUS_LABEL, c.maritalStatus)],
      ]
    : [
        ['Nome fantasia', c.nickname],
        ['CNPJ', docLabel(d)],
        ['Inscrição estadual', d.stateRegistration],
        ['Atividade econômica', c.economicActivity],
        ['Código', c.code],
        ['Origem', c.origin],
        ['Simples Nacional', c.simplesNacional ? 'Sim' : 'Não'],
      ];
  const contactItems: [ReactNode, ReactNode][] = [
    ...(pf ? [] : ([['Pessoa de contato', c.contactPerson], ['Cargo', c.contactRole]] as [ReactNode, ReactNode][])),
    ['Telefone', c.phones.length ? <div className="stack-sm">{c.phones.map((p, i) => <span key={i}>{phoneLabel(p)}{p.operator ? ` (${p.operator})` : ''}</span>)}</div> : null],
    ['Email', c.emails.length ? <div className="stack-sm">{c.emails.map((e, i) => <span key={i}><a href={`mailto:${e.address}`}>{e.address}</a> <span className="muted">{emailTypeLabel(e.type)}</span></span>)}</div> : null],
    ['Site', c.websites.length ? <div className="stack-sm">{c.websites.map((w, i) => <a key={i} href={/^https?:/.test(w.url) ? w.url : `https://${w.url}`} target="_blank" rel="noopener noreferrer">{w.url}</a>)}</div> : null],
    ['Endereço', c.addresses.length ? <div className="stack-sm">{c.addresses.map((a, i) => <span key={i}>{addressLabel(a)}</span>)}</div> : null],
  ];
  const additional: [ReactNode, ReactNode][] = [
    ['Nome do pai', c.fatherName],
    ['Nome da mãe', c.motherName],
    ['Nacionalidade', c.nationality],
    ['Naturalidade', join(c.birthplaceCity, c.birthplaceCountry)],
    ['Origem', c.origin],
    ['Empresa', c.company],
    ['Profissão', c.profession],
    ['Atividade econômica', c.economicActivity],
    ['Código', c.code],
    ['Contato falecido?', c.isDeceased ? `Sim${c.deathDate ? ` — óbito em ${date(c.deathDate)}` : ''}` : null],
  ];
  const otherDocs: [ReactNode, ReactNode][] = [
    ['CTPS', join(d.ctps?.number, d.ctps?.series ? `série ${d.ctps.series}` : null, d.ctps?.uf, d.ctps?.issuedAt ? `emissão ${date(d.ctps.issuedAt)}` : null)],
    ['Título de eleitor', join(d.voter?.number, d.voter?.zone ? `zona ${d.voter.zone}` : null, d.voter?.section ? `seção ${d.voter.section}` : null)],
    ['PIS', d.pis],
    ['CNH', join(d.cnh?.number, d.cnh?.category ? `categoria ${d.cnh.category}` : null, d.cnh?.expiresAt ? `vence em ${date(d.cnh.expiresAt)}` : null)],
    ['Certidão reservista', join(d.reservist?.number, d.reservist?.kind, d.reservist?.category)],
    ['Passaporte', join(d.passport?.number, d.passport?.type, d.passport?.issuer, d.passport?.authority, d.passport?.expiresAt ? `vence em ${date(d.passport.expiresAt)}` : null)],
  ];
  const bank: [ReactNode, ReactNode][] = [
    ['Tipo', ba.type === 'SAVINGS' ? 'Conta poupança' : ba.type === 'CHECKING' ? 'Conta corrente' : null],
    ['Banco', ba.bank],
    ['Agência', ba.agency],
    ['Conta', ba.account],
    ['Chave PIX', ba.pix],
  ];
  // Seções empilhadas na coluna central, como no Chatwoot; só as linhas preenchidas.
  const sections = [
    { title: 'Identificação', items: filled(identity) },
    { title: 'Contato', items: filled(contactItems) },
    { title: 'Dados complementares', items: pf ? filled(additional) : [] },
    { title: 'Outros documentos', items: pf ? filled(otherDocs) : [] },
    { title: 'Conta bancária', items: filled(bank) },
  ].filter((section) => section.items.length > 0);
  return (
    <div className="flex flex-col gap-6">
      {sections.map((section, index) => (
        <InfoSection key={section.title} title={section.title} items={section.items} divided={index > 0} />
      ))}
      {c.comments && (
        <section className={cn('flex flex-col gap-3', sections.length > 0 && 'border-t border-border pt-6')}>
          <h2 className="m-0 text-sm font-medium text-foreground">Comentários</h2>
          <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap text-foreground">{c.comments}</p>
        </section>
      )}
    </div>
  );
}

/** Seção do cadastro: título curto e pares rótulo/valor em grade de duas colunas (uma no celular). */
function InfoSection({ title, items, divided }: { title: string; items: [ReactNode, ReactNode][]; divided?: boolean }) {
  return (
    <section className={cn('flex flex-col gap-3', divided && 'border-t border-border pt-6')}>
      <h2 className="m-0 text-sm font-medium text-foreground">{title}</h2>
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-6 gap-y-4">
        {items.map(([key, value], index) => (
          <div key={index} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[13px] text-muted-foreground">{key}</dt>
            <dd className="m-0 text-sm text-foreground [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Topo de cada aba do painel: o nome da lista e a ação de adicionar. */
const AddBar = ({ onAdd, label, title }: { onAdd: () => void; label: string; title: string }) => (
  <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 className="m-0 text-sm font-medium text-foreground">{title}</h2>
    <Button variant="link" size="sm" icon={<Icon name="plus" />} onClick={onAdd}>
      {label}
    </Button>
  </div>
);

/** Lista de vínculos em cartões (painel lateral): carregamento, erro e vazio no mesmo lugar. */
function RelatedList<T extends { id: string }>({ query, rows, label, empty, render }: {
  query: UseQueryResult<T[]>;
  rows?: T[];
  label: string;
  empty: ReactNode;
  render: (row: T) => ReactNode;
}) {
  if (query.isLoading) return <div role="status" aria-label="Carregando"><Skeleton height={76} count={3} /></div>;
  if (query.isError) return <ErrorCard error={query.error} onRetry={() => query.refetch()} />;
  const items = rows ?? query.data ?? [];
  if (!items.length) return <>{empty}</>;
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col gap-3 p-0">
      {items.map((row) => <li key={row.id}>{render(row)}</li>)}
    </ul>
  );
}

/**
 * Cartão de um vínculo: título (link para o registro, quando há um), selo, valor à direita e linhas de apoio. O link
 * cobre o cartão inteiro; a ação (`action`) fica acima dele.
 */
function RelatedCard({ title, to, badge, trailing, lines, action }: {
  title: ReactNode;
  to?: string;
  badge?: ReactNode;
  trailing?: ReactNode;
  lines: ReactNode[];
  action?: ReactNode;
}) {
  return (
    <div className="relative flex flex-col gap-1 rounded-xl border border-border bg-card px-4 py-3 dark:border-ink-neutral/10">
      <div className="flex items-start justify-between gap-2">
        {to ? (
          <Link to={to} className="min-w-0 text-sm leading-5 font-medium text-foreground no-underline after:absolute after:inset-0 after:rounded-xl hover:underline">{title}</Link>
        ) : (
          <span className="min-w-0 text-sm leading-5 font-medium text-foreground">{title}</span>
        )}
        <div className="relative z-10 flex shrink-0 items-center gap-2">
          {trailing && <span className="text-sm font-medium tabular-nums text-foreground">{trailing}</span>}
          {badge}
          {action}
        </div>
      </div>
      {lines.filter(Boolean).map((line, index) => (
        <span key={index} className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{line}</span>
      ))}
    </div>
  );
}

interface DocRow { id: string; kind: DocumentItem['kind']; description: string; fileName: string | null; url: string | null; createdAt: string; responsibleName: string | null }
function DocumentsTab({ id, onAdd }: { id: string; onAdd: () => void }) {
  const q = useRelated<DocRow>(id, 'documents');
  const toast = useToast();
  // Mesmo comportamento da aba Documentos do processo: PDF abre em nova aba; os demais arquivos são baixados.
  const open = (r: DocRow) =>
    void toast.promise(previewDocument(r), {
      loading: 'Abrindo documento…',
      success: (result) => ((result as { status?: string } | undefined)?.status === 'opened' ? 'Documento aberto em uma nova aba.' : 'Documento baixado.'),
    }).catch(() => undefined);
  return (
    <>
      <AddBar onAdd={onAdd} title="Documentos" label="Adicionar documento" />
      <RelatedList<DocRow>
        query={q}
        label="Documentos do contato"
        empty={<EmptyState compact illustration="documents" title="Nenhum documento encontrado" />}
        render={(r) => (
          <RelatedCard
            title={r.description}
            badge={<Badge tone={r.url ? 'info' : 'neutral'}>{r.url ? 'Link' : r.fileName ? 'Arquivo' : 'Documento'}</Badge>}
            lines={[r.fileName, [r.responsibleName, date(r.createdAt)].filter(Boolean).join(' · ')]}
            action={
              <IconButton label={r.url ? 'Abrir link' : 'Abrir documento'} variant="ghost" size="icon-sm" onClick={() => (r.url ? window.open(r.url, '_blank', 'noopener') : open(r))}>
                <Icon name="external-link" />
              </IconButton>
            }
          />
        )}
      />
    </>
  );
}

interface ConsRow { id: string; subject: string; status: string; responsibleName: string | null; lastNoteAt: string | null; createdAt: string }
function ConsultationsTab({ id, onAdd }: { id: string; onAdd: () => void }) {
  const q = useRelated<ConsRow>(id, 'consultations');
  return (
    <>
      <AddBar onAdd={onAdd} title="Atendimentos" label="Adicionar atendimento" />
      <RelatedList<ConsRow>
        query={q}
        label="Atendimentos do contato"
        empty={<EmptyState compact illustration="consultations" title="Nenhum atendimento encontrado" />}
        render={(r) => (
          <RelatedCard
            title={r.subject}
            to={`/app/consultations/${r.id}`}
            badge={<Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}</Badge>}
            lines={[r.responsibleName ? `Responsável: ${r.responsibleName}` : null, `Último registro em ${date(r.lastNoteAt ?? r.createdAt)}`]}
          />
        )}
      />
    </>
  );
}

interface MatterRow { id: string; title: string; type: 'LAWSUIT' | 'CASE'; status: 'ACTIVE' | 'CLOSED'; cnjNumber: string | null; isClient: boolean; responsibleName: string | null; lastMovementAt: string | null }
function MattersTab({ id, onAdd }: { id: string; onAdd: () => void }) {
  const q = useRelated<MatterRow>(id, 'matters');
  return (
    <>
      <AddBar onAdd={onAdd} title="Processos" label="Adicionar processo" />
      <RelatedList<MatterRow>
        query={q}
        label="Processos do contato"
        empty={<EmptyState compact illustration="matters" title="Nenhum processo encontrado" />}
        render={(r) => (
          <RelatedCard
            title={r.title}
            to={`/app/matters/${r.id}`}
            badge={<Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{MATTER_STATUS_LABEL[r.status]}</Badge>}
            lines={[
              r.cnjNumber ? formatCnj(r.cnjNumber) : null,
              [MATTER_TYPE_LABEL[r.type], r.isClient ? 'Cliente' : 'Envolvido', r.responsibleName].filter(Boolean).join(' · '),
            ]}
          />
        )}
      />
    </>
  );
}

interface ExpRow { id: string; kind: string; date: string; description: string; status: string; value: string; billNumber: number | null; matterTitle: string | null; clientBalance: string }
function ExpensesTab({ id, sm, onAdd }: { id: string; sm?: ContactSummary; onAdd: () => void }) {
  const [sub, setSub] = useState<'ADVANCE' | 'CLIENT_EXPENSE'>('ADVANCE');
  const q = useRelated<ExpRow>(id, 'expenses');
  const rows = (q.data ?? []).filter((r) => (sub === 'ADVANCE' ? r.kind === 'ADVANCE' : r.kind !== 'ADVANCE'));
  return (
    <>
      <KpiRow>
        <Kpi label="Total adiantado" value={money(sm?.expenses?.advanced ?? 0)} />
        <Kpi label="Total utilizado" value={money(sm?.expenses?.used ?? 0)} />
        <Kpi label="Saldo" value={money(sm?.expenses?.balance ?? 0)} tone={Number(sm?.expenses?.balance ?? 0) < 0 ? 'danger' : 'success'} />
      </KpiRow>
      <div className="row">
        <Tabs idPrefix="tabs-contactdetailpage-2" value={sub} onChange={setSub} ariaLabel="Adiantamentos ou despesas" items={[{ key: 'ADVANCE', label: 'Adiantamentos' }, { key: 'CLIENT_EXPENSE', label: 'Despesas' }]} />
        <span className="spacer" />
        <Button variant="outline" icon={<Icon name="plus" />} onClick={onAdd}>
          Adicionar despesa
        </Button>
      </div><TabPanel idPrefix="tabs-contactdetailpage-2" value={sub}>
      <RelatedList<ExpRow>
        query={q}
        rows={rows}
        label={sub === 'ADVANCE' ? 'Adiantamentos do contato' : 'Despesas do contato'}
        empty={<EmptyState compact illustration="money" title={sub === 'ADVANCE' ? 'Nenhum adiantamento encontrado' : 'Nenhuma despesa encontrada'} />}
        render={(r) => (
          <RelatedCard
            title={r.description}
            trailing={money(r.value)}
            lines={[
              r.matterTitle,
              [date(r.date), r.billNumber ? `Fatura nº ${r.billNumber}` : null].filter(Boolean).join(' · '),
              <>Saldo do cliente: <span className={cn('tabular-nums', Number(r.clientBalance) < 0 && 'money-out')}>{money(r.clientBalance)}</span></>,
            ]}
          />
        )}
      />
    </TabPanel></>
  );
}

interface HonRow { id: string; status: string; dueDate: string | null; description: string; matterTitle: string | null; responsibleName: string | null; value: string | null; receivedValue: string | null }
function HonorariesTab({ id, sm, onAdd }: { id: string; sm?: ContactSummary; onAdd: () => void }) {
  const q = useRelated<HonRow>(id, 'honoraries');
  return (
    <>
      <KpiRow>
        <Kpi label="Total lançado (bruto)" value={money(sm?.honoraries?.gross ?? 0)} />
        <Kpi label="Total faturado-recebido (líquido)" value={money(sm?.honoraries?.billedReceived ?? 0)} tone="success" />
        <Kpi label="Total a faturar (líquido)" value={money(sm?.honoraries?.toBill ?? 0)} />
      </KpiRow>
      <AddBar onAdd={onAdd} title="Honorários" label="Adicionar honorário" />
      <RelatedList<HonRow>
        query={q}
        label="Honorários do contato"
        empty={<EmptyState compact illustration="finance" title="Nenhum honorário encontrado" />}
        render={(r) => (
          <RelatedCard
            title={r.description}
            trailing={r.value ? money(r.value) : undefined}
            badge={statusBadge(r.status)}
            lines={[
              r.matterTitle,
              [r.dueDate ? `Vence em ${date(r.dueDate)}` : null, r.responsibleName].filter(Boolean).join(' · '),
              r.receivedValue ? `Recebido: ${money(r.receivedValue)}` : null,
            ]}
          />
        )}
      />
    </>
  );
}

interface NotifRow { id: string; type: string; email: string; lastSentAt: string | null; isActive: boolean }
function NotificationsTab({ c, onChange }: { c: Contact; onChange: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('MOVEMENTS');
  const [email, setEmail] = useState(c.emails[0]?.address ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const flight = useSingleFlight();
  const perms = usePerms();
  const q = useQuery({ queryKey: ['contacts', 'notifications', c.id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<NotifRow[]>(`/contacts/${c.id}/notifications`, undefined, { signal }) });
  const done = () => {
    qc.invalidateQueries({ queryKey: ['contacts', 'notifications', c.id] });
    qc.invalidateQueries({ queryKey: ['contacts'] });
    onChange();
  };
  const add = useMutation({
    mutationFn: () => api.post(`/contacts/${c.id}/notifications`, { type, email }),
    onMutate: () => toast.loading('Adicionando notificação…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Notificação adicionada.', { id });
      setOpen(false);
      done();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const del = useMutation({
    mutationFn: (nid: string) => api.del(`/contacts/${c.id}/notifications/${nid}`),
    onMutate: () => toast.loading('Removendo notificação…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Notificação removida.', { id });
      done();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard({ type, email }, add.isPending, open);
  const close = () => void editor.close(() => setOpen(false));
  const submit = () => void flight(() => add.mutateAsync().catch(() => undefined));
  return (
    <>
      {perms.readOnly ? <h2 className="m-0 text-sm font-medium text-foreground">Notificações</h2> : <AddBar
        title="Notificações"
        label="Adicionar notificação"
        onAdd={() => {
          setErrors({});
          editor.hydrate();
          setType('MOVEMENTS');
          setEmail(c.emails[0]?.address ?? '');
          setOpen(true);
        }}
      />}
      <RelatedList<NotifRow>
        query={q}
        label="Notificações do contato"
        empty={<EmptyState compact illustration="notifications" title="Nenhuma notificação cadastrada" description="Envie ao cliente, por e-mail, as novidades dos processos." />}
        render={(r) => (
          <RelatedCard
            title={CONTACT_NOTIFICATION_TYPE_LABEL[r.type as keyof typeof CONTACT_NOTIFICATION_TYPE_LABEL] ?? r.type}
            lines={[r.email, r.lastSentAt ? `Último envio em ${dateTime(r.lastSentAt)}` : 'Ainda não enviada']}
            action={
          <IconButton
            label="Remover notificação"
            disabled={perms.readOnly || del.isPending}
            variant="ghost"
            onClick={async () => {
              if (await confirm({ title: 'Remover notificação', message: `Deixar de enviar "${CONTACT_NOTIFICATION_TYPE_LABEL[r.type as keyof typeof CONTACT_NOTIFICATION_TYPE_LABEL] ?? r.type}" para ${r.email}?`, confirmLabel: 'Remover', danger: true })) del.mutate(r.id);
            }} size="icon-sm"
          >
            <Icon name="trash-alt" />
          </IconButton>
            }
          />
        )}
      />
      <Modal
        open={open}
        onClose={close}
        title="Adicionar notificação"
        footer={<ModalActions onCancel={close} confirmLabel="Salvar" form="contact-notification-form" loading={add.isPending} />}
      >
        <form id="contact-notification-form" className="stack-sm" onSubmit={event => { event.preventDefault(); submit(); }}>
          <Field label="Tipo" required htmlFor="n-type" error={errors.type}>
            <Select id="n-type" value={type} onChange={(e) => setType(e.target.value)} options={Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(([value, l]) => ({ value, label: l }))} />
          </Field>
          <Field label="Email" required htmlFor="n-email" error={errors.email}>
            {c.emails.length > 1 ? (
              <Select id="n-email" value={email} onChange={(e) => setEmail(e.target.value)} options={c.emails.map((e) => ({ value: e.address, label: e.address }))} />
            ) : (
              <TextInput id="n-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} placeholder="email@exemplo.com.br" />
            )}
          </Field>
        </form>
      </Modal>
    </>
  );
}
