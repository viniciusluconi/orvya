import { TabPanel, COLUMN_WIDTH, ModalActions } from '@orvya/ui';
import { TagPicker } from '../tags/TagPicker';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { ErrorCard } from '@/components/ErrorCard';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Badge,
  Button,
  DescriptionList,
  Dropdown,
  EmptyState,
  Field,
  FormSection,
  IconButton,
  Kpi,
  KpiRow,
  Modal,
  PageHeader,
  Select,
  PageLoading,
  Pagination,
  Sub,
  Table,
  Tabs,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import {
  CONTACT_NOTIFICATION_TYPE_LABEL,
  CONTACT_TREATMENT_LABEL,
  MARITAL_STATUS_LABEL,
  MATTER_STATUS_LABEL,
  MATTER_TYPE_LABEL,
  formatCnj,
} from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime, money } from '@/lib/format';
import { useQuickAdd } from '@/app/quickAdd';
import { toCursorPage, usePagedQuery, type CursorPage } from '@/lib/usePagedQuery';
import {
  addressLabel,
  CONTACT_TABS,
  docLabel,
  emailTypeLabel,
  phoneLabel,
  type Contact,
  type ContactSummary,
  type ContactTab,
} from './types';
import { ContactSignaturesTab } from '@/modules/odsign/ContactSignaturesTab';
import { FieldHistory } from '@/modules/history/FieldHistory';
import { useOdsignEnabled } from '@/modules/odsign/api';
import { ContactChargesTab } from '@/modules/charges/ContactChargesTab';
import { useContactChargesEnabled } from '@/modules/charges/api';
import { openDocument, viewDocument } from '@/modules/documents/openDocument';
import { MessagesTab } from '@/modules/messages/MessagesTab';
import { SendMessageModal } from '@/modules/messages/SendMessageModal';
import { CommentsPanel } from '@/modules/comments/CommentsPanel';
import { ContactCaptainCard } from '@/modules/captain/CaptainCards';
import type { DocumentItem } from '@/modules/documents/types';

const label = (rec: Record<string, string>, v?: string | null) => (v ? (rec[v] ?? v) : null);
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

