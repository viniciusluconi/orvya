import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, Checkbox, Field, FormStack, ProgressBar, Skeleton, Switch, Textarea, TextInput, useConfirm, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { Select as ListSelect, SelectContent, SelectItem, SelectTrigger } from '@orvya/ui/shadcn/select';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { PROVIDER_LABEL, STATUS_KEY, type CaptainAccountView, type CaptainFeature, type CaptainProvider, type CaptainUsageView } from '@/modules/captain/api';
import { CliLoginModal } from '@/modules/captain/CliLoginModal';
import { ConnectAiButton } from '@/modules/captain/ConnectAiButton';
import { ProviderLogo } from '@/modules/captain/ProviderLogo';

const KEY = ['captain', 'account'] as const;

const FEATURES: { key: CaptainFeature; label: string; hint: string }[] = [
  { key: 'editor', label: 'Botão Amicus nos textos', hint: 'Linguagem simples, mais formal, mais curto, corrigir e traduzir.' },
  { key: 'publications', label: 'Publicações', hint: 'Resumo, providência e prazo sugerido com os feriados do escritório.' },
  { key: 'matters', label: 'Processos', hint: 'Resumo, situação atual, linha do tempo e próximos passos.' },
  { key: 'copilot', label: 'Perguntar ao Amicus', hint: 'Copilot sobre prazos, processos, publicações, clientes e financeiro.' },
];

const FEATURE_USAGE: Record<string, string> = { EDITOR: 'Textos', PUBLICATIONS: 'Publicações', MATTERS: 'Processos', COPILOT: 'Perguntas' };

const MODEL_LABEL: Record<string, string> = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5' };
/** Inteligência (effort) do modelo, do mais rápido ao mais cuidadoso. */
const EFFORT_LABEL: Record<string, string> = { low: 'Baixa', medium: 'Média', high: 'Alta', xhigh: 'Muito alta', max: 'Máxima' };
/** Nome do modelo no badge: o rótulo conhecido, ou o id (os do ChatGPT em maiúsculas: GPT-5.1). */
const modelName = (m: string) => MODEL_LABEL[m] ?? (m.startsWith('gpt') ? m.toUpperCase() : m);

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Configurações › Amicus: a conta de IA do escritório (o Amicus, a IA do Orvya incluída no plano; o ChatGPT pela
 * assinatura de quem conecta; ou o Claude pela assinatura, com o token do Claude Code), as funcionalidades, quem pode
 * usar, o teto do mês e o uso. Chaves e tokens nunca voltam para a tela.
 *
 * "Conectar com o Claude/ChatGPT" faz o login pelo servidor (popup com o link do `claude setup-token` ou o código do
 * `codex login --device-auth`); sem o login pelo servidor, o token ou o auth.json é colado. A volta do "Continuar com
 * ChatGPT" chega em /app/config/captain/chatgpt?code=…&state=…; quando a OpenAI mostra o código, a pessoa cola aqui.
 */
