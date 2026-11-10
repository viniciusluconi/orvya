import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Field,
  Icon,
  HEADER_LOGO_WIDTH, Logo,
  MaskedInput,
  Modal,
  Select,
  Spinner,
  Textarea,
  TextInput,
  useToast,
  type IconName,
  brToIso,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import {
  SIGNATURE_REFUSAL_REASONS,
  SIGNATURE_LOCATION_TIMEOUT_MS,
  SIGNATURE_FIELD_LABELS,
  SIGNATURE_ID_DOCUMENT_LABELS,
  signerSignSchema,
  type signerLocationSchema,
} from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import { PdfPages, pdfFieldClass, pdfOverlayClass } from './PdfPages';
import { SignaturePad } from './SignaturePad';
import { IdCapture, type IdSide } from './IdCapture';
import type { SignatureField } from './types';

interface State {
  title: string;
  message: string | null;
  officeName: string;
  status: string;
  signerStatus: string;
  signerName: string;
  email: string | null;
  expiresAt: string;
  fields: (SignatureField & { id: string })[];
  requireEmailCode: boolean;
  codeVerified: boolean;
  requireIdPhotos: boolean;
  idPhotos: { side: IdSide; kind: string | null }[];
  consentText: string;
  sealStatus: string | null;
  publicCode: string;
  /** Vias do envelope, só depois do selo: antes, quem assina lê as páginas em sequência. */
  documents?: { position: number; title: string; publicCode: string }[];
}
async function location(): Promise<z.output<typeof signerLocationSchema>> {
  if (!navigator.geolocation) return { status: 'UNSUPPORTED' };
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          status: 'GRANTED',
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracy: p.coords.accuracy,
        }),
      (e) => resolve({ status: e.code === 1 ? 'DENIED' : e.code === 3 ? 'TIMEOUT' : 'UNAVAILABLE' }),
      { timeout: SIGNATURE_LOCATION_TIMEOUT_MS, maximumAge: 0 },
    ),
  );
}
const identitySchema = signerSignSchema.pick({ cpf: true, birthDate: true });
const SIDES: IdSide[] = ['FRONT', 'BACK'];

/**
 * Página do signatário no padrão dos apps de assinatura (DocuSign, Clicksign, ZapSign): cabeçalho
 * fixo com o documento, etapas numeradas (revisar → identificar → assinar) e barra de ação fixa no
 * rodapé. Com foto do documento exigida, a etapa final só confirma: a assinatura desenhada é dispensada.
 */
