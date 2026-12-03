import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, CodeBlock, EmptyState, Field, FormStack, Icon, Modal, Select, Skeleton, Switch, Table, Tabs, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import type { AssistantDetail, AssistantSummary, CaptainMcpRow, CaptainToolRow, ToolParam } from './types';

type Section = 'installed' | 'custom' | 'mcp';

const NATIVE_LABEL: Record<string, string> = {
  'captain--tools--faq_lookup': 'Buscar nos FAQs e documentos',
  'captain--tools--handoff': 'Passar para a equipe',
  'captain--tools--resolve_conversation': 'Resolver a conversa',
  'captain--tools--add_private_note': 'Adicionar nota privada',
  'captain--tools--add_label_to_conversation': 'Adicionar etiqueta à conversa',
};

/** Ferramentas do assistente (Captain › Ferramentas do Chatwoot): as instaladas, as HTTP próprias e os servidores MCP. */
export function ToolsTab({ assistant }: { assistant: AssistantSummary }) {
  const [section, setSection] = useState<Section>('installed');
  return (
    <>
      <Tabs items={[{ key: 'installed', label: 'Instaladas' }, { key: 'custom', label: 'Ferramentas personalizadas' }, { key: 'mcp', label: 'Servidores MCP' }]} value={section} onChange={setSection} ariaLabel="Tipo de ferramenta" className="mb-4" />
      {section === 'installed' && <Installed assistant={assistant} />}
      {section === 'custom' && <CustomTools assistant={assistant} />}
      {section === 'mcp' && <McpServers assistant={assistant} />}
    </>
  );
}

function Installed({ assistant }: { assistant: AssistantSummary }) {
  const detail = useQuery({
    queryKey: ['sa', 'captain', 'assistant', assistant.id],
    queryFn: ({ signal }) => api.get<{ assistant: AssistantDetail }>(`/superadmin/captain/assistants/${assistant.id}`, undefined, { signal }),
  });
  if (detail.isLoading) return <Skeleton height={56} count={4} />;
  if (detail.isError) return <ErrorCard title="Não foi possível carregar as ferramentas." error={detail.error} onRetry={() => void detail.refetch()} />;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {detail.data?.assistant.tools.map((t) => (
        <div key={t.name} className="rounded-lg border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{NATIVE_LABEL[t.name] ?? t.name.replace(/^custom_/, '')}</span>
            <Badge tone={t.name.startsWith('custom_') ? 'neutral' : 'info'}>{t.name.startsWith('custom_') ? 'Personalizada' : 'Nativa'}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
        </div>
      ))}
    </div>
  );
}

const EMPTY_TOOL: Partial<CaptainToolRow> & { authSecret?: string } = { slug: '', title: '', description: '', endpointUrl: 'https://', httpMethod: 'GET', authType: 'none', params: [], enabled: true };

