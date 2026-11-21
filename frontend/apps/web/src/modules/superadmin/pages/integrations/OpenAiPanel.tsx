import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, CopyButton, DescriptionList, Field, PasswordInput, Skeleton, Spinner, TabPanel, Tabs, useConfirm, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { useUrlTab } from '../../kit';
import { ErrorCard, useSaPerms } from '../../ui';
import { reviewsPath, supportPath } from '../../paths';
import { executorTaskText } from './executor';
import type { AiTest, OpenAiConfig } from './types';

const TABS = ['codex', 'api'] as const;
type Tab = (typeof TABS)[number];

export const OPENAI_KEY = ['sa', 'integrations', 'openai'] as const;

/** Login esperando o executor ou o código, ou um teste do Codex rodando: a tela acompanha sem recarregar. */
const busy = (c: OpenAiConfig | undefined) => !!c && (c.codex.login?.status === 'starting' || c.codex.login?.status === 'waiting' || !!c.executor.task?.kind.startsWith('codex.'));

const lastTestText = (t: AiTest | null) => (t ? `${t.ok ? t.detail ?? 'Aprovado' : t.error ?? 'Falhou'} · ${dateTime(t.at)}` : 'Nunca testada');

/**
 * Integrações › OpenAI: as duas conexões numa página, cada uma na sua aba. A assinatura do ChatGPT conecta pelo código
 * de dispositivo (o executor roda o Codex CLI e o código aparece aqui) e serve às revisões por IA; a chave de API
 * atende o assistente do Atendimento (chat e WhatsApp) e as revisões com o ChatGPT. Nasce desligada: o interruptor
 * "Ativa no painel", no cabeçalho, liga as duas.
 */
export function OpenAiPanel() {
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'codex');
  const q = useQuery({
    queryKey: OPENAI_KEY,
    queryFn: ({ signal }) => api.get<OpenAiConfig>('/superadmin/integrations/openai', undefined, { signal }),
    refetchInterval: (query) => (busy(query.state.data) ? 3000 : false),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  if (!c) return <Skeleton count={6} height={22} />;
  return (
    <div className="flex flex-col gap-6">
      {c.configured && !c.enabled && (
        <Banner tone="info" title="Integração desligada">
          A OpenAI nasce desligada. Ligue em “Ativa no painel”, no alto da página, para usar a chave de API e a assinatura do ChatGPT.
        </Banner>
      )}
      <Tabs<Tab>
        idPrefix="openai"
        ariaLabel="Conexões da OpenAI"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'codex', label: 'Assinatura do ChatGPT (Codex CLI)',
            status: c.codex.login?.status === 'waiting' ? { tone: 'info', label: 'Esperando o código no ChatGPT' } : c.codex.connected ? { tone: c.codex.lastTest && !c.codex.lastTest.ok ? 'danger' : 'success', label: 'Conectada' } : null,
          },
          {
            key: 'api', label: 'Chave de API',
            status: c.api.configured ? { tone: c.api.lastTest && !c.api.lastTest.ok ? 'danger' : 'success', label: 'Configurada' } : null,
          },
        ]}
      />
      <TabPanel idPrefix="openai" value={tab}>
        {tab === 'codex' ? <CodexTab c={c} /> : <ApiKeyTab c={c} />}
      </TabPanel>
    </div>
  );
}

