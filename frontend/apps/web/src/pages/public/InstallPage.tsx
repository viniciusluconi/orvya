import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { InfoIcon, TriangleAlertIcon } from '@orvya/ui/icons';
import { masks, PasswordInput, useToast, type ToastId } from '@orvya/ui';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { Checkbox } from '@orvya/ui/shadcn/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@orvya/ui/shadcn/dialog';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@orvya/ui/shadcn/field';
import { Input } from '@orvya/ui/shadcn/input';
import { NativeSelect, NativeSelectOption } from '@orvya/ui/shadcn/native-select';
import { Progress } from '@orvya/ui/shadcn/progress';
import { RadioGroup, RadioGroupItem } from '@orvya/ui/shadcn/radio-group';
import { Spinner } from '@orvya/ui/shadcn/spinner';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { publicStyles as s, PublicLayout } from '@/layouts/PublicLayout';
import { FormField } from './formParts';

// Wizard de instalação (doc 05 §2.2): nada é persistido até "Concluir instalação".
interface InstallData {
  admin: { name: string; email: string; password: string; passwordConfirm: string };
  tenant: { name: string; document: string; planCode: string; cycle: 'MONTHLY' | 'YEARLY'; complimentary: boolean };
  membership: { canAccessFinancial: boolean; canAccessHonoraries: boolean };
  settings: {
    appUrl: string;
    smtp: { skip: boolean; host: string; port: number; security: 'STARTTLS' | 'TLS' | 'NONE'; user: string; password: string; fromName: string; fromEmail: string };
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

/** Linha de campos lado a lado que empilha no celular. */
function Row({ cols = 2, children }: { cols?: 2 | 3; children: ReactNode }) {
  return <div className={cols === 3 ? 'grid gap-4 sm:grid-cols-3' : 'grid gap-4 sm:grid-cols-2'}>{children}</div>;
}

/** Caixa de seleção controlada com rótulo clicável. */
function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <FieldLabel htmlFor={id} className="font-normal">{label}</FieldLabel>
    </Field>
  );
}

/** Grupo de opções exclusivas. */
function RadioField<T extends string>({ value, onChange, options, labelledBy }: { value: T; onChange: (value: T) => void; options: { value: T; label: string }[]; labelledBy?: string }) {
  const id = useId();
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-labelledby={labelledBy} className="flex flex-wrap gap-x-6 gap-y-3">
      {options.map((o) => (
        <Field key={o.value} orientation="horizontal" className="w-auto">
          <RadioGroupItem id={`${id}-${o.value}`} value={o.value} />
          <FieldLabel htmlFor={`${id}-${o.value}`} className="font-normal">{o.label}</FieldLabel>
        </Field>
      ))}
    </RadioGroup>
  );
}

