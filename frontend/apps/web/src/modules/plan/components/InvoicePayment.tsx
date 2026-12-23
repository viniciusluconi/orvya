import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, CopyButton, Dropdown, Icon, Modal, Skeleton, Textarea } from '@orvya/ui';
import { INVOICE_OPEN, INVOICE_PAID, isBillingType, planBillingType, type BillingType } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { ErrorCard } from '@/components/ErrorCard';
import type { PlanInvoice } from '../shared';
import { CardPaymentPanel, PaidBanner, ReviewBanner, type CardHolderDefaults } from './CardPayment';
import { PaymentMethods } from './PaymentMethods';

/**
 * Forma de pagamento da fatura: a própria forma da fatura ou, quando ela é paga na página do provedor (`UNDEFINED`,
 * cartão e faturas legadas), a forma escolhida para o plano. A fatura não oferece escolha de forma.
 */
export function invoicePayMethod(
  invoice: Pick<PlanInvoice, 'billingType'>,
  preferred?: string | null,
): BillingType {
  return isBillingType(invoice.billingType) ? invoice.billingType : planBillingType(preferred);
}

/** Situação que a fatura alcançou com a janela de pagamento aberta; nula enquanto ainda dá para pagar. */
function settledBody(invoice: PlanInvoice, method?: BillingType) {
  if ((INVOICE_PAID as readonly string[]).includes(invoice.status))
    return <PaidBanner invoice={invoice} card={method === 'CREDIT_CARD'} />;
  if (invoice.status === 'AWAITING_RISK_ANALYSIS') return <ReviewBanner />;
  if (!(INVOICE_OPEN as readonly string[]).includes(invoice.status))
    return (
      <Banner tone="info" title="Fatura atualizada">
        Esta fatura não está mais em aberto. Confira a situação dela em Faturas e pagamentos.
      </Banner>
    );
  return null;
}

/** A mesma hierarquia de ações no histórico, resumo da assinatura e confirmação do checkout. */
export function InvoicePayment({
  invoice,
  preferred,
  onPix,
  onPay,
  compact = false,
}: {
  invoice: PlanInvoice;
  /** Forma de pagamento do plano (assinatura). */
  preferred?: string | null;
  onPix: (id: string) => void;
  /** Pagamento dentro do Orvya (cartão, Pix ou boleto); sem ele, "Pagar fatura" abre a página do provedor. */
  onPay?: (invoice: PlanInvoice) => void;
  compact?: boolean;
}) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = (INVOICE_OPEN as readonly string[]).includes(invoice.status);
  const analyzing = invoice.status === 'AWAITING_RISK_ANALYSIS';
  const method = invoicePayMethod(invoice, preferred);
  const canPix = open && !analyzing && method === 'PIX';
  const canSlip = open && !analyzing && method === 'BOLETO' && !!invoice.bankSlipUrl;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {onPay && open && !analyzing ? (
        <Button size="sm" icon={<Icon name="money-bill" />} onClick={() => onPay(invoice)}>
          Pagar fatura
        </Button>
      ) : (
        invoice.invoiceUrl && (
          <Button
            size="sm"
            variant={open && !analyzing ? 'default' : 'outline'}
            icon={<Icon name="external-link" />}
            onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}
          >
            {open && !analyzing ? 'Pagar fatura' : 'Ver fatura'}
          </Button>
        )
      )}
      {compact && (canPix || canSlip) && (
        <Dropdown
          align="end"
          trigger={(props) => (
            <Button
              {...props}
              ref={(element) => {
                props.ref.current = element;
                trigger.current = element;
              }}
              variant="ghost"
              size="icon-sm"
              aria-label="Mais opções da fatura"
            >
              <Icon name="ellipsis-v" />
            </Button>
          )}
          items={[
            {
              label: 'PIX copia e cola',
              icon: <Icon name="qrcode" />,
              hidden: !canPix,
              onClick: () => {
                trigger.current?.focus({ preventScroll: true });
                onPix(invoice.id);
              },
            },
            {
              label: '2ª via boleto',
              icon: <Icon name="file-alt" />,
              hidden: !canSlip,
              onClick: () => {
                trigger.current?.focus({ preventScroll: true });
                window.open(invoice.bankSlipUrl!, '_blank', 'noopener,noreferrer');
              },
            },
          ]}
        />
      )}
      {!compact && canSlip && (
        <Button
          size="sm"
          variant="outline"
          icon={<Icon name="file-alt" />}
          onClick={() => window.open(invoice.bankSlipUrl!, '_blank', 'noopener,noreferrer')}
        >
          2ª via boleto
        </Button>
      )}
      {!compact && canPix && (
        <Button size="sm" variant="outline" icon={<Icon name="qrcode" />} onClick={() => onPix(invoice.id)}>
          PIX copia e cola
        </Button>
      )}
      {analyzing && !compact && (
        <span className="text-xs text-muted-foreground">Aguarde a análise do pagamento.</span>
      )}
    </div>
  );
}