function CustomTools({ assistant }: { assistant: AssistantSummary }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const key = ['sa', 'captain', 'tools', assistant.id];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<{ tools: CaptainToolRow[] }>(`/superadmin/captain/assistants/${assistant.id}/tools`, undefined, { signal }) });
  const [editing, setEditing] = useState<(Partial<CaptainToolRow> & { authSecret?: string }) | null>(null);
  const [test, setTest] = useState<{ tool: CaptainToolRow; input: Record<string, string>; result?: { ok: boolean; response: string } } | null>(null);
  const set = (patch: Partial<CaptainToolRow> & { authSecret?: string }) => setEditing((s) => ({ ...s, ...patch }));
  const setParam = (i: number, patch: Partial<ToolParam>) => set({ params: (editing?.params ?? []).map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const save = async () => {
    try {
      qc.setQueryData(key, await api.put<{ tools: CaptainToolRow[] }>(`/superadmin/captain/assistants/${assistant.id}/tools`, editing));
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistant', assistant.id] });
      setEditing(null);
      toast.success('Ferramenta salva. O assistente vai publicar uma nova versão.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (t: CaptainToolRow) => {
    if (!(await confirm({ title: 'Excluir a ferramenta?', message: t.title, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      qc.setQueryData(key, await api.del<{ tools: CaptainToolRow[] }>(`/superadmin/captain/assistants/${assistant.id}/tools/${t.id}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const runTest = async () => {
    if (!test) return;
    try {
      const result = await api.post<{ ok: boolean; response: string }>(`/superadmin/captain/assistants/${assistant.id}/tools/${test.tool.id}/test`, { input: test.input });
      setTest({ ...test, result });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rows = list.data?.tools ?? [];
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Chamadas HTTP que o Captain pode fazer durante a conversa, com os parâmetros que ele preenche. Só endereços https públicos.</p>
        {canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => setEditing({ ...EMPTY_TOOL })}>Nova ferramenta</Button>}
      </div>
      {list.isLoading && <Skeleton height={44} count={3} />}
      {list.isError && <ErrorCard title="Não foi possível carregar as ferramentas." error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (rows.length ? (
        <Table
          rows={rows}
          rowKey={(t) => t.id}
          columns={[
            { key: 'title', header: 'Ferramenta', render: (t) => <span><span className="font-medium">{t.title}</span><span className="block text-xs text-muted-foreground">custom_{t.slug}</span></span> },
            { key: 'endpoint', header: 'Endereço', render: (t) => <span className="text-sm text-muted-foreground">{t.httpMethod} {t.endpointUrl}</span> },
            { key: 'state', header: 'Situação', render: (t) => (t.enabled ? <Badge tone="success">Ligada</Badge> : <Badge>Desligada</Badge>) },
            ...(canWrite ? [{ key: 'actions', header: '', align: 'right' as const, render: (t: CaptainToolRow) => (
              <span className="inline-flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setTest({ tool: t, input: {} })}>Testar</Button>
                <Button variant="ghost" size="sm" onClick={() => setEditing({ ...t, authSecret: '' })}>Editar</Button>
                <Button variant="ghost" size="sm" onClick={() => void remove(t)}>Excluir</Button>
              </span>
            ) }] : []),
          ]}
        />
      ) : <EmptyState title="Nenhuma ferramenta personalizada" description="Ex.: consultar o plano de um escritório ou o status de uma cobrança no seu sistema." />)}

      <Modal open={!!editing} onClose={() => setEditing(null)} size="wide" title={editing?.id ? 'Editar ferramenta' : 'Nova ferramenta'} footer={<><Button variant="cancel" onClick={() => setEditing(null)}>Cancelar</Button><Button className="captain-button" onClick={() => void save()}>Salvar</Button></>}>
        {editing && (
          <FormStack>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome" htmlFor="tool-title" required><TextInput id="tool-title" value={editing.title ?? ''} maxLength={80} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field label="Identificador" htmlFor="tool-slug" required hint="Letras minúsculas, números e _"><TextInput id="tool-slug" value={editing.slug ?? ''} maxLength={40} onChange={(e) => set({ slug: e.target.value })} /></Field>
            </div>
            <Field label="Quando usar" htmlFor="tool-desc" required hint="O Captain lê esta descrição para decidir quando chamar."><Textarea id="tool-desc" rows={3} value={editing.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
              <Field label="Método" htmlFor="tool-method"><Select id="tool-method" value={editing.httpMethod ?? 'GET'} onChange={(e) => set({ httpMethod: e.target.value as 'GET' | 'POST' })} options={[{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }]} /></Field>
              <Field label="URL" htmlFor="tool-url" required hint="Use {{parametro}} para pôr um valor no caminho."><TextInput id="tool-url" value={editing.endpointUrl ?? ''} onChange={(e) => set({ endpointUrl: e.target.value })} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Autenticação" htmlFor="tool-auth"><Select id="tool-auth" value={editing.authType ?? 'none'} onChange={(e) => set({ authType: e.target.value as CaptainToolRow['authType'] })} options={[{ value: 'none', label: 'Nenhuma' }, { value: 'bearer', label: 'Bearer token' }, { value: 'basic', label: 'Basic (usuário:senha)' }, { value: 'header', label: 'Cabeçalho próprio' }]} /></Field>
              {editing.authType === 'header' && <Field label="Cabeçalho" htmlFor="tool-header"><TextInput id="tool-header" placeholder="X-Api-Key" value={editing.authHeader ?? ''} onChange={(e) => set({ authHeader: e.target.value })} /></Field>}
            </div>
            {editing.authType !== 'none' && (
              <Field label="Segredo" htmlFor="tool-secret" hint={editing.hasSecret ? 'Guardado cifrado. Em branco, mantém o atual.' : 'Guardado cifrado; nunca vai para o modelo.'}>
                <TextInput id="tool-secret" type="password" autoComplete="off" value={editing.authSecret ?? ''} onChange={(e) => set({ authSecret: e.target.value })} />
              </Field>
            )}
            <div>
              <div className="mb-2 flex items-center justify-between"><span className="text-sm font-medium">Parâmetros</span><Button variant="outline" size="sm" icon={<Icon name="plus" />} onClick={() => set({ params: [...(editing.params ?? []), { name: '', type: 'string', description: '', required: true }] })}>Parâmetro</Button></div>
              {(editing.params ?? []).map((p, i) => (
                <div key={i} className="mb-2 grid items-end gap-2 sm:grid-cols-[1fr_120px_2fr_auto_auto]">
                  <Field label="Nome" htmlFor={`p-name-${i}`}><TextInput id={`p-name-${i}`} value={p.name} onChange={(e) => setParam(i, { name: e.target.value })} /></Field>
                  <Field label="Tipo" htmlFor={`p-type-${i}`}><Select id={`p-type-${i}`} value={p.type} onChange={(e) => setParam(i, { type: e.target.value as ToolParam['type'] })} options={[{ value: 'string', label: 'Texto' }, { value: 'number', label: 'Número' }, { value: 'boolean', label: 'Sim/não' }]} /></Field>
                  <Field label="Descrição" htmlFor={`p-desc-${i}`}><TextInput id={`p-desc-${i}`} value={p.description ?? ''} onChange={(e) => setParam(i, { description: e.target.value })} /></Field>
                  <Switch checked={!!p.required} onChange={(v) => setParam(i, { required: v })} label="Obrigatório" />
                  <Button variant="ghost" size="sm" onClick={() => set({ params: (editing.params ?? []).filter((_, j) => j !== i) })}>Remover</Button>
                </div>
              ))}
            </div>
            {editing.httpMethod === 'POST' && <Field label="Corpo da requisição (opcional)" htmlFor="tool-body" hint='JSON com {{parametro}}; em branco, os parâmetros vão como JSON.'><Textarea id="tool-body" rows={4} value={editing.requestTemplate ?? ''} onChange={(e) => set({ requestTemplate: e.target.value })} /></Field>}
            <Switch checked={editing.enabled !== false} onChange={(v) => set({ enabled: v })} label="Ligada" />
          </FormStack>
        )}
      </Modal>

      <Modal open={!!test} onClose={() => setTest(null)} title={`Testar ${test?.tool.title ?? ''}`} footer={<><Button variant="cancel" onClick={() => setTest(null)}>Fechar</Button><Button className="captain-button" onClick={() => void runTest()}>Chamar</Button></>}>
        {test && (
          <FormStack>
            {test.tool.params.map((p) => <Field key={p.name} label={p.name} htmlFor={`t-${p.name}`}><TextInput id={`t-${p.name}`} value={test.input[p.name] ?? ''} onChange={(e) => setTest({ ...test, input: { ...test.input, [p.name]: e.target.value } })} /></Field>)}
            {test.result && <><Badge tone={test.result.ok ? 'success' : 'danger'}>{test.result.ok ? 'Respondeu' : 'Falhou'}</Badge><CodeBlock>{test.result.response}</CodeBlock></>}
          </FormStack>
        )}
      </Modal>
    </>
  );
}

function McpServers({ assistant }: { assistant: AssistantSummary }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const key = ['sa', 'captain', 'mcp', assistant.id];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<{ servers: CaptainMcpRow[] }>(`/superadmin/captain/assistants/${assistant.id}/mcp`, undefined, { signal }) });
  const [editing, setEditing] = useState<{ id?: string; name: string; url: string; token: string; enabled: boolean; hasToken?: boolean } | null>(null);
  const save = async () => {
    if (!editing) return;
    try {
      qc.setQueryData(key, await api.put<{ servers: CaptainMcpRow[] }>(`/superadmin/captain/assistants/${assistant.id}/mcp`, { ...editing, token: editing.token || null }));
      setEditing(null);
      toast.success('Servidor salvo. O token vai para o cofre da Anthropic na próxima publicação.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (s: CaptainMcpRow) => {
    if (!(await confirm({ title: 'Remover o servidor MCP?', message: s.name, confirmLabel: 'Remover', danger: true }))) return;
    try {
      qc.setQueryData(key, await api.del<{ servers: CaptainMcpRow[] }>(`/superadmin/captain/assistants/${assistant.id}/mcp/${s.id}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rows = list.data?.servers ?? [];
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Servidores MCP remotos que o agente acessa. O token fica no cofre (vault) da Anthropic e é aplicado na saída: nunca entra no prompt.</p>
        {canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => setEditing({ name: '', url: 'https://', token: '', enabled: true })}>Novo servidor</Button>}
      </div>
      {list.isLoading && <Skeleton height={44} count={2} />}
      {list.isError && <ErrorCard title="Não foi possível carregar os servidores." error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (rows.length ? (
        <Table
          rows={rows}
          rowKey={(s) => s.id}
          columns={[
            { key: 'name', header: 'Servidor', render: (s) => <span className="font-medium">{s.name}</span> },
            { key: 'url', header: 'URL', render: (s) => <span className="text-sm text-muted-foreground">{s.url}</span> },
            { key: 'token', header: 'Credencial', render: (s) => (!s.hasToken ? 'Sem token' : s.vaulted ? <Badge tone="success">No cofre</Badge> : <Badge tone="warning">Aguardando publicação</Badge>) },
            ...(canWrite ? [{ key: 'actions', header: '', align: 'right' as const, render: (s: CaptainMcpRow) => (
              <span className="inline-flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing({ id: s.id, name: s.name, url: s.url, token: '', enabled: s.enabled, hasToken: s.hasToken })}>Editar</Button>
                <Button variant="ghost" size="sm" onClick={() => void remove(s)}>Remover</Button>
              </span>
            ) }] : []),
          ]}
        />
      ) : <EmptyState title="Nenhum servidor MCP" />)}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Editar servidor MCP' : 'Novo servidor MCP'} footer={<><Button variant="cancel" onClick={() => setEditing(null)}>Cancelar</Button><Button className="captain-button" onClick={() => void save()}>Salvar</Button></>}>
        {editing && (
          <FormStack>
            <Field label="Nome" htmlFor="mcp-name" required hint="Letras minúsculas, números, - e _"><TextInput id="mcp-name" value={editing.name} maxLength={40} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="URL" htmlFor="mcp-url" required><TextInput id="mcp-url" value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} /></Field>
            <Field label="Token (bearer)" htmlFor="mcp-token" hint={editing.hasToken ? 'Em branco, mantém o atual.' : 'Opcional.'}><TextInput id="mcp-token" type="password" autoComplete="off" value={editing.token} onChange={(e) => setEditing({ ...editing, token: e.target.value })} /></Field>
            <Switch checked={editing.enabled} onChange={(v) => setEditing({ ...editing, enabled: v })} label="Ligado" />
          </FormStack>
        )}
      </Modal>
    </>
  );
}
