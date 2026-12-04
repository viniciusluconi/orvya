import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BackLink, Badge, Banner, Button, Card, EmptyState, Field, Icon, PageHeader, Select, Skeleton, Table, Tabs } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { CaptainMark } from '@/widget/icons';
import { captainAssistantPath, captainPath, supportPath } from '../../paths';
import { useSaPerms } from '../../ui';
import { DocumentsTab, FaqsTab } from './KnowledgeTabs';
import { EngineTab } from './EngineTab';
import { PlaygroundTab } from './PlaygroundTab';
import { TenantsTab } from './TenantsTab';
import { ToolsTab } from './ToolsTab';
import { MODEL_LABEL, usd, type AssistantSummary, type CaptainUsage } from './types';

export type CaptainTab = 'overview' | 'assistants' | 'docs' | 'faqs' | 'tools' | 'playground' | 'engine' | 'tenants';

const TABS: { key: CaptainTab; label: string }[] = [
  { key: 'overview', label: 'Visão geral' },
  { key: 'assistants', label: 'Assistentes' },
  { key: 'docs', label: 'Documentos' },
  { key: 'faqs', label: 'FAQs' },
  { key: 'tools', label: 'Ferramentas' },
  { key: 'playground', label: 'Playground' },
  { key: 'engine', label: 'Motor (Claude)' },
  { key: 'tenants', label: 'App dos escritórios' },
];

/** Abas que trabalham sobre um assistente escolhido no topo. */
const PER_ASSISTANT: CaptainTab[] = ['docs', 'faqs', 'tools', 'playground'];

/**
 * Super Admin › Captain (a marca e as telas do Captain do Chatwoot): assistentes que respondem nas caixas do
 * Atendimento pelos Managed Agents da Anthropic, a base de conhecimento, as ferramentas, o playground, o motor (chave e
 * tetos) e a política do Captain no app dos escritórios.
 */
export default function CaptainRoute() {
  const me = useMe();
  const { canClients } = useSaPerms();
  if (me.features?.support !== true || !canClients) return <NotFoundPage />;
  return <CaptainPage />;
}

function CaptainPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'overview') as CaptainTab;
  const list = useQuery({
    queryKey: ['sa', 'captain', 'assistants'],
    queryFn: ({ signal }) => api.get<{ assistants: AssistantSummary[]; configured: boolean }>('/superadmin/captain/assistants', undefined, { signal }),
  });
  const assistants = list.data?.assistants ?? [];
  const selected = assistants.find((a) => a.id === params.get('assistant')) ?? assistants[0];
  const setTab = (t: CaptainTab) => setParams((p) => { const n = new URLSearchParams(p); if (t === 'overview') n.delete('tab'); else n.set('tab', t); return n; }, { replace: true });
  const setAssistant = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('assistant', id); return n; }, { replace: true });

  return (
    <>
      <PageHeader
        title={<span className="inline-flex items-center gap-2"><CaptainMark size={26} /> <span className="captain-text">Captain</span></span>}
        subtitle="Assistente de IA do Atendimento: responde no WhatsApp, no site e no app, ajuda a equipe na conversa e aprende com as conversas resolvidas."
        back={<BackLink to={supportPath()} label="Atendimento" />}
      />
      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Seções do Captain" className="mb-4" />
      {list.data && !list.data.configured && tab !== 'engine' && tab !== 'tenants' && (
        <Banner tone="warning" title="O Captain ainda não está ligado" className="mb-4" action={<Button variant="outline" size="sm" onClick={() => setTab('engine')}>Configurar o motor</Button>}>
          Salve a chave da API da Anthropic em Motor (Claude) para os assistentes responderem.
        </Banner>
      )}
      {PER_ASSISTANT.includes(tab) && assistants.length > 1 && selected && (
        <div className="mb-4 max-w-sm">
          <Field label="Assistente" htmlFor="captain-assistant">
            <Select id="captain-assistant" value={selected.id} onChange={(e) => setAssistant(e.target.value)} options={assistants.map((a) => ({ value: a.id, label: a.name }))} />
          </Field>
        </div>
      )}
      {list.isLoading && <Skeleton height={44} count={4} />}
      {list.isError && <ErrorCard title="Não foi possível carregar o Captain." error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (
        <>
          {tab === 'overview' && <Overview assistants={assistants} />}
          {tab === 'assistants' && <AssistantsTab assistants={assistants} />}
          {PER_ASSISTANT.includes(tab) && !selected && <NoAssistant />}
          {tab === 'docs' && selected && <DocumentsTab assistant={selected} />}
          {tab === 'faqs' && selected && <FaqsTab assistant={selected} />}
          {tab === 'tools' && selected && <ToolsTab assistant={selected} />}
          {tab === 'playground' && selected && <PlaygroundTab assistant={selected} />}
          {tab === 'engine' && <EngineTab />}
          {tab === 'tenants' && <TenantsTab />}
        </>
      )}
    </>
  );
}

function NoAssistant() {
  const navigate = useNavigate();
  const { canWrite } = useSaPerms();
  return <EmptyState title="Nenhum assistente" description="Crie um assistente para cadastrar documentos, FAQs e ferramentas." action={canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => navigate(captainAssistantPath('new'))}>Novo assistente</Button>} />;
}