export function PixModal({
  invoiceId,
  onClose,
  scope = 'tenant',
  invoice,
}: {
  invoiceId: string;
  onClose: () => void;
  /** Fatura relida enquanto a janela está aberta: paga, a confirmação toma o lugar do código. */
  invoice?: PlanInvoice;
  scope?: 'tenant' | 'platform';
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title="PIX copia e cola"
      size="narrow"
      footer={
        <Button variant="outline" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      {(invoice && settledBody(invoice)) ?? <PixPanel invoiceId={invoiceId} scope={scope} />}
    </Modal>
  );
}

/** QR Code e código copia e cola do PIX, usados no modal e no pagamento dentro do checkout. */
export function PixPanel({
  invoiceId,
  scope = 'tenant',
}: {
  invoiceId: string;
  scope?: 'tenant' | 'platform';
}) {
  const prefix = scope === 'platform' ? '/superadmin/invoices' : '/subscription/invoices';
  const q = useQuery({
    queryKey: [scope === 'platform' ? 'sa' : 'subscription', 'pix', invoiceId],
    queryFn: ({ signal }) =>
      api.get<{ payload: string; encodedImage: string | null; expirationDate: string | null }>(
        `${prefix}/${invoiceId}/pix`,
        undefined,
        { signal },
      ),
    staleTime: 0,
  });
  const expiresAt = q.data?.expirationDate ? new Date(q.data.expirationDate).getTime() : NaN;
  // Reavalia ao vencer o código com a página aberta: sem isso o QR expirado continuaria oferecido como válido.
  const [, setTick] = useState(0);
  useEffect(() => {
    const wait = expiresAt - Date.now();
    if (!Number.isFinite(wait) || wait <= 0 || wait > 2_147_000_000) return;
    const timer = window.setTimeout(() => setTick((value) => value + 1), wait + 500);
    return () => window.clearTimeout(timer);
  }, [expiresAt]);
  const expired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
  if (q.isLoading) return <Skeleton height={260} />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (expired)
    return (
      <Banner
        tone="warning"
        title="Código PIX expirado"
        action={
          <Button size="sm" onClick={() => q.refetch()}>
            Atualizar código
          </Button>
        }
      >
        Atualize para consultar um código válido.
      </Banner>
    );
  return (
    <div className="flex flex-col items-center gap-4">
      {q.data?.encodedImage && (
        <div className="rounded-lg bg-white p-3">
          <img
            src={`data:image/png;base64,${q.data.encodedImage}`}
            alt="QR Code PIX da fatura"
            className="size-52 max-w-full"
          />
        </div>
      )}
      <label className="w-full text-sm font-normal">
        Código PIX
        <Textarea
          readOnly
          value={q.data?.payload ?? ''}
          rows={3}
          className="mt-2 break-all font-mono text-xs"
        />
      </label>
      <CopyButton
        block
        variant="default"
        disabled={!q.data?.payload}
        text={q.data?.payload}
        label="Copiar código"
        message="Código PIX copiado."
      />
      {q.data?.expirationDate && (
        <p className="text-xs text-muted-foreground">Válido até {date(q.data.expirationDate)}</p>
      )}
      <p className="text-center text-xs leading-5 text-muted-foreground">
        {scope === 'platform'
          ? 'A situação da fatura muda quando o provedor confirmar o pagamento.'
          : 'A confirmação aparece aqui automaticamente.'}
      </p>
    </div>
  );
}

/** Linha digitável e PDF do boleto, sem sair da plataforma. `activates`: é a contratação, e o pagamento ativa o plano. */
export function BoletoPanel({ invoice, activates = false }: { invoice: PlanInvoice; activates?: boolean }) {
  const q = useQuery({
    queryKey: ['subscription', 'boleto', invoice.id],
    queryFn: ({ signal }) =>
      api.get<{ identificationField: string; bankSlipUrl: string | null; dueDate: string }>(
        `/subscription/invoices/${invoice.id}/boleto`,
        undefined,
        { signal },
      ),
    retry: false,
  });
  const slipUrl = q.data?.bankSlipUrl ?? invoice.bankSlipUrl;
  return (
    <div className="space-y-4">
      {q.isLoading ? (
        <Skeleton height={96} />
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} title="Linha digitável indisponível." />
      ) : (
        <>
          <label className="block text-sm font-normal">
            Linha digitável
            <Textarea
              readOnly
              value={q.data?.identificationField ?? ''}
              rows={2}
              className="mt-2 break-all font-mono text-xs"
            />
          </label>
          <CopyButton
            block
            variant="default"
            disabled={!q.data?.identificationField}
            text={q.data?.identificationField}
            label="Copiar linha digitável"
            message="Linha digitável copiada."
          />
        </>
      )}
      {slipUrl && (
        <Button
          block
          variant="outline"
          icon={<Icon name="file-alt" />}
          onClick={() => window.open(slipUrl, '_blank', 'noopener,noreferrer')}
        >
          Baixar boleto em PDF
        </Button>
      )}
      <p className="text-center text-xs leading-5 text-muted-foreground">
        Vencimento em {date(q.data?.dueDate ?? invoice.dueDate)}. A compensação do boleto pode levar até 3
        dias úteis; {activates ? 'o plano é ativado' : 'a fatura é baixada'} automaticamente em seguida.
      </p>
    </div>
  );
}

