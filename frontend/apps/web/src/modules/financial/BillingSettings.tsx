import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { billingSettingsSchema, formatBRL } from '@orvya/shared';
import { Button, Card, DescriptionList, Field, Icon, IconButton, Modal, MoneyInput, RadioGroup, RepeatableRows, Skeleton, TextInput, useDraftGuard, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';

const formSchema = billingSettingsSchema.pick({ nextInvoiceNumber: true, taxes: true, simplesNacional: true });
type Billing = z.output<typeof formSchema>;

export function BillingSettings({ readOnly }: { readOnly: boolean }) {
  const billing = useQuery({ queryKey: ['financial', 'billing-settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Billing>('/office/billing-settings', undefined, { signal }) });
  const [editBilling, setEditBilling] = useState(false);
  const b = billing.data;
  return (
    <>
      <Card
        title="Dados do faturamento"
        action={
          <IconButton label="Editar dados do faturamento" variant="ghost" onClick={() => setEditBilling(true)} disabled={!b || readOnly} size="icon-sm">
            <Icon name="edit" />
          </IconButton>
        }
      >
        {billing.isError ? <ErrorCard error={billing.error} onRetry={() => billing.refetch()} /> : !b ? (
          <Skeleton count={3} />
        ) : (
          <DescriptionList
            upper
            items={[
              ...b.taxes.map((t) => ['Imposto', `${t.name} ${String(t.pct).replace('.', ',')}% sobre o valor bruto, mínimo de ${formatBRL(t.minRetention)}`] as [string, string]),
              ['Simples nacional', b.simplesNacional ? 'Sim (retenções não aplicadas)' : 'Não'],
              ['Próxima fatura', String(b.nextInvoiceNumber)],
            ]}
          />
        )}
      </Card>
      {editBilling && b && <BillingModal billing={b} onClose={() => setEditBilling(false)} />}
    </>
  );
}

type BillingFV = z.input<typeof formSchema>;

function BillingModal({ billing, onClose }: { billing: Billing; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { register, control, handleSubmit, setError, formState } = useForm<BillingFV>({
    resolver: zodResolver(formSchema),
    defaultValues: { nextInvoiceNumber: billing.nextInvoiceNumber, taxes: billing.taxes, simplesNacional: billing.simplesNacional },
  });
  const save = useMutation({
    mutationFn: (v: BillingFV) => api.put('/office/billing-settings', v),
    onMutate: () => toast.loading('Salvando dados do faturamento…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Dados do faturamento atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['financial'] });
      qc.invalidateQueries({ queryKey: ['billing'] });
      editor.commit();
      onClose();
    },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const editor = useDraftGuard(formState.isDirty, save.isPending);
  const requestClose = () => editor.close(onClose);
  const err = (p: string) => fieldError(formState.errors, p);
  const submit = handleSubmit((v) => save.mutate(v), onInvalid(toast));
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      width={760}
      title="Editar dados do faturamento"
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button variant="default" loading={save.isPending} type="submit" form={formId}>Salvar</Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={submit}>
        <Field label="Próxima fatura" required htmlFor="b-next" error={err('nextInvoiceNumber')} hint="Número sequencial da próxima fatura emitida.">
          <TextInput id="b-next" type="number" min={1} {...register('nextInvoiceNumber')} invalid={!!err('nextInvoiceNumber')} />
        </Field>
        <h3 style={{ margin: 'var(--space-4) 0 0' }}>Impostos</h3>
        <Controller
          control={control}
          name="taxes"
          render={({ field }) => (
            <RepeatableRows
              items={(field.value ?? []) as { name: string; pct: number | string; minRetention: number | string }[]}
              onChange={field.onChange}
              addLabel="Adicionar imposto"
              empty={() => ({ name: '', pct: '', minRetention: '' })}
              render={(t, up, i) => (
                <div className="grid grid-cols-[minmax(0,1fr)_120px_160px] items-end gap-2 max-[900px]:grid-cols-1">
                  <Field label="Imposto" required error={err(`taxes.${i}.name`)}>
                    <TextInput aria-label="Nome do imposto" value={t.name} onChange={(e) => up({ ...t, name: e.target.value })} invalid={!!err(`taxes.${i}.name`)} />
                  </Field>
                  <Field label="%" required error={err(`taxes.${i}.pct`)}>
                    <TextInput aria-label="Percentual" inputMode="decimal" value={String(t.pct)} onChange={(e) => up({ ...t, pct: e.target.value.replace(',', '.') })} invalid={!!err(`taxes.${i}.pct`)} />
                  </Field>
                  <Field label="Mín. retenção" required error={err(`taxes.${i}.minRetention`)}>
                    <MoneyInput aria-label="Mínimo de retenção" value={t.minRetention === '' ? null : String(t.minRetention)} onChange={(v) => up({ ...t, minRetention: v ?? '' })} invalid={!!err(`taxes.${i}.minRetention`)} />
                  </Field>
                </div>
              )}
            />
          )}
        />
        <Field label="Simples nacional">
          <Controller
            control={control}
            name="simplesNacional"
            render={({ field }) => (
              <RadioGroup value={field.value ? 'Y' : 'N'} onChange={(v) => field.onChange(v === 'Y')} options={[{ value: 'Y', label: 'Sim' }, { value: 'N', label: 'Não' }]} />
            )}
          />
        </Field>
      </form>
    </Modal>
  );
}