/** Lista de uma aba, em páginas; `keep` recorta por tipo também a lista inteira de uma API anterior à paginação. */
function useRelated<T>(id: string, tab: string, filter?: { kind: string; keep: (row: T) => boolean }) {
  const { query, rows, pagination } = usePagedQuery({
    queryKey: ['contacts', 'related', id, tab, filter?.kind ?? ''],
    paginationKey: tab,
    queryFn: async (page, signal, offset) => {
      const res = await api.get<T[] | CursorPage<T>>(
        `/contacts/${id}/related/${tab}`,
        { ...page, kind: filter?.kind },
        { signal },
      );
      return toCursorPage(Array.isArray(res) && filter ? res.filter(filter.keep) : res, offset, page.limit);
    },
  });
  return { ...query, rows, pagination };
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
  const [sending, setSending] = useState(false);
  const odsignEnabled = useOdsignEnabled();
  // Cobranças (Asaas e Efí) ficam com quem acessa o financeiro, como o módulo Cobranças, e só com conta credenciada.
  const canCharges = useContactChargesEnabled(perms.can('financial.access')) && perms.can('financial.access');
  const contact = useQuery({
    queryKey: ['contacts', 'detail', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Contact>(`/contacts/${id}`, undefined, { signal }),
    retry: false,
  });
  const summary = useQuery({
    queryKey: ['contacts', 'summary', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ContactSummary>(`/contacts/${id}/summary`, undefined, { signal }),
    enabled: !!contact.data,
  });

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
  if (!contact.data)
    return (
      <EmptyState
        illustration="not-found"
        title="Contato não encontrado"
        description="O contato pode ter sido excluído."
        action={<Button onClick={() => navigate('/app/contacts')}>Voltar para contatos</Button>}
      />
    );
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

  return (
    <>
      <PageHeader
        title={c.name}
        // O perfil é um selo ao lado do nome (Badge), como a situação nas demais páginas de detalhe.
        badges={<Badge tone={c.isClient ? 'info' : 'neutral'}>{c.isClient ? 'Cliente' : 'Contato'}</Badge>}
        subtitle={
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>
              Criado em {date(c.createdAt)}
              {c.createdByName ? ` por ${c.createdByName}` : ''}
            </span>
            <span>{c.kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica'}</span>
            <TagPicker part="chips" entity="CONTACT" id={c.id} tags={c.tags} />
          </div>
        }
        actions={
          <>
            <Dropdown
              align="end"
              // As ações do cabeçalho são botões só de ícone, no mesmo desenho do "Mais ações"; o Adicionar vem
              // primeiro e mantém o azul, por ser a ação principal da página.
              trigger={(p) => (
                <IconButton variant="default" label="Adicionar ao contato" {...p}>
                  <Icon name="plus" />
                </IconButton>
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
            <TagPicker part="button" entity="CONTACT" id={c.id} tags={c.tags} />
            {!perms.readOnly && (
              <IconButton label="Enviar mensagem" onClick={() => setSending(true)}>
                <Icon name="paper-plane" />
              </IconButton>
            )}
            {c.canEdit && (
              <IconButton label="Editar contato" onClick={() => navigate(`/app/contacts/${id}/edit`)}>
                <Icon name="edit" />
              </IconButton>
            )}
            {c.canDelete && (
              <IconButton
                label="Excluir contato"
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Excluir contato',
                      message: `Confirma a exclusão do contato ${c.name}? Contatos vinculados a processos ativos não podem ser excluídos.`,
                      confirmLabel: 'Excluir',
                      danger: true,
                    })
                  )
                    del.mutate();
                }}
              >
                <Icon name="trash-alt" />
              </IconButton>
            )}
          </>
        }
      />
      <Tabs<ContactTab>
        value={tab as ContactTab}
        renderLink={(item, props, content) => (
          <Link to={`/app/contacts/${id}/${item.key}`} {...props}>
            {content}
          </Link>
        )}
        ariaLabel="Abas do contato"
        items={[
          { key: 'data', label: 'Cadastro', icon: <Icon name="id-card" /> },
          {
            key: 'documents',
            label: 'Documentos',
            icon: <Icon name="file-alt" />,
            count: count(sm?.counts.documents),
          },
          {
            key: 'consultations',
            label: 'Atendimentos',
            icon: <Icon name="user-calendar" />,
            count: count(sm?.counts.consultations),
          },
          {
            key: 'matters',
            label: 'Processos',
            icon: <Icon name="folder" />,
            count: count(sm?.counts.matters),
          },
          {
            key: 'expenses',
            label: 'Despesas',
            icon: <Icon name="wallet" />,
            count: count(sm?.counts.expenses),
            hidden: !canMoney,
          },
          {
            key: 'honoraries',
            label: 'Honorários',
            icon: <Icon name="money-bill" />,
            count: count(sm?.counts.honoraries),
            hidden: !canMoney,
          },
          { key: 'charges', label: 'Cobranças', icon: <Icon name="hand-holding-usd" />, hidden: !canCharges },
          {
            key: 'notifications',
            label: 'Notificações',
            icon: <Icon name="bell" />,
            count: count(sm?.counts.notifications),
          },
          { key: 'messages', label: 'Mensagens', icon: <Icon name="comments" /> },
          { key: 'comments', label: 'Comentários', icon: <Icon name="comments" /> },
          { key: 'signatures', label: 'Assinaturas', icon: <Icon name="odsign" />, hidden: !odsignEnabled },
          { key: 'history', label: 'Histórico', icon: <Icon name="history" /> },
        ]}
      />
      <div className="flex flex-col gap-5 pt-6">
        {tab === 'data' && <DataTab c={c} />}
        {tab === 'documents' && <DocumentsTab id={id} />}
        {tab === 'consultations' && <ConsultationsTab id={id} onAdd={() => quickAdd('CONSULTATION', ctx)} />}
        {tab === 'matters' && <MattersTab id={id} onAdd={() => quickAdd('MATTER', ctx)} />}
        {tab === 'expenses' && canMoney && (
          <ExpensesTab id={id} sm={sm} onAdd={() => quickAdd('EXPENSE', ctx)} />
        )}
        {tab === 'honoraries' && canMoney && (
          <HonorariesTab id={id} sm={sm} onAdd={() => quickAdd('HONORARY', ctx)} />
        )}
        {tab === 'charges' && canCharges && <ContactChargesTab contactId={id} />}
        {tab === 'notifications' && <NotificationsTab c={c} onChange={refresh} />}
        {tab === 'messages' && <MessagesTab contactId={id} />}
        {tab === 'comments' && <CommentsPanel entity="CONTACT" id={id} />}
        {tab === 'signatures' && odsignEnabled && <ContactSignaturesTab contactId={id} />}
        {tab === 'history' && <FieldHistory entity="CONTACT" id={id} />}
      </div>
      {sending && <SendMessageModal contactId={c.id} onClose={() => setSending(false)} />}
    </>
  );
}