export function SyncBadge({ sync }: { sync: AssistantSummary['sync'] }) {
  if (sync.status === 'synced') return <Badge tone="success">Publicado · v{sync.version}</Badge>;
  if (sync.status === 'failed') return <Badge tone="danger" title={sync.error ?? undefined}>Falha ao publicar</Badge>;
  return <Badge tone="warning">Publicação pendente</Badge>;
}

function AssistantsTab({ assistants }: { assistants: AssistantSummary[] }) {
  const navigate = useNavigate();
  const { canWrite } = useSaPerms();
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Cada assistente vira um agente nos Managed Agents da Anthropic; salvar publica uma nova versão.</p>
        {canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => navigate(captainAssistantPath('new'))}>Novo assistente</Button>}
      </div>
      {assistants.length ? (
        <Table
          rows={assistants}
          rowKey={(a) => a.id}
          onRowClick={(a) => navigate(captainAssistantPath(a.id))}
          columns={[
            { key: 'name', header: 'Assistente', render: (a) => <span><span className="font-medium">{a.name}</span><span className="block text-xs text-muted-foreground">{MODEL_LABEL[a.model] ?? a.model}</span></span> },
            { key: 'inboxes', header: 'Caixas de entrada', render: (a) => (a.inboxes.length ? a.inboxes.map((i) => i.name).join(', ') : <span className="text-muted-foreground">Nenhuma</span>) },
            { key: 'knowledge', header: 'Conhecimento', render: (a) => `${a.documents} documentos · ${a.responses} FAQs${a.pendingResponses ? ` · ${a.pendingResponses} pendentes` : ''}` },
            { key: 'sync', header: 'Situação', render: (a) => <SyncBadge sync={a.sync} /> },
          ]}
        />
      ) : <NoAssistant />}
    </>
  );
}

function Overview({ assistants }: { assistants: AssistantSummary[] }) {
  const navigate = useNavigate();
  const usage = useQuery({
    queryKey: ['sa', 'captain', 'usage', 'current'],
    queryFn: ({ signal }) => api.get<CaptainUsage>('/superadmin/captain/usage', undefined, { signal }),
  });
  const u = usage.data;
  const rate = u?.totals.resolvedByCaptainRate;
  const pending = assistants.reduce((n, a) => n + a.pendingResponses, 0);
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="captain-card" title="Conversas no mês" compact>{u ? <span className="text-2xl font-semibold">{u.totals.conversations.toLocaleString('pt-BR')}</span> : <Skeleton height={28} />}</Card>
        <Card className="captain-card" title="Resolvidas sem a equipe" compact>{u ? <span className="text-2xl font-semibold">{rate == null ? '—' : `${Math.round(rate * 100)}%`}</span> : <Skeleton height={28} />}</Card>
        <Card className="captain-card" title="Passadas para a equipe" compact>{u ? <span className="text-2xl font-semibold">{u.totals.handoffs.toLocaleString('pt-BR')}</span> : <Skeleton height={28} />}</Card>
        <Card className="captain-card" title="Gasto no mês" compact>{u ? <span className="text-2xl font-semibold">{usd(u.totals.costCents)}<span className="ml-1 text-sm font-normal text-muted-foreground">de {usd(u.monthlyLimitCents)}</span></span> : <Skeleton height={28} />}</Card>
      </div>
      {pending > 0 && (
        <Banner tone="info" title={`${pending} FAQ${pending > 1 ? 's' : ''} aguardando revisão`} action={<Button variant="outline" size="sm" onClick={() => navigate(captainPath('faqs'))}>Revisar</Button>}>
          O Captain aprendeu com conversas encerradas. Aprove para entrarem nas respostas.
        </Banner>
      )}
      <Card title="Assistentes">
        {assistants.length ? (
          <ul className="divide-y">
            {assistants.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                <button type="button" className="text-left font-medium hover:underline" onClick={() => navigate(captainAssistantPath(a.id))}>{a.name}</button>
                <span className="flex items-center gap-2 text-sm text-muted-foreground">{a.inboxes.length} caixa{a.inboxes.length === 1 ? '' : 's'} <SyncBadge sync={a.sync} /></span>
              </li>
            ))}
          </ul>
        ) : <NoAssistant />}
      </Card>
      {u && u.assistants.length > 0 && (
        <Card title="Uso por assistente" flush>
          <Table
            rows={u.assistants}
            rowKey={(r) => r.assistantId}
            columns={[
              { key: 'name', header: 'Assistente', render: (r) => r.name },
              { key: 'conv', header: 'Conversas', align: 'right', render: (r) => r.conversations.toLocaleString('pt-BR') },
              { key: 'replies', header: 'Respostas', align: 'right', render: (r) => r.replies.toLocaleString('pt-BR') },
              { key: 'handoffs', header: 'Para a equipe', align: 'right', render: (r) => r.handoffs.toLocaleString('pt-BR') },
              { key: 'cost', header: 'Gasto', align: 'right', render: (r) => usd(r.costCents) },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
