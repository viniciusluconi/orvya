import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Icon,
  Banner,
  Button,
  Card,
  CopyButton,
  DescriptionList,
  Field,
  FormRow,
  Modal,
  MoneyInput,
  PageHeader,
  PercentInput,
  RadioGroup,
  Select,
  Skeleton,
  Switch,
  Textarea,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import {
  CHARGE_PROVIDER_LABEL,
  chargeAccountSettingsSchema,
  chargeEnvironmentLabel,
  formatBRL,
} from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { ErrorCard } from '@/components/ErrorCard';
import { EfiCertificateCard } from './EfiCertificateCard';

// Credenciamento do provedor de cobrança da conta financeira: Asaas (chave de API, webhook da conta) ou
// Efí Bank (Client_Id/Client_Secret da API Cobranças, notificação em cada cobrança) — doc 06 §A.11.2 e doc 07.

type Env = 'SANDBOX' | 'PRODUCTION' | 'SIMULATED';
type Provider = 'ASAAS' | 'EFI';
interface ProviderView {
  accountId: string;
  accountName: string;
  provider: Provider | null;
  enabled: boolean;
  environment: Env | null;
  keyMasked: string | null;
  walletId: string | null;
  status: 'ACTIVE' | 'WEBHOOK_PENDING' | 'ERROR' | null;
  webhookUrl: string;
  webhookId: string | null;
  lastEventAt: string | null;
  credentialedAt: string | null;
  settings: z.input<typeof chargeAccountSettingsSchema> | null;
  simulatedAvailable: boolean;
  platformMode?: string;
}
interface TestResult {
  ok: boolean;
  walletId?: string | null;
  balance?: number | null;
  error?: string;
  code?: string;
}
type SettingsForm = z.input<typeof chargeAccountSettingsSchema>;
/** A Efí aceita até 0,33% de juros ao dia: acima disso, o boleto sairia com menos do que a tela mostra. */
const efiSettingsSchema = chargeAccountSettingsSchema.extend({
  interestPct: z.coerce.number().min(0, 'Mínimo 0').max(9.9, 'Máximo 9,9').default(1),
});

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Webhook ativo',
  WEBHOOK_PENDING: 'Webhook pendente de cadastro manual',
  ERROR: 'Erro na integração',
};
const EFI_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Ativa', ERROR: 'Erro na integração' };
const noSpaces = (v: string) => (/\s/.test(v) ? 'Não pode conter espaços.' : null);

export default function ChargeProviderPage() {
  const { id = '' } = useParams();
  return <ChargeProviderSettings accountId={id} />;
}

/**
 * Credenciamento de uma conta financeira. `embedded` tira o cabeçalho da página: em Configurações › Integrações o
 * painel já mostra o título e a escolha da conta.
 */
