import { ErrorCard } from '@/components/ErrorCard';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Badge,
  Button,
  Checkbox,
  DateInput,
  DescriptionList,
  Field,
  FormRow,
  Icon,
  Modal,
  MoneyInput,
  PercentInput,
  Spinner,
  Textarea,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { CHARGE_INVOICE_STATUS_LABEL, chargeInvoiceSchema, formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import type { ChargeInvoiceView, ChargeRow, MunicipalService } from './api';

const TAXES = [
  ['iss', 'ISS'],
  ['pis', 'PIS'],
  ['cofins', 'COFINS'],
  ['csll', 'CSLL'],
  ['inss', 'INSS'],
  ['ir', 'IR'],
] as const;
type TaxKey = (typeof TAXES)[number][0];
export const INVOICE_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  AUTHORIZED: 'success',
  SCHEDULED: 'info',
  PROCESSING_CANCELLATION: 'warning',
  CANCELED: 'neutral',
  CANCELLATION_DENIED: 'warning',
  ERROR: 'danger',
};

/** Emitir nota fiscal (NFS-e) da cobrança pelo provedor da conta; mostra a nota já emitida/agendada quando houver. */
export function InvoiceModal({
  accountId,
  charge,
  onClose,
  onSaved,
  review,
}: {
  accountId: string;
  charge: ChargeRow;
  onClose: () => void;
  onSaved?: () => void;
  review?: { label: string; onSkip: () => void };
}) {
  const view = useQuery({
    queryKey: ['financial', 'charges', 'invoice', charge.id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ChargeInvoiceView>(`/financial/charges/${charge.id}/invoice`, { accountId }, { signal }),
  });
  const v = view.data;
  return v && v.canIssue ? (
    <InvoiceForm
      accountId={accountId}
      charge={charge}
      view={v}
      onClose={onClose}
      onSaved={onSaved}
      review={review}
    />
  ) : (
    <Modal
      open
      onClose={onClose}
      title="Nota fiscal"
      size="medium"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          {review && <Button onClick={review.onSkip}>Próxima cobrança</Button>}
        </>
      }
    >
      {review && <p className="text-sm text-muted-foreground">{review.label}</p>}
      {view.isError ? (
        <ErrorCard error={view.error} onRetry={() => view.refetch()} />
      ) : !v ? (
        <Spinner />
      ) : !v.invoice ? (
        <p>Esta cobrança não possui nota fiscal e não está disponível para emissão.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <DescriptionList
            items={[
              ['Cliente', charge.customerName],
              [
                'Situação',
                <Badge key="s" tone={INVOICE_TONE[v.invoice.status] ?? 'neutral'}>
                  {CHARGE_INVOICE_STATUS_LABEL[v.invoice.status] ?? v.invoice.status}
                </Badge>,
              ],
              ['Número', v.invoice.number ?? '—'],
              ['Data de emissão', date(v.invoice.effectiveDate)],
              ['Valor', v.invoice.value !== null ? formatBRL(v.invoice.value) : '—'],
              ...(v.invoice.statusDescription
                ? [['Observação do provedor', v.invoice.statusDescription] as [string, string]]
                : []),
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {v.invoice.pdfUrl && (
              <Button
                variant="outline"
                size="sm"
                icon={<Icon name="download" />}
                onClick={() => window.open(v.invoice!.pdfUrl!, '_blank', 'noopener')}
              >
                Baixar PDF
              </Button>
            )}
            {v.invoice.xmlUrl && (
              <Button
                variant="outline"
                size="sm"
                icon={<Icon name="brackets-curly" />}
                onClick={() => window.open(v.invoice!.xmlUrl!, '_blank', 'noopener')}
              >
                Baixar XML
              </Button>
            )}
          </div>
          {v.invoice.status === 'SCHEDULED' && (
            <p className="m-0 text-sm text-muted-foreground">
              Cancelamentos e alterações são feitos no painel do provedor.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

function InvoiceForm({
  accountId,
  charge,
  view,
  onClose,
  onSaved,
  review,
}: {
  accountId: string;
  charge: ChargeRow;
  view: ChargeInvoiceView;
  onClose: () => void;
  onSaved?: () => void;
  review?: { label: string; onSkip: () => void };
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { errors, validate, apiError, clear } = useFormErrors();
  const [service, setService] = useState<AcOption | null>(null);
  const [serviceDescription, setServiceDescription] = useState(view.defaults.serviceDescription);
  const [value, setValue] = useState<string | null>(view.defaults.value);
  const [deductions, setDeductions] = useState<string | null>('0.00');
  const [effectiveDate, setEffectiveDate] = useState<string | null>(view.defaults.effectiveDate);
  const [observations, setObservations] = useState('');
  const [retainIss, setRetainIss] = useState(false);
  const [taxes, setTaxes] = useState<Record<TaxKey, string | null>>({
    iss: '0.00',
    pis: '0.00',
    cofins: '0.00',
    csll: '0.00',
    inss: '0.00',
    ir: '0.00',
  });
  const editor = useEditorGuard(
    { service, serviceDescription, value, deductions, effectiveDate, observations, retainIss, taxes },
    false,
  );
  useEffect(() => {
    const iss = service?.issTax;
    if (typeof iss === 'number') setTaxes((t) => ({ ...t, iss: iss.toFixed(2) }));
  }, [service]);

  const save = useMutation({
    mutationFn: (body: unknown) =>
      api.post<{ status: string }>(`/financial/charges/${charge.id}/invoice`, body),
    onMutate: () => toast.loading('Enviando nota fiscal ao provedor…'),
    onSuccess: (r, _v, id) => {
      editor.commit();
      // Fora de "autorizada", o provedor só aceitou o pedido: a emissão ainda depende dele.
      if (r.status === 'AUTHORIZED') toast.success('Nota fiscal emitida.', { id });
      else toast.info('Nota fiscal agendada no provedor.', { id });
      qc.invalidateQueries({ queryKey: ['financial', 'charges'] });
      onSaved?.();
      onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const submit = () => {
    const body = validate(chargeInvoiceSchema, {
      accountId,
      serviceDescription,
      observations,
      value: value ?? '',
      deductions: deductions ?? '0',
      effectiveDate: effectiveDate ?? '',
      municipalServiceId: service?.id ?? null,
      municipalServiceName: service?.label ?? '',
      taxes: { retainIss, ...Object.fromEntries(TAXES.map(([k]) => [k, Number(taxes[k] ?? 0)])) },
    });
    if (body) save.mutate(body);
  };
  const loadServices = async (q: string): Promise<AcOption[]> => {
    const list = await api.get<MunicipalService[]>('/financial/charges/municipal-services', { accountId, q });
    return list.map((s) => ({ id: s.id, label: s.description, issTax: s.issTax ?? null }));
  };
  const requestClose = () => editor.close(onClose);

  return (
    <Modal
      open
      onClose={requestClose}
      title="Emitir nota fiscal"
      description={`Cobrança de ${charge.customerName} — ${formatBRL(charge.value)}`}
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
          <Button loading={save.isPending} onClick={submit}>
            Emitir nota fiscal
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {review && <p className="m-0 text-sm text-muted-foreground">{review.label}</p>}
        <Field label="Serviço municipal" required error={errors.municipalServiceName} htmlFor="nf-service">
          <Autocomplete
            id="nf-service"
            value={service}
            onChange={(s) => (clear('municipalServiceName'), setService(s))}
            load={loadServices}
            placeholder="Busque pelo código ou nome do serviço"
            invalid={!!errors.municipalServiceName}
          />
        </Field>
        <Field label="Descrição dos serviços" required error={errors.serviceDescription} htmlFor="nf-desc">
          <Textarea
            id="nf-desc"
            rows={3}
            value={serviceDescription}
            onChange={(e) => (clear('serviceDescription'), setServiceDescription(e.target.value))}
            invalid={!!errors.serviceDescription}
          />
        </Field>
        <FormRow cols={3}>
          <Field label="Valor da nota" required error={errors.value} htmlFor="nf-value">
            <MoneyInput
              id="nf-value"
              value={value}
              onChange={(v) => (clear('value'), setValue(v))}
              invalid={!!errors.value}
            />
          </Field>
          <Field
            label="Deduções"
            error={errors.deductions}
            htmlFor="nf-ded"
            hint="Alteram apenas a base de cálculo do ISS."
          >
            <MoneyInput
              id="nf-ded"
              value={deductions}
              onChange={(v) => (clear('deductions'), setDeductions(v))}
              invalid={!!errors.deductions}
            />
          </Field>
          <Field
            label="Data de emissão"
            required
            error={errors.effectiveDate}
            hint="Com data futura, a nota fica agendada."
          >
            <DateInput
              value={effectiveDate}
              onChange={(v) => (clear('effectiveDate'), setEffectiveDate(v))}
              invalid={!!errors.effectiveDate}
              aria-label="Data de emissão"
            />
          </Field>
        </FormRow>
        <h3 className="mt-2 mb-0 text-base">Impostos</h3>
        <Checkbox
          checked={retainIss}
          onCheckedChange={(v) => setRetainIss(v === true)}
          label="Reter ISS (o tomador recolhe o imposto)"
        />
        <FormRow cols={3}>
          {TAXES.map(([k, label]) => (
            <Field key={k} label={label} error={errors[`taxes.${k}`]} htmlFor={`nf-${k}`}>
              <PercentInput
                id={`nf-${k}`}
                value={taxes[k]}
                onChange={(v) => (clear(`taxes.${k}`), setTaxes((t) => ({ ...t, [k]: v })))}
                invalid={!!errors[`taxes.${k}`]}
              />
            </Field>
          ))}
        </FormRow>
        <Field
          label="Observações"
          error={errors.observations}
          htmlFor="nf-obs"
          counter={{ value: observations.length, max: 1000 }}
        >
          <Textarea
            id="nf-obs"
            rows={2}
            maxLength={1000}
            value={observations}
            onChange={(e) => (clear('observations'), setObservations(e.target.value))}
          />
        </Field>
      </div>
    </Modal>
  );
}
