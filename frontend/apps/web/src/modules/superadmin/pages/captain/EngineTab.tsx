import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Field, FormStack, Skeleton, Switch, TextInput, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import { usd, type CaptainSettingsView } from './types';

interface SettingsResponse {
  settings: CaptainSettingsView;
  monthCostCents: number;
}

/**
 * Motor do Captain: os Managed Agents da Anthropic. A chave da API da plataforma (cifrada; ANTHROPIC_API_KEY do
 * servidor vale sem ela), o teto de cada conversa (budget da sessão) e o teto do mês.
 */
export function EngineTab() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'captain', 'settings'], queryFn: ({ signal }) => api.get<SettingsResponse>('/superadmin/captain/settings', undefined, { signal }) });
  const s = q.data?.settings;
  const [key, setKey] = useState('');
  const [session, setSession] = useState('');
  const [monthly, setMonthly] = useState('');
  useEffect(() => {
    if (!s) return;
    setSession((s.sessionBudgetCents / 100).toFixed(2).replace('.', ','));
    setMonthly((s.monthlyLimitCents / 100).toFixed(0));
  }, [s]);
  const cents = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100);
  const save = async (body: Record<string, unknown>, message: string) => {
    try {
      qc.setQueryData(['sa', 'captain', 'settings'], await api.put<SettingsResponse>('/superadmin/captain/settings', body));
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
      setKey('');
      toast.success(message);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const removeKey = async () => {
    if (!(await confirm({ title: 'Remover a chave?', message: 'Sem chave, os assistentes param de responder e as conversas vão direto para a equipe.', confirmLabel: 'Remover', danger: true }))) return;
    await save({ removeKey: true }, 'Chave removida.');
  };

  if (q.isLoading) return <Skeleton height={120} count={2} />;
  if (q.isError || !s) return <ErrorCard title="Não foi possível carregar o motor." error={q.error} onRetry={() => void q.refetch()} />;
  const used = q.data ? q.data.monthCostCents : 0;
  const pct = s.monthlyLimitCents > 0 ? Math.min(100, Math.round((used / s.monthlyLimitCents) * 100)) : 100;
  return (
    <div className="grid gap-4">
      <Card title="Motor: Claude Managed Agents">
        <p className="text-sm text-muted-foreground">O Captain roda como agente hospedado pela Anthropic. O Orvya guarda a configuração, publica cada versão do assistente como versão do agente e abre uma sessão por conversa. As ferramentas do Orvya são chamadas de volta pelo servidor, com o escopo da conversa.</p>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[180px_1fr]">
          <dt className="text-muted-foreground">Modelo</dt><dd>Escolhido por assistente (padrão Claude Opus 5.5)</dd>
          <dt className="text-muted-foreground">Ambiente</dt><dd>{s.environmentId ?? 'Criado na primeira conversa'} · rede limitada aos servidores MCP</dd>
          <dt className="text-muted-foreground">Credenciais</dt><dd>Cofre (vault) da Anthropic para os servidores MCP; nunca no prompt</dd>
          <dt className="text-muted-foreground">Sessão</dt><dd>Uma por conversa, com o teto abaixo</dd>
        </dl>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Chave da API da Anthropic" action={s.configured ? <Badge tone="success">Conectado</Badge> : <Badge tone="warning">Sem chave</Badge>}>
          <FormStack>
            <p className="text-sm text-muted-foreground">
              {s.keySource === 'settings' && <>Chave salva, terminada em <b>{s.keyLast4}</b>. Guardada cifrada.</>}
              {s.keySource === 'env' && <>Usando ANTHROPIC_API_KEY do servidor.</>}
              {!s.keySource && <>Crie uma chave em console.anthropic.com e cole aqui.</>}
            </p>
            {canWrite && (
              <>
                <Field label={s.keySource === 'settings' ? 'Trocar a chave' : 'Chave'} htmlFor="captain-key"><TextInput id="captain-key" type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
                <div className="flex gap-2">
                  <Button className="captain-button" onClick={() => void save({ apiKey: key }, 'Chave salva.')} disabled={!key.trim()}>Salvar chave</Button>
                  {s.keySource === 'settings' && <Button variant="outline" onClick={() => void removeKey()}>Remover</Button>}
                </div>
                <Switch checked={s.enabled} onChange={(v) => void save({ enabled: v }, v ? 'Captain ligado.' : 'Captain desligado: as conversas vão para a equipe.')} label="Captain ligado nas caixas de entrada" />
              </>
            )}
          </FormStack>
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
