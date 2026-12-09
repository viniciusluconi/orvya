import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Banner,
  Button,
  Checkbox,
  Field,
  FormRow,
  MaskedInput,
  Modal,
  PasswordInput,
  RadioGroup,
  Select,
  TextInput,
  useToast,
  type ToastId,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { AccessActions, AccessCard, AccessHeading, AccessPage } from './AccessFrame';

// Wizard de instalação (doc 05 §2.2): nada é persistido até "Concluir instalação".
interface InstallData {
  admin: { name: string; email: string; password: string; passwordConfirm: string };
  tenant: {
    name: string;
    document: string;
    planCode: string;
    cycle: 'MONTHLY' | 'YEARLY';
    complimentary: boolean;
  };
  membership: { canAccessFinancial: boolean; canAccessHonoraries: boolean };
  settings: {
    appUrl: string;
    smtp: {
      skip: boolean;
      host: string;
      port: number;
      security: 'STARTTLS' | 'TLS' | 'NONE';
      user: string;
      password: string;
      fromName: string;
      fromEmail: string;
    };
    asaas: { environment: 'NONE' | 'SANDBOX' | 'PRODUCTION'; apiKey: string; registerWebhook: boolean };
  };
}
interface InstallContext {
  plans: { code: string; name: string }[];
  appUrl: string;
  smtpFromEnv: { host: string; port: number; fromEmail: string } | null;
  asaasFromEnv: { url: string } | null;
}

const STEPS = ['Token', 'Super Admin', 'Escritório', 'Vínculo', 'Configurações', 'Revisão'];
const SMTP_SECURITY: { value: InstallData['settings']['smtp']['security']; label: string }[] = [
  { value: 'STARTTLS', label: 'STARTTLS' },
  { value: 'TLS', label: 'TLS' },
  { value: 'NONE', label: 'Nenhuma' },
];