/** Assinatura do ChatGPT pelo Codex CLI: conectar pelo código de dispositivo, testar e desconectar. */
function CodexTab({ c }: { c: OpenAiConfig }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const ro = !perms.canWrite;
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); };
  // Avisa quando o que foi pedido nesta tela termina no executor (a conexão concluída e o resultado do teste).
  const waiting = useRef<{ login?: boolean; testAfter?: string }>({});
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (waiting.current.login && c.codex.connected && !c.codex.login) {
      waiting.current.login = false;
      toast.success(`Assinatura do ChatGPT conectada${c.codex.account?.email ? ` como ${c.codex.account.email}` : ''}.`);
    }
    if (waiting.current.login && c.codex.login?.status === 'failed') waiting.current.login = false;
    const after = waiting.current.testAfter;
    if (after && c.codex.lastTest && c.codex.lastTest.at > after) {
      waiting.current.testAfter = undefined;
      setTesting(false);
      if (c.codex.lastTest.ok) toast.success(c.codex.lastTest.detail ?? 'Conexão verificada.');
      else toast.error(c.codex.lastTest.error ?? 'O teste não passou.');
    }
  }, [c, toast]);
  // O teste espera na fila do executor: a tela consulta o resultado enquanto espera (até 5 minutos).
  useEffect(() => {
    if (!testing) return undefined;
    const poll = setInterval(() => { void qc.invalidateQueries({ queryKey: OPENAI_KEY }); }, 3000);
    const giveUp = setTimeout(() => { setTesting(false); waiting.current.testAfter = undefined; }, 5 * 60_000);
    return () => { clearInterval(poll); clearTimeout(giveUp); };
  }, [testing, qc]);

  const start = useMutation({
    mutationFn: () => api.post<OpenAiConfig>('/superadmin/integrations/openai/codex/login', {}),
    onMutate: () => toast.loading('Pedindo o código ao executor de revisões…'),
    onSuccess: (data, _v, id) => { toast.info('Login iniciado. O código aparece aqui em instantes.', { id }); waiting.current.login = true; qc.setQueryData(OPENAI_KEY, data); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cancel = useMutation({
    mutationFn: () => api.del<OpenAiConfig>('/superadmin/integrations/openai/codex/login'),
    onSuccess: (data) => { waiting.current.login = false; qc.setQueryData(OPENAI_KEY, data); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api.del<OpenAiConfig>('/superadmin/integrations/openai/codex'),
    onMutate: () => toast.loading('Desconectando o ChatGPT…'),
    onSuccess: (data, _v, id) => { toast.success('Assinatura do ChatGPT desconectada do Orvya.', { id }); qc.setQueryData(OPENAI_KEY, data); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; error?: string | null; taskId?: string }>('/superadmin/integrations/openai/test', { connection: 'codex' }),
    onMutate: () => toast.loading('Enviando o teste ao executor…'),
    onSuccess: (r, _v, id) => {
      if (!r.ok) { toast.error(r.error ?? 'O teste não passou.', { id }); return; }
      toast.info('Teste enviado ao executor de revisões. O resultado aparece em instantes.', { id });
      waiting.current.testAfter = new Date(Date.now() - 1000).toISOString();
      setTesting(true);
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  if (!c.reviewsEnabled) {
    return (
      <Banner tone="info" title="Assinatura do ChatGPT só com as revisões por IA">
        O Codex CLI roda no executor de revisões, uma ferramenta de desenvolvimento desligada em produção (REVIEWS_ENABLED). A chave de API, na outra aba, atende o assistente do Atendimento.
      </Banner>
    );
  }
  const login = c.codex.login;
  const installed = !!c.executor.codexCli;
  const canStart = c.executor.available && installed && !ro;
  const account = c.codex.account;
  return (
    <div className="flex flex-col gap-6">
      {(!c.executor.available || !installed) && (
        <Banner tone="warning" title={c.executor.available ? 'Codex CLI indisponível no executor' : 'Executor de revisões fora do ar'}>
          {c.executor.available
            ? 'O executor de revisões está ativo, mas não encontrou o Codex CLI. Reconstrua o serviço reviewer (docker compose --profile review build reviewer).'
            : 'O login e o teste da assinatura rodam no executor de revisões. Suba o serviço reviewer (perfil review do Docker Compose).'}
        </Banner>
      )}

      {login?.status === 'starting' && (
        <Card title="Conectando com o ChatGPT">
          <Spinner label="O executor de revisões está pedindo o código de dispositivo à OpenAI…" />
          {!ro && <div className="form-actions"><Button variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancelar</Button></div>}
        </Card>
      )}
      {login?.status === 'waiting' && login.url && login.code && (
        <Card title="Confirme no ChatGPT">
          <ol className="m-0 flex list-decimal flex-col gap-4 pl-5 text-sm">
            <li>
              <p className="m-0">Abra a página de login da OpenAI e entre com a conta do ChatGPT que fará as revisões:</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild><a href={login.url} target="_blank" rel="noopener noreferrer">Abrir {login.url.replace(/^https:\/\//, '')}</a></Button>
                <CopyButton text={login.url} label="Copiar o endereço" iconOnly variant="ghost" size="sm" message="Endereço copiado." />
              </div>
            </li>
            <li>
              <p className="m-0">Digite este código{login.expiresAt ? ` (vale até ${dateTime(login.expiresAt)})` : ''}:</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-md border border-border bg-muted px-3 py-1.5 font-mono text-lg font-semibold tracking-widest" aria-label="Código de dispositivo">{login.code}</code>
                <CopyButton text={login.code} label="Copiar o código" iconOnly variant="ghost" size="sm" message="Código copiado." />
              </div>
            </li>
            <li><p className="m-0">Pronto: a conexão aparece aqui sozinha assim que você confirmar.</p></li>
          </ol>
          <p className="mt-4 mb-0 text-xs text-muted-foreground">Use só um código pedido nesta tela e nunca o passe a outra pessoa. Se a OpenAI recusar o login por código, ative o login por código de dispositivo nas configurações de segurança do ChatGPT (ou peça ao administrador do workspace).</p>
          {!ro && <div className="form-actions"><Button variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancelar</Button></div>}
        </Card>
      )}
      {login?.status === 'failed' && (
        <Banner
          tone="danger"
          title="A conexão com o ChatGPT não foi concluída"
          action={!ro ? <span className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={!canStart} loading={start.isPending} onClick={() => start.mutate()}>Tentar de novo</Button><Button size="sm" variant="ghost" onClick={() => cancel.mutate()}>Dispensar</Button></span> : undefined}
        >
          {login.error ?? 'Tente de novo.'}
        </Banner>
      )}

      <Card title="Execução" flush>
        <DescriptionList inline divided items={[
          ['Executor de revisões', !c.executor.available ? 'Fora do ar' : c.executor.task ? `Ativo · ${executorTaskText(c.executor.task)}` : `Ativo${c.executor.checkedAt ? ` · visto ${dateTime(c.executor.checkedAt)}` : ''}`],
          ['Codex CLI no executor', c.executor.codexCli ?? 'Não instalado'],
          ...(c.codex.connected ? [['Último teste', testing ? 'Testando…' : lastTestText(c.codex.lastTest)] as [string, string]] : []),
        ]} />
      </Card>

      <Card title="Conexão">
        {c.codex.connected ? (
          <div className="flex flex-col gap-4">
            <DescriptionList inline items={[
              ['Conta do ChatGPT', account?.email ?? 'Conectada'],
              ['Plano', account?.plan ?? '—'],
              ['Conectada em', c.codex.connectedAt ? dateTime(c.codex.connectedAt) : '—'],
              ['Tokens renovados em', c.codex.refreshedAt ? dateTime(c.codex.refreshedAt) : '—'],
            ]} />
            {!ro && (
              <div className="form-actions">
                <Button variant="destructive" disabled={disconnect.isPending} onClick={async () => { if (await confirm({ title: 'Desconectar o ChatGPT?', message: 'As revisões pelo Codex CLI ficam indisponíveis até uma nova conexão. Para revogar o acesso na OpenAI, encerre também a sessão do Codex nas configurações de segurança do ChatGPT.', confirmLabel: 'Desconectar', danger: true })) disconnect.mutate(); }}>Desconectar</Button>
                <Button variant="outline" disabled={!canStart || (!!login && login.status !== 'failed')} loading={start.isPending} onClick={() => start.mutate()}>Conectar outra conta</Button>
                <Button variant="outline" disabled={!canStart} loading={test.isPending || testing} onClick={() => test.mutate()}>Testar conexão</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="m-0">Conecte a assinatura do ChatGPT (Plus, Pro, Business ou Enterprise) pelo código de dispositivo: o executor de revisões roda o Codex CLI, o código aparece aqui e você confirma no navegador, em qualquer aparelho.</p>
            <p className="m-0 text-muted-foreground">Antes, ative o login por código de dispositivo nas configurações de segurança do ChatGPT. Em contas de workspace, quem libera é o administrador.</p>
            {!ro && (
              <div className="form-actions">
                <Button disabled={!canStart || (!!login && login.status !== 'failed')} loading={start.isPending} onClick={() => start.mutate()}>Conectar com o ChatGPT</Button>
              </div>
            )}
          </div>
        )}
      </Card>

      <p className="m-0 text-xs text-muted-foreground">
        Uso do próprio Super Admin: a assinatura serve às <Link to={reviewsPath()}>revisões por IA</Link> (o modelo e a força são escolhidos em cada revisão) e nunca atende o <Link to={supportPath()}>assistente do Atendimento</Link>, que fala com outras pessoas e usa a chave de API. Modelos: {c.models.filter((m) => m.codex).map((m) => m.label.replace(/\s*\(.*\)$/, '')).join(', ')} (conferidos em {date(c.modelsCheckedAt)}). A conexão fica cifrada no painel; o executor guarda uma cópia só enquanto ela existir.
      </p>
    </div>
  );
}

/** Chave de API da OpenAI: o assistente do Atendimento (chat e WhatsApp) e as revisões com o ChatGPT. */
function ApiKeyTab({ c }: { c: OpenAiConfig }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | undefined>();
  const ro = !perms.canWrite;
  const fromEnv = c.api.keySource === 'env';
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); void qc.invalidateQueries({ queryKey: ['sa', 'support', 'assistant'] }); };
  const save = useMutation({
    mutationFn: () => api.put<OpenAiConfig>('/superadmin/integrations/openai/api-key', { apiKey }),
    onMutate: () => toast.loading('Salvando a chave da OpenAI…'),
    onSuccess: (data, _v, id) => { toast.success('Chave salva. Teste para conferir o acesso aos modelos.', { id }); setApiKey(''); setError(undefined); qc.setQueryData(OPENAI_KEY, data); refresh(); },
    onError: (e, _v, id) => { if (e instanceof ApiError) setError(e.fieldErrors.apiKey); toast.error(errorMessage(e), { id }); },
  });
  const remove = useMutation({
    mutationFn: () => api.del<OpenAiConfig>('/superadmin/integrations/openai/api-key'),
    onMutate: () => toast.loading('Removendo a chave…'),
    onSuccess: (data, _v, id) => { toast.success('Chave removida do painel.', { id }); qc.setQueryData(OPENAI_KEY, data); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; error?: string | null; detail?: string | null }>('/superadmin/integrations/openai/test', { connection: 'api' }),
    onMutate: () => toast.loading('Testando a chave…'),
    onSuccess: (r, _v, id) => { if (r.ok) toast.success(r.detail ?? 'Chave verificada.', { id }); else toast.error(r.error ?? 'O teste não passou.', { id }); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <div className="flex flex-col gap-6">
      <Card title="Chave de API">
        <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (!ro && apiKey) save.mutate(); }}>
          <Field label="Chave da API" htmlFor="openai-key" error={error} hint={fromEnv ? 'Definida no servidor (OPENAI_API_KEY); para trocar, altere o servidor.' : c.api.keyMasked ? `Atual: ${c.api.keyMasked}. Para trocar, informe a nova.` : 'Gere em platform.openai.com › API keys: uma chave de projeto (sk-proj-…), cobrada por uso.'}>
            <PasswordInput id="openai-key" autoComplete="off" value={apiKey} disabled={ro || fromEnv} onChange={(e) => setApiKey(e.target.value)} placeholder={c.api.keyMasked ?? 'sk-proj-…'} />
          </Field>
          {c.api.configured && <DescriptionList inline items={[['Último teste', lastTestText(c.api.lastTest)]]} />}
          {!ro && (
            <div className="form-actions">
              {c.api.keyMasked && !fromEnv && (
                <Button variant="destructive" disabled={remove.isPending} onClick={async () => { if (await confirm({ title: 'Remover a chave da OpenAI?', message: 'O assistente do Atendimento pela OpenAI e as revisões com o ChatGPT ficam indisponíveis até uma nova chave ser salva.', confirmLabel: 'Remover', danger: true })) remove.mutate(); }}>Remover chave</Button>
              )}
              {c.api.configured && <Button variant="outline" loading={test.isPending} onClick={() => test.mutate()}>Testar chave</Button>}
              {!fromEnv && <Button type="submit" loading={save.isPending} disabled={!apiKey}>Salvar chave</Button>}
            </div>
          )}
        </form>
      </Card>
      <p className="m-0 text-xs text-muted-foreground">
        A chave atende o <Link to={supportPath()}>assistente do Atendimento</Link> (chat e WhatsApp), quando a OpenAI é o provedor escolhido em Assistente de IA, e as <Link to={reviewsPath()}>revisões por IA</Link> com o ChatGPT. O teste confere o modelo recomendado pela Models API, sem consumir tokens.
      </p>
    </div>
  );
}
