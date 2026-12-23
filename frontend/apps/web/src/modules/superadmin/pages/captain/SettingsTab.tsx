import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  Field,
  FormStack,
  Icon,
  MoneyInput,
  Select,
  Skeleton,
  Sub,
  Switch,
  Table,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { formatCredits } from '@/modules/captain/api';
import {
  ALL_OFFICES,
  EFFORT_LABEL,
  MODEL_LABEL,
  POLICY_KEY,
  PRICE_LABEL,
  ROUTE_HINT,
  ROUTE_LABEL,
  SETTINGS_KEY,
  type CaptainSettingsView,
  type CreditConfig,
  type ModelPrice,
  type ModelRefresh,
  type ModelSource,
  type OfficePolicyView,
  type RouteConfig,
  type RouteName,
} from './types';

interface SettingsResponse {
  settings: CaptainSettingsView;
}

interface TestResponse extends SettingsResponse {
  ok: boolean;
  message: string;
}

/**
 * Super Admin › Assistente › Configurações: a chave de API do Claude que o Assistente usa, a assinatura do Claude (um
 * escritório ou todos), se o Assistente está ligado no
 * app dos escritórios, as rotas de modelo (Padrão, Forte, Leve e Reserva, cada uma com modelo e inteligência), como o
 * custo real vira crédito e os preços dos modelos.
 */
export function SettingsTab() {
  return (
    <div className="grid gap-4">
      <div className="grid items-stretch gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <KeyCard />
        <SubscriptionCard />
      </div>
      <AnswersCard />
    </div>
  );
}

function KeyCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => api.get<SettingsResponse>('/superadmin/captain/settings', undefined, { signal }),
  });
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  if (q.isLoading) return <Skeleton height={160} />;
  const s = q.data?.settings;
  if (q.isError || !s)
    return (
      <ErrorCard
        title="Não foi possível carregar as configurações do Assistente."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  const save = async () => {
    setSaving(true);
    try {
      qc.setQueryData(
        SETTINGS_KEY,
        await api.put<SettingsResponse>('/superadmin/captain/settings', { apiKey: key.trim() }),
      );
      setKey('');
      toast.success('Chave salva.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await api.post<TestResponse>('/superadmin/captain/settings/test', {});
      qc.setQueryData(SETTINGS_KEY, { settings: r.settings });
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  const remove = async () => {
    if (
      !(await confirm({
        title: 'Remover a chave?',
        message: 'Sem a chave, o Assistente para de responder nos escritórios que não usam a assinatura.',
        confirmLabel: 'Remover',
        danger: true,
      }))
    )
      return;
    try {
      qc.setQueryData(
        SETTINGS_KEY,
        await api.put<SettingsResponse>('/superadmin/captain/settings', { removeKey: true }),
      );
      toast.success('Chave removida.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card
      className="captain-card"
      title="Chave de API do Claude"
      action={s.ready ? <Badge tone="success">Configurado</Badge> : <Badge tone="warning">Sem chave</Badge>}
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          {s.keySource === 'settings' && (
            <>
              Chave salva, terminada em <b>{s.keyLast4}</b>. Ela fica guardada cifrada e não aparece inteira
              em nenhuma tela.
            </>
          )}
          {s.keySource === 'env' && (
            <>
              Em uso a chave configurada no servidor (ANTHROPIC_API_KEY). Salvar uma chave aqui passa a valer
              no lugar dela.
            </>
          )}
          {!s.keySource && <>O Assistente só responde depois que a chave for salva aqui.</>}
        </p>
        {s.lastError && (
          <Banner tone="danger">
            A chave foi recusada{s.lastErrorAt ? ` em ${dateTime(s.lastErrorAt)}` : ''}: {s.lastError} Confira
            a chave e salve de novo.
          </Banner>
        )}
        {canWrite && (
          <>
            <Field
              label={s.keySource === 'settings' ? 'Trocar a chave' : 'Chave de API'}
              htmlFor="captain-key"
              hint="Começa com sk-ant-."
            >
              <TextInput
                id="captain-key"
                type="password"
                autoComplete="off"
                placeholder="sk-ant-…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button loading={saving} disabled={!key.trim()} onClick={() => void save()}>
                Salvar
              </Button>
              <Button variant="outline" loading={testing} disabled={!s.ready} onClick={() => void test()}>
                Testar
              </Button>
              {s.keySource === 'settings' && (
                <Button variant="outline" onClick={() => void remove()}>
                  Remover
                </Button>
              )}
            </div>
          </>
        )}
      </FormStack>
    </Card>
  );
}

/**
 * Conexão pela assinatura do Claude: o token de `claude setup-token` e o escritório que responde por ela (ou todos os
 * escritórios), pelo Claude Code CLI. Os termos da Anthropic não permitem atender os clientes por uma assinatura, então
 * a opção de todos os escritórios fica a critério de quem administra a plataforma.
 */
function SubscriptionCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => api.get<SettingsResponse>('/superadmin/captain/settings', undefined, { signal }),
  });
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const sub = q.data?.settings.subscription;
  if (!sub) return null;

  const put = async (body: Record<string, unknown>, done: string) => {
    setSaving(true);
    try {
      qc.setQueryData(SETTINGS_KEY, await api.put<SettingsResponse>('/superadmin/captain/settings', body));
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await api.post<TestResponse>('/superadmin/captain/settings/subscription/test', {});
      qc.setQueryData(SETTINGS_KEY, { settings: r.settings });
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  const remove = async () => {
    if (
      !(await confirm({
        title: 'Remover a assinatura?',
        message: 'O Assistente volta a responder pela chave de API.',
        confirmLabel: 'Remover',
        danger: true,
      }))
    )
      return;
    await put({ removeSubscription: true }, 'Assinatura removida.');
  };

  const allOffices = sub.allOffices === true;
  const active = sub.configured && (allOffices || !!sub.tenantId);
  const officeOptions = [
    { value: '', label: 'Nenhum (todos na chave de API)' },
    { value: ALL_OFFICES, label: 'Todos os escritórios' },
    ...sub.offices.map((o) => ({ value: o.id, label: o.name })),
  ];

  return (
    <Card
      className="captain-card"
      title="Assinatura do Claude"
      meta="Claude Code"
      action={
        active ? (
          <Badge tone="success">Em uso</Badge>
        ) : sub.configured ? (
          <Badge tone="warning">Sem escritório</Badge>
        ) : (
          <Badge>Desligada</Badge>
        )
      }
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          Um escritório ou todos os escritórios podem responder pela sua assinatura do Claude; os escritórios
          fora da escolha seguem na chave de API. Gere o token com <code>claude setup-token</code> num
          computador com o Claude Code. Ele vale por um ano. Se a assinatura falhar antes de responder, a
          chave de API responde no lugar.
        </p>
        {sub.configured && (
          <p className="m-0 text-sm text-muted-foreground">
            Token salvo, terminado em <b>{sub.tokenLast4}</b>
            {allOffices ? (
              <>
                , em uso em <b>todos os escritórios</b>.
              </>
            ) : sub.tenantName ? (
              <>
                , em uso no escritório <b>{sub.tenantName}</b>.
              </>
            ) : (
              '. Escolha o escritório abaixo.'
            )}
          </p>
        )}
        {sub.lastError && (
          <Banner tone="danger">
            O token foi recusado{sub.lastErrorAt ? ` em ${dateTime(sub.lastErrorAt)}` : ''}: {sub.lastError}{' '}
            Gere outro e salve de novo.
          </Banner>
        )}
        {canWrite && (
          <>
            <Field
              label={sub.configured ? 'Trocar o token' : 'Token da assinatura'}
              htmlFor="captain-sub-token"
              hint="Começa com sk-ant-oat."
            >
              <TextInput
                id="captain-sub-token"
                type="password"
                autoComplete="off"
                placeholder="sk-ant-oat…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Field
              label="Escritório"
              htmlFor="captain-sub-office"
              hint="Todos os escritórios ou os escritórios de que você participa."
            >
              <Select
                id="captain-sub-office"
                disabled={!sub.configured && !token.trim()}
                value={allOffices ? ALL_OFFICES : (sub.tenantId ?? '')}
                onChange={(e) =>
                  void put(
                    {
                      subscriptionTenantId: e.target.value || null,
                      ...(token.trim() ? { subscriptionToken: token.trim() } : {}),
                    },
                    'Escritório salvo.',
                  ).then((ok) => ok && setToken(''))
                }
                options={officeOptions}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                loading={saving}
                disabled={!token.trim()}
                onClick={() =>
                  void put({ subscriptionToken: token.trim() }, 'Token salvo.').then(
                    (ok) => ok && setToken(''),
                  )
                }
              >
                Salvar
              </Button>
              <Button
                variant="outline"
                loading={testing}
                disabled={!sub.configured}
                onClick={() => void test()}
              >
                Testar
              </Button>
              {sub.configured && (
                <Button variant="outline" onClick={() => void remove()}>
                  Remover
                </Button>
              )}
            </div>
          </>
        )}
      </FormStack>
    </Card>
  );
}

/** Créditos de um custo em dólares, como o servidor calcula (OfficePolicy::credits), para os exemplos da tela. */
function creditsFor(costUsd: number, c: CreditConfig, minimum: boolean) {
  const credits =
    Math.ceil(((costUsd * c.usdBrl * (1 + c.marginPct / 100) * 100) / c.valueCents) * 1000) / 1000;
  return minimum ? Math.max(c.minPerQuestion, credits) : credits;
}

/** Pergunta típica dos exemplos: 20 mil tokens lidos do cache, 3 mil de entrada nova e 1.500 de saída. */
function typicalCost(p: ModelPrice) {
  return (20_000 * p.cacheRead + 3_000 * p.input + 1_500 * p.output) / 1_000_000;
}

const decimal = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const parseDecimal = (v: string) => {
  const n = Number(v.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Campo numérico com vírgula: guarda o texto enquanto a pessoa digita e manda o número. */
function DecimalInput({
  value,
  onChange,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'value' | 'onChange'> & {
  value: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(decimal(value));
  useEffect(() => {
    if (parseDecimal(text) !== value) setText(decimal(value));
    // Só reflete mudanças de fora (salvar, recarregar); o texto digitado manda enquanto bate com o valor.
  }, [value]);
  return (
    <TextInput
      {...props}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        const next = e.target.value.replace(/[^\d.,]/g, '');
        setText(next);
        onChange(parseDecimal(next));
      }}
    />
  );
}

/** Campo compacto: rótulo pequeno em cima, dica curta embaixo. */
function MiniField({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <span className="truncate text-[11px] text-muted-foreground">{hint}</span>}
    </div>
  );
}

function AnswersCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: POLICY_KEY,
    queryFn: ({ signal }) =>
      api.get<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', undefined, { signal }),
  });
  const [draft, setDraft] = useState<OfficePolicyView | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(q.data.policy);
  }, [q.data]);

  if (q.isLoading) return <Skeleton height={200} />;
  if (q.isError || !draft)
    return (
      <ErrorCard
        title="Não foi possível carregar as opções do Assistente."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  const set = (patch: Partial<OfficePolicyView>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setRoute = (name: RouteName, route: RouteConfig | null) =>
    setDraft((d) => (d ? { ...d, routes: { ...d.routes, [name]: route } } : d));
  const setCredit = (patch: Partial<CreditConfig>) =>
    setDraft((d) => (d ? { ...d, credit: { ...d.credit, ...patch } } : d));
  const setPrice = (model: string, patch: Partial<ModelPrice>) =>
    setDraft((d) => (d ? { ...d, prices: { ...d.prices, [model]: { ...d.prices[model], ...patch } } } : d));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', {
        enabled: draft.enabled,
        routes: draft.routes,
        prices: draft.prices,
        credit: draft.credit,
        defaultCredits: draft.defaultCredits,
        defaultDocuments: draft.defaultDocuments,
        defaultAssistants: draft.defaultAssistants,
      });
      qc.setQueryData(POLICY_KEY, r);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      toast.success('Opções do Assistente salvas.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  /** Busca os modelos na Anthropic; o que a pessoa já mudou na tela e ainda não salvou continua como está. */
  const refreshModels = async () => {
    setRefreshing(true);
    try {
      const { policy, refresh } = await api.post<ModelRefresh>('/superadmin/captain/offices/models/refresh');
      setDraft((d) => ({
        ...(d ?? policy),
        models: policy.models,
        modelNames: policy.modelNames,
        modelSources: policy.modelSources,
        estimatedPrices: policy.estimatedPrices,
        prices: { ...policy.prices, ...d?.prices },
      }));
      if (!refresh.api.ok && !refresh.subscription.ok) {
        toast.error(refresh.api.message ?? 'Não foi possível buscar os modelos.');
        return;
      }
      const names = refresh.added.map((m) => policy.modelNames?.[m] ?? m);
      toast.success(
        names.length ? `Modelos novos: ${names.join(', ')}.` : 'A lista de modelos já estava atualizada.',
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  };

  const modelName = (m: string) => draft.modelNames?.[m] ?? MODEL_LABEL[m] ?? m;
  const modelOptions = draft.models.map((m) => ({ value: m, label: modelName(m) }));
  const sources = draft.modelSources;
  const sourceText = (key: ModelSource, name: string) => {
    const source = sources?.[key];
    return `${name}: ${source ? `atualizada em ${dateTime(source.at)}` : 'ainda não buscada'}`;
  };
  const effortOptions = [
    { value: '', label: 'Padrão do modelo' },
    ...draft.efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] ?? e })),
  ];
  const routes: RouteName[] = ['standard', 'strong', 'light', 'publications', 'fallback'];
  const saveButton = canWrite && (
    <Button loading={saving} onClick={() => void save()}>
      Salvar opções
    </Button>
  );

  return (
    <>
      <Card
        title="Rotas de modelo"
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canWrite && sources && (
              <Button
                variant="outline"
                icon={<Icon name="sync-alt" />}
                loading={refreshing}
                onClick={() => void refreshModels()}
              >
                Atualizar modelos
              </Button>
            )}
            {saveButton}
          </div>
        }
      >
        <FormStack>
          <Switch
            checked={draft.enabled}
            disabled={!canWrite}
            onChange={(v) => set({ enabled: v })}
            label="Assistente ligado no app dos escritórios"
          />
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {/* A rota Publicações só aparece quando o servidor a conhece (versões anteriores não a devolvem). */}
            {routes
              .filter((name) => name === 'fallback' || draft.routes[name] !== undefined)
              .map((name) => {
                const route = draft.routes[name];
                const example = route
                  ? creditsFor(
                      typicalCost(draft.prices[route.model] ?? draft.prices[draft.models[0]]),
                      draft.credit,
                      true,
                    )
                  : null;
                return (
                  <div key={name} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
                    <div className="flex min-h-6 items-center justify-between gap-2">
                      <p className="m-0 truncate text-sm font-medium">{ROUTE_LABEL[name]}</p>
                      {name === 'fallback' ? (
                        <Switch
                          checked={route !== null}
                          disabled={!canWrite}
                          onChange={(v) =>
                            setRoute(name, v ? { model: draft.routes.standard.model, effort: 'high' } : null)
                          }
                          label={route ? 'Ligada' : 'Desligada'}
                        />
                      ) : (
                        example !== null &&
                        name !== 'light' && (
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            ~{formatCredits(example)} {example === 1 ? 'crédito' : 'créditos'}
                          </span>
                        )
                      )}
                    </div>
                    <p className="m-0 line-clamp-2 text-xs text-muted-foreground" title={ROUTE_HINT[name]}>
                      {ROUTE_HINT[name]}
                    </p>
                    {route ? (
                      <div className="mt-auto grid grid-cols-2 gap-2">
                        <label
                          className="grid min-w-0 gap-1 text-[11px] text-muted-foreground"
                          htmlFor={`captain-${name}-model`}
                        >
                          Modelo
                          <Select
                            id={`captain-${name}-model`}
                            disabled={!canWrite}
                            value={route.model}
                            onChange={(e) => setRoute(name, { ...route, model: e.target.value })}
                            options={modelOptions}
                          />
                        </label>
                        <label
                          className="grid min-w-0 gap-1 text-[11px] text-muted-foreground"
                          htmlFor={`captain-${name}-effort`}
                        >
                          Inteligência
                          <Select
                            id={`captain-${name}-effort`}
                            disabled={!canWrite}
                            value={route.effort ?? ''}
                            onChange={(e) => setRoute(name, { ...route, effort: e.target.value || null })}
                            options={effortOptions}
                          />
                        </label>
                      </div>
                    ) : (
                      <p className="m-0 mt-auto text-xs text-muted-foreground">
                        Sem reserva: se o Forte falhar, a pessoa vê o aviso de erro e pode tentar de novo.
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
          <p className="m-0 text-xs text-muted-foreground">
            Inteligência: quanto o Assistente pensa antes de responder. Mais inteligência, respostas mais
            cuidadosas, mais lentas e mais caras.
          </p>
          {sources && (
            <p className="m-0 text-xs text-muted-foreground">
              Lista de modelos na Anthropic. {sourceText('api', 'Chave de API')}.{' '}
              {sourceText('subscription', 'Assinatura')}.
            </p>
          )}
        </FormStack>
      </Card>

      <Card title="Créditos" action={saveButton}>
        <div className="grid gap-4 lg:grid-cols-2 lg:divide-x lg:divide-border">
          <section className="grid content-start gap-3 lg:pr-4">
            <div>
              <p className="m-0 text-sm font-medium">Conversão em créditos</p>
              <p className="m-0 text-xs text-muted-foreground">
                Custo do modelo em US$ × câmbio × margem ÷ valor do crédito.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <MiniField
                label="Valor do crédito"
                htmlFor="captain-credit-value"
                hint="Valor interno de 1 crédito"
              >
                <MoneyInput
                  id="captain-credit-value"
                  disabled={!canWrite}
                  value={(draft.credit.valueCents / 100).toFixed(2)}
                  onChange={(v) => setCredit({ valueCents: Math.max(1, Math.round(Number(v ?? 0) * 100)) })}
                />
              </MiniField>
              <MiniField
                label="Margem de segurança"
                htmlFor="captain-credit-margin"
                hint="% sobre o custo real"
              >
                <TextInput
                  id="captain-credit-margin"
                  inputMode="numeric"
                  disabled={!canWrite}
                  value={String(draft.credit.marginPct)}
                  onChange={(e) => setCredit({ marginPct: Number(e.target.value.replace(/\D/g, '') || 0) })}
                />
              </MiniField>
              <MiniField label="Câmbio" htmlFor="captain-credit-fx" hint="R$ por US$">
                <DecimalInput
                  id="captain-credit-fx"
                  disabled={!canWrite}
                  value={draft.credit.usdBrl}
                  onChange={(v) => setCredit({ usdBrl: v })}
                />
              </MiniField>
              <MiniField label="Mínimo por pergunta" htmlFor="captain-credit-min" hint="Em créditos">
                <DecimalInput
                  id="captain-credit-min"
                  disabled={!canWrite}
                  value={draft.credit.minPerQuestion}
                  onChange={(v) => setCredit({ minPerQuestion: v })}
                />
              </MiniField>
            </div>
            <p className="m-0 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              US$ 1,00 de custo ={' '}
              <span className="font-medium text-foreground">
                {formatCredits(creditsFor(1, draft.credit, false))} créditos
              </span>
              . A continuação depois de "Pode fazer" não cobra de novo.
            </p>
          </section>
          <section className="grid content-start gap-3 lg:pl-4">
            <div>
              <p className="m-0 text-sm font-medium">Franquia padrão do escritório</p>
              <p className="m-0 text-xs text-muted-foreground">Vale nos planos sem número próprio.</p>
            </div>
            <div className="grid grid-cols-3 gap-x-3 gap-y-2.5">
              <MiniField label="Créditos/mês" htmlFor="captain-default">
                <TextInput
                  id="captain-default"
                  inputMode="numeric"
                  disabled={!canWrite}
                  value={String(draft.defaultCredits)}
                  onChange={(e) => set({ defaultCredits: Number(e.target.value.replace(/\D/g, '') || 0) })}
                />
              </MiniField>
              <MiniField label="Documentos" htmlFor="captain-documents" hint="Na base de conhecimento">
                <TextInput
                  id="captain-documents"
                  inputMode="numeric"
                  disabled={!canWrite}
                  value={String(draft.defaultDocuments)}
                  onChange={(e) => set({ defaultDocuments: Number(e.target.value.replace(/\D/g, '') || 0) })}
                />
              </MiniField>
              <MiniField label="Assistentes" htmlFor="captain-assistants">
                <TextInput
                  id="captain-assistants"
                  inputMode="numeric"
                  disabled={!canWrite}
                  value={String(draft.defaultAssistants)}
                  onChange={(e) => set({ defaultAssistants: Number(e.target.value.replace(/\D/g, '') || 0) })}
                />
              </MiniField>
            </div>
            <p className="m-0 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              Aviso ao escritório quando restam 20%; acabados os créditos, o Assistente para até o dia 1º.
            </p>
          </section>
        </div>
      </Card>

      <Card title="Preços dos modelos" meta="US$ por milhão de tokens" action={saveButton} flush>
        <Table
          rows={draft.models}
          rowKey={(m) => m}
          columns={[
            {
              key: 'model',
              header: 'Modelo',
              render: (m) => (
                <span className="whitespace-nowrap font-medium">
                  {modelName(m)}
                  {draft.estimatedPrices?.includes(m) && <Sub>Modelo novo: confira o preço</Sub>}
                </span>
              ),
            },
            ...(Object.keys(PRICE_LABEL) as (keyof ModelPrice)[]).map((kind) => ({
              key: kind,
              header: PRICE_LABEL[kind],
              render: (m: string) => (
                <DecimalInput
                  aria-label={`${PRICE_LABEL[kind]} do ${modelName(m)}`}
                  className="w-24"
                  disabled={!canWrite}
                  value={draft.prices[m]?.[kind] ?? 0}
                  onChange={(v) => setPrice(m, { [kind]: v })}
                />
              ),
            })),
            {
              key: 'typical',
              header: 'Pergunta típica',
              render: (m: string) =>
                draft.prices[m] ? (
                  <span className="whitespace-nowrap text-muted-foreground">
                    ~{formatCredits(creditsFor(typicalCost(draft.prices[m]), draft.credit, true))} créditos
                  </span>
                ) : null,
            },
          ]}
        />
        <p className="m-0 px-4 py-2.5 text-xs text-muted-foreground">
          Valores de fábrica da tabela da Anthropic de 23/12/2026. Pergunta típica: 20 mil tokens do cache, 3
          mil de entrada e 1.500 de saída.
        </p>
      </Card>
    </>
  );
}