export default function InstallPage() {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [token, setToken] = useState('');
  const [ctx, setCtx] = useState<InstallContext | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [smtpError, setSmtpError] = useState<string | null>(null);
  const [d, setD] = useState<InstallData>({
    admin: { name: '', email: '', password: '', passwordConfirm: '' },
    // O escritório do primeiro administrador usa o plano Interno do catálogo inicial.
    tenant: { name: '', document: '', planCode: 'INTERNO', cycle: 'MONTHLY', complimentary: true },
    membership: { canAccessFinancial: true, canAccessHonoraries: true },
    settings: {
      appUrl: window.location.origin,
      smtp: {
        skip: false,
        host: '',
        port: 587,
        security: 'STARTTLS',
        user: '',
        password: '',
        fromName: 'Orvya',
        fromEmail: '',
      },
      asaas: { environment: 'NONE', apiKey: '', registerWebhook: true },
    },
  });
  const set = <K extends keyof InstallData>(k: K, v: Partial<InstallData[K]>) =>
    setD((x) => ({ ...x, [k]: { ...x[k], ...v } }));
  const smtp = (v: Partial<InstallData['settings']['smtp']>) =>
    set('settings', { smtp: { ...d.settings.smtp, ...v } });
  const asaas = (v: Partial<InstallData['settings']['asaas']>) =>
    set('settings', { asaas: { ...d.settings.asaas, ...v } });
  const [smtpBusy, setSmtpBusy] = useState(false);
  const [asaasBusy, setAsaasBusy] = useState(false);
  const editor = useEditorGuard({ d, token }, busy || smtpBusy || asaasBusy);
  const flight = useSingleFlight();
  const smtpFlight = useSingleFlight();
  const asaasFlight = useSingleFlight();
  const err = (p: string) => errors[p];

  const fail = (e: unknown, prefix = '', id?: ToastId) => {
    if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
      setErrors(
        Object.fromEntries(
          Object.entries(e.fieldErrors).map(([k, v]) => [
            prefix && !k.startsWith(prefix) ? `${prefix}.${k}` : k,
            v,
          ]),
        ),
      );
      toast.error(e.message, { id });
    } else toast.error(errorMessage(e), { id });
  };

  const next = () =>
    flight(async () => {
      setErrors({});
      setBusy(true);
      try {
        if (step === 0) {
          await api.post('/install/verify-token', { token });
          const c = await api.get<InstallContext>('/install/context');
          setCtx(c);
          // Catálogo sem o plano Interno: o estado acompanha a primeira opção que o seletor mostra.
          setD((x) =>
            c.plans.some((p) => p.code === x.tenant.planCode)
              ? x
              : { ...x, tenant: { ...x.tenant, planCode: c.plans[0]?.code ?? '' } },
          );
          set('settings', { appUrl: c.appUrl || window.location.origin });
        } else if (step >= 1 && step <= 4) {
          const payload = [
            null,
            d.admin,
            { ...d.tenant, document: d.tenant.document || null },
            d.membership,
            d.settings,
          ][step];
          await api.post('/install/validate', { step, data: payload });
        }
        setStep((x) => x + 1);
      } catch (e) {
        fail(e, ['', 'admin', 'tenant', 'membership', 'settings'][step] ? '' : '');
      } finally {
        setBusy(false);
      }
    });

  const complete = () =>
    flight(async () => {
      setBusy(true);
      const id = toast.loading('Concluindo a instalação…');
      try {
        const r = await api.post<{ redirectTo: string }>('/install/complete', {
          ...d,
          tenant: { ...d.tenant, document: d.tenant.document || null },
        });
        editor.commit();
        await refresh();
        toast.success('Instalação concluída. Bem-vindo ao Orvya!', { id });
        navigate(r.redirectTo, { replace: true });
      } catch (e) {
        fail(e, '', id);
      } finally {
        setBusy(false);
      }
    });

  const smtpTest = () =>
    smtpFlight(async () => {
      setSmtpBusy(true);
      const id = toast.loading('Enviando e-mail de teste…');
      try {
        const r = await api.post<{ message: string }>('/install/smtp-test', {
          smtp: d.settings.smtp,
          to: d.admin.email,
        });
        toast.success(r.message, { id });
      } catch (e) {
        // O motivo detalhado fica junto da configuração do SMTP, onde a correção é feita.
        toast.error('O e-mail de teste não foi enviado. Revise a configuração do SMTP.', { id });
        setSmtpError(errorMessage(e));
      } finally {
        setSmtpBusy(false);
      }
    });
  const asaasTest = () =>
    asaasFlight(async () => {
      setAsaasBusy(true);
      const id = toast.loading('Validando a conexão com o Asaas…');
      try {
        await api.post('/install/asaas-test', {
          environment: d.settings.asaas.environment,
          apiKey: d.settings.asaas.apiKey || undefined,
        });
        toast.success('Conexão com o Asaas validada.', { id });
      } catch (e) {
        toast.error(errorMessage(e), { id });
      } finally {
        setAsaasBusy(false);
      }
    });
  const smtpTestButton = (
    <Button variant="outline" loading={smtpBusy} onClick={smtpTest}>
      Enviar e-mail de teste
    </Button>
  );

  return (
    <AccessPage brand="static" size="xwide">
      <AccessCard
        progress={{ step: step + 1, total: STEPS.length, label: 'Passos da instalação' }}
        labelledBy="install-title"
      >
        <div className="flex flex-col gap-2">
          <p role="status" className="m-0 text-xs font-medium text-muted-foreground">
            Etapa {step + 1} de {STEPS.length}: {STEPS[step]}
          </p>
          <AccessHeading
            id="install-title"
            title={
              [
                'Instalação do Orvya',
                'Super Admin principal',
                'Primeiro escritório',
                'Vínculo',
                'Configurações básicas',
                'Revisão',
              ][step]
            }
          />
        </div>

        {step === 0 && (
          <>
            <p className="access-lead">Informe o token de instalação exibido no log do container da API.</p>
            <Field htmlFor="token" label="Token de instalação" required error={err('token')}>
              <TextInput
                id="token"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
          </>
        )}

        {step === 1 && (
          <>
            <Field htmlFor="a-name" label="Nome" required error={err('name')}>
              <TextInput
                id="a-name"
                value={d.admin.name}
                onChange={(e) => set('admin', { name: e.target.value })}
              />
            </Field>
            <Field htmlFor="a-email" label="E-mail" required error={err('email')}>
              <TextInput
                id="a-email"
                type="email"
                value={d.admin.email}
                onChange={(e) => set('admin', { email: e.target.value })}
              />
            </Field>
            <FormRow>
              <Field
                htmlFor="a-pw"
                label="Senha"
                required
                error={err('password')}
                hint="Mínimo de 6 caracteres."
              >
                <PasswordInput
                  id="a-pw"
                  autoComplete="new-password"
                  value={d.admin.password}
                  onChange={(e) => set('admin', { password: e.target.value })}
                />
              </Field>
              <Field htmlFor="a-pw2" label="Confirmar senha" required error={err('passwordConfirm')}>
                <PasswordInput
                  id="a-pw2"
                  autoComplete="new-password"
                  value={d.admin.passwordConfirm}
                  onChange={(e) => set('admin', { passwordConfirm: e.target.value })}
                />
              </Field>
            </FormRow>
          </>
        )}

        {step === 2 && (
          <>
            <Field htmlFor="t-name" label="Nome do escritório" required error={err('name')}>
              <TextInput
                id="t-name"
                value={d.tenant.name}
                onChange={(e) => set('tenant', { name: e.target.value })}
              />
            </Field>
            <FormRow>
              <Field htmlFor="t-doc" label="CPF/CNPJ" error={err('document')}>
                <MaskedInput
                  id="t-doc"
                  mask="cpfCnpj"
                  value={d.tenant.document}
                  onChange={(value) => set('tenant', { document: value })}
                />
              </Field>
              <Field htmlFor="t-plan" label="Plano" required error={err('planCode')}>
                <Select
                  id="t-plan"
                  value={d.tenant.planCode}
                  onChange={(e) => set('tenant', { planCode: e.target.value })}
                  options={(ctx?.plans ?? []).map((p) => ({ value: p.code, label: p.name }))}
                />
              </Field>
            </FormRow>
            <Field label="Ciclo">
              <RadioGroup
                value={d.tenant.cycle}
                onChange={(cycle) => set('tenant', { cycle })}
                options={[
                  { value: 'MONTHLY', label: 'Mensal' },
                  { value: 'YEARLY', label: 'Anual' },
                ]}
              />
            </Field>
            <Checkbox
              label="Escritório da casa — sem cobrança"
              checked={d.tenant.complimentary}
              onCheckedChange={(checked) => set('tenant', { complimentary: checked === true })}
            />
          </>
        )}

        {step === 3 && (
          <>
            <Banner tone="info">
              Você será <strong>Coordenador</strong> e <strong>Administrador do sistema</strong> deste
              escritório e continuará com acesso global de Super Admin.
            </Banner>
            <Checkbox
              label="Acesso ao módulo financeiro"
              checked={d.membership.canAccessFinancial}
              onCheckedChange={(checked) => set('membership', { canAccessFinancial: checked === true })}
            />
            <Checkbox
              label="Acesso aos honorários fora do financeiro"
              checked={d.membership.canAccessHonoraries}
              onCheckedChange={(checked) => set('membership', { canAccessHonoraries: checked === true })}
            />
          </>
        )}

        {step === 4 && (
          <>
            <Field htmlFor="s-url" label="URL do app" required error={err('appUrl')}>
              <TextInput
                id="s-url"
                value={d.settings.appUrl}
                onChange={(e) => set('settings', { appUrl: e.target.value })}
              />
            </Field>
            <h2 className="mt-2 mb-0 text-lg">E-mail (SMTP)</h2>
            {ctx?.smtpFromEnv ? (
              <Banner tone="info" action={smtpTestButton}>
                Definido por variável de ambiente:{' '}
                <strong>
                  {ctx.smtpFromEnv.host}:{ctx.smtpFromEnv.port}
                </strong>{' '}
                ({ctx.smtpFromEnv.fromEmail}).
              </Banner>
            ) : (
              <>
                <Checkbox
                  label="Configurar depois"
                  checked={d.settings.smtp.skip}
                  onCheckedChange={(checked) => smtp({ skip: checked === true })}
                />
                {d.settings.smtp.skip ? (
                  <Banner tone="warning">
                    Sem SMTP não será possível enviar convites e redefinições de senha.
                  </Banner>
                ) : (
                  <>
                    <FormRow cols={3}>
                      <Field htmlFor="s-smtp-host" label="Servidor" required error={err('smtp.host')}>
                        <TextInput
                          id="s-smtp-host"
                          value={d.settings.smtp.host}
                          onChange={(e) => smtp({ host: e.target.value })}
                        />
                      </Field>
                      <Field htmlFor="s-smtp-port" label="Porta" required>
                        <TextInput
                          id="s-smtp-port"
                          type="number"
                          value={d.settings.smtp.port}
                          onChange={(e) => smtp({ port: Number(e.target.value) })}
                        />
                      </Field>
                      <Field htmlFor="s-smtp-security" label="Segurança">
                        <Select
                          id="s-smtp-security"
                          value={d.settings.smtp.security}
                          onChange={(e) =>
                            smtp({ security: e.target.value as InstallData['settings']['smtp']['security'] })
                          }
                          options={SMTP_SECURITY}
                        />
                      </Field>
                    </FormRow>
                    <FormRow>
                      <Field htmlFor="s-smtp-user" label="Usuário">
                        <TextInput
                          id="s-smtp-user"
                          value={d.settings.smtp.user}
                          onChange={(e) => smtp({ user: e.target.value })}
                        />
                      </Field>
                      <Field htmlFor="s-smtp-password" label="Senha">
                        <TextInput
                          id="s-smtp-password"
                          type="password"
                          value={d.settings.smtp.password}
                          onChange={(e) => smtp({ password: e.target.value })}
                        />
                      </Field>
                    </FormRow>
                    <FormRow>
                      <Field htmlFor="s-smtp-from-name" label="Nome do remetente" required>
                        <TextInput
                          id="s-smtp-from-name"
                          value={d.settings.smtp.fromName}
                          onChange={(e) => smtp({ fromName: e.target.value })}
                        />
                      </Field>
                      <Field
                        htmlFor="s-smtp-from-email"
                        label="E-mail do remetente"
                        required
                        error={err('smtp.fromEmail')}
                      >
                        <TextInput
                          id="s-smtp-from-email"
                          value={d.settings.smtp.fromEmail}
                          onChange={(e) => smtp({ fromEmail: e.target.value })}
                        />
                      </Field>
                    </FormRow>
                    <div>{smtpTestButton}</div>
                  </>
                )}
              </>
            )}
            <h2 className="mt-2 mb-0 text-lg">Cobrança da plataforma — Asaas (opcional)</h2>
            <RadioGroup
              ariaLabel="Cobrança da plataforma — Asaas"
              value={d.settings.asaas.environment}
              onChange={(environment) => asaas({ environment })}
              options={[
                { value: 'NONE', label: 'Não configurar agora' },
                { value: 'SANDBOX', label: 'Sandbox' },
                { value: 'PRODUCTION', label: 'Produção' },
              ]}
            />
            {d.settings.asaas.environment !== 'NONE' && (
              <>
                <Field
                  htmlFor="s-asaas-key"
                  label="Chave de API"
                  required={!ctx?.asaasFromEnv}
                  error={err('asaas.apiKey')}
                  hint={ctx?.asaasFromEnv ? 'Definida por variável de ambiente.' : undefined}
                >
                  <TextInput
                    id="s-asaas-key"
                    type="password"
                    value={d.settings.asaas.apiKey}
                    disabled={!!ctx?.asaasFromEnv}
                    onChange={(e) => asaas({ apiKey: e.target.value })}
                  />
                </Field>
                <Checkbox
                  label="Registrar webhook automaticamente"
                  checked={d.settings.asaas.registerWebhook}
                  onCheckedChange={(checked) => asaas({ registerWebhook: checked === true })}
                />
                <div>
                  <Button variant="outline" loading={asaasBusy} onClick={asaasTest}>
                    Testar conexão
                  </Button>
                </div>
              </>
            )}
          </>
        )}

        {step === 5 && (
          <div className="rounded-lg bg-muted p-4">
            <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-2 text-sm [overflow-wrap:anywhere] sm:grid-cols-[180px_1fr]">
              <dt className="text-muted-foreground">
                Super Admin{' '}
                <Button variant="link" onClick={() => setStep(1)}>
                  Editar
                </Button>
              </dt>
              <dd className="m-0">
                {d.admin.name} ({d.admin.email})
              </dd>
              <dt className="text-muted-foreground">Escritório</dt>
              <dd className="m-0">
                {d.tenant.name} — plano {d.tenant.planCode} (
                {d.tenant.cycle === 'MONTHLY' ? 'mensal' : 'anual'})
                {d.tenant.complimentary ? ', sem cobrança' : ', em teste'}
              </dd>
              <dt className="text-muted-foreground">Acessos</dt>
              <dd className="m-0">
                Coordenador + Administrador{d.membership.canAccessFinancial ? ', financeiro' : ''}
                {d.membership.canAccessHonoraries ? ', honorários' : ''}
              </dd>
              <dt className="text-muted-foreground">URL</dt>
              <dd className="m-0">{d.settings.appUrl}</dd>
              <dt className="text-muted-foreground">SMTP</dt>
              <dd className="m-0">
                {ctx?.smtpFromEnv
                  ? `variável de ambiente (${ctx.smtpFromEnv.host})`
                  : d.settings.smtp.skip
                    ? 'configurar depois'
                    : `${d.settings.smtp.host}:${d.settings.smtp.port}`}
              </dd>
              <dt className="text-muted-foreground">Cobrança da plataforma</dt>
              <dd className="m-0">
                {d.settings.asaas.environment === 'NONE'
                  ? 'não configurado'
                  : `Asaas (${d.settings.asaas.environment})`}
              </dd>
            </dl>
          </div>
        )}

        <AccessActions onBack={step > 0 ? () => setStep((x) => x - 1) : undefined} backDisabled={busy}>
          {step < 5 ? (
            <Button size="lg" loading={busy} onClick={next}>
              Continuar
            </Button>
          ) : (
            <Button size="lg" loading={busy} onClick={complete}>
              Concluir instalação
            </Button>
          )}
        </AccessActions>
        <Modal
          open={!!smtpError}
          onClose={() => setSmtpError(null)}
          title="Falha no teste de SMTP"
          size="medium"
          footer={<Button onClick={() => setSmtpError(null)}>Entendi</Button>}
        >
          <p className="m-0 text-sm [overflow-wrap:anywhere]">{smtpError}</p>
        </Modal>
      </AccessCard>
    </AccessPage>
  );
}