function Shell({ title, children, aside }: { title?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex min-h-svh min-w-0 flex-col bg-muted/40">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Logo width={HEADER_LOGO_WIDTH} />
          {title && (
            <>
              <span aria-hidden className="h-5 w-px bg-border" />
              <p className="m-0 min-w-0 flex-1 truncate text-sm font-normal">{title}</p>
            </>
          )}
          {aside && <div className="ml-auto flex shrink-0 items-center gap-2">{aside}</div>}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-5 px-4 py-6">{children}</main>
      <footer className="flex items-center justify-center gap-1.5 px-4 pb-24 text-xs text-muted-foreground">
        <Icon name="lock" size={14} /> Ambiente seguro · assinatura eletrônica com trilha de evidências
      </footer>
    </div>
  );
}
function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="m-0 flex list-none items-center gap-2 p-0" aria-label="Etapas da assinatura">
      {steps.map((label, i) => (
        <li key={label} className={cn('flex min-w-0 items-center gap-2', i < steps.length - 1 && 'flex-1')}>
          <span
            aria-current={i === current ? 'step' : undefined}
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-normal',
              i < current
                ? 'bg-primary-action text-primary-foreground'
                : i === current
                  ? 'bg-primary-action text-primary-foreground ring-4 ring-primary/20'
                  : 'bg-muted text-muted-foreground',
            )}
          >
            {i < current ? <Icon name="check" size={16} /> : i + 1}
          </span>
          <span className={cn('truncate text-sm', i === current ? 'font-semibold' : 'hidden text-muted-foreground sm:inline')}>
            {label}
          </span>
          {i < steps.length - 1 && <span aria-hidden className={cn('h-px min-w-4 flex-1', i < current ? 'bg-primary-action' : 'bg-border')} />}
        </li>
      ))}
    </ol>
  );
}
function Notice({ icon, tone = 'primary', title, children }: { icon: IconName; tone?: 'primary' | 'success' | 'warning'; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-background px-6 py-10 text-center">
      <span
        className={cn(
          'flex size-14 items-center justify-center rounded-full',
          tone === 'success' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : tone === 'warning' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-primary/10 text-primary-text',
        )}
      >
        <Icon name={icon} size={30} />
      </span>
      <h1 className="m-0 text-xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}

export default function SignPage() {
  const { token } = useParams(),
    toast = useToast();
  const { errors, validate, apiError } = useFormErrors();
  const [step, setStep] = useState(0),
    [pages, setPages] = useState(0),
    [camera, setCamera] = useState<IdSide[] | null>(null);
  const [cpf, setCpf] = useState(''),
    [birthDate, setBirthDate] = useState(''),
    [signature, setSignature] = useState(''),
    [initials, setInitials] = useState('');
  const [values, setValues] = useState<Record<string, string>>({}),
    [consent, setConsent] = useState(false),
    [code, setCode] = useState(''),
    [refuse, setRefuse] = useState(false),
    [reason, setReason] = useState<string>(SIGNATURE_REFUSAL_REASONS[0]),
    [comment, setComment] = useState('');
  const q = useQuery({
    queryKey: ['signing', token],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<State>(`/public/signatures/${token}`, undefined, { signal }),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.signerStatus === 'SIGNED' && query.state.data?.sealStatus !== 'READY' && query.state.data?.sealStatus !== 'FAILED' ? 5000 : false,
  });
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);
  const otp = useMutation({
    mutationFn: (verify: boolean) => api.post(`/public/signatures/${token}/code`, verify ? { code } : {}),
    onMutate: (verify) => toast.loading(verify ? 'Confirmando código…' : 'Enviando código para o seu e-mail…'),
    // Mantém a ação pendente até o estado novo chegar: evita reenviar um código já usado.
    onSuccess: async (_r, verify, id) => {
      toast.success(verify ? 'Código confirmado.' : 'Código enviado para o seu e-mail.', { id });
      await q.refetch();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const upload = async (side: IdSide, image: string) => {
    try {
      await api.post(`/public/signatures/${token}/id-photos`, { side, image });
      await q.refetch();
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  };
  const sign = useMutation({
    mutationFn: async (input: z.output<typeof signerSignSchema>) =>
      api.post(`/public/signatures/${token}/sign`, { ...input, location: await location() }),
    onMutate: () => toast.loading('Registrando sua assinatura…'),
    // O botão segue em carregamento até a página trazer a assinatura registrada (sem segundo envio).
    onSuccess: async (_r, _v, id) => {
      toast.success('Sua assinatura foi registrada.', { id });
      await q.refetch();
    },
    onError: (e, _v, id) => {
      apiError(e, id);
      // O CPF conferido com o documento fica na etapa de identificação.
      if (e instanceof ApiError && e.fieldErrors.cpf) setStep(1);
    },
  });
  const refusal = useMutation({
    mutationFn: () => api.post(`/public/signatures/${token}/refuse`, { reason, comment }),
    onMutate: () => toast.loading('Registrando a recusa…'),
    onSuccess: (_r, _v, id) => {
      setRefuse(false);
      q.refetch();
      toast.success('Recusa registrada.', { id });
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const d = q.data;

  if (q.isLoading)
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Carregando o documento…" />
        </div>
      </Shell>
    );
  if (q.isError || !d)
    return (
      <Shell>
        <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível abrir este link de assinatura." />
      </Shell>
    );

  const several = (d.documents?.length ?? 0) > 1;
  const final = (position: number) =>
    void toast.promise(api.download(`/public/signatures/${token}/final`, position ? { position } : undefined), { loading: 'Baixando o PDF assinado…', success: 'PDF assinado baixado.' }).catch(() => undefined);
  if (d.signerStatus === 'SIGNED')
    return (
      <Shell title={d.title}>
        <Notice icon="check_circle" tone="success" title="Sua assinatura foi registrada">
          <p className="m-0 max-w-md text-muted-foreground">
            {d.status === 'COMPLETED'
              ? 'Todos assinaram. A via final fica disponível após a aplicação do selo digital.'
              : 'Assim que os demais participantes assinarem, a via final ficará disponível.'}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {several ? (
              d.documents!.map((document) => (
                <div key={document.position} className="flex w-full flex-wrap items-center justify-center gap-2">
                  <Button icon={<Icon name="download" size={18} />} onClick={() => final(document.position)} className="whitespace-normal">
                    Baixar {document.title}
                  </Button>
                  <Button variant="outline" asChild>
                    <a href={`/verificar?code=${document.publicCode}`}>Verificar documento</a>
                  </Button>
                </div>
              ))
            ) : d.sealStatus === 'READY' ? (
              <Button icon={<Icon name="download" size={18} />} onClick={() => final(0)}>
                Baixar PDF assinado
              </Button>
            ) : (
              d.status === 'COMPLETED' && (d.sealStatus === 'FAILED'
                ? <Banner tone="warning" action={<Button variant="outline" loading={q.isFetching} onClick={() => void q.refetch()}>Verificar disponibilidade</Button>}>Sua assinatura foi registrada. A via final ainda não está disponível. Fale com o escritório {d.officeName}. Você não precisa assinar novamente.</Banner>
                : <Banner tone="progress">Preparando a via final…</Banner>)
            )}
            {!several && (
              <Button variant="outline" asChild>
                <a href={`/verificar?code=${d.publicCode}`}>Verificar documento</a>
              </Button>
            )}
          </div>
        </Notice>
      </Shell>
    );
  if (d.status !== 'IN_PROGRESS')
    return (
      <Shell title={d.title}>
        <Notice icon="block" tone="warning" title="Este envelope foi encerrado">
          <p className="m-0 text-muted-foreground">
            {d.status === 'REFUSED' ? 'A assinatura foi recusada.' : d.status === 'CANCELED' ? 'O escritório cancelou o envelope.' : 'O prazo para assinar terminou.'}{' '}
            Fale com {d.officeName} se precisar de um novo link.
          </p>
        </Notice>
      </Shell>
    );
  if (d.signerStatus === 'WAITING_TURN')
    return (
      <Shell title={d.title}>
        <Notice icon="schedule" title="Aguarde a sua vez">
          <p className="m-0 max-w-md text-muted-foreground">
            Este documento tem ordem de assinatura. {d.officeName} avisará quando os participantes anteriores assinarem.
          </p>
        </Notice>
      </Shell>
    );

  const photoDone = (side: IdSide) => d.idPhotos.some((p) => p.side === side);
  const photosReady = !d.requireIdPhotos || SIDES.every(photoDone);
  const codeReady = !d.requireEmailCode || d.codeVerified;
  const steps = ['Revisar documento', 'Identificação', d.requireIdPhotos ? 'Confirmar' : 'Assinatura'];
  const hasInitials = !d.requireIdPhotos && d.fields.some((f) => f.type === 'INITIALS');
  const textFields = d.fields.filter((f) => f.type === 'TEXT');
  const kind = d.idPhotos.find((p) => p.side === 'FRONT')?.kind;

  const next = () => {
    // A revisão só é confirmada depois que o documento abriu (com erro ou carregando, não há o que ler).
    if (step === 0 && !pages) return void toast.error('Aguarde o documento abrir para revisá-lo antes de continuar.');
    if (step === 1) {
      if (!codeReady) return void toast.error('Confirme o código enviado ao seu e-mail.');
      if (!validate(identitySchema, { cpf, birthDate: brToIso(birthDate) ?? birthDate })) return;
      if (!photosReady) return void toast.error('Fotografe a frente e o verso do documento.');
    }
    setStep((s) => s + 1);
  };
  const submit = () => {
    const data = validate(signerSignSchema, {
      cpf,
      birthDate: brToIso(birthDate) ?? birthDate,
      signature: d.requireIdPhotos ? undefined : signature || '',
      initials: hasInitials ? initials || undefined : undefined,
      values,
      consent,
    });
    if (!data) return;
    if (!d.requireIdPhotos && !signature) return void toast.error('Desenhe ou digite a sua assinatura.');
    if (hasInitials && !initials) return void toast.error('Informe a sua rubrica.');
    sign.mutate(data);
  };

  return (
    <Shell
      title={d.title}
      aside={
        <Button variant="ghost" size="sm" onClick={() => setRefuse(true)}>
          Recusar
        </Button>
      }
    >
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-background p-5">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
            <Icon name="description" size={24} />
          </span>
          <div className="min-w-0 flex-1 basis-52">
            <h1 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">{d.title}</h1>
            <p className="m-0 text-sm text-muted-foreground">
              Enviado por <strong className="font-normal text-foreground">{d.officeName}</strong> para{' '}
              <strong className="font-normal text-foreground">{d.signerName}</strong>
            </p>
          </div>
          {d.expiresAt && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-normal text-muted-foreground">
              <Icon name="schedule" size={14} /> Assine até {dateTime(d.expiresAt)}
            </span>
          )}
        </div>
        {d.message && <p className="m-0 rounded-lg border-l-4 border-primary/40 bg-muted/60 px-4 py-3 text-sm whitespace-pre-line">{d.message}</p>}
        <Steps steps={steps} current={step} />
      </section>

      {step === 0 && (
        <section aria-labelledby="sign-review" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="sign-review" className="m-0 text-base font-semibold">
              Leia o documento{pages ? ` · ${pages} ${pages === 1 ? 'página' : 'páginas'}` : ''}
            </h2>
            <Button variant="link" size="sm" className="h-auto px-0" asChild>
              <a href={`/api/v1/public/signatures/${token}/document`} target="_blank" rel="noreferrer noopener">
                <Icon name="open_in_new" size={16} /> Abrir em tela cheia
              </a>
            </Button>
          </div>
          <div className="rounded-xl bg-muted p-2 sm:p-5">
            <PdfPages
              url={`/api/v1/public/signatures/${token}/document`}
              onLoad={setPages}
              overlay={(page, w, h) => (
                <div className={pdfOverlayClass}>
                  {d.fields
                    .filter((f) => f.page === page)
                    .map((f) => (
                      <div
                        key={f.id}
                        className={cn(pdfFieldClass, 'cursor-default rounded-sm border-amber-500 bg-amber-200/60 font-normal text-amber-950 dark:text-amber-950')}
                        style={{
                          left: `${(f.x / w) * 100}%`,
                          top: `${((h - f.y - f.h) / h) * 100}%`,
                          width: `${(f.w / w) * 100}%`,
                          height: `${(f.h / h) * 100}%`,
                        }}
                      >
                        {f.label || SIGNATURE_FIELD_LABELS[f.type]}
                      </div>
                    ))}
                </div>
              )}
            />
          </div>
          {d.fields.length > 0 && (
            <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span aria-hidden className="inline-block size-3 rounded-sm border border-amber-500 bg-amber-200/60" /> Campos destacados serão preenchidos com a sua assinatura e os seus dados.
            </p>
          )}
        </section>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-4">
          {d.requireEmailCode && (
            <Card title="Código de verificação" icon={<Icon name="mail" size={20} />}>
              {d.codeVerified ? (
                <p className="m-0 flex items-center gap-2 text-sm font-normal text-emerald-700 dark:text-emerald-400">
                  <Icon name="check_circle" size={18} /> E-mail {d.email} confirmado.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="m-0 text-sm text-muted-foreground">Enviaremos um código de uso único para {d.email}.</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Código recebido por e-mail" className="min-w-40 flex-1">
                      <TextInput
                        value={code}
                        autoComplete="one-time-code"
                        maxLength={12}
                        onChange={(ev) => setCode(ev.target.value.toUpperCase())}
                      />
                    </Field>
                    <Button disabled={!code} loading={otp.isPending} onClick={() => otp.mutate(true)}>
                      Confirmar
                    </Button>
                  </div>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto self-start px-0"
                    disabled={otp.isPending}
                    onClick={() => {
                      setCode('');
                      otp.mutate(false);
                    }}
                  >
                    Enviar código
                  </Button>
                </div>
              )}
            </Card>
          )}
          <Card title="Seus dados" icon={<Icon name="person" size={20} />}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Seu CPF" required error={errors.cpf}>
                <MaskedInput mask="cpf" value={cpf} autoComplete="off" maxLength={14} placeholder="000.000.000-00" onChange={setCpf} />
              </Field>
              <Field label="Data de nascimento" htmlFor="sign-birth-date" required error={errors.birthDate}>
                <MaskedInput id="sign-birth-date" mask="date" type="text" inputMode="text" autoComplete="bday" maxLength={10} placeholder="dd/mm/aaaa" value={birthDate} onChange={setBirthDate} invalid={!!errors.birthDate} />
              </Field>
            </div>
          </Card>
          {d.requireIdPhotos && (
            <Card title="Documento de identificação com foto" icon={<Icon name="verified_user" size={20} />}>
              <div className="flex flex-col gap-4">
                <p className="m-0 text-sm text-muted-foreground">
                  Fotografe a frente e o verso do seu RG, CNH, CIN ou passaporte com a câmera do celular. O documento é conferido automaticamente; o CPF lido precisa ser o seu.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {SIDES.map((side) => (
                    <div
                      key={side}
                      className={cn(
                        'flex items-center gap-3 rounded-lg border p-3',
                        photoDone(side) ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-dashed border-input',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-10 shrink-0 items-center justify-center rounded-md',
                          photoDone(side) ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground',
                        )}
                      >
                        <Icon name={photoDone(side) ? 'check_circle' : 'credit_card'} size={22} />
                      </span>
                      <div className="min-w-0">
                        <p className="m-0 text-sm font-normal">{side === 'FRONT' ? 'Frente' : 'Verso'}</p>
                        <p className="m-0 text-xs text-muted-foreground">
                          {photoDone(side)
                            ? side === 'FRONT' && kind
                              ? `${SIGNATURE_ID_DOCUMENT_LABELS[kind] ?? 'Documento'} reconhecido`
                              : 'Foto conferida'
                            : side === 'FRONT'
                              ? 'Lado com a sua foto'
                              : 'Lado de trás'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
                <Button
                  variant={photosReady ? 'outline' : 'default'}
                  icon={<Icon name="photo_camera" size={18} />}
                  disabled={!codeReady}
                  className="self-start"
                  onClick={() => setCamera(photosReady ? SIDES : SIDES.filter((s) => !photoDone(s)))}
                >
                  {photosReady ? 'Fotografar novamente' : photoDone('FRONT') ? 'Fotografar o verso' : 'Abrir câmera'}
                </Button>
                {!codeReady && <p className="m-0 text-xs text-muted-foreground">Confirme o código do e-mail antes de fotografar o documento.</p>}
              </div>
            </Card>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="flex flex-col gap-4">
          {!d.requireIdPhotos && (
            <Card title="Sua assinatura" icon={<Icon name="draw" size={20} />}>
              <div className="flex flex-col gap-5">
                <SignaturePad label="Assinatura" name={d.signerName} value={signature} onChange={setSignature} />
                {errors.signature && <Banner tone="danger">{errors.signature}</Banner>}
                {hasInitials && (
                  <SignaturePad
                    label="Rubrica"
                    name={d.signerName
                      .split(' ')
                      .map((p) => p[0])
                      .join('')}
                    value={initials}
                    onChange={setInitials}
                  />
                )}
              </div>
            </Card>
          )}
          {textFields.length > 0 && (
            <Card title="Campos do documento" icon={<Icon name="edit_document" size={20} />}>
              <div className="flex flex-col gap-4">
                {textFields.map((f) => (
                  <Field key={f.id} label={f.label || `Texto da página ${f.page}`} required={f.required} error={errors[`values.${f.id}`]}>
                    <TextInput maxLength={500} value={values[f.id] ?? ''} onChange={(ev) => setValues((old) => ({ ...old, [f.id]: ev.target.value }))} />
                  </Field>
                ))}
              </div>
            </Card>
          )}
          <Card title="Confirmação" icon={<Icon name="verified_user" size={20} />}>
            <div className="flex flex-col gap-4">
              <dl className="m-0 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Signatário</dt>
                  <dd className="m-0 font-normal">{d.signerName}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">CPF</dt>
                  <dd className="m-0 font-normal">{cpf}</dd>
                </div>
                {d.requireIdPhotos && (
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">Autenticação</dt>
                    <dd className="m-0 font-normal">
                      Foto do documento ({kind ? (SIGNATURE_ID_DOCUMENT_LABELS[kind] ?? 'documento') : 'frente e verso'}){d.requireEmailCode ? ', código por e-mail' : ''}, CPF e data de nascimento
                    </dd>
                  </div>
                )}
              </dl>
              <Field error={errors.consent}>
                <Checkbox label={d.consentText} checked={consent} onCheckedChange={(checked) => setConsent(checked === true)} />
              </Field>
              <p className="m-0 text-xs text-muted-foreground">A localização do aparelho será solicitada como evidência complementar; você pode negar e continuar.</p>
            </div>
          </Card>
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {step > 0 ? (
            <Button variant="outline" icon={<Icon name="arrow_back" size={18} />} onClick={() => setStep((s) => s - 1)}>
              Voltar
            </Button>
          ) : (
            <p className="m-0 hidden text-sm text-muted-foreground sm:block">Leia todo o documento antes de continuar.</p>
          )}
          <div className="ml-auto flex">
            {step < 2 ? (
              <Button iconRight={<Icon name="arrow_forward" size={18} />} onClick={next}>
                {step === 0 ? 'Li o documento, continuar' : 'Continuar'}
              </Button>
            ) : (
              <Button icon={<Icon name="signature" size={18} />} loading={sign.isPending} onClick={submit}>
                Assinar documento
              </Button>
            )}
          </div>
        </div>
      </div>

      {camera && (
        <IdCapture
          sides={camera}
          onUpload={upload}
          onClose={() => setCamera(null)}
          onDone={() => {
            setCamera(null);
            toast.success('Documento conferido.');
          }}
        />
      )}
      {refuse && (
        <Modal
          open
          title="Recusar assinatura"
          onClose={() => setRefuse(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setRefuse(false)}>
                Voltar
              </Button>
              <Button variant="destructive" loading={refusal.isPending} onClick={() => refusal.mutate()}>
                Confirmar recusa
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <p className="m-0 text-sm text-muted-foreground">A recusa encerra o envelope para todos os participantes e avisa {d.officeName}.</p>
            <Field label="Motivo">
              <Select value={reason} onChange={(ev) => setReason(ev.target.value)} options={SIGNATURE_REFUSAL_REASONS.map((r) => ({ value: r, label: r }))} />
            </Field>
            {reason === 'Outro motivo' && (
              <Field label="Descreva o motivo" required error={errors.comment}>
                <Textarea value={comment} maxLength={500} onChange={(ev) => setComment(ev.target.value)} />
              </Field>
            )}
          </div>
        </Modal>
      )}
    </Shell>
  );
}
