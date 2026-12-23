import { useEffect, useId, useRef, useState } from 'react';
import { Controller, useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, FormRow, Icon, MaskedInput, TextInput } from '@orvya/ui';
import { VALIDATION_MESSAGE } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { money } from '@/lib/format';
import {
  CARD_FIELD_OF,
  cardFormSchema,
  cardPayload,
  cvvHint,
  cvvLength,
  detectCardBrand,
  emptyCard,
  formatCardNumber,
  formatExpiry,
  type CardForm,
} from '../card';
import type { PlanInvoice, SubscriptionView } from '../shared';
import { CardBrandRow } from './PaymentBrands';

export interface CardPaymentResult {
  outcome: 'PAID' | 'ANALYSIS' | 'PENDING';
  invoice: PlanInvoice;
  subscription: NonNullable<SubscriptionView['subscription']>;
}

export interface CardNotice {
  tone: 'danger' | 'warning' | 'info';
  title: string;
  message: string;
}

export type CardHolderDefaults = Partial<
  Pick<CardForm, 'document' | 'phone' | 'postalCode' | 'addressNumber'>
>;

/** Formulário do cartão, só em memória: nada vai para rascunhos, armazenamento do navegador ou cache de consultas. */
export function useCardForm(holder: CardHolderDefaults = {}) {
  return useForm<CardForm>({
    resolver: zodResolver(cardFormSchema),
    defaultValues: emptyCard(holder),
    mode: 'onTouched',
  });
}

/** Valida o cartão e leva o foco ao primeiro campo com erro. */
export async function validateCard(form: UseFormReturn<CardForm>) {
  const ok = await form.trigger(undefined, { shouldFocus: true });
  return ok;
}

/** Tradução dos erros do pagamento com cartão para o aviso acima do formulário (e para os campos, quando há). */
function noticeFor(error: unknown, form: UseFormReturn<CardForm>): CardNotice {
  if (error instanceof ApiError) {
    if (error.code === 'VALIDATION_ERROR') {
      const unmapped: string[] = [];
      Object.entries(error.fieldErrors).forEach(([path, message], index) => {
        const field = CARD_FIELD_OF[path];
        if (field) form.setError(field, { message }, { shouldFocus: index === 0 });
        else unmapped.push(message);
      });
      return {
        tone: 'danger',
        title: 'Revise os dados do cartão',
        message: unmapped.join(' ') || VALIDATION_MESSAGE,
      };
    }
    if (error.code === 'CARD_DECLINED')
      return { tone: 'danger', title: 'Pagamento não aprovado', message: error.message };
    if (error.code === 'CARD_PAYMENT_UNCERTAIN' || error.code === 'CARD_PAYMENT_VERIFYING')
      return { tone: 'warning', title: 'Confirmando o pagamento', message: error.message };
    if (error.code === 'RATE_LIMITED')
      return { tone: 'warning', title: 'Muitas tentativas', message: error.message };
    if (error.code === 'PAYMENT_IN_ANALYSIS')
      return { tone: 'info', title: 'Pagamento em análise', message: error.message };
    if (error.code === 'INVOICE_NOT_PAYABLE')
      return { tone: 'info', title: 'Fatura atualizada', message: error.message };
  }
  return { tone: 'danger', title: 'Não foi possível concluir o pagamento', message: errorMessage(error) };
}

/**
 * Paga uma fatura com o cartão do formulário. Os dados seguem numa única requisição (sem `useMutation`, para não
 * ficarem no cache de mutações) e, aprovada a tentativa, número, validade, código e nome saem do formulário.
 */
export function useCardPayment(form: UseFormReturn<CardForm>) {
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const [paying, setPaying] = useState(false);
  const [notice, setNotice] = useState<CardNotice | null>(null);
  const pay = async (invoiceId: string, email?: string | null): Promise<CardPaymentResult | null> => {
    setNotice(null);
    setPaying(true);
    try {
      const result = await api.post<CardPaymentResult>(
        `/subscription/invoices/${encodeURIComponent(invoiceId)}/card`,
        cardPayload(form.getValues(), email),
      );
      const { document, phone, postalCode, addressNumber } = form.getValues();
      form.reset(emptyCard({ document, phone, postalCode, addressNumber }));
      // A lista já fica com a fatura devolvida: a tela não volta, por um instante, à situação de antes do pagamento.
      qc.setQueryData<PlanInvoice[]>(['subscription', 'invoices'], (list) =>
        list?.map((invoice) =>
          invoice.id === result.invoice.id ? { ...invoice, ...result.invoice } : invoice,
        ),
      );
      void qc.invalidateQueries({ queryKey: ['subscription'] });
      void refreshMe();
      // Sem aprovação nem análise, a fatura continua em aberto: avisa e mantém as formas de pagar.
      if (result.outcome === 'PENDING')
        setNotice({
          tone: 'warning',
          title: 'Confirmando o pagamento',
          message:
            'O provedor de pagamentos ainda não confirmou a cobrança. Aguarde alguns minutos: só tente de novo se a fatura continuar em aberto.',
        });
      return result;
    } catch (error) {
      setNotice(noticeFor(error, form));
      if (error instanceof ApiError && error.code !== 'VALIDATION_ERROR' && error.code !== 'CARD_DECLINED')
        void qc.invalidateQueries({ queryKey: ['subscription'] });
      return null;
    } finally {
      setPaying(false);
    }
  };
  return { pay, paying, notice, setNotice };
}