/** Só as linhas preenchidas, nas seções opcionais (as que o formulário recolhe). */
const filled = (items: [ReactNode, ReactNode][]) =>
  items.filter(([, v]) => v !== null && v !== undefined && v !== '');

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
    ...(pf
      ? []
      : ([
          ['Pessoa de contato', c.contactPerson],
          ['Cargo', c.contactRole],
        ] as [ReactNode, ReactNode][])),
    [
      'Telefone',
      c.phones.length ? (
        <div className="stack-sm">
          {c.phones.map((p, i) => (
            <span key={i}>
              {phoneLabel(p)}
              {p.operator ? ` (${p.operator})` : ''}
            </span>
          ))}
        </div>
      ) : null,
    ],
    [
      'Email',
      c.emails.length ? (
        <div className="stack-sm">
          {c.emails.map((e, i) => (
            <span key={i}>
              <a href={`mailto:${e.address}`}>{e.address}</a>{' '}
              <span className="muted">{emailTypeLabel(e.type)}</span>
            </span>
          ))}
        </div>
      ) : null,
    ],
    [
      'Site',
      c.websites.length ? (
        <div className="stack-sm">
          {c.websites.map((w, i) => (
            <a
              key={i}
              href={/^https?:/.test(w.url) ? w.url : `https://${w.url}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {w.url}
            </a>
          ))}
        </div>
      ) : null,
    ],
    [
      'Endereço',
      c.addresses.length ? (
        <div className="stack-sm">
          {c.addresses.map((a, i) => (
            <span key={i}>{addressLabel(a)}</span>
          ))}
        </div>
      ) : null,
    ],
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
    [
      'Contato falecido?',
      c.isDeceased ? `Sim${c.deathDate ? ` — óbito em ${date(c.deathDate)}` : ''}` : null,
    ],
  ];
  const otherDocs: [ReactNode, ReactNode][] = [
    [
      'CTPS',
      join(
        d.ctps?.number,
        d.ctps?.series ? `série ${d.ctps.series}` : null,
        d.ctps?.uf,
        d.ctps?.issuedAt ? `emissão ${date(d.ctps.issuedAt)}` : null,
      ),
    ],
    [
      'Título de eleitor',
      join(
        d.voter?.number,
        d.voter?.zone ? `zona ${d.voter.zone}` : null,
        d.voter?.section ? `seção ${d.voter.section}` : null,
      ),
    ],
    ['PIS', d.pis],
    [
      'CNH',
      join(
        d.cnh?.number,
        d.cnh?.category ? `categoria ${d.cnh.category}` : null,
        d.cnh?.expiresAt ? `vence em ${date(d.cnh.expiresAt)}` : null,
      ),
    ],
    ['Certidão reservista', join(d.reservist?.number, d.reservist?.kind, d.reservist?.category)],
    [
      'Passaporte',
      join(
        d.passport?.number,
        d.passport?.type,
        d.passport?.issuer,
        d.passport?.authority,
        d.passport?.expiresAt ? `vence em ${date(d.passport.expiresAt)}` : null,
      ),
    ],
  ];
  const bank: [ReactNode, ReactNode][] = [
    ['Tipo', ba.type === 'SAVINGS' ? 'Conta poupança' : ba.type === 'CHECKING' ? 'Conta corrente' : null],
    ['Banco', ba.bank],
    ['Agência', ba.agency],
    ['Conta', ba.account],
    ['Chave PIX', ba.pix],
  ];
  // Identificação e contato sempre inteiros (o "—" mostra o que falta); as opcionais só aparecem com algum dado.
  const optional = [
    { title: 'Dados complementares', items: pf ? filled(additional) : [] },
    { title: 'Outros documentos', items: pf ? filled(otherDocs) : [] },
    { title: 'Conta bancária', items: filled(bank) },
  ].filter((s) => s.items.length > 0);
  // Seções lado a lado a partir de 1280 px; abaixo disso, uma embaixo da outra. O Assistente vem antes, na largura toda.
  return (
    <>
      <ContactCaptainCard contactId={c.id} />
      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-8 xl:grid-cols-2">
        <FormSection title="Identificação">
          <DescriptionList items={identity} />
        </FormSection>
        <FormSection title="Contato">
          <DescriptionList items={contactItems} />
        </FormSection>
        {optional.map((s) => (
          <FormSection key={s.title} title={s.title}>
            <DescriptionList items={s.items} />
          </FormSection>
        ))}
        {c.comments && (
          <FormSection title="Comentários">
            <p className="m-0 whitespace-pre-wrap">{c.comments}</p>
          </FormSection>
        )}
      </div>
    </>
  );
}

const AddBar = ({ onAdd, label }: { onAdd: () => void; label: string }) => (
  <div className="row" style={{ justifyContent: 'flex-end' }}>
    <Button variant="outline" icon={<Icon name="plus" />} onClick={onAdd}>
      {label}
    </Button>
  </div>
);

interface DocRow {
  id: string;
  kind: DocumentItem['kind'];
  description: string;
  fileName: string | null;
  url: string | null;
  createdAt: string;
  responsibleName: string | null;
}
// Sem o "Adicionar documento" (16/12/2026): o "+" do cabeçalho da ficha já adiciona documento.
function DocumentsTab({ id }: { id: string }) {
  const q = useRelated<DocRow>(id, 'documents');
  const toast = useToast();
  // Mesmo comportamento da aba Documentos do processo: PDF, Word e imagens abrem no visualizador em tela cheia; os demais
  // arquivos são baixados.
  const download = (r: DocRow) =>
    void toast
      .promise(openDocument(r), { loading: 'Baixando documento…', success: 'Documento baixado.' })
      .catch(() => undefined);
  const open = (r: DocRow) => {
    if (!viewDocument(r)) download(r);
  };
  return (
    <>
      <Table<DocRow>
        rows={q.rows}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'desc',
            header: 'Descrição',
            render: (r) => (
              <div>
                <div className="font-medium text-foreground">{r.description}</div>
                {r.fileName && <Sub>{r.fileName}</Sub>}
              </div>
            ),
          },
          {
            key: 'kind',
            header: 'Tipo',
            width: COLUMN_WIDTH.short,
            render: (r) => (r.url ? 'Link' : r.fileName ? 'Arquivo' : 'Documento'),
          },
          {
            key: 'resp',
            header: 'Responsável',
            width: COLUMN_WIDTH.person,
            render: (r) => r.responsibleName ?? '—',
          },
          { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (r) => date(r.createdAt) },
        ]}
        actions={(r) =>
          r.url ? (
            <IconButton
              label="Abrir link"
              variant="ghost"
              onClick={() => window.open(r.url!, '_blank', 'noopener')}
              size="icon-sm"
            >
              <Icon name="external-link" />
            </IconButton>
          ) : (
            <>
              <IconButton label="Abrir documento" variant="ghost" onClick={() => open(r)} size="icon-sm">
                <Icon name="eye" />
              </IconButton>
              <IconButton label="Baixar" variant="ghost" onClick={() => download(r)} size="icon-sm">
                <Icon name="download" />
              </IconButton>
            </>
          )
        }
        empty={<EmptyState compact illustration="documents" title="Nenhum documento encontrado" />}
      />
      <Pagination {...q.pagination} />
    </>
  );
}

interface ConsRow {
  id: string;
  subject: string;
  status: string;
  responsibleName: string | null;
  lastNoteAt: string | null;
  createdAt: string;
}
function ConsultationsTab({ id, onAdd }: { id: string; onAdd: () => void }) {
  const q = useRelated<ConsRow>(id, 'consultations');
  const navigate = useNavigate();
  return (
    <>
      <AddBar onAdd={onAdd} label="Adicionar atendimento" />
      <Table<ConsRow>
        rows={q.rows}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/app/consultations/${r.id}`)}
        columns={[
          {
            key: 'subject',
            header: 'Assunto',
            render: (r) => <span className="font-medium text-foreground">{r.subject}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (r) => (
              <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {r.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
              </Badge>
            ),
          },
          {
            key: 'resp',
            header: 'Responsável',
            width: COLUMN_WIDTH.person,
            render: (r) => r.responsibleName ?? '—',
          },
          {
            key: 'last',
            header: 'Último registro',
            width: COLUMN_WIDTH.dateTime,
            render: (r) => date(r.lastNoteAt ?? r.createdAt),
          },
        ]}
        empty={<EmptyState compact illustration="consultations" title="Nenhum atendimento encontrado" />}
      />
      <Pagination {...q.pagination} />
    </>
  );
}

interface MatterRow {
  id: string;
  title: string;
  type: 'LAWSUIT' | 'CASE';
  status: 'ACTIVE' | 'CLOSED';
  cnjNumber: string | null;
  isClient: boolean;
  responsibleName: string | null;
  lastMovementAt: string | null;
}
function MattersTab({ id, onAdd }: { id: string; onAdd: () => void }) {
  const q = useRelated<MatterRow>(id, 'matters');
  const navigate = useNavigate();
  return (
    <>
      <AddBar onAdd={onAdd} label="Adicionar processo" />
      <Table<MatterRow>
        rows={q.rows}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/app/matters/${r.id}`)}
        columns={[
          {
            key: 'title',
            header: 'Título',
            render: (r) => (
              <div>
                <div className="font-medium text-foreground">{r.title}</div>
                {r.cnjNumber && <Sub>{formatCnj(r.cnjNumber)}</Sub>}
              </div>
            ),
          },
          {
            key: 'type',
            header: 'Tipo',
            width: COLUMN_WIDTH.short,
            render: (r) => MATTER_TYPE_LABEL[r.type],
          },
          {
            key: 'part',
            width: COLUMN_WIDTH.short,
            header: 'Participação',
            render: (r) => (r.isClient ? 'Cliente' : 'Envolvido'),
          },
          {
            key: 'resp',
            header: 'Responsável',
            width: COLUMN_WIDTH.person,
            render: (r) => r.responsibleName ?? '—',
          },
          {
            key: 'status',
            header: 'Status',
            width: COLUMN_WIDTH.status,
            render: (r) => (
              <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {MATTER_STATUS_LABEL[r.status]}
              </Badge>
            ),
          },
        ]}
        empty={<EmptyState compact illustration="matters" title="Nenhum processo encontrado" />}
      />
      <Pagination {...q.pagination} />
    </>
  );
}

interface ExpRow {
  id: string;
  kind: string;
  date: string;
  description: string;
  status: string;
  value: string;
  billNumber: number | null;
  matterTitle: string | null;
  clientBalance: string;
}
function ExpensesTab({ id, sm, onAdd }: { id: string; sm?: ContactSummary; onAdd: () => void }) {
  const [sub, setSub] = useState<'ADVANCE' | 'CLIENT_EXPENSE'>('ADVANCE');
  const q = useRelated<ExpRow>(id, 'expenses', {
    kind: sub,
    keep: (r) => (r.kind === 'ADVANCE') === (sub === 'ADVANCE'),
  });
  return (
    <>
      <KpiRow>
        <Kpi label="Total adiantado" value={money(sm?.expenses?.advanced ?? 0)} />
        <Kpi label="Total utilizado" value={money(sm?.expenses?.used ?? 0)} />
        <Kpi
          label="Saldo"
          value={money(sm?.expenses?.balance ?? 0)}
          tone={Number(sm?.expenses?.balance ?? 0) < 0 ? 'danger' : 'success'}
        />
      </KpiRow>
      <div className="row">
        <Tabs
          idPrefix="tabs-contactdetailpage-2"
          value={sub}
          onChange={setSub}
          ariaLabel="Adiantamentos ou despesas"
          items={[
            { key: 'ADVANCE', label: 'Adiantamentos' },
            { key: 'CLIENT_EXPENSE', label: 'Despesas' },
          ]}
        />
        <span className="spacer" />
        <Button variant="outline" icon={<Icon name="plus" />} onClick={onAdd}>
          Adicionar despesa
        </Button>
      </div>
      <TabPanel idPrefix="tabs-contactdetailpage-2" value={sub}>
        <Table<ExpRow>
          rows={q.rows}
          loading={q.isLoading}
          error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'kind',
              header: 'Tipo',
              width: COLUMN_WIDTH.short,
              render: (r) => (r.kind === 'ADVANCE' ? 'Adiantamento' : 'Despesa'),
            },
            { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (r) => date(r.date) },
            {
              key: 'desc',
              header: 'Descrição',
              render: (r) => (
                <div>
                  <div className="font-medium">{r.description}</div>
                  {r.matterTitle && <Sub>{r.matterTitle}</Sub>}
                </div>
              ),
            },
            {
              key: 'bill',
              header: 'Número da fatura',
              width: COLUMN_WIDTH.code,
              render: (r) => r.billNumber ?? '—',
            },
            {
              key: 'value',
              header: 'Valor',
              width: COLUMN_WIDTH.money,
              align: 'right',
              render: (r) => <span className="tabular">{money(r.value)}</span>,
            },
            {
              key: 'bal',
              header: 'Saldo do cliente',
              width: COLUMN_WIDTH.money,
              align: 'right',
              render: (r) => (
                <span className={`tabular ${Number(r.clientBalance) < 0 ? 'money-out' : ''}`}>
                  {money(r.clientBalance)}
                </span>
              ),
            },
          ]}
          empty={
            <EmptyState
              compact
              illustration="money"
              title={sub === 'ADVANCE' ? 'Nenhum adiantamento encontrado' : 'Nenhuma despesa encontrada'}
            />
          }
        />
        <Pagination {...q.pagination} />
      </TabPanel>
    </>
  );
}

interface HonRow {
  id: string;
  status: string;
  dueDate: string | null;
  description: string;
  matterTitle: string | null;
  responsibleName: string | null;
  value: string | null;
  receivedValue: string | null;
}
function HonorariesTab({ id, sm, onAdd }: { id: string; sm?: ContactSummary; onAdd: () => void }) {
  const q = useRelated<HonRow>(id, 'honoraries');
  return (
    <>
      <KpiRow>
        <Kpi label="Total lançado (bruto)" value={money(sm?.honoraries?.gross ?? 0)} />
        <Kpi
          label="Total faturado-recebido (líquido)"
          value={money(sm?.honoraries?.billedReceived ?? 0)}
          tone="success"
        />
        <Kpi label="Total a faturar (líquido)" value={money(sm?.honoraries?.toBill ?? 0)} />
      </KpiRow>
      <AddBar onAdd={onAdd} label="Adicionar honorário" />
      <Table<HonRow>
        rows={q.rows}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'status',
            header: 'Status',
            width: 112,
            render: (r) => statusBadge(r.status),
          },
          {
            key: 'due',
            header: 'Vencimento',
            width: COLUMN_WIDTH.date,
            render: (r) => date(r.dueDate) || '—',
          },
          {
            key: 'desc',
            width: '18%',
            header: 'Descrição',
            render: (r) => <span className="font-medium">{r.description}</span>,
          },
          { key: 'case', header: 'Processo/cliente', render: (r) => r.matterTitle ?? '—' },
          {
            key: 'resp',
            header: 'Responsável',
            width: 152,
            render: (r) => r.responsibleName ?? '—',
          },
          {
            key: 'value',
            header: 'Valor',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <span className="tabular">{r.value ? money(r.value) : '—'}</span>,
          },
          {
            key: 'recv',
            header: 'Valor recebido',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <span className="tabular">{r.receivedValue ? money(r.receivedValue) : '—'}</span>,
          },
        ]}
        empty={<EmptyState compact illustration="finance" title="Nenhum honorário encontrado" />}
      />
      <Pagination {...q.pagination} />
    </>
  );
}

interface NotifRow {
  id: string;
  type: string;
  email: string;
  lastSentAt: string | null;
  isActive: boolean;
}
/** O que cada aviso leva ao cliente (rotina contacts.notifications do backend). */
const NOTIFICATION_HINT: Record<string, string> = {
  MOVEMENTS:
    'Os andamentos novos dos tribunais e os marcados para o cliente, nos processos em que ele é cliente.',
  HEARINGS: 'As audiências marcadas ou remarcadas nos processos em que ele é cliente.',
  BILLS: 'As faturas emitidas em nome dele, com o link de pagamento.',
};
const NOTIFICATION_SCHEDULE = 'Um e-mail por dia, às 7h30, só quando há novidade.';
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
  const q = useQuery({
    queryKey: ['contacts', 'notifications', c.id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<NotifRow[]>(`/contacts/${c.id}/notifications`, undefined, { signal }),
  });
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
      {!perms.readOnly && (
        <AddBar
          label="Adicionar notificação"
          onAdd={() => {
            setErrors({});
            editor.hydrate();
            setType('MOVEMENTS');
            setEmail(c.emails[0]?.address ?? '');
            setOpen(true);
          }}
        />
      )}
      <Table<NotifRow>
        rows={q.data ?? []}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'type',
            header: 'Tipo',
            width: COLUMN_WIDTH.short,
            render: (r) =>
              CONTACT_NOTIFICATION_TYPE_LABEL[r.type as keyof typeof CONTACT_NOTIFICATION_TYPE_LABEL] ??
              r.type,
          },
          { key: 'email', header: 'Email', render: (r) => r.email },
          {
            key: 'last',
            header: 'Último envio',
            width: COLUMN_WIDTH.dateTime,
            render: (r) =>
              !r.isActive ? 'Descadastrado pelo cliente' : r.lastSentAt ? dateTime(r.lastSentAt) : '—',
          },
        ]}
        actions={(r) => (
          <IconButton
            label="Remover notificação"
            disabled={perms.readOnly || del.isPending}
            variant="ghost"
            onClick={async () => {
              if (
                await confirm({
                  title: 'Remover notificação',
                  message: `Deixar de enviar "${CONTACT_NOTIFICATION_TYPE_LABEL[r.type as keyof typeof CONTACT_NOTIFICATION_TYPE_LABEL] ?? r.type}" para ${r.email}?`,
                  confirmLabel: 'Remover',
                  danger: true,
                })
              )
                del.mutate(r.id);
            }}
            size="icon-sm"
          >
            <Icon name="trash-alt" />
          </IconButton>
        )}
        empty={
          <EmptyState
            compact
            illustration="notifications"
            title="Nenhuma notificação cadastrada"
            description={`Envie ao cliente, por e-mail, os andamentos, as audiências e as faturas. ${NOTIFICATION_SCHEDULE}`}
          />
        }
      />
      <Modal
        open={open}
        onClose={close}
        title="Adicionar notificação"
        footer={
          <ModalActions
            onCancel={close}
            confirmLabel="Salvar"
            form="contact-notification-form"
            loading={add.isPending}
          />
        }
      >
        <form
          id="contact-notification-form"
          className="stack-sm"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field
            label="Tipo"
            required
            htmlFor="n-type"
            error={errors.type}
            hint={`${NOTIFICATION_HINT[type] ?? ''} ${NOTIFICATION_SCHEDULE}`.trim()}
          >
            <Select
              id="n-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              options={Object.entries(CONTACT_NOTIFICATION_TYPE_LABEL).map(([value, l]) => ({
                value,
                label: l,
              }))}
            />
          </Field>
          <Field label="Email" required htmlFor="n-email" error={errors.email}>
            {c.emails.length > 1 ? (
              <Select
                id="n-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                options={c.emails.map((e) => ({ value: e.address, label: e.address }))}
              />
            ) : (
              <TextInput
                id="n-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                invalid={!!errors.email}
                placeholder="email@exemplo.com.br"
              />
            )}
          </Field>
        </form>
      </Modal>
    </>
  );
}
