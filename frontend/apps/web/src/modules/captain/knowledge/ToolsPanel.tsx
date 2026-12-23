import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Field,
  FormModal,
  FormStack,
  PasswordInput,
  Select,
  Skeleton,
  Switch,
  TextInput,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { errorMessage } from '@/lib/api';
import { CardList, CardMeta, KnowledgeCard } from './cards';
import {
  customToolsKey,
  knowledgeApi,
  mcpServersKey,
  mcpToolsKey,
  type CustomTool,
  type McpServer,
} from './api';
import { useSave } from './useKnowledge';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const AUTH = [
  { value: 'none', label: 'Nenhuma' },
  { value: 'bearer', label: 'Token (Bearer)' },
  { value: 'basic', label: 'Usuário e senha' },
  { value: 'header', label: 'Cabeçalho próprio' },
];

const SERVER_STATUS: Record<McpServer['status'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  ACTIVE: { label: 'Conectado', tone: 'success' },
  FAILED: { label: 'Não conectou', tone: 'danger' },
  NEEDS_CREDENTIALS: { label: 'Credencial recusada', tone: 'warning' },
};

/** A API responde com a situação da conexão: a que falhou grava o servidor, mas não o deixa conectado. */
const ifConnected = (ok: string, failed: string) => (srv: McpServer) =>
  srv.status === 'ACTIVE' ? ok : { warning: `${failed} ${srv.lastError ?? ''}`.trim() };
const reread = (ok: string) => ifConnected(ok, 'A lista não foi relida.');

interface ToolDraft {
  id: string | null;
  title: string;
  description: string;
  endpointUrl: string;
  httpMethod: string;
  authType: string;
  authHeader: string;
  secret: string;
  params: { name: string; type: string; description: string; required: boolean }[];
}

const EMPTY_TOOL: ToolDraft = {
  id: null,
  title: '',
  description: '',
  endpointUrl: '',
  httpMethod: 'GET',
  authType: 'none',
  authHeader: '',
  secret: '',
  params: [],
};

const toolDraftOf = (t: CustomTool): ToolDraft => ({
  id: t.id,
  title: t.title,
  description: t.description ?? '',
  endpointUrl: t.endpointUrl,
  httpMethod: t.httpMethod,
  authType: t.authType,
  authHeader: t.authHeader ?? '',
  secret: '',
  params: t.params.map((p) => ({
    name: p.name,
    type: p.type ?? 'string',
    description: p.description ?? '',
    required: p.required === true,
  })),
});

interface ServerDraft {
  id: string | null;
  name: string;
  url: string;
  authType: string;
  authHeader: string;
  token: string;
}

const EMPTY_SERVER: ServerDraft = {
  id: null,
  name: '',
  url: '',
  authType: 'none',
  authHeader: '',
  token: '',
};

/**
 * Ferramentas de fora do Orvya que o Assistente pode usar: um endereço do próprio escritório, ou um servidor que oferece
 * várias ferramentas de uma vez. Ferramenta que só consulta roda direto; ferramenta que altera dados sempre para e
 * espera a confirmação de quem perguntou, na tela.
 */
