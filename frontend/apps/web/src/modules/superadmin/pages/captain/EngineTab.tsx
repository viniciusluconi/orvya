import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Field, FormStack, Select, Skeleton, Switch, Textarea, TextInput, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { CliLoginModal } from '@/modules/captain/CliLoginModal';
import { ConnectAiButton } from '@/modules/captain/ConnectAiButton';
import { ProviderLogo } from '@/modules/captain/ProviderLogo';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { usd, type CaptainSettingsView } from './types';

interface SettingsResponse {
  settings: CaptainSettingsView;
  monthCostCents: number;
}

/**
 * Motor do Amicus: as contas de IA da plataforma (o Claude, pela chave de API ou pelo token do Claude Code, com
 * ANTHROPIC_API_KEY do servidor valendo sem nenhuma; e o ChatGPT, pelo login do Codex), qual conta o Amicus usa no app
 * do escritório e no Atendimento, o teto de cada conversa (budget da sessão) e o teto do mês.
 */
/** Botão "Copiar" de um comando do passo a passo. */
function CopyCommand({ command }: { command: string }) {
  const toast = useToast();
  return <button type="button" className="captain-link rounded px-1 text-xs font-medium" onClick={() => void navigator.clipboard?.writeText(command).then(() => toast.success('Comando copiado.'))}>Copiar</button>;
}