export function CardNoticeBanner({ notice }: { notice: CardNotice | null }) {
  if (!notice) return null;
  return (
    <Banner tone={notice.tone} title={notice.title}>
      {notice.message}
    </Banner>
  );
}

/** A análise terminou sem aprovação: a fatura passou por ela e voltou a ficar em aberto. */
export function useReviewRefused(status?: string) {
  const reviewing = useRef(false);
  if (status === 'AWAITING_RISK_ANALYSIS') reviewing.current = true;
  return reviewing.current && (status === 'PENDING' || status === 'OVERDUE');
}

/**
 * Motivo da última tentativa recusada, gravado na fatura quando a resposta chega depois do pagamento. Fatura ainda sem
 * página no provedor não foi emitida: o motivo dela fala da emissão, não de um pagamento.
 */
export function FailureBanner({ invoice }: { invoice?: PlanInvoice | null }) {
  if (!invoice?.failureReason || !invoice.invoiceUrl) return null;
  return (
    <Banner tone="danger" title="Pagamento não aprovado">
      {invoice.failureReason} Tente de novo ou escolha outra forma de pagamento.
    </Banner>
  );
}

export function PaidBanner({ invoice, card }: { invoice: Pick<PlanInvoice, 'value'>; card?: boolean }) {
  return (
    <Banner tone="success" title={card ? 'Pagamento aprovado' : 'Pagamento confirmado'}>
      A fatura de {money(invoice.value)} foi paga. O recibo chega por e-mail e fica no histórico de faturas.
    </Banner>
  );
}

export function ReviewBanner() {
  return (
    <Banner tone="info" title="Pagamento em análise">
      O Asaas está confirmando o pagamento. Assim que for aprovado, a fatura é baixada automaticamente.
    </Banner>
  );
}

/** Aviso de segurança mostrado junto do formulário do cartão. */
export function SecureCardNote() {
  return (
    <p className="m-0 flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs leading-5 text-muted-foreground">
      <Icon name="lock" size="xs" className="mt-0.5 shrink-0" />
      <span>
        Os dados do cartão seguem por conexão segura direto para o Asaas, que processa o pagamento. O Orvya
        não guarda o número do cartão nem o código de segurança.
      </span>
    </p>
  );
}

/**
 * Campos do cartão e do titular, como a operadora pede para aprovar a compra. Os campos do cartão não têm `name`:
 * nem um envio nativo do formulário levaria número, validade, código ou nome para a URL. O preenchimento automático do
 * navegador usa o `autocomplete`.
 */