export default function ToolsPanel({ assistantId }: { assistantId: string }) {
  const { save, saving } = useSave();
  const [tool, setTool] = useState<ToolDraft | null>(null);
  const [server, setServer] = useState<ServerDraft | null>(null);
  const [testing, setTesting] = useState<CustomTool | null>(null);
  const [openServer, setOpenServer] = useState<McpServer | null>(null);
  const [removing, setRemoving] = useState<{ kind: 'tool' | 'server'; id: string; name: string } | null>(
    null,
  );

  const tools = useQuery({
    queryKey: customToolsKey(assistantId),
    queryFn: ({ signal }) => knowledgeApi.customTools(assistantId, signal),
  });
  const servers = useQuery({
    queryKey: mcpServersKey(assistantId),
    queryFn: ({ signal }) => knowledgeApi.mcpServers(assistantId, signal),
  });

  const toolKeys = [customToolsKey(assistantId)];
  const serverKeys = [mcpServersKey(assistantId)];
  const setTd = (patch: Partial<ToolDraft>) => setTool((d) => (d ? { ...d, ...patch } : d));
  const setSd = (patch: Partial<ServerDraft>) => setServer((d) => (d ? { ...d, ...patch } : d));

  const submitTool = async () => {
    if (!tool) return;
    const body: Record<string, unknown> = {
      title: tool.title,
      description: tool.description,
      endpointUrl: tool.endpointUrl,
      httpMethod: tool.httpMethod,
      authType: tool.authType,
      authHeader: tool.authHeader || undefined,
      params: tool.params.filter((p) => p.name.trim() !== ''),
    };
    if (tool.secret !== '') body.secret = tool.secret;
    const ok = await save(
      () =>
        tool.id
          ? knowledgeApi.updateCustomTool(tool.id, body)
          : knowledgeApi.createCustomTool(assistantId, body),
      tool.id ? 'Ferramenta salva.' : 'Ferramenta criada.',
      toolKeys,
    );
    if (ok) setTool(null);
  };

  const submitServer = async () => {
    if (!server) return;
    const body: Record<string, unknown> = {
      name: server.name,
      url: server.url,
      authType: server.authType,
      authHeader: server.authHeader || undefined,
    };
    if (server.token !== '') body.token = server.token;
    const ok = await save(
      () =>
        server.id
          ? knowledgeApi.updateMcpServer(server.id, body)
          : knowledgeApi.createMcpServer(assistantId, body),
      ifConnected(
        server.id ? 'Servidor salvo.' : 'Servidor conectado. Confira as ferramentas que ele oferece.',
        'O servidor foi salvo, mas a conexão falhou.',
      ),
      serverKeys,
    );
    if (ok) setServer(null);
  };

  if (tools.isLoading || servers.isLoading) return <Skeleton height={220} />;
  if (tools.isError || servers.isError || !tools.data || !servers.data)
    return (
      <ErrorCard
        title="Não foi possível carregar as ferramentas."
        error={tools.error ?? servers.error}
        onRetry={() => {
          void tools.refetch();
          void servers.refetch();
        }}
      />
    );

  return (
    <div className="flex flex-col gap-5">
      <Banner tone="info">
        Ferramenta que só consulta o Assistente usa na hora. Ferramenta que altera dados sempre para e pede a
        confirmação de quem perguntou, antes de qualquer alteração.
      </Banner>

      <Card
        flush
        title="Ferramentas do escritório"
        meta="Um endereço do sistema do escritório que o Assistente pode chamar"
        action={<Button onClick={() => setTool({ ...EMPTY_TOOL })}>Nova ferramenta</Button>}
      >
        <div className="px-4 pb-4">
          <CardList
            label="Ferramentas próprias"
            empty={
              <EmptyState
                compact
                illustration="integrations"
                title="Nenhuma ferramenta própria"
                description="Use uma ferramenta própria para o Assistente consultar um sistema que só o escritório tem."
              />
            }
          >
            {tools.data.items.map((t) => (
              <KnowledgeCard
                key={t.id}
                title={t.title}
                onOpen={() => setTool(toolDraftOf(t))}
                menuLabel={`Ações de ${t.title}`}
                menu={[
                  { label: 'Editar', onClick: () => setTool(toolDraftOf(t)) },
                  {
                    label: 'Testar',
                    onClick: () => setTesting(t),
                  },
                  {
                    label: 'Excluir',
                    danger: true,
                    onClick: () => setRemoving({ kind: 'tool', id: t.id, name: t.title }),
                  },
                ]}
                meta={
                  <>
                    <Badge tone={t.readOnly ? 'neutral' : 'warning'}>
                      {t.readOnly ? 'Só consulta' : 'Altera dados'}
                    </Badge>
                    <CardMeta icon="link" title={t.endpointUrl}>
                      {t.httpMethod} {t.endpointUrl}
                    </CardMeta>
                    <CardMeta icon="cog">
                      {t.params.length === 1 ? '1 parâmetro' : `${t.params.length} parâmetros`}
                    </CardMeta>
                    <Switch
                      checked={t.enabled}
                      onChange={(v) =>
                        void save(
                          () => knowledgeApi.updateCustomTool(t.id, { enabled: v }),
                          v ? 'Ferramenta ligada.' : 'Ferramenta desligada.',
                          toolKeys,
                        )
                      }
                      label={t.enabled ? 'Ligada' : 'Desligada'}
                    />
                  </>
                }
              />
            ))}
          </CardList>
        </div>
      </Card>

      <Card
        flush
        title="Servidores de ferramentas"
        meta="Um servidor que oferece várias ferramentas de uma vez"
        action={<Button onClick={() => setServer({ ...EMPTY_SERVER })}>Conectar servidor</Button>}
      >
        <div className="px-4 pb-4">
          <CardList
            label="Servidores de ferramentas"
            empty={
              <EmptyState
                compact
                illustration="server"
                title="Nenhum servidor conectado"
                description="Conecte um servidor para o Assistente usar as ferramentas que ele oferece, uma a uma, depois de você aprovar."
              />
            }
          >
            {servers.data.items.map((srv) => (
              <KnowledgeCard
                key={srv.id}
                title={srv.name}
                onOpen={() => setOpenServer(srv)}
                menuLabel={`Ações de ${srv.name}`}
                menu={[
                  { label: 'Ver ferramentas', onClick: () => setOpenServer(srv) },
                  {
                    label: 'Reler as ferramentas',
                    onClick: () =>
                      void save(
                        () => knowledgeApi.refreshMcpServer(srv.id),
                        reread('Lista de ferramentas atualizada.'),
                        [...serverKeys, mcpToolsKey(srv.id)],
                      ),
                  },
                  {
                    label: 'Editar',
                    onClick: () =>
                      setServer({
                        id: srv.id,
                        name: srv.name,
                        url: srv.url,
                        authType: srv.authType,
                        authHeader: srv.authHeader ?? '',
                        token: '',
                      }),
                  },
                  {
                    label: 'Excluir',
                    danger: true,
                    onClick: () => setRemoving({ kind: 'server', id: srv.id, name: srv.name }),
                  },
                ]}
                body={
                  srv.lastError ? <span className="text-sm text-danger">{srv.lastError}</span> : undefined
                }
                meta={
                  <>
                    <Badge tone={SERVER_STATUS[srv.status].tone}>{SERVER_STATUS[srv.status].label}</Badge>
                    <CardMeta icon="link" title={srv.url}>
                      {srv.url}
                    </CardMeta>
                    <CardMeta icon="cog">
                      {srv.approvedTools ?? 0} de {srv.tools ?? 0} ferramentas aprovadas
                    </CardMeta>
                    <Switch
                      checked={srv.enabled}
                      onChange={(v) =>
                        void save(
                          () => knowledgeApi.updateMcpServer(srv.id, { enabled: v }),
                          v ? 'Servidor ligado.' : 'Servidor desligado.',
                          serverKeys,
                        )
                      }
                      label={srv.enabled ? 'Ligado' : 'Desligado'}
                    />
                  </>
                }
              />
            ))}
          </CardList>
        </div>
      </Card>

      <FormModal
        open={tool !== null}
        placement="drawer"
        onClose={() => setTool(null)}
        title={tool?.id ? 'Editar ferramenta' : 'Nova ferramenta'}
        description="O Assistente chama este endereço quando a pergunta pedir. Descreva bem para que serve: é por essa descrição que ele decide usar."
        confirmLabel={tool?.id ? 'Salvar' : 'Criar ferramenta'}
        loading={saving}
        disabled={(tool?.title.trim().length ?? 0) < 2 || !(tool?.endpointUrl ?? '').startsWith('https://')}
        onConfirm={() => void submitTool()}
      >
        <FormStack>
          <Field label="Nome" htmlFor="tool-title">
            <TextInput
              id="tool-title"
              value={tool?.title ?? ''}
              onChange={(e) => setTd({ title: e.target.value })}
              placeholder="Consultar saldo do cliente"
            />
          </Field>
          <Field
            label="Para que serve"
            htmlFor="tool-description"
            hint="O Assistente lê isto para decidir quando usar a ferramenta."
          >
            <TextInput
              id="tool-description"
              value={tool?.description ?? ''}
              onChange={(e) => setTd({ description: e.target.value })}
            />
          </Field>
          <FormStack>
            <Field
              label="Endereço"
              htmlFor="tool-url"
              hint="Precisa começar com https:// e ser um endereço público."
            >
              <TextInput
                id="tool-url"
                value={tool?.endpointUrl ?? ''}
                onChange={(e) => setTd({ endpointUrl: e.target.value })}
                placeholder="https://sistema.escritorio.com.br/api/saldo/{{ cpf }}"
              />
            </Field>
            <Field
              label="Tipo de chamada"
              htmlFor="tool-method"
              hint="Só GET roda direto. As outras sempre pedem confirmação de quem perguntou."
            >
              <Select
                id="tool-method"
                value={tool?.httpMethod ?? 'GET'}
                onChange={(e) => setTd({ httpMethod: e.target.value })}
                options={METHODS.map((m) => ({ value: m, label: m }))}
              />
            </Field>
          </FormStack>
          <Field label="Autenticação" htmlFor="tool-auth">
            <Select
              id="tool-auth"
              value={tool?.authType ?? 'none'}
              onChange={(e) => setTd({ authType: e.target.value })}
              options={AUTH}
            />
          </Field>
          {tool?.authType === 'header' && (
            <Field label="Nome do cabeçalho" htmlFor="tool-auth-header">
              <TextInput
                id="tool-auth-header"
                value={tool.authHeader}
                onChange={(e) => setTd({ authHeader: e.target.value })}
                placeholder="X-Api-Key"
              />
            </Field>
          )}
          {tool !== null && tool.authType !== 'none' && (
            <Field
              label={tool.authType === 'basic' ? 'Usuário:senha' : 'Segredo'}
              htmlFor="tool-secret"
              hint={
                tool.id
                  ? 'Em branco: o segredo guardado continua valendo.'
                  : 'Fica guardado cifrado e nunca aparece de volta.'
              }
            >
              <PasswordInput
                id="tool-secret"
                value={tool.secret}
                onChange={(e) => setTd({ secret: e.target.value })}
              />
            </Field>
          )}
          <Field
            label="Parâmetros"
            hint="O que o Assistente precisa descobrir para chamar a ferramenta. Use {{ nome }} no endereço."
          >
            <div className="flex flex-col gap-2">
              {(tool?.params ?? []).map((p, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <TextInput
                    aria-label={`Nome do parâmetro ${i + 1}`}
                    className="w-40"
                    value={p.name}
                    onChange={(e) =>
                      setTd({
                        params: (tool?.params ?? []).map((q, j) =>
                          j === i ? { ...q, name: e.target.value } : q,
                        ),
                      })
                    }
                    placeholder="cpf"
                  />
                  <TextInput
                    aria-label={`Para que serve o parâmetro ${i + 1}`}
                    className="min-w-48 flex-1"
                    value={p.description}
                    onChange={(e) =>
                      setTd({
                        params: (tool?.params ?? []).map((q, j) =>
                          j === i ? { ...q, description: e.target.value } : q,
                        ),
                      })
                    }
                    placeholder="CPF do cliente, só números"
                  />
                  <Checkbox
                    id={`tool-param-required-${i}`}
                    label="Obrigatório"
                    checked={p.required}
                    onCheckedChange={(v) =>
                      setTd({
                        params: (tool?.params ?? []).map((q, j) =>
                          j === i ? { ...q, required: v === true } : q,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setTd({ params: (tool?.params ?? []).filter((_, j) => j !== i) })}
                  >
                    Remover
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() =>
                  setTd({
                    params: [
                      ...(tool?.params ?? []),
                      { name: '', type: 'string', description: '', required: false },
                    ],
                  })
                }
              >
                Adicionar parâmetro
              </Button>
            </div>
          </Field>
        </FormStack>
      </FormModal>

      <FormModal
        open={server !== null}
        placement="drawer"
        onClose={() => setServer(null)}
        title={server?.id ? 'Editar servidor' : 'Conectar servidor'}
        description="Depois de conectar, você escolhe uma a uma quais ferramentas do servidor o Assistente pode usar."
        confirmLabel={server?.id ? 'Salvar' : 'Conectar'}
        loading={saving}
        disabled={(server?.name.trim().length ?? 0) < 2 || !(server?.url ?? '').startsWith('https://')}
        onConfirm={() => void submitServer()}
      >
        <FormStack>
          <Field label="Nome" htmlFor="server-name">
            <TextInput
              id="server-name"
              value={server?.name ?? ''}
              onChange={(e) => setSd({ name: e.target.value })}
            />
          </Field>
          <Field
            label="Endereço"
            htmlFor="server-url"
            hint="Precisa começar com https:// e ser um endereço público."
          >
            <TextInput
              id="server-url"
              value={server?.url ?? ''}
              onChange={(e) => setSd({ url: e.target.value })}
              placeholder="https://"
            />
          </Field>
          <Field label="Autenticação" htmlFor="server-auth">
            <Select
              id="server-auth"
              value={server?.authType ?? 'none'}
              onChange={(e) => setSd({ authType: e.target.value })}
              options={[
                { value: 'none', label: 'Nenhuma' },
                { value: 'token', label: 'Token' },
              ]}
            />
          </Field>
          {server?.authType === 'token' && (
            <>
              <Field
                label="Nome do cabeçalho"
                htmlFor="server-auth-header"
                hint="Em branco: usamos Authorization com Bearer."
              >
                <TextInput
                  id="server-auth-header"
                  value={server.authHeader}
                  onChange={(e) => setSd({ authHeader: e.target.value })}
                />
              </Field>
              <Field
                label="Token"
                htmlFor="server-token"
                hint={server.id ? 'Em branco: o token guardado continua valendo.' : 'Fica guardado cifrado.'}
              >
                <PasswordInput
                  id="server-token"
                  value={server.token}
                  onChange={(e) => setSd({ token: e.target.value })}
                />
              </Field>
            </>
          )}
        </FormStack>
      </FormModal>

      {testing && <ToolTestModal tool={testing} onClose={() => setTesting(null)} />}

      {openServer && <ServerToolsModal server={openServer} onClose={() => setOpenServer(null)} />}

      <FormModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing?.kind === 'tool' ? 'Excluir ferramenta' : 'Excluir servidor'}
        description={removing ? `«${removing.name}» deixa de estar à disposição do Assistente.` : ''}
        confirmLabel="Excluir"
        danger
        loading={saving}
        onConfirm={() => {
          if (!removing) return;
          const run =
            removing.kind === 'tool'
              ? () => knowledgeApi.removeCustomTool(removing.id)
              : () => knowledgeApi.removeMcpServer(removing.id);
          void save(run, 'Excluído.', removing.kind === 'tool' ? toolKeys : serverKeys).then((ok) => {
            if (ok) setRemoving(null);
          });
        }}
      />
    </div>
  );
}

/** O valor digitado no tipo que o parâmetro declara: o corpo da chamada é JSON, e lá 10 é diferente de "10". */
const typed = (type: string | undefined, value: string) => {
  if (type === 'number' || type === 'integer') return Number(value.replace(',', '.'));
  return type === 'boolean' ? /^(sim|true|1)$/i.test(value.trim()) : value;
};

/** Chama a ferramenta com os valores que a pessoa informar e mostra a resposta. */
function ToolTestModal({ tool, onClose }: { tool: CustomTool; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const filled = tool.params.filter((p) => (values[p.name] ?? '').trim() !== '');
  const test = useMutation({
    mutationFn: () =>
      knowledgeApi.testCustomTool(tool.id, {
        input: Object.fromEntries(filled.map((p) => [p.name, typed(p.type, values[p.name])])),
      }),
  });
  const answer = test.data?.result.resposta;

  return (
    <FormModal
      open
      onClose={onClose}
      title={`Testar «${tool.title}»`}
      confirmLabel="Testar"
      loading={test.isPending}
      disabled={tool.params.some((p) => p.required && !filled.includes(p))}
      onConfirm={() => test.mutate()}
    >
      <FormStack>
        {!tool.readOnly && (
          <Banner tone="warning">
            Esta ferramenta altera dados: no teste, a alteração é feita de verdade no sistema do escritório.
          </Banner>
        )}
        {tool.params.map((p) => (
          <Field
            key={p.name}
            label={p.name}
            htmlFor={`tool-test-${p.name}`}
            required={p.required}
            hint={p.description || undefined}
          >
            <TextInput
              id={`tool-test-${p.name}`}
              value={values[p.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
              placeholder={p.type === 'boolean' ? 'sim ou não' : undefined}
            />
          </Field>
        ))}
        {tool.params.length === 0 && (
          <p className="m-0 text-sm text-muted-foreground">Esta ferramenta não precisa de nenhum valor.</p>
        )}
        {test.isError && <Banner tone="danger">{errorMessage(test.error)}</Banner>}
        {test.data && !test.data.ok && (
          <Banner tone="danger">{test.data.error ?? 'A ferramenta não respondeu.'}</Banner>
        )}
        {test.data?.ok && (
          <>
            <Banner tone="success">A ferramenta respondeu.</Banner>
            <pre className="m-0 max-h-60 overflow-auto rounded-md border border-border p-3 text-xs whitespace-pre-wrap">
              {typeof answer === 'string' ? answer || 'Resposta vazia.' : JSON.stringify(answer, null, 2)}
            </pre>
          </>
        )}
      </FormStack>
    </FormModal>
  );
}

/** As ferramentas de um servidor, uma a uma, com o aval do administrador em cada uma. */
function ServerToolsModal({ server, onClose }: { server: McpServer; onClose: () => void }) {
  const { save, saving } = useSave();
  const q = useQuery({
    queryKey: mcpToolsKey(server.id),
    queryFn: ({ signal }) => knowledgeApi.mcpTools(server.id, signal),
  });
  const keys = [mcpToolsKey(server.id), mcpServersKey(server.assistantId)];

  return (
    <FormModal
      open
      placement="drawer"
      onClose={onClose}
      title={`Ferramentas de ${server.name}`}
      description="Aprove só o que o escritório quer que o Assistente use. O que altera dados ainda vai pedir confirmação de quem perguntou."
      confirmLabel="Fechar"
      onConfirm={onClose}
      footerStart={
        <Button
          variant="outline"
          loading={saving}
          onClick={() =>
            void save(() => knowledgeApi.refreshMcpServer(server.id), reread('Lista atualizada.'), keys)
          }
        >
          Reler do servidor
        </Button>
      }
    >
      {q.isLoading ? (
        <Skeleton height={160} />
      ) : q.isError || !q.data ? (
        <ErrorCard
          title="Não foi possível ler as ferramentas."
          error={q.error}
          onRetry={() => void q.refetch()}
        />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          compact
          illustration="server"
          title="O servidor não ofereceu nenhuma ferramenta"
          description="Use «Reler do servidor» depois de conferir o endereço e a credencial."
        />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {q.data.items.map((t) => (
            <li key={t.id} className="flex flex-col gap-1 border-b border-border pb-3 last:border-0">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 font-medium">
                  {t.name}
                  <Badge tone={t.readOnly ? 'neutral' : 'warning'}>
                    {t.readOnly ? 'Só consulta' : 'Altera dados'}
                  </Badge>
                </span>
                <Switch
                  checked={t.approved}
                  onChange={(v) =>
                    void save(
                      () => knowledgeApi.setMcpToolApproval(t.id, { approved: v }),
                      v ? 'Ferramenta aprovada.' : 'Aprovação retirada.',
                      keys,
                    )
                  }
                  label={t.approved ? 'Aprovada' : 'Não aprovada'}
                />
              </div>
              {t.description && <p className="m-0 text-xs text-muted-foreground">{t.description}</p>}
            </li>
          ))}
        </ul>
      )}
    </FormModal>
  );
}