export default function CaptainTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<CaptainAccountView>('/captain/account', undefined, { signal }) });
  const usage = useQuery({ queryKey: ['captain', 'usage'], queryFn: ({ signal }) => api.get<CaptainUsageView>('/captain/usage', undefined, { signal }) });
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ state: string } | null>(null);
  const [code, setCode] = useState('');
  const [codeToken, setCodeToken] = useState<string | null>(null);
  const [codexAuth, setCodexAuth] = useState<string | null>(null);
  // Login pelo servidor (popup com o link do claude setup-token ou o device code do codex login).
  const [cliLogin, setCliLogin] = useState<'CLAUDE' | 'CODEX' | null>(null);
  const finishing = useRef(false);
  const a = q.data;
  useEffect(() => {
    if (a) setLimit(a.monthlyActionLimit != null ? String(a.monthlyActionLimit) : '');
  }, [a]);

  const apply = (view: CaptainAccountView, message?: string) => {
    qc.setQueryData(KEY, view);
    void qc.invalidateQueries({ queryKey: STATUS_KEY });
    if (message) toast.success(message);
  };
  const call = async (id: string, fn: () => Promise<CaptainAccountView>, message?: string) => {
    setBusy(id);
    try {
      apply(await fn(), message);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const save = (body: Record<string, unknown>, message: string) => call('save', () => api.put<CaptainAccountView>('/captain/account', body), message);

  const finish = async (c: string, state: string) => {
    const ok = await call('chatgpt', () => api.post<CaptainAccountView>('/captain/account/chatgpt/finish', { code: c, state }), 'ChatGPT conectado.');
    if (ok) {
      setPending(null);
      setCode('');
    }
  };
  // Com a autorização em outra janela, ao voltar para esta o estado da conta é relido (a autorização pode concluir na
  // janela nova e esta ficaria com a conta antiga até recarregar).
  useEffect(() => {
    if (!pending) return;
    const onFocus = () => void q.refetch();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pending, q.refetch]);
  // Volta do "Continuar com ChatGPT" (código e state na querystring).
  useEffect(() => {
    const c = sp.get('code');
    const state = sp.get('state');
    if (!location.pathname.endsWith('/chatgpt') || finishing.current) return;
    finishing.current = true;
    if (c && state) void finish(c, state).then(() => navigate('/app/config/captain', { replace: true }));
    else {
      if (sp.get('error')) toast.error('A autorização no ChatGPT foi cancelada ou recusada.');
      navigate('/app/config/captain', { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startChatgpt = async () => {
    setBusy('chatgpt');
    try {
      const r = await api.post<{ url: string }>('/captain/account/chatgpt/start', {});
      const state = new URL(r.url).searchParams.get('state') ?? '';
      setPending({ state });
      window.open(r.url, '_blank', 'noopener');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <Skeleton height={140} count={3} />;
  if (q.isError || !a) return <ErrorCard title="Não foi possível carregar o Amicus." error={q.error} onRetry={() => void q.refetch()} />;
  if (!a.available)
    return <Banner tone="info">O Amicus não está disponível no plano do escritório. Fale com o suporte do Orvya para saber como incluir.</Banner>;

  // Modelo e inteligência da conta própria em uso e conectada (Claude ou ChatGPT), numa linha de badges abaixo do
  // cabeçalho que abrem a lista (Select do shadcn). O Amicus não mostra: quem escolhe é a plataforma.
  const chips = (p: 'CLAUDE' | 'CHATGPT') => {
    const chip = 'h-6 gap-1 rounded-full px-2.5 text-xs font-medium';
    const name = p === 'CLAUDE' ? 'Claude' : 'ChatGPT';
    const model = a.model ?? a.models[p]?.[0] ?? '';
    const effort = a.effort ?? a.defaultEffort;
    return (
      <>
        {model !== '' && (
          <ListSelect value={model} onValueChange={(v) => void save({ model: v }, 'Modelo salvo.')}>
            <SelectTrigger aria-label={`Modelo do ${name}`} className={chip}>{modelName(model)}</SelectTrigger>
            <SelectContent>{(a.models[p] ?? []).map((m) => <SelectItem key={m} value={m}>{modelName(m)}</SelectItem>)}</SelectContent>
          </ListSelect>
        )}
        <ListSelect value={effort} onValueChange={(v) => void save({ effort: v }, 'Inteligência salva.')}>
          <SelectTrigger aria-label={`Inteligência do ${name}`} className={chip}>Inteligência {(EFFORT_LABEL[effort] ?? effort).toLowerCase()}</SelectTrigger>
          <SelectContent>{(a.efforts[p] ?? []).map((e) => <SelectItem key={e} value={e}>{EFFORT_LABEL[e] ?? e}{e === a.defaultEffort ? ' (padrão)' : ''}</SelectItem>)}</SelectContent>
        </ListSelect>
      </>
    );
  };

  const option = (p: CaptainProvider, body: React.ReactNode) => {
    const selected = a.provider === p;
    const connected = p === 'CAPTAIN' || (p === 'CLAUDE' ? a.claude.connected : a.chatgpt.connected);
    return (
      <div className={cn('flex flex-col gap-3 rounded-lg border p-4', selected && 'captain-selected')}>
        <div className="flex items-center gap-3">
          <ProviderLogo provider={p} size={28} />
          <div className="min-w-0 flex-1">
            <p className="m-0 font-semibold">{p === 'CAPTAIN' ? <span className="captain-text">Amicus</span> : p === 'CHATGPT' ? 'ChatGPT' : 'Claude'}</p>
            <p className="m-0 text-xs text-muted-foreground">{p === 'CAPTAIN' ? 'A IA do Orvya, incluída no plano' : p === 'CHATGPT' ? 'Pela sua assinatura do ChatGPT' : 'Pela sua assinatura do Claude'}</p>
          </div>
          {selected ? <Badge className="captain-chip shrink-0">Em uso</Badge> : null}
        </div>
        {selected && connected && p !== 'CAPTAIN' && <div className="flex flex-wrap items-center gap-2">{chips(p)}</div>}
        {body}
      </div>
    );
  };

  // Conta para onde vai o escritório ao deixar o Amicus: o Claude ou o ChatGPT, se já estiverem conectados e liberados.
  const alternative: CaptainProvider | null = a.providers.CLAUDE && a.claude.connected ? 'CLAUDE' : a.providers.CHATGPT && a.chatgpt.connected ? 'CHATGPT' : null;

  const captain = option(
    'CAPTAIN',
    <>
      <p className="m-0 text-sm text-muted-foreground">
        Seu plano inclui {a.usage.includedActions} ações do Amicus por mês
        {a.usage.extraActionCents > 0 ? `; as extras custam ${brl(a.usage.extraActionCents)} cada, na fatura do Orvya.` : '.'}
      </p>
      {a.provider !== 'CAPTAIN' ? (
        <Button size="sm" className="captain-button self-start" loading={busy === 'save'} onClick={() => void save({ provider: 'CAPTAIN' }, 'O escritório passou a usar o Amicus.')}>Usar o Amicus</Button>
      ) : (
        // Deixar o Amicus = passar para outra conta de IA já conectada (o Claude primeiro): o escritório sempre tem uma.
        <ConnectAiButton
          provider="AMICUS"
          action="disconnect"
          className="self-start"
          loading={busy === 'save'}
          disabled={!alternative}
          title={alternative ? undefined : 'Conecte o Claude ou o ChatGPT para deixar de usar o Amicus.'}
          onClick={async () => {
            if (!alternative) return;
            const name = alternative === 'CLAUDE' ? 'Claude' : 'ChatGPT';
            if (!(await confirm({ title: 'Desconectar do Amicus?', message: `O escritório passa a usar o ${name}, que já está conectado.`, confirmLabel: 'Desconectar' }))) return;
            void save({ provider: alternative }, `O escritório passou a usar o ${name}.`);
          }}
        />
      )}
    </>,
  );

  const chatgpt = option(
    'CHATGPT',
    !a.chatgpt.available && !a.chatgpt.codexAvailable && !a.chatgpt.connected ? (
      <p className="m-0 text-sm text-muted-foreground">Aguardando a aprovação do Orvya pela OpenAI para o Sign in with ChatGPT.</p>
    ) : a.chatgpt.connected ? (
      <>
        <p className="m-0 text-sm">
          Conectado pela assinatura ChatGPT{a.chatgpt.email ? ` como ${a.chatgpt.email}` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          {a.provider !== 'CHATGPT' && <Button variant="outline" size="sm" loading={busy === 'save'} onClick={() => void save({ provider: 'CHATGPT' }, 'O escritório passou a usar o ChatGPT.')}>Usar o ChatGPT</Button>}
          <ConnectAiButton
            provider="CHATGPT"
            action="disconnect"
            onClick={async () => {
              if (!(await confirm({ title: 'Desconectar do ChatGPT?', message: 'O Amicus para de usar a sua assinatura do ChatGPT até alguém conectar de novo.', confirmLabel: 'Desconectar', danger: true }))) return;
              void call('chatgpt-off', () => api.del<CaptainAccountView>('/captain/account/chatgpt'), 'ChatGPT desconectado.');
            }}
          />
        </div>
      </>
    ) : (
      <>
        <div className="flex flex-wrap gap-2">
          {a.chatgpt.available && <Button loading={busy === 'chatgpt'} onClick={() => void startChatgpt()}>Continuar com ChatGPT</Button>}
          {a.chatgpt.codexAvailable && codexAuth === null && <ConnectAiButton provider="CHATGPT" onClick={() => (a.chatgpt.serverLogin ? setCliLogin('CODEX') : setCodexAuth(''))} />}
        </div>
        {codexAuth !== null && (
          <FormStack className="rounded-lg border border-border p-3">
            <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
              <li>
                No terminal do seu computador, com o Codex CLI instalado, rode{' '}
                <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">codex login</code> e entre com a sua conta do ChatGPT.
              </li>
              <li>
                Mostre o arquivo de login: <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">cat ~/.codex/auth.json</code>{' '}
                <button type="button" className="captain-link rounded px-1 text-xs font-medium" onClick={() => void navigator.clipboard?.writeText('cat ~/.codex/auth.json').then(() => toast.success('Comando copiado.'))}>Copiar</button>
                <span className="block text-xs text-muted-foreground">No Windows: type %USERPROFILE%\.codex\auth.json</span>
              </li>
              <li>Copie todo o conteúdo e cole abaixo. Ele é guardado cifrado e não volta para a tela.</li>
            </ol>
            <Field label="Conteúdo do auth.json" htmlFor="codex-auth">
              <Textarea id="codex-auth" autoComplete="off" spellCheck={false} rows={4} className="font-mono text-xs" placeholder='{ "tokens": { … } }' value={codexAuth} onChange={(e) => setCodexAuth(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button loading={busy === 'codex'} disabled={!codexAuth.trim()} onClick={async () => {
                if (await call('codex', () => api.put<CaptainAccountView>('/captain/account/chatgpt/codex', { auth: codexAuth.trim() }), 'ChatGPT conectado pelo Codex.')) setCodexAuth(null);
              }}>Conectar</Button>
              <Button variant="ghost" onClick={() => setCodexAuth(null)}>Cancelar</Button>
            </div>
          </FormStack>
        )}
        {pending && (
          <FormStack>
            <p className="m-0 text-sm text-muted-foreground">Entre na sua conta do ChatGPT na janela que abriu e autorize o Orvya. Se a OpenAI mostrar um código, cole aqui.</p>
            <div className="flex items-end gap-2">
              <Field label="Código de autorização" htmlFor="chatgpt-code" className="flex-1">
                <TextInput id="chatgpt-code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
              </Field>
              <Button loading={busy === 'chatgpt'} disabled={!code.trim()} onClick={() => void finish(code.trim(), pending.state)}>Concluir</Button>
            </div>
          </FormStack>
        )}
      </>
    ),
  );

  const claude = option(
    'CLAUDE',
    <>
      {!a.claude.connected && !a.claude.codeTokenAvailable && <p className="m-0 text-sm text-muted-foreground">A conexão com o Claude está desligada no momento.</p>}
      {!a.claude.connected && a.claude.codeTokenAvailable && codeToken === null && (
        <ConnectAiButton provider="CLAUDE" className="self-start" onClick={() => (a.claude.serverLogin ? setCliLogin('CLAUDE') : setCodeToken(''))} />
      )}
      {codeToken !== null && (
        <FormStack className="rounded-lg border border-border p-3">
          <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
            <li>
              No terminal do seu computador, com o Claude Code instalado, rode{' '}
              <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">claude setup-token</code>{' '}
              <button type="button" className="captain-link rounded px-1 text-xs font-medium" onClick={() => void navigator.clipboard?.writeText('claude setup-token').then(() => toast.success('Comando copiado.'))}>Copiar</button>
            </li>
            <li>Entre na sua conta do Claude quando o navegador abrir.</li>
            <li>Copie o token que o terminal mostra (começa com sk-ant-oat) e cole abaixo.</li>
          </ol>
          <Field label="Token do Claude Code" htmlFor="claude-code-token">
            <TextInput id="claude-code-token" type="password" autoComplete="off" placeholder="sk-ant-oat01-…" value={codeToken} onChange={(e) => setCodeToken(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button loading={busy === 'claude-code'} disabled={!codeToken.trim()} onClick={async () => {
              if (await call('claude-code', () => api.put<CaptainAccountView>('/captain/account/claude-key', { apiKey: codeToken.trim() }), 'Token conferido e salvo.')) setCodeToken(null);
            }}>Conectar</Button>
            <Button variant="ghost" onClick={() => setCodeToken(null)}>Cancelar</Button>
          </div>
        </FormStack>
      )}
      {a.claude.connected && (
        <div className="flex flex-wrap items-end gap-2">
          {a.provider !== 'CLAUDE' && (
            <Button variant="outline" size="sm" loading={busy === 'save'} onClick={() => void save({ provider: 'CLAUDE' }, 'O escritório passou a usar o Claude.')}>Usar o Claude</Button>
          )}
          <ConnectAiButton provider="CLAUDE" action="disconnect" onClick={async () => {
            if (!(await confirm({ title: 'Desconectar do Claude?', message: 'O token do Claude sai do Orvya. Sem a conexão, o Amicus para até o escritório escolher outra conta de IA.', confirmLabel: 'Desconectar', danger: true }))) return;
            void call('claude-off', () => api.del<CaptainAccountView>('/captain/account/claude-key'), 'Claude desconectado.');
          }} />
        </div>
      )}
    </>,
  );

  const u = a.usage;
  return (
    <div className="flex flex-col gap-5">
      {cliLogin && (
        <CliLoginModal<{ account: CaptainAccountView }>
          provider={cliLogin}
          base="/captain/account/cli-login"
          onClose={() => setCliLogin(null)}
          onConnected={(r) => { if (r.account) apply(r.account); setCliLogin(null); }}
        />
      )}
      {a.lastError && <Banner tone="warning" title="Reconecte ou revise a conta de IA">{a.lastError}</Banner>}
      {!a.ready && !a.lastError && <Banner tone="info">A conta de IA escolhida ({PROVIDER_LABEL[a.provider]}) ainda não está pronta: conecte a conta abaixo.</Banner>}
      <Card className="captain-card" title="Conta de IA">
        <p className="mb-3 text-sm text-muted-foreground">Escolha com qual IA o Amicus trabalha no escritório. Processos em segredo de justiça ficam sempre de fora.</p>
        <div className="grid gap-3 lg:grid-cols-3">
          {a.providers.CAPTAIN && captain}
          {a.providers.CHATGPT && chatgpt}
          {a.providers.CLAUDE && claude}
        </div>
      </Card>
      {/* Configuração e uso lado a lado: o que o Amicus faz, quem usa e até quanto, e o que já foi usado no mês. */}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Card title="Funcionalidades">
          <FormStack>
            {FEATURES.map((f) => (
              <div key={f.key}>
                <Switch checked={a.features[f.key]} onChange={(v) => void save({ features: { [f.key]: v } }, v ? `${f.label}: ligado.` : `${f.label}: desligado.`)} label={f.label} />
                <p className="m-0 ml-12 text-xs text-muted-foreground">{f.hint}</p>
              </div>
            ))}
          </FormStack>
        </Card>
        <Card title="Quem usa e teto">
          <FormStack>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Quem pode usar o Amicus</span>
              {/* Dois checkboxes que se excluem: um dos dois fica sempre marcado. */}
              <div className="flex flex-wrap gap-x-6 gap-y-2" role="group" aria-label="Quem pode usar o Amicus">
                <Checkbox
                  id="captain-members-all"
                  label="Toda a equipe"
                  checked={a.members === 'ALL'}
                  onCheckedChange={(v) => { if (v === true && a.members !== 'ALL') void save({ members: 'ALL' }, 'Toda a equipe pode usar o Amicus.'); }}
                />
                <Checkbox
                  id="captain-members-admins"
                  label="Só administradores"
                  checked={a.members === 'ADMINS'}
                  onCheckedChange={(v) => { if (v === true && a.members !== 'ADMINS') void save({ members: 'ADMINS' }, 'Só os administradores usam o Amicus.'); }}
                />
              </div>
              <p className="m-0 text-xs text-muted-foreground">Configurar a conta de IA e ver o uso é sempre só para administradores.</p>
            </div>
            <Field label="Teto de ações por mês" htmlFor="captain-limit">
              <div className="flex items-center gap-2">
                <TextInput id="captain-limit" inputMode="numeric" className="w-28" placeholder="Sem teto" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} />
                <span className="text-sm text-muted-foreground">ações</span>
                <Button variant="outline" className="ml-auto" loading={busy === 'save'} disabled={limit === (a.monthlyActionLimit ? String(a.monthlyActionLimit) : '')} onClick={() => void save({ monthlyActionLimit: limit ? Number(limit) : null }, 'Teto salvo.')}>Salvar</Button>
              </div>
            </Field>
            <p className="mb-0 -mt-2 text-[12px] text-muted-foreground">Vale para todas as contas de IA. Em branco: sem teto do escritório.</p>
          </FormStack>
        </Card>
        <Card title={`Uso de ${u.month.slice(5)}/${u.month.slice(0, 4)}`}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <p className="m-0 text-xs text-muted-foreground">Ações no mês</p>
              <p className="m-0 text-2xl font-semibold">{u.actions}{a.monthlyActionLimit ? <span className="text-sm font-normal text-muted-foreground"> de {a.monthlyActionLimit}</span> : null}</p>
              {a.monthlyActionLimit ? <ProgressBar label="Uso do teto do mês" value={Math.min(100, Math.round((u.actions / a.monthlyActionLimit) * 100))} tone={u.actions >= a.monthlyActionLimit ? 'danger' : 'primary'} /> : null}
            </div>
            <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Ações do Amicus</dt>
              <dd className="m-0 text-right font-medium">{u.captainActions} <span className="font-normal text-muted-foreground">de {u.includedActions}</span></dd>
              <dt className="text-muted-foreground">Extras na fatura</dt>
              <dd className="m-0 text-right font-medium">{u.extraActions}{u.extraActions > 0 && u.extraActionCents > 0 ? <span className="font-normal text-muted-foreground"> · {brl(u.extraActions * u.extraActionCents)}</span> : null}</dd>
            </dl>
            <ProgressBar label="Franquia do Amicus usada" value={u.includedActions > 0 ? Math.min(100, Math.round((u.captainActions / u.includedActions) * 100)) : 0} tone={u.captainActions >= u.includedActions ? 'warning' : 'success'} />
            {usage.data && (
              <>
                <div className="border-t border-border pt-3 text-sm">
                  <p className="m-0 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Por funcionalidade</p>
                  <ul className="m-0 list-none space-y-0.5 p-0">
                    {Object.entries(FEATURE_USAGE).map(([k, label]) => <li key={k} className="flex justify-between"><span>{label}</span><span className="tabular-nums">{usage.data.byFeature[k as keyof CaptainUsageView['byFeature']] ?? 0}</span></li>)}
                  </ul>
                </div>
                <div className="border-t border-border pt-3 text-sm">
                  <p className="m-0 mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Por pessoa</p>
                  {usage.data.byUser.length ? (
                    <ul className="m-0 list-none space-y-0.5 p-0">{usage.data.byUser.map((p) => <li key={p.userId} className="flex justify-between gap-2"><span className="truncate">{p.name}</span><span className="tabular-nums">{p.actions}</span></li>)}</ul>
                  ) : <p className="m-0 text-muted-foreground">Ninguém usou o Amicus neste mês.</p>}
                  {usage.data.failed > 0 && <p className="m-0 mt-2 text-xs text-muted-foreground">{usage.data.failed} pedido(s) falharam e não contam.</p>}
                </div>
              </>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
