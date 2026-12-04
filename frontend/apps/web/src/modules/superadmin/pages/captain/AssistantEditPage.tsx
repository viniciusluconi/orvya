import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BackLink, Banner, Button, Card, EmptyState, Field, FormStack, Icon, Modal, PageHeader, Select, Skeleton, Switch, Tabs, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { CaptainMark } from '@/widget/icons';
import { captainAssistantPath, captainPath } from '../../paths';
import { useSaPerms } from '../../ui';
import { channelIcon } from '../support/ConversationList';
import type { SupportInboxSummary } from '../support/types';
import { SyncBadge } from './CaptainPage';
import { MODEL_LABEL, type AssistantConfig, type AssistantDetail, type CaptainScenarioRow } from './types';

type Tab = 'basic' | 'inst' | 'guard' | 'guide' | 'scen' | 'inb' | 'tools';

const TABS: { key: Tab; label: string }[] = [
  { key: 'basic', label: 'Básico' },
  { key: 'inst', label: 'Instruções' },
  { key: 'guard', label: 'Proteções' },
  { key: 'guide', label: 'Diretrizes' },
  { key: 'scen', label: 'Cenários' },
  { key: 'inb', label: 'Caixas de entrada' },
  { key: 'tools', label: 'Recursos' },
];

const CONFIG: AssistantConfig = {
  productName: 'Orvya', featureFaq: true, featureMemory: false, featureContactAttributes: true, featureResolve: true, featureNotes: true, featureLabels: true,
  handoffMessage: '', resolutionMessage: '',
};

interface Draft {
  name: string;
  description: string;
  model: string;
  config: AssistantConfig;
  responseGuidelines: string[];
  guardrails: string[];
}

const EMPTY: Draft = { name: '', description: '', model: 'claude-opus-5-5', config: CONFIG, responseGuidelines: [], guardrails: [] };

/**
 * Novo assistente e a edição (as telas do assistente do Captain no Chatwoot): básico, instruções, proteções,
 * diretrizes, cenários, caixas de entrada e recursos. Salvar publica uma nova versão do agente gerenciado.
 */
export default function AssistantEditRoute() {
  const me = useMe();
  const { canWrite, canClients } = useSaPerms();
  if (me.features?.support !== true || !canClients || !canWrite) return <NotFoundPage />;
  return <AssistantEditPage />;
}

