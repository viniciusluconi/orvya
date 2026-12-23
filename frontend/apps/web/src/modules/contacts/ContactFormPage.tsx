import { useRequestIntent } from '@/lib/useRequestIntent';
import { DuplicateWarning } from './DuplicateWarning';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { FormErrorSummary } from '@orvya/ui';
import { useDraftGuard } from '@orvya/ui';
import { contentSignature } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  Card,
  Checkbox,
  DateInput,
  Field,
  FormSection,
  MaskedInput,
  Modal,
  PageHeader,
  RadioGroup,
  RepeatableRows,
  Segmented,
  Select,
  PageLoading,
  Spinner,
  Textarea,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import {
  CONTACT_EMAIL_TYPE_LABEL,
  CONTACT_PHONE_TYPE_LABEL,
  CONTACT_TREATMENT_LABEL,
  MARITAL_STATUS_LABEL,
  UFS,
  contactSchema,
  onlyDigits,
  type ContactFormValues,
} from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { applyApiErrors, fieldError } from '@/lib/forms';
import { useBackendSince } from '@/lib/lookups';
import type { Address, Contact } from './types';
import { cn } from '@orvya/ui/lib/utils';

/*
 * Grades do formulário, medidas pela largura do próprio formulário (página ou modal):
 * abaixo de 48rem cada linha vira uma coluna; acima, os campos dividem 12 colunas.
 */
const grid12 = 'grid grid-cols-1 items-start gap-x-6 gap-y-4 @3xl/contact:grid-cols-12';
const COL = {
  2: '@3xl/contact:col-span-2',
  3: '@3xl/contact:col-span-3',
  4: '@3xl/contact:col-span-4',
  5: '@3xl/contact:col-span-5',
  6: '@3xl/contact:col-span-6',
  7: '@3xl/contact:col-span-7',
  12: '@3xl/contact:col-span-12',
} as const;
const subTitle = 'm-0 mb-3 text-sm text-muted-foreground';
const fieldsRow = 'grid grid-cols-1 items-end gap-x-3 gap-y-3';
const opts = (rec: Record<string, string>) => Object.entries(rec).map(([value, label]) => ({ value, label }));
const PHONE_OPTS = opts(CONTACT_PHONE_TYPE_LABEL);
const EMAIL_OPTS = opts(CONTACT_EMAIL_TYPE_LABEL);
const UF_OPTS = UFS.map((u) => ({ value: u, label: u }));
const GENDER_OPTS = [
  { value: 'F', label: 'Feminino' },
  { value: 'M', label: 'Masculino' },
  { value: 'O', label: 'Outro / prefiro não informar' },
];

const EMPTY: ContactFormValues = {
  kind: 'PERSON',
  isClient: false,
  name: '',
  nickname: '',
  phones: [],
  emails: [],
  websites: [],
  addresses: [],
  documents: {},
  bankAccount: {},
  isDeceased: false,
  simplesNacional: false,
};

const day = (v?: string | null) => (v ? v.slice(0, 10) : null);

function toForm(c: Contact): ContactFormValues {
  const {
    id: _i,
    createdAt: _c,
    createdByName: _n,
    canEdit: _e,
    canDelete: _d,
    notificationsCount: _nc,
    ...rest
  } = c as Contact & Record<string, unknown>;
  void _i;
  void _c;
  void _n;
  void _e;
  void _d;
  void _nc;
  return {
    ...EMPTY,
    ...(Object.fromEntries(
      Object.entries(rest).filter(
        ([k]) => !['tenantId', 'createdById', 'updatedAt', 'deletedAt', 'photoKey'].includes(k),
      ),
    ) as ContactFormValues),
    birthDate: day(c.birthDate),
    deathDate: day(c.deathDate),
    bankAccount: c.bankAccount ?? {},
    documents: c.documents ?? {},
  };
}

