import { useEditorGuard } from '@/lib/useEditorGuard';
import { useRequestIntent } from '@/lib/useRequestIntent';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Banner,
  Button,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  Icon,
  IconButton,
  Modal,
  MoneyInput,
  PercentInput,
  Select,
  Textarea,
  useToast,
  type AcOption,
} from '@orvya/ui';
import {
  CHARGE_BILLING_TYPE_LABEL,
  CHARGE_BILLING_TYPES,
  chargeProviderLabel,
  formatBRL,
  tenantChargeSchema,
  tenantChargeUpdateSchema,
} from '@orvya/shared';
import { api } from '@/lib/api';
import { useFormErrors } from '@/lib/forms';
import { suggest } from '@/lib/lookups';
import { todayIso } from '@/lib/format';
import type { Contact } from '@/modules/contacts/types';
import { FULL_CAPABILITIES, useChargeProvider, type ChargeRow } from './api';
import type { ReplicateTemplate } from './efi/EfiDetailModal';

const ContactFormPage = lazy(() => import('@/modules/contacts/ContactFormPage'));

const ADJUST_TYPES = [
  { value: 'PERCENTAGE', label: 'Percentual' },
  { value: 'FIXED', label: 'Valor fixo' },
];
const DISCOUNT_DAYS = [0, 1, 2, 3, 5, 7, 10, 15, 20, 30];
/** Prazos da lista mais os que a conta ou a cobrança já usam (de 0 a 60 dias). */
const discountDayOptions = (...extra: (number | undefined)[]) =>
  [...new Set([...DISCOUNT_DAYS, ...extra.filter((d) => d !== undefined)])]
    .sort((a, b) => a - b)
    .map((d) => ({
      value: String(d),
      label: d === 0 ? 'Até o dia do vencimento' : `Até ${d} dia${d > 1 ? 's' : ''} antes do vencimento`,
    }));
const num = (v: string | null) => (v ? Number(v) : 0);
const dec = (n: number | null | undefined) => (n ? Number(n).toFixed(2) : '0.00');

function Heading({ children }: { children: string }) {
  return <h3 className="mt-2 mb-0 text-base">{children}</h3>;
}