function AssistantEditPage() {
  const { id = 'new' } = useParams();
  const creating = id === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'basic') as Tab;
  const detail = useQuery({
    queryKey: ['sa', 'captain', 'assistant', id],
    queryFn: ({ signal }) => api.get<{ assistant: AssistantDetail }>(`/superadmin/captain/assistants/${id}`, undefined, { signal }),
    enabled: !creating,
  });
  const a = detail.data?.assistant;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (a) setDraft({ name: a.name, description: a.description, model: a.model, config: a.config, responseGuidelines: a.responseGuidelines, guardrails: a.guardrails });
  }, [a]);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setCfg = (patch: Partial<AssistantConfig>) => setDraft((d) => ({ ...d, config: { ...d.config, ...patch } }));
  const saved = (data: { assistant: AssistantDetail }) => {
    qc.setQueryData(['sa', 'captain', 'assistant', data.assistant.id], data);
    void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { ...draft, responseGuidelines: draft.responseGuidelines.filter((l) => l.trim()), guardrails: draft.guardrails.filter((l) => l.trim()) };
      if (creating) {
        const data = await api.post<{ assistant: AssistantDetail }>('/superadmin/captain/assistants', body);
        saved(data);
        toast.success('Assistente criado. A primeira versão está sendo publicada.');
        navigate(captainAssistantPath(data.assistant.id, 'inb'), { replace: true });
      } else {
        saved(await api.put<{ assistant: AssistantDetail }>(`/superadmin/captain/assistants/${id}`, body));
        toast.success('Salvo. Uma nova versão do agente está sendo publicada.');
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const publish = async () => {
    try {
      saved(await api.post<{ assistant: AssistantDetail }>(`/superadmin/captain/assistants/${id}/sync`));
      toast.success('Versão publicada.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async () => {
    if (!(await confirm({ title: 'Excluir o assistente?', message: 'As caixas de entrada dele voltam a mandar as conversas direto para a equipe. Documentos, FAQs e ferramentas são excluídos.', confirmLabel: 'Excluir assistente', danger: true }))) return;
    try {
      await api.del(`/superadmin/captain/assistants/${id}`);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
      navigate(captainPath('assistants'));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (!creating && detail.isLoading) return <Skeleton height={44} count={5} />;
  if (!creating && (detail.isError || !a)) return <ErrorCard title="Não foi possível carregar o assistente." error={detail.error} onRetry={() => void detail.refetch()} />;
  const setTab = (t: Tab) => setParams((p) => { const n = new URLSearchParams(p); n.set('tab', t); return n; }, { replace: true });
  const listTab = tab === 'guard' || tab === 'guide';
  const editsDraft = ['basic', 'inst', 'guard', 'guide', 'tools'].includes(tab);

  return (
    <>
      <PageHeader
        title={<span className="inline-flex items-center gap-2"><CaptainMark size={22} /> {creating ? 'Novo assistente' : a?.name}</span>}
        subtitle={creating ? 'O assistente vira um agente nos Managed Agents da Anthropic.' : `${MODEL_LABEL[a?.model ?? ''] ?? a?.model} · ${a?.inboxes.length ?? 0} caixa(s) de entrada`}
        back={<BackLink to={captainPath('assistants')} label="Captain" />}
        badges={a && <SyncBadge sync={a.sync} />}
        actions={!creating && (
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => void publish()}>Publicar agora</Button>
            <Button variant="ghost" onClick={() => void remove()}>Excluir</Button>
          </span>
        )}
      />
      {a?.sync.status === 'failed' && <Banner tone="danger" title="A última publicação falhou" className="mb-4">{a.sync.error}</Banner>}
      {creating ? null : <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Seções do assistente" className="mb-4" />}

      {(creating || tab === 'basic') && (
        <Card>
          <FormStack>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome" htmlFor="as-name" required><TextInput id="as-name" value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="Nome do produto" htmlFor="as-product" hint="O Captain só fala deste produto."><TextInput id="as-product" value={draft.config.productName} maxLength={60} onChange={(e) => setCfg({ productName: e.target.value })} /></Field>
            </div>
            <Field label="Modelo" htmlFor="as-model"><Select id="as-model" value={draft.model} onChange={(e) => set({ model: e.target.value })} options={Object.entries(MODEL_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
            {creating && <Field label="Instruções" htmlFor="as-desc" hint="Quem o assistente atende e como deve agir."><Textarea id="as-desc" rows={6} value={draft.description} onChange={(e) => set({ description: e.target.value })} /></Field>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mensagem ao passar para a equipe" htmlFor="as-handoff" hint="Usada quando o Captain passa sem escrever nada."><Textarea id="as-handoff" rows={2} value={draft.config.handoffMessage} onChange={(e) => setCfg({ handoffMessage: e.target.value })} /></Field>
              <Field label="Mensagem ao resolver" htmlFor="as-resolve"><Textarea id="as-resolve" rows={2} value={draft.config.resolutionMessage} onChange={(e) => setCfg({ resolutionMessage: e.target.value })} /></Field>
            </div>
          </FormStack>
        </Card>
      )}
      {!creating && tab === 'inst' && (
        <Card>
          <Field label="Instruções" htmlFor="as-inst" hint="Quem o assistente atende, o tom e o que fazer. Entra na identidade do agente.">
            <Textarea id="as-inst" rows={14} value={draft.description} maxLength={4000} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </Card>
      )}
      {!creating && listTab && (
        <LinesEditor
          hint={tab === 'guard' ? 'Mantém as coisas no caminho: apenas os tipos de perguntas que você quer que o assistente responda.' : 'O jeito e a estrutura das respostas do assistente.'}
          addLabel={tab === 'guard' ? 'Adicionar proteção' : 'Adicionar diretriz'}
          lines={tab === 'guard' ? draft.guardrails : draft.responseGuidelines}
          onChange={(lines) => set(tab === 'guard' ? { guardrails: lines } : { responseGuidelines: lines })}
        />
      )}
      {!creating && tab === 'tools' && (
        <Card title="Recursos do assistente">
          <div className="grid gap-3">
            <Switch checked={draft.config.featureFaq} onChange={(v) => setCfg({ featureFaq: v })} label="Buscar nos FAQs e documentos antes de responder" />
            <Switch checked={draft.config.featureMemory} onChange={(v) => setCfg({ featureMemory: v })} label="Aprender com as conversas (sugere FAQs das conversas encerradas)" />
            <Switch checked={draft.config.featureContactAttributes} onChange={(v) => setCfg({ featureContactAttributes: v })} label="Ler os atributos do contato e da conversa" />
            <Switch checked={draft.config.featureResolve} onChange={(v) => setCfg({ featureResolve: v })} label="Resolver a conversa quando a pessoa confirmar" />
            <Switch checked={draft.config.featureNotes} onChange={(v) => setCfg({ featureNotes: v })} label="Adicionar notas privadas para a equipe" />
            <Switch checked={draft.config.featureLabels} onChange={(v) => setCfg({ featureLabels: v })} label="Adicionar etiquetas à conversa" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">Ferramentas HTTP e servidores MCP ficam em Captain › Ferramentas.</p>
        </Card>
      )}
      {!creating && tab === 'scen' && a && <Scenarios assistantId={a.id} />}
      {!creating && tab === 'inb' && a && <Inboxes assistant={a} />}

      {(creating || editsDraft) && (
        <div className="mt-4 flex justify-end">
          <Button className="captain-button" onClick={() => void save()} disabled={saving || !draft.name.trim()}>{creating ? 'Criar assistente' : 'Salvar e publicar versão'}</Button>
        </div>
      )}
    </>
  );
}

function LinesEditor({ hint, addLabel, lines, onChange }: { hint: string; addLabel: string; lines: string[]; onChange: (lines: string[]) => void }) {
  return (
    <Card>
      <p className="mb-3 text-sm text-muted-foreground">{hint}</p>
      <div className="grid gap-2">
        {lines.map((l, i) => (
          <div key={i} className="flex items-center gap-2">
            <TextInput aria-label={`Item ${i + 1}`} value={l} maxLength={300} onChange={(e) => onChange(lines.map((x, j) => (j === i ? e.target.value : x)))} />
            <Button variant="ghost" size="sm" onClick={() => onChange(lines.filter((_, j) => j !== i))}>Remover</Button>
          </div>
        ))}
      </div>
      <Button variant="outline" size="sm" className="mt-3" icon={<Icon name="plus" />} onClick={() => onChange([...lines, ''])} disabled={lines.length >= 30}>{addLabel}</Button>
    </Card>
  );
}

function Scenarios({ assistantId }: { assistantId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['sa', 'captain', 'scenarios', assistantId];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<{ scenarios: CaptainScenarioRow[] }>(`/superadmin/captain/assistants/${assistantId}/scenarios`, undefined, { signal }) });
  const [editing, setEditing] = useState<Partial<CaptainScenarioRow> | null>(null);
  const save = async (s: Partial<CaptainScenarioRow>) => {
    try {
      qc.setQueryData(key, await api.put<{ scenarios: CaptainScenarioRow[] }>(`/superadmin/captain/assistants/${assistantId}/scenarios`, s));
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistant', assistantId] });
      setEditing(null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (s: CaptainScenarioRow) => {
    try {
      qc.setQueryData(key, await api.del<{ scenarios: CaptainScenarioRow[] }>(`/superadmin/captain/assistants/${assistantId}/scenarios/${s.id}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rows = list.data?.scenarios ?? [];
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Dê contexto ao assistente: o que fazer em situações específicas.</p>
        <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => setEditing({ title: '', description: '', instruction: '', enabled: true })}>Novo cenário</Button>
      </div>
      {list.isLoading && <Skeleton height={56} count={2} />}
      {list.data && (rows.length ? (
        <div className="grid gap-3">
          {rows.map((s) => (
            <Card key={s.id} title={s.title} action={<span className="flex items-center gap-2"><Switch checked={s.enabled} onChange={(v) => void save({ ...s, enabled: v })} label={s.enabled ? 'Ligado' : 'Desligado'} /><Button variant="ghost" size="sm" onClick={() => setEditing(s)}>Editar</Button><Button variant="ghost" size="sm" onClick={() => void remove(s)}>Excluir</Button></span>}>
              <p className="text-sm text-muted-foreground">{s.description}</p>
              <p className="mt-2 whitespace-pre-wrap text-sm">{s.instruction}</p>
            </Card>
          ))}
        </div>
      ) : <EmptyState title="Nenhum cenário" description="Ex.: pedido de cancelamento, usuário sem acesso ao escritório." />)}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Editar cenário' : 'Novo cenário'} footer={<><Button variant="cancel" onClick={() => setEditing(null)}>Cancelar</Button><Button className="captain-button" onClick={() => editing && void save(editing)} disabled={!editing?.title?.trim() || !editing?.description?.trim() || !editing?.instruction?.trim()}>Salvar</Button></>}>
        <FormStack>
          <Field label="Título" htmlFor="sc-title" required><TextInput id="sc-title" maxLength={80} value={editing?.title ?? ''} onChange={(e) => setEditing((s) => ({ ...s, title: e.target.value }))} /></Field>
          <Field label="Quando vale" htmlFor="sc-desc" required><TextInput id="sc-desc" maxLength={500} value={editing?.description ?? ''} onChange={(e) => setEditing((s) => ({ ...s, description: e.target.value }))} /></Field>
          <Field label="Instruções" htmlFor="sc-inst" required><Textarea id="sc-inst" rows={8} value={editing?.instruction ?? ''} onChange={(e) => setEditing((s) => ({ ...s, instruction: e.target.value }))} /></Field>
        </FormStack>
      </Modal>
    </>
  );
}

function Inboxes({ assistant }: { assistant: AssistantDetail }) {
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['sa', 'support', 'inboxes'], queryFn: ({ signal }) => api.get<{ inboxes: SupportInboxSummary[] }>('/superadmin/support/inboxes', undefined, { signal }) });
  const toggle = async (inbox: SupportInboxSummary, on: boolean) => {
    try {
      await api.put(`/superadmin/support/inboxes/${inbox.id}`, { captainAssistantId: on ? assistant.id : null });
      void qc.invalidateQueries({ queryKey: ['sa', 'support', 'inboxes'] });
      void qc.invalidateQueries({ queryKey: ['sa', 'captain'] });
      toast.success(on ? `O Captain passa a responder em ${inbox.name}.` : `${inbox.name} volta a mandar as conversas para a equipe.`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  if (list.isLoading) return <Skeleton height={56} count={3} />;
  if (list.isError) return <ErrorCard title="Não foi possível carregar as caixas." error={list.error} onRetry={() => void list.refetch()} />;
  return (
    <Card title="Onde o assistente responde">
      <p className="mb-3 text-sm text-muted-foreground">Mensagens novas nestas caixas passam primeiro pelo Captain. Quando a pessoa pede a equipe, ou o Captain não consegue ajudar, a conversa vai para “Aguardando a equipe”.</p>
      <ul className="divide-y">
        {(list.data?.inboxes ?? []).map((i) => {
          const other = i.captainAssistantId && i.captainAssistantId !== assistant.id;
          return (
            <li key={i.id} className="flex items-center justify-between gap-3 py-2">
              <span className="inline-flex items-center gap-2"><Icon name={channelIcon(i.channel)} size="sm" aria-hidden /> <span className="font-medium">{i.name}</span>{other && <span className="text-xs text-muted-foreground">(com outro assistente)</span>}</span>
              <Switch checked={i.captainAssistantId === assistant.id} onChange={(v) => void toggle(i, v)} label={i.captainAssistantId === assistant.id ? 'Ligado' : 'Desligado'} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