/**
 * Pagamento da fatura dentro da plataforma, na forma escolhida para o plano. PIX e boleto aparecem aqui; o cartão
 * também é digitado aqui (`cardInApp`) e segue direto para o Asaas, sem tokenização e sem ser guardado pelo Orvya.
 * Sem `cardInApp` (API anterior ao pagamento com cartão no Orvya), o cartão vai para a página segura do provedor.
 */
export function InvoicePaymentPanel({
  invoice,
  preferred,
  cardInApp = false,
  holder,
  email,
}: {
  invoice: PlanInvoice;
  preferred?: string | null;
  cardInApp?: boolean;
  holder?: CardHolderDefaults;
  email?: string | null;
}) {
  const chosen = invoicePayMethod(invoice, preferred);
  const method = chosen === 'CREDIT_CARD' && !cardInApp && !invoice.invoiceUrl ? undefined : chosen;
  if (invoice.status === 'AWAITING_RISK_ANALYSIS')
    return (
      <Banner tone="info" title="Pagamento em análise">
        O provedor está analisando o pagamento. Assim que for aprovado, o plano é ativado automaticamente.
      </Banner>
    );
  if (!method)
    return invoice.invoiceUrl ? (
      <Button
        block
        icon={<Icon name="external-link" />}
        onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}
      >
        Pagar fatura
      </Button>
    ) : null;
  return (
    <div className="space-y-5">
      {method === 'PIX' && <PixPanel invoiceId={invoice.id} />}
      {method === 'BOLETO' && <BoletoPanel invoice={invoice} activates />}
      {method === 'CREDIT_CARD' && cardInApp && (
        <CardPaymentPanel invoice={invoice} holder={holder} email={email} />
      )}
      {method === 'CREDIT_CARD' && !cardInApp && (
        <div className="space-y-4 text-center">
          <p className="flex items-start gap-2 rounded-lg border bg-muted/30 p-4 text-left text-sm leading-6 text-muted-foreground">
            <Icon name="lock" size="sm" className="mt-0.5 shrink-0" />
            Você informará os dados do cartão diretamente no ambiente seguro do Asaas. O Orvya não recebe nem
            armazena o número do cartão.
          </p>
          <Button
            block
            icon={<Icon name="credit-card" />}
            onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}
          >
            Pagar com cartão
          </Button>
          <p className="text-xs leading-5 text-muted-foreground">
            A página de pagamento abre em uma nova aba. Volte aqui: o status é atualizado automaticamente.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Formas que a fatura aceita no Orvya: cartão sempre (a API libera a cobrança para cartão antes de pagar); PIX e boleto
 * conforme a forma em que ela foi emitida (`UNDEFINED` aceita os dois).
 */
export function invoiceMethods(invoice: Pick<PlanInvoice, 'billingType'>, cardInApp: boolean): BillingType[] {
  const type = invoice.billingType;
  const any = !type || type === 'UNDEFINED';
  return [
    ...(cardInApp ? (['CREDIT_CARD'] as const) : []),
    ...(any || type === 'PIX' ? (['PIX'] as const) : []),
    ...(any || type === 'BOLETO' ? (['BOLETO'] as const) : []),
  ];
}

/** "Pagar fatura" dentro do Orvya: a forma do plano já vem marcada e as demais aceitas pela fatura ficam ao lado. */
export function InvoicePayModal({
  invoice,
  preferred,
  cardInApp,
  holder,
  email,
  onClose,
}: {
  invoice: PlanInvoice;
  preferred?: string | null;
  cardInApp: boolean;
  holder?: CardHolderDefaults;
  email?: string | null;
  onClose: () => void;
}) {
  const methods = invoiceMethods(invoice, cardInApp);
  const preferredMethod = invoicePayMethod(invoice, preferred);
  const [method, setMethod] = useState<BillingType | undefined>(
    methods.includes(preferredMethod) ? preferredMethod : methods[0],
  );
  // Com o cartão em andamento, trocar de forma ou fechar perderia a recusa e ofereceria pagar a mesma fatura de novo. A
  // fatura baixada antes da resposta também espera por ela: é o formulário do cartão que destrava a janela.
  const [busy, setBusy] = useState(false);
  const editor = useEditorGuard('', busy);
  const close = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={() => void close()}
      title="Pagar fatura"
      description={`${money(invoice.value)} · vencimento em ${date(invoice.dueDate)}`}
      size="medium"
      footer={
        <Button variant="outline" disabled={busy} onClick={() => void close()}>
          Fechar
        </Button>
      }
    >
      {(!busy && settledBody(invoice, method)) || (
        <div className="space-y-5">
          {methods.length > 1 && method && (
            <PaymentMethods value={method} onChange={setMethod} options={methods} disabled={busy} />
          )}
          {method === 'CREDIT_CARD' && (
            <CardPaymentPanel invoice={invoice} holder={holder} email={email} onBusy={setBusy} />
          )}
          {method === 'PIX' && <PixPanel invoiceId={invoice.id} />}
          {method === 'BOLETO' && <BoletoPanel invoice={invoice} />}
          {!method && invoice.invoiceUrl && (
            <Button
              block
              icon={<Icon name="external-link" />}
              onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}
            >
              Abrir fatura
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
