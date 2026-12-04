import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, Field, FormStack, Select, Skeleton, Switch, TextInput, useConfirm, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { PROVIDER_LABEL, STATUS_KEY, type CaptainAccountView, type CaptainFeature, type CaptainProvider, type CaptainUsageView } from '@/modules/captain/api';
import { ProviderLogo } from '@/modules/captain/ProviderLogo';

const KEY = ['captain', 'account'] as const;

const FEATURES: { key: CaptainFeature; label: string; hint: string }[] = [
  { key: 'editor', label: 'Botão Captain nos textos', hint: 'Linguagem simples, mais formal, mais curto, corrigir e traduzir.' },
  { key: 'publications', label: 'Publicações', hint: 'Resumo, providência e prazo sugerido com os feriados do escritório.' },
  { key: 'matters', label: 'Processos', hint: 'Resumo, situação atual, linha do tempo e próximos passos.' },
  { key: 'copilot', label: 'Perguntar ao Captain', hint: 'Copilot sobre prazos, processos, publicações, clientes e financeiro.' },
];

const FEATURE_USAGE: Record<string, string> = { EDITOR: 'Textos', PUBLICATIONS: 'Publicações', MATTERS: 'Processos', COPILOT: 'Perguntas' };

const MODEL_LABEL: Record<string, string> = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5' };

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Configurações › Captain: a conta de IA do escritório (o Captain, a IA do Orvya incluída no plano; o ChatGPT pela
 * assinatura de quem conecta, em "Continuar com ChatGPT"; ou o Claude pela chave de API do Console da Anthropic), as
 * funcionalidades, quem pode usar, o teto do mês e o uso. Chaves e tokens nunca voltam para a tela.
 *
 * A volta do ChatGPT chega em /app/config/captain/chatgpt?code=…&state=…; quando a OpenAI mostra o código na tela, a
 * pessoa cola o código aqui.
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
  const [key, setKey] = useState('');
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ state: string } | null>(null);
  const [code, setCode] = useState('');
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
  // Com a autorização em outra janela, ao voltar para esta o estado da conta é relido (o fluxo simulado conclui na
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
  if (q.isError || !a) return <ErrorCard title="Não foi possível carregar o Captain." error={q.error} onRetry={() => void q.refetch()} />;
  if (!a.available)
    return <Banner tone="info">O Captain não está disponível no plano do escritório. Fale com o suporte do Orvya para saber como incluir.</Banner>;

  const option = (p: CaptainProvider, body: React.ReactNode) => {
    const selected = a.provider === p;
    return (
      <div className={cn('flex flex-col gap-3 rounded-lg border p-4', selected && 'captain-selected')}>
        <div className="flex items-center gap-3">
          <ProviderLogo provider={p} size={28} />
          <div className="min-w-0 flex-1">
            <p className="m-0 font-semibold">{p === 'CAPTAIN' ? <span className="captain-text">Captain</span> : p === 'CHATGPT' ? 'ChatGPT' : 'Claude'}</p>
            <p className="m-0 text-xs text-muted-foreground">{p === 'CAPTAIN' ? 'A IA do Orvya, incluída no plano' : p === 'CHATGPT' ? 'Pela sua assinatura do ChatGPT' : 'Pela chave de API da Anthropic'}</p>
          </div>
          {selected ? <Badge className="captain-chip">Em uso</Badge> : null}
        </div>
        {body}
      </div>
    );
  };

  const captain = option(
    'CAPTAIN',
    <>
      <p className="m-0 text-sm text-muted-foreground">
        Sem conta externa. O plano inclui {a.usage.includedActions} ações do Captain por mês
        {a.usage.extraActionCents > 0 ? `; as extras custam ${brl(a.usage.extraActionCents)} cada, na fatura do Orvya.` : '.'}
      </p>
      {a.provider !== 'CAPTAIN' && <Button size="sm" className="captain-button self-start" loading={busy === 'save'} onClick={() => void save({ provider: 'CAPTAIN' }, 'O escritório passou a usar o Captain.')}>Usar o Captain</Button>}
    </>,
  );

  const chatgpt = option(
    'CHATGPT',
    !a.chatgpt.available ? (
      <p className="m-0 text-sm text-muted-foreground">Aguardando a aprovação do Orvya pela OpenAI para o Sign in with ChatGPT.</p>
    ) : a.chatgpt.connected ? (
      <>
        <p className="m-0 text-sm">
          Conectado{a.chatgpt.email ? ` como ${a.chatgpt.email}` : ''}{a.chatgpt.plan ? ` · ${a.chatgpt.plan[0].toUpperCase()}${a.chatgpt.plan.slice(1)}` : ''}.
          {a.chatgpt.connectedBy && <span className="block text-xs text-muted-foreground">Por {a.chatgpt.connectedBy}{a.chatgpt.connectedAt ? ` em ${date(a.chatgpt.connectedAt)}` : ''}. O plano é pessoal: os limites são os da conta de quem conectou.</span>}
          {a.chatgpt.simulated && <span className="block text-xs text-muted-foreground">Conexão simulada para demonstração: os tokens não valem no ChatGPT real.</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          {a.provider !== 'CHATGPT' && <Button variant="outline" size="sm" loading={busy === 'save'} onClick={() => void save({ provider: 'CHATGPT' }, 'O escritório passou a usar o ChatGPT.')}>Usar o ChatGPT</Button>}
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (!(await confirm({ title: 'Desconectar o ChatGPT?', message: 'O Captain para de usar a sua assinatura do ChatGPT até alguém conectar de novo.', confirmLabel: 'Desconectar', danger: true }))) return;
              void call('chatgpt-off', () => api.del<CaptainAccountView>('/captain/account/chatgpt'), 'ChatGPT desconectado.');
            }}
          >
            Desconectar
          </Button>
        </div>
      </>
    ) : (
      <>
        <Button className="self-start" loading={busy === 'chatgpt'} onClick={() => void startChatgpt()}>Continuar com ChatGPT</Button>
        {a.chatgpt.simulated && <p className="m-0 text-xs text-muted-foreground">Modo simulado: a autorização acontece dentro do próprio Orvya e não acessa o ChatGPT.</p>}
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
      {a.claude.connected ? (
        <p className="m-0 text-sm">Chave terminada em <b>{a.claude.last4}</b>, guardada cifrada{a.claude.checkedAt ? `, conferida em ${date(a.claude.checkedAt)}` : ''}.</p>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">Crie uma chave em console.anthropic.com e cole aqui. O uso é cobrado pela Anthropic na conta do escritório.</p>
      )}
      <div className="flex items-end gap-2">
        <Field label={a.claude.connected ? 'Trocar a chave' : 'Chave de API'} htmlFor="claude-key" className="flex-1">
          <TextInput id="claude-key" type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Button variant="outline" loading={busy === 'claude'} disabled={!key.trim()} onClick={async () => {
          if (await call('claude', () => api.put<CaptainAccountView>('/captain/account/claude-key', { apiKey: key.trim() }), 'Chave conferida e salva.')) setKey('');
        }}>Salvar chave</Button>
      </div>
      {a.claude.connected && (
        <div className="flex flex-wrap items-end gap-2">
          {a.provider === 'CLAUDE' ? (
            <Field label="Modelo" htmlFor="claude-model">
              <Select id="claude-model" value={a.model ?? 'claude-opus-5-5'} onChange={(e) => void save({ model: e.target.value }, 'Modelo salvo.')} options={a.models.CLAUDE.map((m) => ({ value: m, label: MODEL_LABEL[m] ?? m }))} />
            </Field>
          ) : (
            <Button variant="outline" size="sm" loading={busy === 'save'} onClick={() => void save({ provider: 'CLAUDE' }, 'O escritório passou a usar o Claude.')}>Usar o Claude</Button>
          )}
          <Button variant="ghost" size="sm" onClick={async () => {
            if (!(await confirm({ title: 'Remover a chave do Claude?', message: 'Sem a chave, o Captain para até o escritório escolher outra conta de IA.', confirmLabel: 'Remover', danger: true }))) return;
            void call('claude-off', () => api.del<CaptainAccountView>('/captain/account/claude-key'), 'Chave removida.');
          }}>Remover</Button>
        </div>
      )}
    </>,
  );

  const u = a.usage;
  return (
    <div className="flex flex-col gap-5">
      {a.lastError && <Banner tone="warning" title="Reconecte ou revise a conta de IA">{a.lastError}</Banner>}
      {!a.ready && !a.lastError && <Banner tone="info">A conta de IA escolhida ({PROVIDER_LABEL[a.provider]}) ainda não está pronta: conecte ou cadastre a chave abaixo.</Banner>}
      <Card className="captain-card" title="Conta de IA">
        <p className="mb-3 text-sm text-muted-foreground">Escolha com qual IA o Captain trabalha no escritório. Processos em segredo de justiça ficam sempre de fora.</p>
        <div className="grid gap-3 lg:grid-cols-3">
          {a.providers.CAPTAIN && captain}
          {a.providers.CHATGPT && chatgpt}
          {a.providers.CLAUDE && claude}
        </div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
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
            <Field label="Quem pode usar o Captain" htmlFor="captain-members">
              <Select id="captain-members" value={a.members} onChange={(e) => void save({ members: e.target.value }, 'Salvo.')} options={[{ value: 'ALL', label: 'Toda a equipe' }, { value: 'ADMINS', label: 'Só os administradores' }]} />
            </Field>
            <div className="flex items-end gap-2">
              <Field label="Teto de ações por mês" htmlFor="captain-limit" hint="Em branco: sem teto do escritório." className="flex-1">
                <TextInput id="captain-limit" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Button variant="outline" loading={busy === 'save'} onClick={() => void save({ monthlyActionLimit: limit ? Number(limit) : null }, 'Teto salvo.')}>Salvar</Button>
            </div>
          </FormStack>
        </Card>
      </div>
      <Card title={`Uso de ${u.month.slice(5)}/${u.month.slice(0, 4)}`}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><p className="m-0 text-xs text-muted-foreground">Ações no mês</p><p className="m-0 text-2xl font-semibold">{u.actions}{a.monthlyActionLimit ? <span className="text-sm font-normal text-muted-foreground"> de {a.monthlyActionLimit}</span> : null}</p></div>
          <div><p className="m-0 text-xs text-muted-foreground">Ações do Captain (franquia {u.includedActions})</p><p className="m-0 text-2xl font-semibold">{u.captainActions}</p></div>
          <div><p className="m-0 text-xs text-muted-foreground">Extras na fatura</p><p className="m-0 text-2xl font-semibold">{u.extraActions}{u.extraActions > 0 && u.extraActionCents > 0 ? <span className="text-sm font-normal text-muted-foreground"> · {brl(u.extraActions * u.extraActionCents)}</span> : null}</p></div>
        </div>
        {usage.data && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 text-sm">
            <div>
              <strong>Por funcionalidade</strong>
              <ul className="m-0 mt-1 list-none space-y-0.5 p-0">
                {Object.entries(FEATURE_USAGE).map(([k, label]) => <li key={k} className="flex justify-between"><span>{label}</span><span>{usage.data.byFeature[k as keyof CaptainUsageView['byFeature']] ?? 0}</span></li>)}
              </ul>
            </div>
            <div>
              <strong>Por pessoa</strong>
              {usage.data.byUser.length ? (
                <ul className="m-0 mt-1 list-none space-y-0.5 p-0">{usage.data.byUser.map((p) => <li key={p.userId} className="flex justify-between"><span>{p.name}</span><span>{p.actions}</span></li>)}</ul>
              ) : <p className="m-0 mt-1 text-muted-foreground">Ninguém usou o Captain neste mês.</p>}
              {usage.data.failed > 0 && <p className="m-0 mt-2 text-xs text-muted-foreground">{usage.data.failed} pedido(s) falharam e não contam.</p>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