export function CardPaymentFields({ form, disabled }: { form: UseFormReturn<CardForm>; disabled?: boolean }) {
  const id = useId();
  const { control, register, watch, formState } = form;
  const errors = formState.errors;
  const brand = detectCardBrand(watch('number') ?? '');
  return (
    <fieldset disabled={disabled} className="m-0 min-w-0 space-y-4 border-0 p-0">
      <legend className="sr-only">Dados do cartão</legend>
      <CardBrandRow active={brand} />
      <Field label="Número do cartão" required htmlFor={`${id}-number`} error={errors.number?.message}>
        <Controller
          control={control}
          name="number"
          render={({ field }) => (
            <TextInput
              id={`${id}-number`}
              ref={field.ref}
              inputMode="numeric"
              autoComplete="cc-number"
              placeholder="0000 0000 0000 0000"
              maxLength={23}
              value={field.value ?? ''}
              onChange={(event) => field.onChange(formatCardNumber(event.target.value))}
              onBlur={field.onBlur}
              invalid={!!errors.number}
            />
          )}
        />
      </Field>
      <FormRow>
        <Field label="Validade" required htmlFor={`${id}-expiry`} error={errors.expiry?.message}>
          <Controller
            control={control}
            name="expiry"
            render={({ field }) => (
              <TextInput
                id={`${id}-expiry`}
                ref={field.ref}
                inputMode="numeric"
                autoComplete="cc-exp"
                placeholder="MM/AA"
                maxLength={5}
                value={field.value ?? ''}
                onChange={(event) => field.onChange(formatExpiry(event.target.value))}
                onBlur={field.onBlur}
                invalid={!!errors.expiry}
              />
            )}
          />
        </Field>
        <Field label="CVV" required htmlFor={`${id}-ccv`} hint={cvvHint(brand)} error={errors.ccv?.message}>
          <Controller
            control={control}
            name="ccv"
            render={({ field }) => (
              <TextInput
                id={`${id}-ccv`}
                ref={field.ref}
                inputMode="numeric"
                autoComplete="cc-csc"
                placeholder={'0'.repeat(cvvLength(brand))}
                maxLength={4}
                value={field.value ?? ''}
                onChange={(event) => field.onChange(event.target.value.replace(/\D/g, '').slice(0, 4))}
                onBlur={field.onBlur}
                invalid={!!errors.ccv}
              />
            )}
          />
        </Field>
      </FormRow>
      <Field
        label="Nome impresso no cartão"
        required
        htmlFor={`${id}-name`}
        error={errors.holderName?.message}
      >
        <Controller
          control={control}
          name="holderName"
          render={({ field }) => (
            <TextInput
              id={`${id}-name`}
              ref={field.ref}
              autoComplete="cc-name"
              maxLength={100}
              value={field.value ?? ''}
              onChange={(event) => field.onChange(event.target.value)}
              onBlur={field.onBlur}
              invalid={!!errors.holderName}
            />
          )}
        />
      </Field>
      <div className="space-y-4 border-t pt-4">
        <div>
          <p className="m-0 text-sm font-normal">Titular do cartão</p>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">
            A operadora pede esses dados para aprovar a compra.
          </p>
        </div>
        <FormRow>
          <Field
            label="CPF ou CNPJ do titular"
            required
            htmlFor={`${id}-doc`}
            error={errors.document?.message}
          >
            <Controller
              control={control}
              name="document"
              render={({ field }) => (
                <MaskedInput
                  id={`${id}-doc`}
                  ref={field.ref}
                  mask="cpfCnpj"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={!!errors.document}
                />
              )}
            />
          </Field>
          <Field label="Celular" required htmlFor={`${id}-phone`} error={errors.phone?.message}>
            <Controller
              control={control}
              name="phone"
              render={({ field }) => (
                <MaskedInput
                  id={`${id}-phone`}
                  ref={field.ref}
                  mask="phone"
                  autoComplete="tel-national"
                  leadingIcon={<span className="text-sm text-muted-foreground">+55</span>}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={!!errors.phone}
                />
              )}
            />
          </Field>
        </FormRow>
        <FormRow>
          <Field label="CEP" required htmlFor={`${id}-cep`} error={errors.postalCode?.message}>
            <Controller
              control={control}
              name="postalCode"
              render={({ field }) => (
                <MaskedInput
                  id={`${id}-cep`}
                  ref={field.ref}
                  mask="cep"
                  autoComplete="postal-code"
                  placeholder="00000-000"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={!!errors.postalCode}
                />
              )}
            />
          </Field>
          <Field
            label="Número do endereço"
            required
            htmlFor={`${id}-num`}
            error={errors.addressNumber?.message}
          >
            <TextInput
              id={`${id}-num`}
              maxLength={20}
              {...register('addressNumber')}
              invalid={!!errors.addressNumber}
            />
          </Field>
        </FormRow>
      </div>
      <SecureCardNote />
    </fieldset>
  );
}

/**
 * Pagamento com cartão de uma fatura já emitida (assinatura em aberto, renovação, pro-rata): o mesmo formulário do
 * checkout, com o botão de pagar e o resultado.
 */
export function CardPaymentPanel({
  invoice,
  holder,
  email,
  onPaid,
  onBusy,
}: {
  invoice: PlanInvoice;
  holder?: CardHolderDefaults;
  email?: string | null;
  onPaid?: (result: CardPaymentResult) => void;
  /** Pagamento em andamento: quem abriu o painel trava a troca de forma e o fechamento até a resposta. */
  onBusy?: (busy: boolean) => void;
}) {
  const form = useCardForm(holder);
  const { pay, paying, notice } = useCardPayment(form);
  const [result, setResult] = useState<CardPaymentResult | null>(null);
  const refused = useReviewRefused(invoice.status);
  useEffect(() => onBusy?.(paying), [paying, onBusy]);
  if (result?.outcome === 'PAID') return <PaidBanner invoice={result.invoice} card />;
  if (result?.outcome === 'ANALYSIS' && !refused) return <ReviewBanner />;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (paying) return;
        void (async () => {
          if (!(await validateCard(form))) return;
          const paid = await pay(invoice.id, email);
          if (paid) {
            setResult(paid);
            onPaid?.(paid);
          }
        })();
      }}
    >
      {!paying && !notice && <FailureBanner invoice={invoice} />}
      <CardNoticeBanner notice={notice} />
      <CardPaymentFields form={form} disabled={paying} />
      <Button type="submit" block size="lg" icon={<Icon name="lock" />} loading={paying}>
        Pagar {money(invoice.value)}
      </Button>
    </form>
  );
}