function BusyButton({ busy, children, ...props }: { busy: boolean; children: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Button {...props} disabled={busy || props.disabled} aria-busy={busy || undefined}>
      {busy && <Spinner aria-hidden="true" />}
      {children}
    </Button>
  );
}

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
      smtp: { skip: false, host: '', port: 587, security: 'STARTTLS', user: '', password: '', fromName: 'Orvya', fromEmail: '' },
      asaas: { environment: 'NONE', apiKey: '', registerWebhook: true },
    },
  });
  const set = <K extends keyof InstallData>(k: K, v: Partial<InstallData[K]>) => setD((x) => ({ ...x, [k]: { ...x[k], ...v } }));
  const smtp = (v: Partial<InstallData['settings']['smtp']>) => set('settings', { smtp: { ...d.settings.smtp, ...v } });
  const asaas = (v: Partial<InstallData['settings']['asaas']>) => set('settings', { asaas: { ...d.settings.asaas, ...v } });
  const [smtpBusy, setSmtpBusy] = useState(false);
  const [asaasBusy, setAsaasBusy] = useState(false);
  const editor = useEditorGuard({ d, token }, busy || smtpBusy || asaasBusy);
  const flight = useSingleFlight();
  const smtpFlight = useSingleFlight();
  const asaasFlight = useSingleFlight();
  const err = (p: string) => errors[p];

  const fail = (e: unknown, prefix = '', id?: ToastId) => {
    if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
      setErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [prefix && !k.startsWith(prefix) ? `${prefix}.${k}` : k, v])));
      toast.error(e.message, { id });
    } else toast.error(errorMessage(e), { id });
  };

  const next = () => flight(async () => {
    setErrors({});
    setBusy(true);
    try {
      if (step === 0) {
        await api.post('/install/verify-token', { token });
        const c = await api.get<InstallContext>('/install/context');
        setCtx(c);
        // Catálogo sem o plano Interno: o estado acompanha a primeira opção que o seletor mostra.
        setD((x) => (c.plans.some((p) => p.code === x.tenant.planCode) ? x : { ...x, tenant: { ...x.tenant, planCode: c.plans[0]?.code ?? '' } }));
        set('settings', { appUrl: c.appUrl || window.location.origin });
      } else if (step >= 1 && step <= 4) {
        const payload = [null, d.admin, { ...d.tenant, document: d.tenant.document || null }, d.membership, d.settings][step];
        await api.post('/install/validate', { step, data: payload });
      }
      setStep((x) => x + 1);
    } catch (e) {
      fail(e, ['', 'admin', 'tenant', 'membership', 'settings'][step] ? '' : '');
    } finally {
      setBusy(false);
    }
  });

  const complete = () => flight(async () => {
    setBusy(true);
    const id = toast.loading('Concluindo a instalação…');
    try {
      const r = await api.post<{ redirectTo: string }>('/install/complete', { ...d, tenant: { ...d.tenant, document: d.tenant.document || null } });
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

  const smtpTest = () => smtpFlight(async () => {
    setSmtpBusy(true);
    const id = toast.loading('Enviando e-mail de teste…');
    try {
      const r = await api.post<{ message: string }>('/install/smtp-test', { smtp: d.settings.smtp, to: d.admin.email });
      toast.success(r.message, { id });
    } catch (e) {
      // O motivo detalhado fica junto da configuração do SMTP, onde a correção é feita.
      toast.error('O e-mail de teste não foi enviado. Revise a configuração do SMTP.', { id });
      setSmtpError(errorMessage(e));
    } finally { setSmtpBusy(false); }
  });
  const asaasTest = () => asaasFlight(async () => {
    setAsaasBusy(true);
    const id = toast.loading('Validando a conexão com o Asaas…');
    try {
      await api.post('/install/asaas-test', { environment: d.settings.asaas.environment, apiKey: d.settings.asaas.apiKey || undefined });
      toast.success('Conexão com o Asaas validada.', { id });
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally { setAsaasBusy(false); }
  });
  const progress = Math.round(((step + 1) / STEPS.length) * 100);
  const smtpTestButton = <BusyButton size="sm" variant="outline" busy={smtpBusy} onClick={smtpTest}>Enviar e-mail de teste</BusyButton>;

  return (
    <PublicLayout wide>
      <div className="flex flex-col gap-2">
        {/* O `Progress` do shadcn não repassa `value` ao Radix; os atributos ARIA vão explícitos. */}
        <Progress value={progress} aria-label="Passos da instalação" aria-valuenow={progress} aria-valuetext={`Etapa ${step + 1} de ${STEPS.length}: ${STEPS[step]}`} />
        <p role="status" className="m-0 text-sm text-muted-foreground">Etapa {step + 1} de {STEPS.length}: {STEPS[step]}</p>
      </div>
      <h1 data-slot="install-step-title" className={`${s.title} outline-none`}>{['Instalação do Orvya', 'Super Admin principal', 'Primeiro escritório', 'Vínculo', 'Configurações básicas', 'Revisão'][step]}</h1>

      {step === 0 && (
        <>
          <p className={s.text}>Informe o token de instalação exibido no log do container da API.</p>
          <FormField id="token" label="Token de instalação" required error={err('token')}>
            {(control) => <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} {...control} />}
          </FormField>
        </>
      )}

      {step === 1 && (
        <>
          <FormField id="a-name" label="Nome" required error={err('name')}>
            {(control) => <Input value={d.admin.name} onChange={(e) => set('admin', { name: e.target.value })} {...control} />}
          </FormField>
          <FormField id="a-email" label="E-mail" required error={err('email')}>
            {(control) => <Input type="email" value={d.admin.email} onChange={(e) => set('admin', { email: e.target.value })} {...control} />}
          </FormField>
          <Row>
            <FormField id="a-pw" label="Senha" required error={err('password')} hint="Mínimo de 6 caracteres.">
              {(control) => <PasswordInput autoComplete="new-password" value={d.admin.password} onChange={(e) => set('admin', { password: e.target.value })} {...control} />}
            </FormField>
            <FormField id="a-pw2" label="Confirmar senha" required error={err('passwordConfirm')}>
              {(control) => <PasswordInput autoComplete="new-password" value={d.admin.passwordConfirm} onChange={(e) => set('admin', { passwordConfirm: e.target.value })} {...control} />}
            </FormField>
          </Row>
        </>
      )}

      {step === 2 && (
        <>
          <FormField id="t-name" label="Nome do escritório" required error={err('name')}>
            {(control) => <Input value={d.tenant.name} onChange={(e) => set('tenant', { name: e.target.value })} {...control} />}
          </FormField>
          <Row>
            <FormField id="t-doc" label="CPF/CNPJ" error={err('document')}>
              {(control) => <Input inputMode="numeric" value={d.tenant.document} onChange={(e) => set('tenant', { document: masks.cpfCnpj(e.target.value) })} {...control} />}
            </FormField>
            <FormField id="t-plan" label="Plano" required error={err('planCode')}>
              {(control) => (
                <NativeSelect className="w-full" value={d.tenant.planCode} onChange={(e) => set('tenant', { planCode: e.target.value })} {...control}>
                  {(ctx?.plans ?? []).map((p) => <NativeSelectOption key={p.code} value={p.code}>{p.name}</NativeSelectOption>)}
                </NativeSelect>
              )}
            </FormField>
          </Row>
          <FieldSet className="m-0 min-w-0 gap-3 p-0">
            <FieldLegend variant="label" className="mb-0 p-0">Ciclo</FieldLegend>
            <RadioField value={d.tenant.cycle} onChange={(v) => set('tenant', { cycle: v })} options={[{ value: 'MONTHLY', label: 'Mensal' }, { value: 'YEARLY', label: 'Anual' }]} />
          </FieldSet>
          <CheckField label="Escritório da casa — sem cobrança" checked={d.tenant.complimentary} onChange={(v) => set('tenant', { complimentary: v })} />
        </>
      )}

      {step === 3 && (
        <>
          <Alert role="note">
            <InfoIcon />
            <AlertDescription className="">
              <p className="m-0">Você será <strong>Coordenador</strong> e <strong>Administrador do sistema</strong> deste escritório e continuará com acesso global de Super Admin.</p>
            </AlertDescription>
          </Alert>
          <CheckField label="Acesso ao módulo financeiro" checked={d.membership.canAccessFinancial} onChange={(v) => set('membership', { canAccessFinancial: v })} />
          <CheckField label="Acesso aos honorários fora do financeiro" checked={d.membership.canAccessHonoraries} onChange={(v) => set('membership', { canAccessHonoraries: v })} />
        </>
      )}

      {step === 4 && (
        <>
          <FormField id="s-url" label="URL do app" required error={err('appUrl')}>
            {(control) => <Input value={d.settings.appUrl} onChange={(e) => set('settings', { appUrl: e.target.value })} {...control} />}
          </FormField>
          <h2 className="mt-2 mb-0 font-heading text-lg font-semibold">E-mail (SMTP)</h2>
          {ctx?.smtpFromEnv ? (
            <Alert role="note">
              <InfoIcon />
              <AlertDescription className="">
                <p className="m-0">Definido por variável de ambiente: <strong>{ctx.smtpFromEnv.host}:{ctx.smtpFromEnv.port}</strong> ({ctx.smtpFromEnv.fromEmail}).</p>
                <div className="mt-2">{smtpTestButton}</div>
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <CheckField label="Configurar depois" checked={d.settings.smtp.skip} onChange={(v) => smtp({ skip: v })} />
              {d.settings.smtp.skip ? (
                <Alert role="note" variant="warning">
                  <TriangleAlertIcon />
                  <AlertDescription>Sem SMTP não será possível enviar convites e redefinições de senha.</AlertDescription>
                </Alert>
              ) : (
                <>
                  <Row cols={3}>
                    <FormField id="s-smtp-host" label="Servidor" required error={err('smtp.host')}>
                      {(control) => <Input value={d.settings.smtp.host} onChange={(e) => smtp({ host: e.target.value })} {...control} />}
                    </FormField>
                    <FormField id="s-smtp-port" label="Porta" required>
                      {(control) => <Input type="number" value={d.settings.smtp.port} onChange={(e) => smtp({ port: Number(e.target.value) })} {...control} />}
                    </FormField>
                    <FormField id="s-smtp-security" label="Segurança">
                      {(control) => (
                        <NativeSelect className="w-full" value={d.settings.smtp.security} onChange={(e) => smtp({ security: e.target.value as InstallData['settings']['smtp']['security'] })} {...control}>
                          <NativeSelectOption value="STARTTLS">STARTTLS</NativeSelectOption>
                          <NativeSelectOption value="TLS">TLS</NativeSelectOption>
                          <NativeSelectOption value="NONE">Nenhuma</NativeSelectOption>
                        </NativeSelect>
                      )}
                    </FormField>
                  </Row>
                  <Row>
                    <FormField id="s-smtp-user" label="Usuário">
                      {(control) => <Input value={d.settings.smtp.user} onChange={(e) => smtp({ user: e.target.value })} {...control} />}
                    </FormField>
                    <FormField id="s-smtp-password" label="Senha">
                      {(control) => <Input type="password" value={d.settings.smtp.password} onChange={(e) => smtp({ password: e.target.value })} {...control} />}
                    </FormField>
                  </Row>
                  <Row>
                    <FormField id="s-smtp-from-name" label="Nome do remetente" required>
                      {(control) => <Input value={d.settings.smtp.fromName} onChange={(e) => smtp({ fromName: e.target.value })} {...control} />}
                    </FormField>
                    <FormField id="s-smtp-from-email" label="E-mail do remetente" required error={err('smtp.fromEmail')}>
                      {(control) => <Input value={d.settings.smtp.fromEmail} onChange={(e) => smtp({ fromEmail: e.target.value })} {...control} />}
                    </FormField>
                  </Row>
                  <div>{smtpTestButton}</div>
                </>
              )}
            </>
          )}
          <h2 id="install-asaas" className="mt-2 mb-0 font-heading text-lg font-semibold">Cobrança da plataforma — Asaas (opcional)</h2>
          <RadioField
            labelledBy="install-asaas"
            value={d.settings.asaas.environment}
            onChange={(v) => asaas({ environment: v })}
            options={[{ value: 'NONE', label: 'Não configurar agora' }, { value: 'SANDBOX', label: 'Sandbox' }, { value: 'PRODUCTION', label: 'Produção' }]}
          />
          {d.settings.asaas.environment !== 'NONE' && (
            <>
              <FormField id="s-asaas-key" label="Chave de API" required={!ctx?.asaasFromEnv} error={err('asaas.apiKey')} hint={ctx?.asaasFromEnv ? 'Definida por variável de ambiente.' : undefined}>
                {(control) => <Input type="password" value={d.settings.asaas.apiKey} disabled={!!ctx?.asaasFromEnv} onChange={(e) => asaas({ apiKey: e.target.value })} {...control} />}
              </FormField>
              <CheckField label="Registrar webhook automaticamente" checked={d.settings.asaas.registerWebhook} onChange={(v) => asaas({ registerWebhook: v })} />
              <div>
                <BusyButton size="sm" variant="outline" busy={asaasBusy} onClick={asaasTest}>Testar conexão</BusyButton>
              </div>
            </>
          )}
        </>
      )}

      {step === 5 && (
        <div className="rounded-lg bg-muted p-4">
          <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[180px_1fr]">
            <dt className="text-muted-foreground">Super Admin <Button size="sm" variant="link" className="" onClick={() => setStep(1)}>Editar</Button></dt>
            <dd className="m-0">{d.admin.name} ({d.admin.email})</dd>
            <dt className="text-muted-foreground">Escritório</dt>
            <dd className="m-0">{d.tenant.name} — plano {d.tenant.planCode} ({d.tenant.cycle === 'MONTHLY' ? 'mensal' : 'anual'}){d.tenant.complimentary ? ', sem cobrança' : ', em teste'}</dd>
            <dt className="text-muted-foreground">Acessos</dt>
            <dd className="m-0">Coordenador + Administrador{d.membership.canAccessFinancial ? ', financeiro' : ''}{d.membership.canAccessHonoraries ? ', honorários' : ''}</dd>
            <dt className="text-muted-foreground">URL</dt>
            <dd className="m-0">{d.settings.appUrl}</dd>
            <dt className="text-muted-foreground">SMTP</dt>
            <dd className="m-0">{ctx?.smtpFromEnv ? `variável de ambiente (${ctx.smtpFromEnv.host})` : d.settings.smtp.skip ? 'configurar depois' : `${d.settings.smtp.host}:${d.settings.smtp.port}`}</dd>
            <dt className="text-muted-foreground">Cobrança da plataforma</dt>
            <dd className="m-0">{d.settings.asaas.environment === 'NONE' ? 'não configurado' : `Asaas (${d.settings.asaas.environment})`}</dd>
          </dl>
        </div>
      )}

      <div className="mt-2 flex flex-wrap justify-between gap-4">
        <Button variant="outline" disabled={step === 0 || busy} onClick={() => setStep((x) => x - 1)}>
          Voltar
        </Button>
        {step < 5 ? (
          <BusyButton busy={busy} onClick={next}>Continuar</BusyButton>
        ) : (
          <BusyButton busy={busy} onClick={complete}>Concluir instalação</BusyButton>
        )}
      </div>
      <Dialog open={!!smtpError} onOpenChange={(open) => { if (!open) setSmtpError(null); }}>
        <DialogContent aria-describedby={undefined} className="sm:max-w-[560px]">
          <DialogHeader><DialogTitle className="text-destructive">Falha no teste de SMTP</DialogTitle></DialogHeader>
          <p className="m-0 text-sm [overflow-wrap:anywhere]">{smtpError}</p>
          <DialogFooter><Button onClick={() => setSmtpError(null)}>Entendi</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </PublicLayout>
  );
}