export function EngineTab() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'captain', 'settings'], queryFn: ({ signal }) => api.get<SettingsResponse>('/superadmin/captain/settings', undefined, { signal }) });
  const s = q.data?.settings;
  const [key, setKey] = useState('');
  const [claudeToken, setClaudeToken] = useState<string | null>(null);
  const [codexAuth, setCodexAuth] = useState<string | null>(null);
  const [cliLogin, setCliLogin] = useState<'CLAUDE' | 'CODEX' | null>(null);
  const [session, setSession] = useState('');
  const [monthly, setMonthly] = useState('');
  useEffect(() => {
    if (!s) return;
    setSession((s.sessionBudgetCents / 100).toFixed(2).replace('.', ','));
    setMonthly((s.monthlyLimitCents / 100).toFixed(0));
  }, [s]);
  const cents = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100);
  const send = async (fn: () => Promise<SettingsResponse>, message: string) => {
    try {
      qc.setQueryData(['sa', 'captain', 'settings'], await fn());
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
      toast.success(message);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    }
  };
  const save = async (body: Record<string, unknown>, message: string) => {
    const ok = await send(() => api.put<SettingsResponse>('/superadmin/captain/settings', body), message);
    if (ok && 'apiKey' in body) setKey('');
    return ok;
  };
  const removeKey = async () => {
    if (!(await confirm({ title: 'Desconectar do Claude?', message: 'O token ou a chave do Claude sai do Motor. Sem ela, os assistentes que usam o Claude param e as conversas vão direto para a equipe.', confirmLabel: 'Desconectar', danger: true }))) return;
    await save({ removeKey: true }, 'Claude desconectado.');
  };

  if (q.isLoading) return <Skeleton height={120} count={2} />;
  if (q.isError || !s) return <ErrorCard title="Não foi possível carregar o motor." error={q.error} onRetry={() => void q.refetch()} />;
  const used = q.data ? q.data.monthCostCents : 0;
  const providerOptions = [
    { value: 'ANTHROPIC', label: s.ready.ANTHROPIC ? 'Claude' : 'Claude (sem conta)', disabled: !s.ready.ANTHROPIC },
    { value: 'CHATGPT', label: s.ready.CHATGPT ? 'ChatGPT' : 'ChatGPT (conecte acima)', disabled: !s.ready.CHATGPT },
  ];
  const pct = s.monthlyLimitCents > 0 ? Math.min(100, Math.round((used / s.monthlyLimitCents) * 100)) : 100;
  return (
    <div className="grid gap-4">
      {cliLogin && (
        <CliLoginModal<SettingsResponse>
          provider={cliLogin}
          base="/superadmin/captain/settings/cli-login"
          onClose={() => setCliLogin(null)}
          onConnected={(r) => {
            if (r.settings) qc.setQueryData(['sa', 'captain', 'settings'], { settings: r.settings, monthCostCents: r.monthCostCents ?? 0 });
            setCliLogin(null);
          }}
        />
      )}
      <Card title="Motor: Claude Managed Agents">
        <p className="text-sm text-muted-foreground">O Amicus roda como agente hospedado pela Anthropic. O Orvya guarda a configuração, publica cada versão do assistente como versão do agente e abre uma sessão por conversa. As ferramentas do Orvya são chamadas de volta pelo servidor, com o escopo da conversa.</p>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[180px_1fr]">
          <dt className="text-muted-foreground">Modelo</dt><dd>Escolhido por assistente (padrão Claude Opus 5.5)</dd>
          <dt className="text-muted-foreground">Ambiente</dt><dd>{s.environmentId ?? 'Criado na primeira conversa'} · rede limitada aos servidores MCP</dd>
          <dt className="text-muted-foreground">Credenciais</dt><dd>Cofre (vault) da Anthropic para os servidores MCP; nunca no prompt</dd>
          <dt className="text-muted-foreground">Sessão</dt><dd>Uma por conversa, com o teto abaixo</dd>
        </dl>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="lg:col-span-2" title="Contas de IA do motor" action={s.configured ? <Badge tone="success">Pronto</Badge> : <Badge tone="warning">Sem conta</Badge>}>
          <div className="grid gap-5 lg:grid-cols-2">
            <FormStack>
              <p className="m-0 flex items-center gap-2 font-semibold"><ProviderLogo provider="CLAUDE" size={18} />Claude</p>
              <p className="m-0 text-sm text-muted-foreground">
                {s.keySource === 'settings' && (s.keyKind === 'CLAUDE_CODE'
                  ? <>Conectado pelo Claude, token terminado em <b>{s.keyLast4}</b>. Guardado cifrado.</>
                  : <>Chave de API salva, terminada em <b>{s.keyLast4}</b>. Guardada cifrada.</>)}
                {s.keySource === 'env' && <>Usando ANTHROPIC_API_KEY do servidor.</>}
                {!s.keySource && <>Pela sua assinatura do Claude ou por uma chave de API da Anthropic.</>}
              </p>
              {canWrite && (
                <>
                  {s.keySource !== 'settings' && s.codeTokenAvailable && claudeToken === null && <ConnectAiButton provider="CLAUDE" className="self-start" onClick={() => (s.serverLogin ? setCliLogin('CLAUDE') : setClaudeToken(''))} />}
                  {claudeToken !== null && (
                    <FormStack className="rounded-lg border border-border p-3">
                      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
                        <li>No terminal, com o Claude Code instalado, rode <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">claude setup-token</code> <CopyCommand command="claude setup-token" /></li>
                        <li>Entre na conta do Claude quando o navegador abrir.</li>
                        <li>Copie o token que o terminal mostra (começa com sk-ant-oat) e cole abaixo.</li>
                      </ol>
                      <Field label="Token do Claude Code" htmlFor="engine-claude-token"><TextInput id="engine-claude-token" type="password" autoComplete="off" placeholder="sk-ant-oat01-…" value={claudeToken} onChange={(e) => setClaudeToken(e.target.value)} /></Field>
                      <div className="flex gap-2">
                        <Button disabled={!claudeToken.trim()} onClick={async () => { if (await save({ apiKey: claudeToken.trim() }, 'Claude conectado.')) setClaudeToken(null); }}>Conectar</Button>
                        <Button variant="ghost" onClick={() => setClaudeToken(null)}>Cancelar</Button>
                      </div>
                    </FormStack>
                  )}
                  <Field label={s.keySource === 'settings' ? 'Trocar pela chave de API' : 'Chave de API'} htmlFor="captain-key"><TextInput id="captain-key" type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
                  <div className="flex gap-2">
                    <Button className="captain-button" onClick={() => void save({ apiKey: key }, 'Chave salva.')} disabled={!key.trim()}>Salvar chave</Button>
                    {s.keySource === 'settings' && <ConnectAiButton provider="CLAUDE" action="disconnect" onClick={() => void removeKey()} />}
                  </div>
                </>
              )}
            </FormStack>
            <FormStack>
              <p className="m-0 flex items-center gap-2 font-semibold"><ProviderLogo provider="CHATGPT" size={18} />ChatGPT</p>
              <p className="m-0 text-sm text-muted-foreground">
                {s.chatgpt.connected
                  ? <>Conectado pela assinatura ChatGPT{s.chatgpt.email ? ` como ${s.chatgpt.email}` : ''}</>
                  : 'Pela sua assinatura do ChatGPT.'}
              </p>
              {canWrite && !s.chatgpt.connected && s.chatgpt.codexAvailable && codexAuth === null && <ConnectAiButton provider="CHATGPT" className="self-start" onClick={() => (s.serverLogin ? setCliLogin('CODEX') : setCodexAuth(''))} />}
              {canWrite && codexAuth !== null && (
                <FormStack className="rounded-lg border border-border p-3">
                  <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
                    <li>No terminal, com o Codex CLI instalado, rode <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">codex login</code> e entre com a conta do ChatGPT.</li>
                    <li>
                      Mostre o arquivo de login: <code className="rounded bg-muted px-1.5 py-0.5 text-[13px]">cat ~/.codex/auth.json</code> <CopyCommand command="cat ~/.codex/auth.json" />
                      <span className="block text-xs text-muted-foreground">No Windows: type %USERPROFILE%\.codex\auth.json</span>
                    </li>
                    <li>Copie todo o conteúdo e cole abaixo. Ele é guardado cifrado e não volta para a tela.</li>
                  </ol>
                  <Field label="Conteúdo do auth.json" htmlFor="engine-codex-auth"><Textarea id="engine-codex-auth" autoComplete="off" spellCheck={false} rows={4} className="font-mono text-xs" placeholder='{ "tokens": { … } }' value={codexAuth} onChange={(e) => setCodexAuth(e.target.value)} /></Field>
                  <div className="flex gap-2">
                    <Button disabled={!codexAuth.trim()} onClick={async () => { if (await send(() => api.put<SettingsResponse>('/superadmin/captain/settings/chatgpt', { auth: codexAuth.trim() }), 'ChatGPT conectado.')) setCodexAuth(null); }}>Conectar</Button>
                    <Button variant="ghost" onClick={() => setCodexAuth(null)}>Cancelar</Button>
                  </div>
                </FormStack>
              )}
              {canWrite && s.chatgpt.connected && (
                <ConnectAiButton provider="CHATGPT" action="disconnect" className="self-start" onClick={async () => {
                  if (!(await confirm({ title: 'Desconectar do ChatGPT?', message: 'O app do escritório e o Atendimento que usavam o ChatGPT voltam para o Claude.', confirmLabel: 'Desconectar', danger: true }))) return;
                  void send(() => api.del<SettingsResponse>('/superadmin/captain/settings/chatgpt'), 'ChatGPT desconectado.');
                }} />
              )}
            </FormStack>
          </div>
          <div className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
            <Field label="Amicus no app do escritório" htmlFor="engine-office" hint="A opção Amicus da conta de IA de cada escritório.">
              <Select id="engine-office" value={s.officeProvider} disabled={!canWrite} onChange={(e) => void save({ officeProvider: e.target.value }, 'Conta do app salva.')} options={providerOptions} />
            </Field>
            <Field label="Atendimento (caixas de entrada)" htmlFor="engine-support" hint={s.supportProvider === 'CHATGPT' ? 'Com o ChatGPT, os servidores MCP das caixas não são usados e o gasto não entra no teto em dólar.' : 'Com o Claude, os assistentes rodam nos Managed Agents da Anthropic.'}>
              <Select id="engine-support" value={s.supportProvider} disabled={!canWrite} onChange={(e) => void save({ supportProvider: e.target.value }, 'Conta do Atendimento salva.')} options={providerOptions} />
            </Field>
          </div>
          {canWrite && <div className="mt-4"><Switch checked={s.enabled} onChange={(v) => void save({ enabled: v }, v ? 'Amicus ligado.' : 'Amicus desligado: as conversas vão para a equipe.')} label="Amicus ligado nas caixas de entrada" /></div>}
        </Card>
        <Card title="Gasto do mês">
          <span className="text-3xl font-semibold">{usd(used)}</span>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Uso do teto do mês"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
          <p className="mt-1 text-sm text-muted-foreground">{pct}% do teto mensal de {usd(s.monthlyLimitCents)}. Ao chegar no teto, as conversas novas vão para a equipe.</p>
          {canWrite && (
            <FormStack className="mt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Teto por conversa (US$)" htmlFor="captain-session"><TextInput id="captain-session" inputMode="decimal" value={session} onChange={(e) => setSession(e.target.value)} /></Field>
                <Field label="Teto do mês (US$)" htmlFor="captain-month"><TextInput id="captain-month" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field>
              </div>
              <Button variant="outline" onClick={() => void save({ sessionBudgetCents: cents(session), monthlyLimitCents: cents(monthly) }, 'Tetos salvos.')}>Salvar tetos</Button>
            </FormStack>
          )}
        </Card>
      </div>
    </div>
  );
}