export function ChargeProviderSettings({
  accountId: id,
  embedded = false,
}: {
  accountId: string;
  embedded?: boolean;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const canEdit = perms.can('financial.access') && perms.can('admin.access') && !perms.readOnly;
  const base = `/financial/accounts/${id}/charge-provider`;
  const key = ['financial', 'accounts', id, 'asaas'];
  const q = useQuery({
    queryKey: key,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ProviderView>(base, undefined, { signal }),
  });

  const [provider, setProvider] = useState<Provider>('ASAAS');
  const [env, setEnv] = useState<Env>('SANDBOX');
  const [apiKey, setApiKey] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [test, setTest] = useState<TestResult | null>(null);
  const [manual, setManual] = useState<{ url: string; token: string } | null>(null);
  const [replacing, setReplacing] = useState(false);

  const form = useForm<SettingsForm>({
    resolver: zodResolver(provider === 'EFI' ? efiSettingsSchema : chargeAccountSettingsSchema),
    defaultValues: {
      finePct: 2,
      interestPct: 1,
      discount: null,
      instructions: '',
      notifyPayer: false,
      registerFees: true,
      daysToWriteOff: null,
    },
  });
  const data = q.data;
  useEffect(() => {
    if (!data || editor.dirty) return;
    editor.hydrate();
    if (data.provider) setProvider(data.provider);
    if (data.environment) setEnv(data.environment);
    else if (data.simulatedAvailable) setEnv('SIMULATED');
    if (data.settings)
      form.reset({
        finePct: 2,
        interestPct: 1,
        notifyPayer: false,
        registerFees: true,
        daysToWriteOff: null,
        ...data.settings,
        instructions: data.settings.instructions ?? '',
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const efi = provider === 'EFI';
  const label = CHARGE_PROVIDER_LABEL[provider];
  const keyValid = (() => {
    if (env === 'SIMULATED' || efi || !apiKey) return null;
    if (/\s/.test(apiKey)) return 'A chave não pode conter espaços.';
    if (env === 'SANDBOX' && apiKey.startsWith('$aact_prod_'))
      return 'Chave de produção usada no ambiente Sandbox.';
    if (env === 'PRODUCTION' && apiKey.startsWith('$aact_hmlg_'))
      return 'Chave de Sandbox usada no ambiente de Produção.';
    return null;
  })();
  const idValid = efi && clientId ? noSpaces(clientId) : null;
  const secretValid = efi && clientSecret ? noSpaces(clientSecret) : null;
  const credentialsFilled =
    env === 'SIMULATED' ||
    (efi ? !!clientId && !!clientSecret && !idValid && !secretValid : !!apiKey && !keyValid);
  const credentials = () =>
    env === 'SIMULATED'
      ? { provider, environment: env }
      : efi
        ? { provider, environment: env, clientId, clientSecret }
        : { provider, environment: env, apiKey };

  const testM = useMutation({
    mutationFn: () => api.post<TestResult>(`${base}/test`, credentials()),
    onMutate: () => toast.loading('Testando conexão…'),
    onSuccess: (r, _v, toastId) => {
      setTest(r);
      if (r.ok) toast.success('Conexão validada.', { id: toastId });
      else toast.error(r.error ?? 'Não foi possível validar a conexão.', { id: toastId });
    },
    onError: (e, _v, toastId) => {
      setTest({ ok: false, error: errorMessage(e), code: e instanceof ApiError ? e.code : undefined });
      toast.error(errorMessage(e), { id: toastId });
    },
  });

  const clearSecrets = () => {
    setApiKey('');
    setClientId('');
    setClientSecret('');
    setTest(null);
  };

  const connect = useMutation({
    mutationFn: (settings: unknown) =>
      api.post<ProviderView & { webhook?: { status: string; manualSetup?: { url: string; token: string } } }>(
        `${base}/connect`,
        { ...credentials(), settings },
      ),
    onMutate: () => toast.loading('Salvando credenciamento…'),
    onSuccess: (r, _v, toastId) => {
      editor.hydrate();
      qc.setQueryData(key, r);
      clearSecrets();
      setReplacing(false);
      if (r.webhook?.manualSetup) setManual(r.webhook.manualSetup);
      if (r.provider === 'EFI')
        toast.success('Credencial salva. As cobranças da Efí já podem ser emitidas.', { id: toastId });
      else if (r.status === 'ACTIVE') toast.success('Credencial salva e webhook ativo.', { id: toastId });
      else toast.warning('Credencial salva. O webhook ainda precisa ser ativado.', { id: toastId });
    },
    onError: (e, _v, toastId) => applyApiErrors(e, null, toast, toastId),
  });

  const saveSettings = useMutation({
    mutationFn: (settings: unknown) => api.put<ProviderView>(`${base}/settings`, settings),
    onMutate: () => toast.loading('Salvando padrões de cobrança…'),
    onSuccess: (r, _v, toastId) => {
      qc.setQueryData(key, r);
      form.reset(form.getValues());
      editor.commit();
      toast.success('Padrões de cobrança salvos.', { id: toastId });
    },
    onError: (e, _v, toastId) => applyApiErrors(e, form.setError, toast, toastId),
  });

  const editor = useEditorGuard(
    { provider, env, apiKey, clientId, clientSecret, settings: form.watch() },
    connect.isPending || saveSettings.isPending,
  );

  const verify = useMutation({
    mutationFn: () => api.post<{ status: string }>(`${base}/webhook/verify`),
    onMutate: () => toast.loading('Verificando webhook no Asaas…'),
    onSuccess: (r, _v, toastId) => {
      qc.invalidateQueries({ queryKey: key });
      if (r.status === 'ACTIVE') toast.success('Webhook encontrado e ativo.', { id: toastId });
      else if (r.status === 'ERROR')
        toast.warning('O Asaas interrompeu o envio de avisos para este webhook.', {
          id: toastId,
          description:
            'Reative o webhook no painel do Asaas, em Integrações › Webhooks, e verifique de novo.',
        });
      else toast.warning('Webhook ainda não encontrado no Asaas.', { id: toastId });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  const disconnect = useMutation({
    mutationFn: () => api.del(base),
    onMutate: () => toast.loading('Removendo credenciamento…'),
    onSuccess: (_r, _v, toastId) => {
      qc.invalidateQueries({ queryKey: key });
      toast.success('Credenciamento removido.', { id: toastId });
    },
    onError: (e, _v, toastId) => toast.error(errorMessage(e), { id: toastId }),
  });

  if (q.isLoading)
    return (
      <>
        {!embedded && <PageHeader title="Credenciamento de cobranças" />}
        <Card>
          <Skeleton count={6} />
        </Card>
      </>
    );
  if (q.isError || !data)
    return (
      <>
        {!embedded && <PageHeader title="Credenciamento de cobranças" />}
        <ErrorCard
          title="Não foi possível carregar a conta."
          error={q.error}
          onRetry={() => void q.refetch()}
        />
      </>
    );

  const showWizard = !data.enabled || replacing;
  const canSave = env === 'SIMULATED' ? true : !!test?.ok && credentialsFilled;
  const envOptions = [
    { value: 'PRODUCTION' as Env, label: 'Produção' },
    { value: 'SANDBOX' as Env, label: efi ? 'Homologação (testes)' : 'Sandbox (testes)' },
    ...(data.simulatedAvailable ? [{ value: 'SIMULATED' as Env, label: 'Simulado (demonstração)' }] : []),
  ];

  const discountError = (name: 'value' | 'dueDateLimitDays') =>
    fieldError(form.formState.errors, `discount.${name}`);
  const settingsFields = (
    <>
      <FormRow cols={3}>
        <Field label="Multa por atraso (%)" error={form.formState.errors.finePct?.message} htmlFor="as-fine">
          <TextInput
            id="as-fine"
            type="number"
            step="0.01"
            min={0}
            max={10}
            disabled={!canEdit}
            {...form.register('finePct')}
          />
        </Field>
        <Field
          label="Juros ao mês (%)"
          error={form.formState.errors.interestPct?.message}
          htmlFor="as-int"
          hint={
            efi
              ? 'Até 9,9%. A Efí aplica juros diários: o valor é convertido (1% ao mês ≈ 0,033% ao dia).'
              : undefined
          }
        >
          <TextInput
            id="as-int"
            type="number"
            step="0.01"
            min={0}
            max={efi ? 9.9 : 10}
            disabled={!canEdit}
            {...form.register('interestPct')}
          />
        </Field>
        {efi && (
          <Field
            label="Dias para pagar após o vencimento"
            error={form.formState.errors.daysToWriteOff?.message}
            htmlFor="as-wo"
            hint="De 0 a 120. Vazio usa o padrão da Efí."
          >
            <TextInput
              id="as-wo"
              type="number"
              min={0}
              max={120}
              disabled={!canEdit}
              {...form.register('daysToWriteOff', {
                setValueAs: (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
              })}
            />
          </Field>
        )}
      </FormRow>
      <Controller
        control={form.control}
        name="discount"
        render={({ field }) => (
          <div className="stack-sm">
            <Switch
              checked={!!field.value}
              disabled={!canEdit}
              onChange={(v) =>
                field.onChange(v ? { value: 5, type: 'PERCENTAGE', dueDateLimitDays: 0 } : null)
              }
              label="Desconto para pagamento antecipado"
            />
            {field.value && (
              <FormRow cols={3}>
                <Field label="Desconto" error={discountError('value')}>
                  {field.value.type === 'FIXED' ? (
                    <MoneyInput
                      aria-label="Valor do desconto"
                      disabled={!canEdit}
                      invalid={!!discountError('value')}
                      value={field.value.value === '' ? null : String(field.value.value ?? '')}
                      onChange={(v) => field.onChange({ ...field.value, value: v ?? '' })}
                    />
                  ) : (
                    <PercentInput
                      aria-label="Valor do desconto"
                      disabled={!canEdit}
                      invalid={!!discountError('value')}
                      value={field.value.value === '' ? null : String(field.value.value ?? '')}
                      onChange={(v) => field.onChange({ ...field.value, value: v ?? '' })}
                    />
                  )}
                </Field>
                <Field label="Tipo">
                  <Select
                    aria-label="Tipo de desconto"
                    disabled={!canEdit}
                    value={field.value.type ?? 'PERCENTAGE'}
                    onChange={(e) => field.onChange({ ...field.value, type: e.target.value })}
                    options={[
                      { value: 'PERCENTAGE', label: 'Percentual (%)' },
                      { value: 'FIXED', label: 'Valor fixo (R$)' },
                    ]}
                  />
                </Field>
                <Field label="Dias antes do vencimento" error={discountError('dueDateLimitDays')}>
                  <TextInput
                    aria-label="Dias antes do vencimento"
                    type="number"
                    min={0}
                    max={60}
                    disabled={!canEdit}
                    invalid={!!discountError('dueDateLimitDays')}
                    value={String(field.value.dueDateLimitDays ?? 0)}
                    onChange={(e) => field.onChange({ ...field.value, dueDateLimitDays: e.target.value })}
                  />
                </Field>
              </FormRow>
            )}
          </div>
        )}
      />
      <Field
        label={
          efi
            ? 'Instruções (vão na descrição e nas linhas do boleto)'
            : 'Instruções (vão na descrição da cobrança)'
        }
        counter={{ value: (form.watch('instructions') ?? '').length, max: 500 }}
        htmlFor="as-ins"
      >
        <Textarea id="as-ins" maxLength={500} disabled={!canEdit} {...form.register('instructions')} />
      </Field>
      {!efi && (
        <>
          <Controller
            control={form.control}
            name="notifyPayer"
            render={({ field }) => (
              <Switch
                checked={!!field.value}
                disabled={!canEdit}
                onChange={field.onChange}
                label="Asaas envia notificações ao cliente"
              />
            )}
          />
          <Controller
            control={form.control}
            name="registerFees"
            render={({ field }) => (
              <Switch
                checked={field.value !== false}
                disabled={!canEdit}
                onChange={field.onChange}
                label='Registrar tarifa do Asaas como saída ("Tarifas Bancárias")'
              />
            )}
          />
        </>
      )}
    </>
  );

  const efiNotice = (
    <p style={{ marginTop: 0 }}>
      A Efí não usa webhook cadastrado na conta: cada cobrança emitida pelo Orvya informa a URL de
      notificação, e o Orvya consulta a Efí a cada aviso para dar baixa nos boletos pagos. Não há nada a
      cadastrar no painel da Efí.
    </p>
  );

  return (
    // Embutido, alinha à esquerda com o título do painel (a página centraliza o formulário).
    <div className={embedded ? 'stack w-full max-w-[var(--size-form-w)]' : 'stack page-form'}>
      {!embedded && (
        <PageHeader title={`Credenciamento ${label}`} subtitle={`Conta financeira: ${data.accountName}`} />
      )}

      {data.enabled && !replacing && (
        <Card
          title={`Conta credenciada no ${label}`}
          icon={<Icon name="check-circle" />}
          action={
            canEdit ? (
              <div className="row">
                <Button variant="outline" size="sm" onClick={() => setReplacing(true)}>
                  {efi ? 'Trocar credenciais' : 'Trocar chave'}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  loading={disconnect.isPending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: 'Remover credenciamento?',
                      message: `As cobranças já emitidas continuam válidas no ${label}, mas o Orvya deixa de receber os pagamentos: enquanto a conta estiver sem credenciamento, dê a baixa à mão. Se você credenciar a mesma conta de novo, a baixa automática volta, também para as cobranças já emitidas.`,
                      confirmLabel: 'Remover credenciamento',
                      danger: true,
                    });
                    if (ok) disconnect.mutate();
                  }}
                >
                  Remover credenciamento
                </Button>
              </div>
            ) : undefined
          }
        >
          <DescriptionList
            items={[
              ['Provedor', label],
              ['Ambiente', data.environment ? chargeEnvironmentLabel(provider, data.environment) : '—'],
              [
                efi ? 'Client_Id' : 'Chave de API',
                data.environment === 'SIMULATED' ? 'Não se aplica (modo simulado)' : data.keyMasked,
              ],
              ...(!efi ? ([['Wallet', data.walletId]] as [string, string | null][]) : []),
              [
                'Situação',
                data.status ? ((efi ? EFI_STATUS_LABEL : STATUS_LABEL)[data.status] ?? data.status) : '—',
              ],
              ['Credenciada em', dateTime(data.credentialedAt)],
              [
                'Último evento recebido',
                data.lastEventAt ? dateTime(data.lastEventAt) : 'Nenhum evento recebido ainda',
              ],
            ]}
          />
          {data.environment === 'SIMULATED' && (
            <Banner tone="info">
              Modo simulado: os boletos e PIX emitidos são fictícios e o pagamento pode ser simulado na
              própria cobrança.
            </Banner>
          )}
        </Card>
      )}

      {efi && data.enabled && !replacing && data.environment !== 'SIMULATED' && (
        <EfiCertificateCard accountId={data.accountId} canEdit={canEdit} />
      )}

      {showWizard && (
        <Card title={`1. Conta ${label}`} icon={<Icon name="landmark" />}>
          <div className="stack-sm">
            {!data.enabled && (
              <Field label="Provedor" required>
                <RadioGroup<Provider>
                  value={provider}
                  disabled={!canEdit}
                  onChange={(v) => {
                    setProvider(v);
                    clearSecrets();
                  }}
                  options={[
                    { value: 'ASAAS', label: 'Asaas' },
                    { value: 'EFI', label: 'Efí Bank' },
                  ]}
                />
              </Field>
            )}
            <Field label="Ambiente" required>
              <RadioGroup<Env>
                value={env}
                disabled={!canEdit}
                onChange={(v) => {
                  setEnv(v);
                  setTest(null);
                }}
                options={envOptions}
              />
            </Field>
            {env === 'SIMULATED' ? (
              <Banner tone="info">
                A plataforma está em modo de demonstração: cobranças fictícias, sem credencial do {label}.
              </Banner>
            ) : efi ? (
              <>
                <Field
                  label="Client_Id"
                  required
                  htmlFor="efi-id"
                  error={idValid}
                  hint={`Na conta Efí: API › Aplicações › sua aplicação (credenciais de ${env === 'PRODUCTION' ? 'produção' : 'homologação'}), com os escopos da API Cobranças.`}
                >
                  <TextInput
                    id="efi-id"
                    autoComplete="off"
                    maxLength={300}
                    disabled={!canEdit}
                    value={clientId}
                    invalid={!!idValid}
                    onChange={(e) => {
                      setClientId(e.target.value.trim());
                      setTest(null);
                    }}
                  />
                </Field>
                <Field label="Client_Secret" required htmlFor="efi-secret" error={secretValid}>
                  <TextInput
                    id="efi-secret"
                    type="password"
                    autoComplete="off"
                    maxLength={300}
                    disabled={!canEdit}
                    value={clientSecret}
                    invalid={!!secretValid}
                    onChange={(e) => {
                      setClientSecret(e.target.value.trim());
                      setTest(null);
                    }}
                  />
                </Field>
                <Banner tone="info">
                  Para o boleto sair com QR Code Pix (Bolix), ative o Bolix nas configurações de boletos da
                  conta Efí.
                </Banner>
              </>
            ) : (
              <Field
                label="Chave de API"
                required
                htmlFor="as-key"
                error={keyValid}
                hint={`No Asaas: Integrações › Chaves de API. A chave começa com ${env === 'PRODUCTION' ? '$aact_prod_' : '$aact_hmlg_'}.`}
              >
                <TextInput
                  id="as-key"
                  type="password"
                  autoComplete="off"
                  maxLength={300}
                  disabled={!canEdit}
                  value={apiKey}
                  invalid={!!keyValid}
                  onChange={(e) => {
                    setApiKey(e.target.value.trim());
                    setTest(null);
                  }}
                />
              </Field>
            )}
          </div>
        </Card>
      )}

      {showWizard && env !== 'SIMULATED' && (
        <Card title="2. Testar conexão" icon={<Icon name="plug" />}>
          <div className="row">
            <Button
              variant="outline"
              disabled={!canEdit || !credentialsFilled}
              loading={testM.isPending}
              onClick={() => testM.mutate()}
            >
              Testar conexão
            </Button>
            {test &&
              (test.ok ? (
                <span className="row">
                  <Icon name="check-circle" size="sm" />{' '}
                  {efi ? 'Conectado — credenciais válidas' : `Conectado — Wallet ${test.walletId ?? '—'}`}
                  {test.balance !== undefined && test.balance !== null && (
                    <span className="muted">· saldo disponível {formatBRL(test.balance)}</span>
                  )}
                </span>
              ) : (
                <span className="row">
                  <Icon name="times-circle" size="sm" /> {test.error ?? 'Falha na conexão.'}
                </span>
              ))}
          </div>
        </Card>
      )}

      <Card
        title={showWizard ? '3. Padrões de cobrança' : 'Padrões de cobrança'}
        icon={<Icon name="sliders-h" />}
      >
        <form className="stack-sm" onSubmit={(e) => e.preventDefault()}>
          {settingsFields}
          {!showWizard && canEdit && (
            <div className="form-actions" style={{ marginTop: 'var(--space-4)' }}>
              <Button
                variant="cancel"
                disabled={saveSettings.isPending}
                onClick={() =>
                  editor.close(() => {
                    editor.hydrate();
                    form.reset();
                  })
                }
              >
                Cancelar
              </Button>
              <Button
                loading={saveSettings.isPending}
                onClick={form.handleSubmit((v) => saveSettings.mutate(v), onInvalid(toast))}
              >
                Salvar padrões
              </Button>
            </div>
          )}
        </form>
      </Card>

      <Card
        title={showWizard ? (efi ? '4. Notificações' : '4. Webhook') : efi ? 'Notificações' : 'Webhook'}
        icon={<Icon name={efi ? 'bell' : 'webhooks-logo'} />}
      >
        {efi ? (
          efiNotice
        ) : (
          <>
            <p style={{ marginTop: 0 }}>
              O Orvya cadastra automaticamente o webhook na sua conta Asaas para receber as baixas de boletos
              e PIX.
            </p>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <code style={{ wordBreak: 'break-all', padding: 'var(--space-3)', flex: 1 }}>
                {data.webhookUrl}
              </code>
              <CopyButton text={data.webhookUrl} message="Endereço copiado." />
            </div>
            {data.enabled && (
              <div className="row" style={{ marginTop: 'var(--space-4)' }}>
                <span>Status: {data.status ? (STATUS_LABEL[data.status] ?? data.status) : '—'}</span>
                {(data.status === 'WEBHOOK_PENDING' || data.status === 'ERROR') && canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={verify.isPending}
                    onClick={() => verify.mutate()}
                  >
                    {data.status === 'ERROR' ? 'Verificar de novo' : 'Já cadastrei — verificar'}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
        {showWizard && canEdit && (
          <div className="form-actions">
            {replacing && (
              <Button
                variant="cancel"
                disabled={connect.isPending}
                onClick={() => {
                  setReplacing(false);
                  clearSecrets();
                  if (data.environment) setEnv(data.environment);
                }}
              >
                Cancelar
              </Button>
            )}
            <Button
              disabled={!canSave}
              loading={connect.isPending}
              onClick={form.handleSubmit((v) => connect.mutate(v), onInvalid(toast))}
              title={!canSave ? 'Teste a conexão antes de salvar' : undefined}
            >
              Salvar credenciamento
            </Button>
          </div>
        )}
      </Card>
      {!canEdit && (
        <Banner tone="gray">
          Somente administradores com acesso ao financeiro podem alterar o credenciamento.
        </Banner>
      )}

      <Modal
        open={!!manual}
        onClose={() => setManual(null)}
        title="Cadastre o webhook manualmente"
        accent="var(--muted-foreground)"
        footer={
          manual && (
            <Button
              loading={verify.isPending}
              onClick={() => {
                verify.mutate();
                setManual(null);
              }}
            >
              Já cadastrei — verificar
            </Button>
          )
        }
      >
        {manual && (
          <div className="stack-sm">
            <p style={{ margin: 0 }}>
              Não foi possível cadastrar o webhook automaticamente (por exemplo, limite de 10 webhooks na
              conta). No painel do Asaas, em Integrações › Webhooks, crie um webhook com os dados abaixo.{' '}
              <strong>O token é exibido somente agora.</strong>
            </p>
            <Field label="URL">
              <div className="flex min-w-0 items-center gap-2">
                <TextInput readOnly value={manual.url} aria-label="URL do webhook" />
                <CopyButton text={manual.url} message="Endereço copiado." />
              </div>
            </Field>
            <Field label="Token de autenticação">
              <div className="flex min-w-0 items-center gap-2">
                <TextInput readOnly value={manual.token} aria-label="Token de autenticação do webhook" />
                <CopyButton text={manual.token} message="Token copiado." />
              </div>
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