/** Adicionar/editar cobrança avulsa no provedor da conta: dados, juros e multa, desconto, descrição e opções de envio. */
/** `template`: nova cobrança pré-preenchida (Replicar carnê da Efí). */
export function ChargeFormModal({
  accountId,
  charge,
  template,
  onClose,
  onSaved,
  review,
}: {
  accountId: string;
  charge?: ChargeRow | null;
  template?: ReplicateTemplate | null;
  onClose: () => void;
  onSaved?: (c: ChargeRow, print: boolean) => void;
  review?: { label: string; onSkip: () => void };
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const editing = !!charge;
  const settings = useChargeProvider(accountId);
  // Recursos do provedor (na Efí: sem parcelamento, multa fixa e Correios; na edição, só o vencimento).
  const caps = { ...FULL_CAPABILITIES, ...(settings.data?.capabilities ?? {}) };
  const providerName = chargeProviderLabel(settings.data?.provider);
  const locked = editing && !caps.editableFields.includes('value');
  const intent = useRequestIntent();
  const { errors, validate, apiError, clear } = useFormErrors();
  const [client, setClient] = useState<AcOption | null>(null);
  const [billingType, setBillingType] = useState(
    charge?.billingType && (CHARGE_BILLING_TYPES as readonly string[]).includes(charge.billingType)
      ? charge.billingType
      : (template?.billingType ?? ''),
  );
  const [value, setValue] = useState<string | null>(charge?.value ?? template?.value ?? null);
  const [installments, setInstallments] = useState(String(template?.installmentCount ?? 1));
  const [dueDate, setDueDate] = useState<string | null>(charge?.dueDate ?? null);
  const [interest, setInterest] = useState<string | null>(dec(charge?.interestPct));
  const [fineType, setFineType] = useState(charge?.fine?.type ?? 'PERCENTAGE');
  const [fine, setFine] = useState<string | null>(dec(charge?.fine?.value));
  const [discountType, setDiscountType] = useState(charge?.discount?.type ?? 'PERCENTAGE');
  const [discount, setDiscount] = useState<string | null>(dec(charge?.discount?.value));
  const [discountDays, setDiscountDays] = useState(String(charge?.discount?.dueDateLimitDays ?? 0));
  const [description, setDescription] = useState(charge?.description ?? template?.description ?? '');
  const [print, setPrint] = useState(false);
  const [postal, setPostal] = useState(charge?.postalService ?? false);
  const [editingContact, setEditingContact] = useState(false);
  const [newContact, setNewContact] = useState<{
    name: string;
    resolve: (o: AcOption | null) => void;
  } | null>(null);
  // Mesma chave do formulário de contato: ao salvar o CPF/CNPJ no modal, o aviso some sozinho.
  const contact = useQuery({
    queryKey: ['contacts', 'detail', client?.id],
    queryFn: ({ signal }) => api.get<Contact>(`/contacts/${client!.id}`, undefined, { signal }),
    enabled: !!client,
  });
  const missingDocument = !!contact.data && !contact.data.documents?.cpf && !contact.data.documents?.cnpj;

  const s = settings.data?.settings;
  const editor = useEditorGuard(
    {
      client,
      billingType,
      value,
      installments,
      dueDate,
      interest,
      fineType,
      fine,
      discountType,
      discount,
      discountDays,
      description,
      print,
      postal,
    },
    false,
  );
  // Nova cobrança: juros, multa e desconto partem das configurações de cobrança da conta.
  useEffect(() => {
    if (!s || editing) return;
    editor.hydrate();
    setInterest(dec(s.interestPct));
    setFine(dec(s.finePct));
    if (s.discount) {
      setDiscountType(s.discount.type);
      setDiscount(dec(s.discount.value));
      setDiscountDays(String(s.discount.dueDateLimitDays));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, editing]);

  const count = Number(installments);
  const carnet = billingType === 'CARNET';
  // Parcelamento conforme o provedor: no Asaas qualquer forma; na Efí, só o carnê (de 1 a 12 parcelas).
  const parcelable =
    caps.installments &&
    (!caps.installmentBillingTypes || caps.installmentBillingTypes.includes(billingType));
  useEffect(() => {
    if (editing) return;
    if (!parcelable && count > 1) setInstallments('1');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcelable, editing]);
  const parcelOptions = Array.from({ length: 12 }, (_, i) => i + 1).map((n) => {
    const each = num(value) / n;
    return {
      value: String(n),
      label: n === 1 && !carnet ? `À vista (${formatBRL(num(value))})` : `${n}x de ${formatBRL(each)}`,
      disabled: n > 1 && each < 5,
    };
  });
  const printable = billingType === 'BOLETO' || billingType === 'UNDEFINED' || carnet;
  // O link de cartão da Efí expira no vencimento: não tem juros nem multa.
  const noLateFees = settings.data?.provider === 'EFI' && billingType === 'CREDIT_CARD';

  const payload = () => ({
    accountId,
    billingType,
    value: value ?? '',
    dueDate: dueDate ?? '',
    interestPct: noLateFees ? 0 : num(interest),
    fine: noLateFees ? { type: 'PERCENTAGE', value: 0 } : { type: fineType, value: num(fine) },
    discount: {
      type: discountType,
      value: carnet ? 0 : num(discount),
      dueDateLimitDays: carnet ? 0 : Number(discountDays),
    },
    description: description || null,
    postalService: postal,
  });
  const save = useMutation({
    mutationFn: (body: unknown) =>
      editing
        ? api.put<ChargeRow>(`/financial/charges/${charge!.id}`, body)
        : api.post<ChargeRow>('/financial/charges', body, undefined, { headers: intent.headers(body) }),
    // A cobrança só é anunciada depois que o provedor confirma a emissão/alteração.
    onMutate: () =>
      toast.loading(
        editing
          ? 'Salvando alterações da cobrança…'
          : count > 1
            ? `Emitindo parcelamento em ${count}x…`
            : 'Emitindo cobrança…',
      ),
    onSuccess: (c, _v, id) => {
      editor.commit();
      intent.commit();
      const done = editing
        ? 'Cobrança atualizada.'
        : count > 1
          ? `Parcelamento em ${count}x criado.`
          : 'Cobrança criada.';
      if (c.notice) toast.warning(done, { id, description: c.notice });
      else toast.success(done, { id });
      qc.invalidateQueries({ queryKey: ['financial', 'charges'] });
      onSaved?.(c, print && printable);
      onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const submit = () => {
    const body = editing
      ? validate(tenantChargeUpdateSchema, payload())
      : validate(tenantChargeSchema, { ...payload(), contactId: client?.id ?? '', installmentCount: count });
    if (body) save.mutate(body);
  };
  const requestClose = () => editor.close(onClose);

  return (
    <Modal
      open
      onClose={requestClose}
      title={editing ? 'Editar cobrança' : 'Adicionar cobrança'}
      size="wide"
      footer={
        <>
          <Button variant="cancel" onClick={requestClose}>
            Cancelar
          </Button>
          {review && (
            <Button variant="outline" disabled={save.isPending} onClick={() => editor.close(review.onSkip)}>
              Pular cobrança
            </Button>
          )}
          {/* Sem os padrões da conta, a cobrança sairia com juros, multa e desconto zerados. */}
          <Button loading={save.isPending} disabled={!editing && !s} onClick={submit}>
            {editing ? 'Salvar alterações' : 'Adicionar cobrança'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {review && <p className="m-0 text-sm text-muted-foreground">{review.label}</p>}
        {!editing && !s && settings.isError && (
          <Banner
            tone="danger"
            action={
              <Button
                variant="outline"
                size="sm"
                loading={settings.isFetching}
                onClick={() => void settings.refetch()}
              >
                Tentar de novo
              </Button>
            }
          >
            Não foi possível carregar as configurações de cobrança da conta (juros, multa e desconto).
          </Banner>
        )}
        <Heading>Dados da cobrança</Heading>
        {editing && charge && (
          <p className="m-0 text-sm text-muted-foreground">
            Cliente: <strong className="text-foreground">{charge.customerName}</strong>
            {charge.installmentNumber ? ` · parcela ${charge.installmentNumber}` : ''}
          </p>
        )}
        {/* Os campos travados aparecem logo abaixo: o motivo vem antes deles. */}
        {locked && (
          <p className="m-0 text-sm text-muted-foreground">
            Depois de emitida, só o vencimento pode ser alterado.
          </p>
        )}
        <FormRow>
          {!editing && (
            <Field
              label="Cliente"
              required
              error={errors.contactId}
              htmlFor="ch-client"
              hint={
                client && missingDocument ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-sm font-normal whitespace-normal"
                    onClick={() => setEditingContact(true)}
                  >
                    O CPF/CNPJ do cliente é obrigatório no {providerName}.
                  </Button>
                ) : undefined
              }
            >
              <Autocomplete
                id="ch-client"
                value={client}
                onChange={(v) => (clear('contactId'), setClient(v))}
                load={suggest('contact')}
                placeholder="Selecione o cliente"
                invalid={!!errors.contactId}
                creatable
                createLabel="Adicionar novo cliente"
                onCreate={(name) =>
                  new Promise<AcOption | null>((resolve) => setNewContact({ name, resolve }))
                }
              />
            </Field>
          )}
          <Field label="Forma de pagamento" required error={errors.billingType} htmlFor="ch-type">
            <Select
              id="ch-type"
              disabled={locked}
              value={billingType}
              onChange={(e) => (clear('billingType'), setBillingType(e.target.value))}
              placeholder="Selecione"
              options={CHARGE_BILLING_TYPES.filter(
                (t) => caps.billingTypes.includes(t) || t === billingType,
              ).map((t) => ({ value: t, label: CHARGE_BILLING_TYPE_LABEL[t] }))}
              invalid={!!errors.billingType}
            />
          </Field>
          <Field label={count > 1 ? 'Valor total' : 'Valor'} required error={errors.value} htmlFor="ch-value">
            <MoneyInput
              id="ch-value"
              disabled={locked}
              value={value}
              onChange={(v) => (clear('value'), setValue(v))}
              invalid={!!errors.value}
            />
          </Field>
          {!editing && parcelable && (
            <Field label="Parcelas" error={errors.installmentCount} htmlFor="ch-parcels">
              <Select
                id="ch-parcels"
                value={installments}
                onChange={(e) => (clear('installmentCount'), setInstallments(e.target.value))}
                options={parcelOptions}
                disabled={!num(value)}
                invalid={!!errors.installmentCount}
              />
            </Field>
          )}
          <Field
            label={count > 1 ? 'Vencimento da 1ª parcela' : 'Vencimento'}
            required
            error={errors.dueDate}
          >
            <DateInput
              value={dueDate}
              onChange={(v) => (clear('dueDate'), setDueDate(v))}
              invalid={!!errors.dueDate}
              aria-label={count > 1 ? 'Vencimento da 1ª parcela' : 'Vencimento'}
            />
          </Field>
        </FormRow>
        {dueDate && dueDate < todayIso() && (!editing || dueDate !== charge?.dueDate) && (
          <p className="m-0 text-sm text-destructive">A data de vencimento deve ser hoje ou futura.</p>
        )}

        <Heading>Juros e multa</Heading>
        {/* Um só campo de valor por ajuste: percentual (%) ou valor fixo (R$), conforme o tipo escolhido ao lado. */}
        {noLateFees ? (
          <p className="m-0 text-sm text-muted-foreground">
            O link de pagamento não cobra juros nem multa: ele expira no vencimento.
          </p>
        ) : (
          <FormRow cols={3}>
            <Field label="Juros ao mês" error={errors.interestPct} htmlFor="ch-interest">
              <PercentInput
                id="ch-interest"
                disabled={locked}
                value={interest}
                onChange={(v) => (clear('interestPct'), setInterest(v))}
                invalid={!!errors.interestPct}
              />
            </Field>
            <Field label="Multa por atraso" htmlFor="ch-fine-type">
              <Select
                id="ch-fine-type"
                disabled={locked}
                value={fineType}
                onChange={(e) => (clear('fine.value'), setFineType(e.target.value))}
                options={caps.fixedFine ? ADJUST_TYPES : ADJUST_TYPES.filter((t) => t.value === 'PERCENTAGE')}
              />
            </Field>
            <Field label="Valor da multa" error={errors['fine.value']} htmlFor="ch-fine">
              {fineType === 'FIXED' ? (
                <MoneyInput
                  id="ch-fine"
                  value={fine}
                  onChange={(v) => (clear('fine.value'), setFine(v))}
                  disabled={locked}
                  invalid={!!errors['fine.value']}
                />
              ) : (
                <PercentInput
                  id="ch-fine"
                  value={fine}
                  onChange={(v) => (clear('fine.value'), setFine(v))}
                  disabled={locked}
                  invalid={!!errors['fine.value']}
                />
              )}
            </Field>
          </FormRow>
        )}

        <Heading>Desconto</Heading>
        {carnet && (
          <p className="m-0 text-sm text-muted-foreground">
            O carnê não aceita desconto para pagamento antecipado.
          </p>
        )}
        <FormRow cols={3}>
          <Field label="Desconto" htmlFor="ch-disc-type">
            <Select
              id="ch-disc-type"
              disabled={locked || carnet}
              value={discountType}
              onChange={(e) => (clear('discount.value'), setDiscountType(e.target.value))}
              options={ADJUST_TYPES}
            />
          </Field>
          <Field label="Valor do desconto" error={errors['discount.value']} htmlFor="ch-disc">
            {discountType === 'FIXED' ? (
              <MoneyInput
                id="ch-disc"
                value={discount}
                onChange={(v) => (clear('discount.value'), setDiscount(v))}
                disabled={locked || carnet}
                invalid={!!errors['discount.value']}
              />
            ) : (
              <PercentInput
                id="ch-disc"
                value={discount}
                onChange={(v) => (clear('discount.value'), setDiscount(v))}
                disabled={locked || carnet}
                invalid={!!errors['discount.value']}
              />
            )}
          </Field>
          <Field label="Prazo do desconto" htmlFor="ch-disc-days">
            <Select
              id="ch-disc-days"
              value={discountDays}
              onChange={(e) => setDiscountDays(e.target.value)}
              options={discountDayOptions(s?.discount?.dueDateLimitDays, charge?.discount?.dueDateLimitDays)}
              disabled={locked || carnet || !num(discount)}
            />
          </Field>
        </FormRow>

        <Field
          label="Descrição"
          error={errors.description}
          htmlFor="ch-desc"
          hint={
            !editing && s?.instructions
              ? 'Impressa no boleto, seguida das instruções da conta.'
              : 'Impressa no boleto.'
          }
          counter={{ value: description.length, max: 500 }}
        >
          <Textarea
            id="ch-desc"
            disabled={locked}
            rows={3}
            maxLength={500}
            value={description}
            onChange={(e) => (clear('description'), setDescription(e.target.value))}
            invalid={!!errors.description}
          />
        </Field>

        <div className="flex flex-col gap-3">
          {!editing && (
            <Checkbox
              checked={print && printable}
              disabled={!printable}
              onCheckedChange={(v) => setPrint(v === true)}
              label={<>Imprimir depois de emitir{!printable && billingType ? ' (só boleto e carnê)' : ''}</>}
            />
          )}
          {caps.postalService && (
            <div className="flex items-center gap-1">
              <Checkbox
                checked={postal}
                onCheckedChange={(v) => setPostal(v === true)}
                label={
                  <>
                    Enviar via <strong>Correios</strong>
                  </>
                }
              />
              <IconButton
                label={`O ${providerName} imprime e envia o boleto pelos Correios ao endereço do cliente, mediante tarifa. O cadastro do cliente precisa ter endereço completo.`}
                variant="ghost"
                size="icon-xs"
              >
                <Icon name="question-circle" />
              </IconButton>
            </div>
          )}
        </div>
        {editing && s && (
          <p className="m-0 text-sm text-muted-foreground">
            {settings.data?.provider !== 'EFI' && s.notifyPayer
              ? `O ${providerName} envia notificações ao cliente, conforme os avisos ativos na conta.`
              : 'O Orvya não avisa o cliente desta alteração. Envie a ele a cobrança atualizada.'}
          </p>
        )}
      </div>
      {newContact && (
        <Suspense fallback={null}>
          <ContactFormPage
            initialName={newContact.name}
            initialIsClient
            onClose={() => {
              newContact.resolve(null);
              setNewContact(null);
            }}
            onSaved={(c) => newContact.resolve({ id: c.id, label: c.name })}
          />
        </Suspense>
      )}
      {editingContact && client && (
        <Suspense fallback={null}>
          <ContactFormPage
            contactId={client.id}
            onClose={() => setEditingContact(false)}
            onSaved={(c) => setClient({ ...client, label: c.name })}
          />
        </Suspense>
      )}
    </Modal>
  );
}