/** Busca de endereço por CEP (ViaCEP) — falha silenciosa. */
async function viaCep(cep: string): Promise<Partial<Address> | null> {
  const d = onlyDigits(cep);
  if (d.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`);
    if (!r.ok) return null;
    const j = await r.json();
    if (j.erro) return null;
    return {
      street: j.logradouro ?? '',
      district: j.bairro ?? '',
      city: j.localidade ?? '',
      state: j.uf ?? '',
      country: 'Brasil',
    };
  } catch {
    return null;
  }
}

function AddressRow({
  value,
  onChange,
  errors,
  index,
}: {
  value: Address;
  onChange: (v: Address) => void;
  errors: FieldErrors;
  index: number;
}) {
  const current = useRef(value);
  current.current = value;
  const lookup = useRef(0);
  const err = (f: string) => fieldError(errors, `addresses.${index}.${f}`);
  const set = (patch: Partial<Address>) => onChange({ ...value, ...patch });
  const onCep = async (v: string) => {
    const request = ++lookup.current;
    set({ zipCode: v });
    if (onlyDigits(v).length === 8) {
      const r = await viaCep(v);
      if (r && request === lookup.current && onlyDigits(current.current.zipCode ?? '') === onlyDigits(v)) {
        const latest = current.current;
        onChange({
          ...latest,
          street: latest.street || r.street || '',
          district: latest.district || r.district || '',
          city: latest.city || r.city || '',
          state: latest.state || r.state || '',
          country: latest.country || 'Brasil',
        });
      }
    }
  };
  return (
    <Card compact>
      <div className={cn(fieldsRow, '@3xl/contact:grid-cols-[150px_130px_minmax(0,1fr)_110px]')}>
        <Field label="Tipo">
          <Select
            aria-label="Tipo de endereço"
            value={value.type ?? 'BUSINESS'}
            onChange={(e) => set({ type: e.target.value })}
            options={EMAIL_OPTS}
          />
        </Field>
        <Field label="CEP" required error={err('zipCode')}>
          <MaskedInput
            mask="cep"
            aria-label="CEP"
            value={value.zipCode ?? ''}
            onChange={onCep}
            placeholder="00000-000"
            invalid={!!err('zipCode')}
          />
        </Field>
        <Field label="Rua" required error={err('street')}>
          <TextInput
            aria-label="Rua"
            value={value.street ?? ''}
            onChange={(e) => set({ street: e.target.value })}
            invalid={!!err('street')}
          />
        </Field>
        <Field label="Número" required error={err('number')}>
          <TextInput
            aria-label="Número"
            value={value.number ?? ''}
            onChange={(e) => set({ number: e.target.value })}
            invalid={!!err('number')}
          />
        </Field>
      </div>
      <div
        className={cn(
          fieldsRow,
          'mt-3 @3xl/contact:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_90px_minmax(0,0.8fr)]',
        )}
      >
        <Field label="Bairro" required error={err('district')}>
          <TextInput
            aria-label="Bairro"
            value={value.district ?? ''}
            onChange={(e) => set({ district: e.target.value })}
            invalid={!!err('district')}
          />
        </Field>
        <Field label="Complemento">
          <TextInput
            aria-label="Complemento"
            value={value.complement ?? ''}
            onChange={(e) => set({ complement: e.target.value })}
          />
        </Field>
        <Field label="Cidade" required error={err('city')}>
          <TextInput
            aria-label="Cidade"
            value={value.city ?? ''}
            onChange={(e) => set({ city: e.target.value })}
            invalid={!!err('city')}
          />
        </Field>
        <Field label="Estado" required error={err('state')}>
          <Select
            aria-label="Estado"
            value={value.state ?? ''}
            onChange={(e) => set({ state: e.target.value })}
            options={UF_OPTS}
            placeholder="UF"
            invalid={!!err('state')}
          />
        </Field>
        <Field label="País" required error={err('country')}>
          <TextInput
            aria-label="País"
            value={value.country ?? ''}
            onChange={(e) => set({ country: e.target.value })}
            invalid={!!err('country')}
          />
        </Field>
      </div>
    </Card>
  );
}

/**
 * Formulário de contato PF/PJ numa única página (doc 01 §3.7, crawl_notas_parte6/parte8): identificação e
 * documentos principais no início, depois contato, endereços, dados complementares e demais documentos.
 * Dados complementares, outros documentos, conta bancária e comentários ficam em accordion, sempre recolhidos ao abrir.
 * Com `onClose`, abre num modal sem sair da tela de origem: edita `contactId` ou cadastra um novo contato.
 */
type ContactFormProps = {
  contactId?: string;
  initialName?: string;
  initialIsClient?: boolean;
  onClose?: () => void;
  onSaved?: (c: Contact) => void;
};

export default function ContactFormPage(props: ContactFormProps = {}) {
  const { id } = useParams();
  // Depois de confirmar a saída, o próximo registro começa com um editor próprio.
  return <ContactFormEditor key={props.contactId ?? id ?? 'new'} {...props} />;
}

function ContactFormEditor({ contactId, initialName, initialIsClient, onClose, onSaved }: ContactFormProps) {
  const params = useParams();
  const id = contactId ?? params.id;
  const embedded = !!onClose;
  const editing = !!id;
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [docKind, setDocKind] = useState<'CPF' | 'CNPJ'>('CPF');

  const existing = useQuery({
    queryKey: ['contacts', 'detail', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Contact>(`/contacts/${id}`, undefined, { signal }),
    enabled: editing,
  });
  const form = useForm<ContactFormValues>({
    resolver: zodResolver(contactSchema),
    defaultValues: {
      ...EMPTY,
      name: initialName ?? sp.get('name') ?? '',
      isClient: initialIsClient ?? sp.get('isClient') === '1',
    },
  });
  const { register, control, handleSubmit, watch, reset, setError, formState } = form;
  const errors = formState.errors as FieldErrors;
  const submitCount = formState.submitCount;
  const kind = watch('kind');
  const isDeceased = watch('isDeceased');
  const pf = kind === 'PERSON';
  // A inscrição estadual só é gravada pela API a partir da 1.1.4; antes dela o campo ficaria sem efeito.
  const stateRegistration = useBackendSince('1.1.4');

  // Versão da ficha que está no formulário: a gravação só vale se ninguém a alterou depois.
  const version = useRef<string | undefined>(undefined);
  const load = (c: Contact) => {
    version.current = c.updatedAt;
    reset(toForm(c));
    // Empresa abre no CNPJ, mesmo vazio; no CPF, só se for o único documento gravado.
    const { cpf, cnpj } = c.documents ?? {};
    setDocKind(c.kind === 'COMPANY' ? (cpf && !cnpj ? 'CPF' : 'CNPJ') : cnpj && !cpf ? 'CNPJ' : 'CPF');
  };
  useEffect(() => {
    if (existing.data && !formState.isDirty) load(existing.data);
  }, [existing.data, reset]);

  const intent = useRequestIntent();
  const flight = useSingleFlight();
  const save = useMutation({
    mutationFn: (v: unknown) =>
      editing
        ? api.put<Contact>(
            `/contacts/${id}`,
            v,
            version.current ? { 'If-Match': version.current } : undefined,
          )
        : api.post<Contact>('/contacts', v, undefined, { headers: intent.headers(v) }),
    onMutate: () => toast.loading('Salvando contato…'),
    onSuccess: (c, _v, id) => {
      draft.commit();
      reset(toForm(c));
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['lookups'] });
      toast.success(editing ? 'Contato atualizado.' : 'Contato salvo.', { id });
      if (onClose) {
        onSaved?.(c);
        onClose();
        return;
      }
      const back = sp.get('returnTo');
      navigate(back && back.startsWith('/app/') ? back : `/app/contacts/${c.id}/data`);
    },
    onError: async (e, _v, toastId) => {
      applyApiErrors(e, setError, toast, toastId);
      if (!(e instanceof ApiError) || e.code !== 'VERSION_CONFLICT') return;
      const reload = await confirm({
        title: 'Contato alterado por outra pessoa',
        message:
          'Alguém salvou este contato enquanto você editava. Carregar a versão atual descarta o que você digitou aqui.',
        confirmLabel: 'Carregar a versão atual',
        cancelLabel: 'Continuar editando',
      });
      const fresh = reload ? (await existing.refetch()).data : undefined;
      if (fresh) load(fresh);
    },
  });

  // O `isDirty` também acusa os campos vazios que passam a `''` ao aparecer; só conta o que muda o conteúdo.
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const subscription = watch((values) =>
      setChanged(contentSignature(values) !== contentSignature(control._defaultValues)),
    );
    return () => subscription.unsubscribe();
  }, [watch, control]);
  const draft = useDraftGuard(formState.isDirty && changed, save.isPending);
  const invalid = () => toast.error('Revise os campos indicados');

  const title = editing ? 'Editar contato' : 'Adicionar contato';
  const modal = (children: ReactNode) => (
    <Modal open onClose={() => draft.close(onClose!)} title={title} size="full">
      {children}
    </Modal>
  );
  if (editing && existing.isError)
    return embedded ? (
      modal(<ErrorCard error={existing.error} onRetry={() => existing.refetch()} />)
    ) : (
      <>
        <PageHeader title="Editar contato" />
        <ErrorCard error={existing.error} onRetry={() => existing.refetch()} />
      </>
    );
  if (editing && existing.isLoading) return embedded ? modal(<Spinner />) : <PageLoading />;
  const err = (p: string) => fieldError(errors, p);
  // Na página, os campos ficam no cartão compartilhado; no modal, direto no corpo. As grades medem a largura útil
  // (`@container/contact`), já descontado o respiro interno do cartão.
  const frame = (children: ReactNode) => {
    const content = <div className="@container/contact min-w-0">{children}</div>;
    return embedded ? content : <Card>{content}</Card>;
  };
  const shell = (children: ReactNode) =>
    embedded ? (
      modal(children)
    ) : (
      <div className="w-full">
        <PageHeader title={title} />
        {children}
      </div>
    );

  const docField =
    docKind === 'CPF' ? (
      <Field
        label="CPF"
        error={err('documents.cpf')}
        className={COL[3]}
        labelExtra={
          pf && (
            <Button variant="link" size="inline" className="text-xs" onClick={() => setDocKind('CNPJ')}>
              Usar CNPJ
            </Button>
          )
        }
      >
        <Controller
          control={control}
          name="documents.cpf"
          render={({ field }) => (
            <MaskedInput
              mask="cpf"
              aria-label="CPF"
              value={field.value ?? ''}
              onChange={field.onChange}
              placeholder="000.000.000-00"
              invalid={!!err('documents.cpf')}
            />
          )}
        />
      </Field>
    ) : (
      <Field
        label="CNPJ"
        error={err('documents.cnpj')}
        className={COL[3]}
        labelExtra={
          pf && (
            <Button variant="link" size="inline" className="text-xs" onClick={() => setDocKind('CPF')}>
              Usar CPF
            </Button>
          )
        }
      >
        <Controller
          control={control}
          name="documents.cnpj"
          render={({ field }) => (
            <MaskedInput
              mask="cnpj"
              aria-label="CNPJ"
              value={field.value ?? ''}
              onChange={field.onChange}
              placeholder="00.000.000/0000-00"
              invalid={!!err('documents.cnpj')}
            />
          )}
        />
      </Field>
    );
  const profileField = (
    <Field label="Perfil" htmlFor="c-profile" className={pf ? COL[3] : COL[2]}>
      <Controller
        control={control}
        name="isClient"
        render={({ field }) => (
          <Select
            id="c-profile"
            value={field.value ? 'CLIENT' : 'CONTACT'}
            onChange={(e) => field.onChange(e.target.value === 'CLIENT')}
            options={[
              { value: 'CONTACT', label: 'Contato' },
              { value: 'CLIENT', label: 'Cliente' },
            ]}
          />
        )}
      />
    </Field>
  );

  return shell(
    <form
      onSubmit={handleSubmit((v) => flight(() => save.mutateAsync(v)).catch(() => undefined), invalid)}
      noValidate
    >
      <fieldset
        disabled={save.isPending}
        className="contents"
        onDropCapture={(event) => {
          if (save.isPending) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <FormErrorSummary errors={errors} />
        <DuplicateWarning
          document={watch('documents.cpf') || watch('documents.cnpj') || undefined}
          email={watch('emails')?.[0]?.address}
          phone={watch('phones')?.[0]?.number}
          excludeId={id}
        />
        {frame(
          <>
            <div className="mb-6">
              <Controller
                control={control}
                name="kind"
                render={({ field }) => (
                  <Segmented
                    ariaLabel="Tipo de pessoa"
                    value={field.value ?? 'PERSON'}
                    onChange={(v) => {
                      field.onChange(v);
                      setDocKind(v === 'COMPANY' ? 'CNPJ' : 'CPF');
                    }}
                    options={[
                      { value: 'PERSON', label: 'Pessoa física' },
                      { value: 'COMPANY', label: 'Pessoa jurídica' },
                    ]}
                  />
                )}
              />
            </div>

            <div className="flex flex-col gap-8">
              <FormSection title="Identificação">
                {pf ? (
                  <div className={grid12}>
                    <Field label="Nome" required htmlFor="c-name" error={err('name')} className={COL[6]}>
                      <TextInput
                        id="c-name"
                        {...register('name')}
                        invalid={!!err('name')}
                        placeholder="Digite o nome do contato"
                      />
                    </Field>
                    <Field label="Apelido" htmlFor="c-nick" className={COL[3]}>
                      <TextInput id="c-nick" {...register('nickname')} />
                    </Field>
                    {profileField}
                    {docField}
                    <Field label="RG" className={COL[3]}>
                      <TextInput aria-label="RG número" {...register('documents.rg.number')} />
                    </Field>
                    <Field label="Órgão emissor" className={COL[2]}>
                      <TextInput
                        aria-label="RG órgão emissor"
                        {...register('documents.rg.issuer')}
                        placeholder="Ex.: SSP/SP"
                      />
                    </Field>
                    <Field label="Emissão do RG" className={COL[2]}>
                      <Controller
                        control={control}
                        name="documents.rg.issuedAt"
                        render={({ field }) => (
                          <DateInput
                            aria-label="RG emissão"
                            value={field.value ?? null}
                            onChange={field.onChange}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Nascimento" className={COL[2]}>
                      <Controller
                        control={control}
                        name="birthDate"
                        render={({ field }) => (
                          <DateInput
                            aria-label="Data de nascimento"
                            value={field.value ?? null}
                            onChange={field.onChange}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Tratamento" htmlFor="c-treat" className={COL[2]}>
                      <Select
                        id="c-treat"
                        {...register('treatment')}
                        options={opts(CONTACT_TREATMENT_LABEL)}
                        placeholder="Selecione"
                      />
                    </Field>
                    <Field label="Gênero" htmlFor="c-gender" className={COL[3]}>
                      <Select
                        id="c-gender"
                        {...register('gender')}
                        options={GENDER_OPTS}
                        placeholder="Selecione"
                      />
                    </Field>
                    <Field label="Estado civil" htmlFor="c-marital" className={COL[3]}>
                      <Select
                        id="c-marital"
                        {...register('maritalStatus')}
                        options={opts(MARITAL_STATUS_LABEL)}
                        placeholder="Selecione"
                      />
                    </Field>
                  </div>
                ) : (
                  <div className={grid12}>
                    <Field label="Empresa" required htmlFor="c-name" error={err('name')} className={COL[6]}>
                      <TextInput
                        id="c-name"
                        {...register('name')}
                        invalid={!!err('name')}
                        placeholder="Digite o nome da empresa"
                      />
                    </Field>
                    <Field label="Nome fantasia" htmlFor="c-nick" className={COL[4]}>
                      <TextInput id="c-nick" {...register('nickname')} />
                    </Field>
                    {profileField}
                    {docField}
                    {stateRegistration && (
                      <Field label="Inscrição estadual" htmlFor="c-ie" className={COL[3]}>
                        <TextInput
                          id="c-ie"
                          {...register('documents.stateRegistration')}
                          placeholder="Ou ISENTO"
                        />
                      </Field>
                    )}
                    <Field label="Atividade econômica" htmlFor="c-cnae" className={COL[3]}>
                      <TextInput id="c-cnae" {...register('economicActivity')} placeholder="Código CNAE" />
                    </Field>
                    <Field label="Código" htmlFor="c-code" className={stateRegistration ? COL[3] : COL[2]}>
                      <TextInput id="c-code" {...register('code')} placeholder="Código interno" />
                    </Field>
                    <Field label="Origem" htmlFor="c-origin" className={COL[4]}>
                      <TextInput id="c-origin" {...register('origin')} placeholder="Ex.: indicação, site" />
                    </Field>
                    <div className={cn(COL[6], '@3xl/contact:self-end @3xl/contact:pb-2')}>
                      <Controller
                        control={control}
                        name={'simplesNacional'}
                        render={({ field }) => (
                          <Checkbox
                            label="Optante pelo Simples Nacional"
                            name={field.name}
                            ref={field.ref}
                            checked={!!field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                            onBlur={field.onBlur}
                          />
                        )}
                      />
                    </div>
                  </div>
                )}
              </FormSection>

              <FormSection title="Contato">
                {!pf && (
                  <div className={grid12}>
                    <Field label="Pessoa de contato" htmlFor="c-cperson" className={COL[6]}>
                      <TextInput id="c-cperson" {...register('contactPerson')} />
                    </Field>
                    <Field label="Cargo" htmlFor="c-crole" className={COL[6]}>
                      <TextInput id="c-crole" {...register('contactRole')} />
                    </Field>
                  </div>
                )}
                <div className="grid grid-cols-1 items-start gap-x-6 gap-y-6 @5xl/contact:grid-cols-2">
                  <section>
                    <h3 className={subTitle}>Telefones</h3>
                    <Controller
                      control={control}
                      name="phones"
                      render={({ field }) => (
                        <RepeatableRows
                          items={field.value ?? []}
                          onChange={field.onChange}
                          addLabel="Adicionar telefone"
                          empty={() => ({ type: 'MOBILE_BUSINESS', number: '', operator: '' })}
                          render={(it, up, i) => (
                            <div
                              className={cn(fieldsRow, '@xl/contact:grid-cols-[170px_minmax(0,1fr)_130px]')}
                            >
                              <Field label="Tipo">
                                <Select
                                  aria-label="Tipo de telefone"
                                  value={it.type ?? 'MOBILE_BUSINESS'}
                                  onChange={(e) => up({ ...it, type: e.target.value })}
                                  options={PHONE_OPTS}
                                />
                              </Field>
                              <Field label="Número" required error={err(`phones.${i}.number`)}>
                                <MaskedInput
                                  mask="phone"
                                  aria-label="Número de telefone"
                                  value={it.number ?? ''}
                                  onChange={(v) => up({ ...it, number: v })}
                                  placeholder="(00) 00000-0000"
                                  invalid={!!err(`phones.${i}.number`)}
                                />
                              </Field>
                              <Field label="Operadora">
                                <TextInput
                                  aria-label="Operadora"
                                  value={it.operator ?? ''}
                                  onChange={(e) => up({ ...it, operator: e.target.value })}
                                />
                              </Field>
                            </div>
                          )}
                        />
                      )}
                    />
                  </section>

                  <section>
                    <h3 className={subTitle}>E-mails</h3>
                    <Controller
                      control={control}
                      name="emails"
                      render={({ field }) => (
                        <RepeatableRows
                          items={field.value ?? []}
                          onChange={field.onChange}
                          addLabel="Adicionar email"
                          empty={() => ({ type: 'BUSINESS', address: '' })}
                          render={(it, up, i) => (
                            <div className={cn(fieldsRow, '@xl/contact:grid-cols-[170px_minmax(0,1fr)]')}>
                              <Field label="Tipo">
                                <Select
                                  aria-label="Tipo de e-mail"
                                  value={it.type ?? 'BUSINESS'}
                                  onChange={(e) => up({ ...it, type: e.target.value })}
                                  options={EMAIL_OPTS}
                                />
                              </Field>
                              <Field label="Email" required error={err(`emails.${i}.address`)}>
                                <TextInput
                                  type="email"
                                  aria-label="E-mail"
                                  value={it.address ?? ''}
                                  onChange={(e) => up({ ...it, address: e.target.value })}
                                  invalid={!!err(`emails.${i}.address`)}
                                />
                              </Field>
                            </div>
                          )}
                        />
                      )}
                    />
                  </section>

                  <section>
                    <h3 className={subTitle}>Sites</h3>
                    <Controller
                      control={control}
                      name="websites"
                      render={({ field }) => (
                        <RepeatableRows
                          items={field.value ?? []}
                          onChange={field.onChange}
                          addLabel="Adicionar site"
                          empty={() => ({ url: '' })}
                          render={(it, up, i) => (
                            <Field label="Site" required error={err(`websites.${i}.url`)}>
                              <TextInput
                                aria-label="Site"
                                value={it.url ?? ''}
                                onChange={(e) => up({ url: e.target.value })}
                                placeholder="www.exemplo.com.br"
                                invalid={!!err(`websites.${i}.url`)}
                              />
                            </Field>
                          )}
                        />
                      )}
                    />
                  </section>
                </div>
              </FormSection>

              <FormSection title="Endereços">
                <Controller
                  control={control}
                  name="addresses"
                  render={({ field }) => (
                    <RepeatableRows
                      items={(field.value ?? []) as Address[]}
                      onChange={field.onChange}
                      addLabel="Adicionar endereço"
                      empty={() => ({
                        type: 'BUSINESS',
                        zipCode: '',
                        street: '',
                        number: '',
                        district: '',
                        complement: '',
                        city: '',
                        state: '',
                        country: 'Brasil',
                      })}
                      render={(it, up, i) => (
                        <AddressRow value={it} onChange={up} errors={errors} index={i} />
                      )}
                    />
                  )}
                />
              </FormSection>

              {/* Seções opcionais: accordion recolhido ao abrir, com os campos montados (ocultos) para preservarem o valor e o
              controle de rascunho; cada tentativa de salvar abre a seção que tiver campo inválido. */}
              {pf && (
                <FormSection collapsible keepMounted revealInvalid={submitCount} title="Dados complementares">
                  <div className={grid12}>
                    <Field label="Nome do pai" htmlFor="c-father" className={COL[6]}>
                      <TextInput id="c-father" {...register('fatherName')} />
                    </Field>
                    <Field label="Nome da mãe" htmlFor="c-mother" className={COL[6]}>
                      <TextInput id="c-mother" {...register('motherName')} />
                    </Field>
                    <Field label="Nacionalidade" htmlFor="c-nat" className={COL[3]}>
                      <TextInput id="c-nat" {...register('nationality')} placeholder="Ex.: brasileira" />
                    </Field>
                    <Field label="Naturalidade (cidade)" htmlFor="c-bcity" className={COL[3]}>
                      <TextInput id="c-bcity" {...register('birthplaceCity')} />
                    </Field>
                    <Field label="Naturalidade (país)" htmlFor="c-bcountry" className={COL[3]}>
                      <TextInput id="c-bcountry" {...register('birthplaceCountry')} />
                    </Field>
                    <Field label="Origem" htmlFor="c-origin" className={COL[3]}>
                      <TextInput id="c-origin" {...register('origin')} placeholder="Ex.: indicação, site" />
                    </Field>
                    <Field label="Empresa" htmlFor="c-company" className={COL[4]}>
                      <TextInput id="c-company" {...register('company')} />
                    </Field>
                    <Field label="Profissão" htmlFor="c-prof" className={COL[3]}>
                      <TextInput id="c-prof" {...register('profession')} />
                    </Field>
                    <Field label="Atividade econômica" htmlFor="c-cnae" className={COL[3]}>
                      <TextInput id="c-cnae" {...register('economicActivity')} placeholder="Código CNAE" />
                    </Field>
                    <Field label="Código" htmlFor="c-code" className={COL[2]}>
                      <TextInput id="c-code" {...register('code')} placeholder="Código interno" />
                    </Field>
                    <div className={cn(COL[12], 'flex flex-wrap items-end gap-x-6 gap-y-3')}>
                      <div className="pb-2">
                        <Controller
                          control={control}
                          name={'isDeceased'}
                          render={({ field }) => (
                            <Checkbox
                              label="Contato falecido?"
                              name={field.name}
                              ref={field.ref}
                              checked={!!field.value}
                              onCheckedChange={(checked) => field.onChange(checked === true)}
                              onBlur={field.onBlur}
                            />
                          )}
                        />
                      </div>
                      {isDeceased && (
                        <Field label="Data do óbito" error={err('deathDate')} className="w-44">
                          <Controller
                            control={control}
                            name="deathDate"
                            render={({ field }) => (
                              <DateInput
                                aria-label="Data do óbito"
                                value={field.value ?? null}
                                onChange={field.onChange}
                              />
                            )}
                          />
                        </Field>
                      )}
                    </div>
                  </div>
                </FormSection>
              )}

              {pf && (
                <FormSection collapsible keepMounted revealInvalid={submitCount} title="Outros documentos">
                  <div className={cn(grid12, 'gap-y-6')}>
                    <DocBlock
                      title="CTPS"
                      className={COL[6]}
                      cols="@xl/contact:grid-cols-[minmax(0,1fr)_100px_minmax(0,1fr)_90px]"
                    >
                      <Field label="Número">
                        <TextInput aria-label="CTPS número" {...register('documents.ctps.number')} />
                      </Field>
                      <Field label="Série">
                        <TextInput aria-label="CTPS série" {...register('documents.ctps.series')} />
                      </Field>
                      <Field label="Emissão">
                        <Controller
                          control={control}
                          name="documents.ctps.issuedAt"
                          render={({ field }) => (
                            <DateInput
                              aria-label="CTPS emissão"
                              value={field.value ?? null}
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </Field>
                      <Field label="UF">
                        <Select
                          aria-label="CTPS UF"
                          {...register('documents.ctps.uf')}
                          options={UF_OPTS}
                          placeholder="UF"
                        />
                      </Field>
                    </DocBlock>
                    <DocBlock
                      title="Título de eleitor"
                      className={COL[4]}
                      cols="@xl/contact:grid-cols-[minmax(0,1fr)_80px_80px]"
                    >
                      <Field label="Número">
                        <TextInput aria-label="Título número" {...register('documents.voter.number')} />
                      </Field>
                      <Field label="Zona">
                        <TextInput aria-label="Título zona" {...register('documents.voter.zone')} />
                      </Field>
                      <Field label="Seção">
                        <TextInput aria-label="Título seção" {...register('documents.voter.section')} />
                      </Field>
                    </DocBlock>
                    <DocBlock title="PIS" className={COL[2]}>
                      <Field label="Número">
                        <TextInput aria-label="PIS número" {...register('documents.pis')} />
                      </Field>
                    </DocBlock>
                    <DocBlock
                      title="CNH"
                      className={COL[5]}
                      cols="@xl/contact:grid-cols-[minmax(0,1fr)_100px_minmax(0,1fr)]"
                    >
                      <Field label="Número">
                        <TextInput aria-label="CNH número" {...register('documents.cnh.number')} />
                      </Field>
                      <Field label="Categoria">
                        <TextInput
                          aria-label="CNH categoria"
                          {...register('documents.cnh.category')}
                          placeholder="Ex.: AB"
                        />
                      </Field>
                      <Field label="Vencimento">
                        <Controller
                          control={control}
                          name="documents.cnh.expiresAt"
                          render={({ field }) => (
                            <DateInput
                              aria-label="CNH vencimento"
                              value={field.value ?? null}
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </Field>
                    </DocBlock>
                    <DocBlock
                      title="Certidão de reservista"
                      className={COL[7]}
                      cols="@xl/contact:grid-cols-3"
                    >
                      <Field label="Número">
                        <TextInput
                          aria-label="Reservista número"
                          {...register('documents.reservist.number')}
                        />
                      </Field>
                      <Field label="Espécie">
                        <TextInput
                          aria-label="Reservista espécie"
                          {...register('documents.reservist.kind')}
                        />
                      </Field>
                      <Field label="Categoria">
                        <TextInput
                          aria-label="Reservista categoria"
                          {...register('documents.reservist.category')}
                        />
                      </Field>
                    </DocBlock>
                    <DocBlock
                      title="Passaporte"
                      className={COL[12]}
                      cols="@xl/contact:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)]"
                    >
                      <Field label="Número">
                        <TextInput
                          aria-label="Passaporte número"
                          {...register('documents.passport.number')}
                        />
                      </Field>
                      <Field label="Tipo">
                        <TextInput aria-label="Passaporte tipo" {...register('documents.passport.type')} />
                      </Field>
                      <Field label="País emissor">
                        <TextInput
                          aria-label="Passaporte país emissor"
                          {...register('documents.passport.issuer')}
                        />
                      </Field>
                      <Field label="Autoridade">
                        <TextInput
                          aria-label="Passaporte autoridade"
                          {...register('documents.passport.authority')}
                        />
                      </Field>
                      <Field label="Vencimento">
                        <Controller
                          control={control}
                          name="documents.passport.expiresAt"
                          render={({ field }) => (
                            <DateInput
                              aria-label="Passaporte vencimento"
                              value={field.value ?? null}
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </Field>
                    </DocBlock>
                  </div>
                </FormSection>
              )}

              <FormSection collapsible keepMounted revealInvalid={submitCount} title="Conta bancária">
                <Controller
                  control={control}
                  name="bankAccount.type"
                  render={({ field }) => (
                    <RadioGroup
                      value={field.value ?? null}
                      onChange={field.onChange}
                      options={[
                        { value: 'CHECKING', label: 'Conta corrente' },
                        { value: 'SAVINGS', label: 'Conta poupança' },
                      ]}
                    />
                  )}
                />
                <div className={grid12}>
                  <Field label="Banco" htmlFor="c-bank" className={COL[4]}>
                    <TextInput id="c-bank" {...register('bankAccount.bank')} placeholder="Código ou nome" />
                  </Field>
                  <Field label="Agência" htmlFor="c-agency" className={COL[2]}>
                    <TextInput id="c-agency" {...register('bankAccount.agency')} />
                  </Field>
                  <Field label="Conta" htmlFor="c-account" className={COL[3]}>
                    <TextInput id="c-account" {...register('bankAccount.account')} placeholder="Com dígito" />
                  </Field>
                  <Field label="Chave PIX" htmlFor="c-pix" className={COL[3]}>
                    <TextInput id="c-pix" {...register('bankAccount.pix')} />
                  </Field>
                </div>
              </FormSection>

              <FormSection collapsible keepMounted revealInvalid={submitCount} title="Comentários">
                <Field error={err('comments')}>
                  <Textarea id="c-comments" aria-label="Comentários" rows={4} {...register('comments')} />
                </Field>
              </FormSection>
            </div>
          </>,
        )}

        <div className="form-actions">
          <Button
            variant="cancel"
            disabled={save.isPending}
            onClick={() =>
              onClose
                ? draft.close(onClose)
                : navigate(editing ? `/app/contacts/${id}/data` : '/app/contacts')
            }
          >
            Cancelar
          </Button>
          <Button type="submit" loading={save.isPending}>
            Salvar
          </Button>
        </div>
      </fieldset>
    </form>,
  );
}

function DocBlock({
  title,
  className,
  cols,
  children,
}: {
  title: string;
  className?: string;
  cols?: string;
  children: ReactNode;
}) {
  return (
    <section className={className}>
      <h3 className={subTitle}>{title}</h3>
      <div className={cn(fieldsRow, cols)}>{children}</div>
    </section>
  );
}
