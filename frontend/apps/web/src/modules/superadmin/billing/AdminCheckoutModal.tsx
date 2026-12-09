import { effectivePlanPromo } from '@orvya/shared';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { DescriptionList, Field, FormModal, MaskedInput, Select, TextInput, useToast } from '@orvya/ui';
import {
  checkoutSchema,
  DEFAULT_BILLING_TYPE,
  planBillingType,
  type BillingType,
  type CheckoutPreview,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date, money } from '@/lib/format';
import { ErrorCard } from '../ui';
import { BILLING_TYPE_OPTIONS, type PlanAdmin } from './shared';

/** A mesma contratação administrativa, com prévia e retomada, a partir do escritório. */
export function AdminCheckoutModal({
  subscriptionId,
  tenant,
  currentPlan,
  currentBillingType,
  onClose,
  onDone,
}: {
  subscriptionId: string;
  tenant: { name: string; document: string | null; email: string | null };
  currentPlan?: string;
  /** Forma de pagamento já gravada na assinatura (pré-seleção). */
  currentBillingType?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [planCode, setPlanCode] = useState('');
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [billingType, setBillingType] = useState<BillingType>(
    currentBillingType ? planBillingType(currentBillingType) : DEFAULT_BILLING_TYPE,
  );
  const [document, setDocument] = useState(tenant.document ?? '');
  const [email, setEmail] = useState(tenant.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const base = `/superadmin/subscriptions/${subscriptionId}/checkout`;
  const plans = useQuery({
    queryKey: ['sa', 'plans', 'active'],
    queryFn: () => api.get<PlanAdmin[]>('/superadmin/plans', { active: 'true' }),
  });
  useEffect(() => {
    if (!plans.data || planCode) return;
    const paid = plans.data.filter((plan) =>
      plan.prices.some((price) => Number(effectivePlanPromo(price) ?? price.value) > 0),
    );
    setPlanCode(
      paid.find((plan) => plan.code === currentPlan)?.code ?? paid[0]?.code ?? plans.data[0]?.code ?? '',
    );
  }, [plans.data, currentPlan, planCode]);
  const plan = plans.data?.find((plan) => plan.code === planCode);
  useEffect(() => {
    if (plan && !plan.prices.some((price) => price.cycle === cycle))
      setCycle(plan.prices[0]?.cycle ?? 'MONTHLY');
  }, [plan, cycle]);
  const preview = useQuery({
    queryKey: ['sa', 'admin-checkout-preview', subscriptionId, planCode, cycle],
    queryFn: () => api.post<CheckoutPreview>(`${base}/preview`, { planCode, cycle }),
    enabled: !!planCode,
    retry: false,
  });
  const save = useMutation({
    mutationFn: async () => {
      const parsed = checkoutSchema.safeParse({
        planCode,
        cycle,
        billingType,
        quoteToken: preview.data?.quoteToken,
        customer: { name: tenant.name, cpfCnpj: document, email },
      });
      if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join(' '));
      return api.post<{
        invoice: { id: string } | null;
        emailQueued?: boolean;
        subscription: { status: string };
      }>(base, parsed.data);
    },
    onMutate: () => {
      setError(null);
      return toast.loading('Preparando contratação…');
    },
    onSuccess: (result, _v, id) => {
      result.subscription.status === 'ACTIVE' && !result.invoice
        ? toast.success('Plano ativado sem cobrança.', { id })
        : result.invoice
          ? toast.success('Cobrança emitida. Aguardando pagamento; o aviso foi colocado na fila de e-mail.', {
              id,
            })
          : toast.warning('Emissão em verificação. Acompanhe a mesma contratação no escritório.', { id });
      onDone();
      onClose();
    },
    onError: (e, _v, id) => {
      setError(errorMessage(e));
      toast.error(errorMessage(e), { id });
      void preview.refetch();
    },
  });
  return (
    <FormModal
      open
      title="Enviar contratação"
      confirmLabel="Criar e enviar cobrança"
      onClose={onClose}
      onConfirm={() => save.mutate()}
      loading={save.isPending}
      disabled={
        !preview.data ||
        preview.isFetching ||
        preview.isError ||
        (preview.data.mode === 'DISCONNECTED' && Number(preview.data.value) > 0)
      }
    >
      <p>
        Escritório <strong>{tenant.name}</strong>. O pagamento será acompanhado nesta mesma assinatura.
      </p>
      <Field label="Plano comercial">
        <Select
          aria-label="Plano comercial"
          value={planCode}
          onChange={(e) => setPlanCode(e.target.value)}
          options={(plans.data ?? []).map((plan) => ({ value: plan.code, label: plan.name }))}
        />
      </Field>
      <Field label="Ciclo">
        <Select
          aria-label="Ciclo"
          value={cycle}
          onChange={(e) => setCycle(e.target.value as 'MONTHLY' | 'YEARLY')}
          options={(plan?.prices ?? []).map((price) => ({
            value: price.cycle,
            label: price.cycle === 'MONTHLY' ? 'Mensal' : 'Anual',
          }))}
        />
      </Field>
      <Field label="Forma de pagamento" required hint="Vale para todas as faturas do plano.">
        <Select
          aria-label="Forma de pagamento"
          value={billingType}
          onChange={(e) => setBillingType(e.target.value as BillingType)}
          options={BILLING_TYPE_OPTIONS}
        />
      </Field>
      <Field label="CPF/CNPJ para cobrança" required>
        <MaskedInput
          aria-label="CPF/CNPJ para cobrança"
          mask="cpfCnpj"
          value={document}
          onChange={setDocument}
        />
      </Field>
      <Field label="E-mail do responsável" required>
        <TextInput
          aria-label="E-mail do responsável"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      {plans.isError && <ErrorCard error={plans.error} onRetry={plans.refetch} />}
      {preview.isError && <ErrorCard error={preview.error} onRetry={preview.refetch} />}
      {preview.data && (
        <DescriptionList
          items={[
            ['Valor contratado', money(preview.data.value)],
            ['Primeiro vencimento', date(preview.data.dueDate)],
            [
              'Ambiente',
              preview.data.mode === 'PRODUCTION'
                ? 'Produção'
                : preview.data.mode === 'DISCONNECTED'
                  ? 'Cobrança desconectada — reconecte em Integrações'
                  : 'Testes financeiros',
            ],
          ]}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </FormModal>
  );
}
