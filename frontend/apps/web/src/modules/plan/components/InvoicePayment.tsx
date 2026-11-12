import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Dropdown, Icon, Modal, Skeleton, Textarea, useToast } from '@orvya/ui';
import { INVOICE_OPEN, isBillingType, planBillingType, type BillingType } from '@orvya/shared';
import { api } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { date, money } from '@/lib/format';
import { ErrorCard } from '@/components/ErrorCard';
import type { PlanInvoice } from '../shared';
import { CardPaymentPanel, type CardHolderDefaults } from './CardPayment';
import { PaymentMethods } from './PaymentMethods';

/**
 * Forma de pagamento da fatura: a própria forma da fatura ou, quando ela é paga na página do provedor (`UNDEFINED`,
 * cartão e faturas legadas), a forma escolhida para o plano. A fatura não oferece escolha de forma.
 */
export function invoicePayMethod(invoice: Pick<PlanInvoice, 'billingType'>, preferred?: string | null): BillingType {
  return isBillingType(invoice.billingType) ? invoice.billingType : planBillingType(preferred);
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
        <Button size="sm" icon={<Icon name="payments" />} onClick={() => onPay(invoice)}>
          Pagar fatura
        </Button>
      ) : (
        invoice.invoiceUrl && (
          <Button
            size="sm"
            variant={open && !analyzing ? 'default' : 'outline'}
            icon={<Icon name="open_in_new" />}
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
              <Icon name="more_vert" />
            </Button>
          )}
          items={[
            {
              label: 'PIX copia e cola',
              icon: <Icon name="qr_code" />,
              hidden: !canPix,
              onClick: () => {
                trigger.current?.focus({ preventScroll: true });
                onPix(invoice.id);
              },
            },
            {
              label: '2ª via boleto',
              icon: <Icon name="description" />,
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
          icon={<Icon name="description" />}
          onClick={() => window.open(invoice.bankSlipUrl!, '_blank', 'noopener,noreferrer')}
        >
          2ª via boleto
        </Button>
      )}
      {!compact && canPix && (
        <Button
          size="sm"
          variant="outline"
          icon={<Icon name="qr_code" />}
          onClick={() => onPix(invoice.id)}
        >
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
}: {
  invoiceId: string;
  onClose: () => void;
  scope?: 'tenant' | 'platform';
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title="PIX copia e cola"
      description="Abra o aplicativo do seu banco para concluir o pagamento."
      width={480}
      footer={
        <Button variant="outline" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <PixPanel invoiceId={invoiceId} scope={scope} />
    </Modal>
  );
}

/** QR Code e código copia e cola do PIX, usados no modal e no pagamento dentro do checkout. */
export function PixPanel({ invoiceId, scope = 'tenant' }: { invoiceId: string; scope?: 'tenant' | 'platform' }) {
  const toast = useToast();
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
      <Button
        block
        disabled={!q.data?.payload}
        icon={<Icon name="content_copy" />}
        onClick={() => copyText(q.data?.payload ?? '', toast, 'Código PIX copiado.')}
      >
        Copiar código
      </Button>
      {q.data?.expirationDate && (
        <p className="text-xs text-muted-foreground">Válido até {date(q.data.expirationDate)}</p>
      )}
      <p className="text-center text-xs leading-5 text-muted-foreground">
        A confirmação será atualizada automaticamente após o processamento pelo provedor.
      </p>
    </div>
  );
}

/** Linha digitável e PDF do boleto, sem sair da plataforma. */
export function BoletoPanel({ invoice }: { invoice: PlanInvoice }) {
  const toast = useToast();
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
          <Button
            block
            icon={<Icon name="content_copy" />}
            onClick={() => copyText(q.data?.identificationField ?? '', toast, 'Linha digitável copiada.')}
          >
            Copiar linha digitável
          </Button>
        </>
      )}
      {slipUrl && (
        <Button
          block
          variant="outline"
          icon={<Icon name="description" />}
          onClick={() => window.open(slipUrl, '_blank', 'noopener,noreferrer')}
        >
          Baixar boleto em PDF
        </Button>
      )}
      <p className="text-center text-xs leading-5 text-muted-foreground">
        Vencimento em {date(q.data?.dueDate ?? invoice.dueDate)}. A compensação do boleto pode levar até 3 dias
        úteis; o plano é ativado automaticamente em seguida.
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
      <Button block icon={<Icon name="open_in_new" />} onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}>
        Pagar fatura
      </Button>
    ) : null;
  return (
    <div className="space-y-5">
      {method === 'PIX' && <PixPanel invoiceId={invoice.id} />}
      {method === 'BOLETO' && <BoletoPanel invoice={invoice} />}
      {method === 'CREDIT_CARD' && cardInApp && <CardPaymentPanel invoice={invoice} holder={holder} email={email} />}
      {method === 'CREDIT_CARD' && !cardInApp && (
        <div className="space-y-4 text-center">
          <p className="flex items-start gap-2 rounded-lg border bg-muted/30 p-4 text-left text-sm leading-6 text-muted-foreground">
            <Icon name="lock" size="sm" className="mt-0.5 shrink-0" />
            Você informará os dados do cartão diretamente no ambiente seguro do Asaas. O Orvya não recebe nem armazena o
            número do cartão.
          </p>
          <Button
            block
            icon={<Icon name="credit_card" />}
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
  const [method, setMethod] = useState<BillingType | undefined>(methods.includes(preferredMethod) ? preferredMethod : methods[0]);
  return (
    <Modal
      open
      onClose={onClose}
      title="Pagar fatura"
      description={`${money(invoice.value)} · vencimento em ${date(invoice.dueDate)}`}
      width={560}
      footer={
        <Button variant="outline" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-5">
        {methods.length > 1 && method && <PaymentMethods value={method} onChange={setMethod} options={methods} />}
        {method === 'CREDIT_CARD' && <CardPaymentPanel invoice={invoice} holder={holder} email={email} />}
        {method === 'PIX' && <PixPanel invoiceId={invoice.id} />}
        {method === 'BOLETO' && <BoletoPanel invoice={invoice} />}
        {!method && invoice.invoiceUrl && (
          <Button block icon={<Icon name="open_in_new" />} onClick={() => window.open(invoice.invoiceUrl!, '_blank', 'noopener,noreferrer')}>
            Abrir fatura
          </Button>
        )}
      </div>
    </Modal>
  );
}
