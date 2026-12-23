import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Button, Card, Field, Skeleton, Switch, TextInput, useToast } from '@orvya/ui';
import { DUNNING_NOTICES, dunningPolicySchema, type DunningPolicy } from '@orvya/shared';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { api } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { ErrorCard, useSaPerms } from '../../ui';
import { FinancialSettings } from '../settings/SettingsPage';

/**
 * Regras de cobrança da plataforma, numa aba própria de Cobranças: cobrança automática (avisos, suspensão e
 * cancelamento por atraso), vencimento, multa e juros, conferência com o provedor e a origem aceita das notificações.
 */
export function RulesTab() {
  return (
    <div className="stack">
      <PolicyForm />
      <FinancialSettings />
    </div>
  );
}

type PolicyValues = z.input<typeof dunningPolicySchema>;
const toList = (s: string) =>
  s
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map(Number);

function PolicyForm() {
  const toast = useToast();
  const perms = useSaPerms();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'dunning', 'policy'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DunningPolicy>('/superadmin/dunning/policy', undefined, { signal }),
  });
  const form = useForm<PolicyValues>({ resolver: zodResolver(dunningPolicySchema) });
  const [after, setAfter] = useState('');
  useEffect(() => {
    if (q.data && !editor.dirty) {
      editor.hydrate();
      form.reset(q.data);
      setAfter(q.data.overdueNoticeDays.join(', '));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const m = useMutation({
    mutationFn: (v: unknown) => api.put('/superadmin/dunning/policy', v),
    onMutate: () => toast.loading('Salvando regras de cobrança…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Regras de cobrança salvas.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'dunning', 'policy'] });
    },
    onError: (e, _v, id) => applyApiErrors(e, form.setError, toast, id),
  });
  const editor = useEditorGuard({ values: form.watch(), after }, m.isPending);
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data)
    return (
      <Card>
        <Skeleton count={6} />
      </Card>
    );
  const e = form.formState.errors;
  const ro = !perms.canBilling;
  return (
    <Card title="Cobrança automática">
      <form className="stack-sm" onSubmit={form.handleSubmit((v) => m.mutate(v), onInvalid(toast))}>
        <Controller
          control={form.control}
          name="enabled"
          render={({ field }) => (
            <Switch
              checked={!!field.value}
              disabled={ro}
              onChange={field.onChange}
              label="Cobrança automática ativa"
            />
          )}
        />
        <DaySchedule
          label="Avisar após o vencimento"
          hint="Até três e-mails de fatura vencida, em dias contados do vencimento, antes da suspensão."
          values={toList(after)}
          suffix="dias de atraso"
          max={DUNNING_NOTICES}
          disabled={ro}
          error={e.overdueNoticeDays?.message}
          onChange={(days) => {
            setAfter(days.join(', '));
            form.setValue('overdueNoticeDays', days, { shouldDirty: true });
          }}
        />
        <div className="grid-2">
          <Field label="Suspender após (dias)" error={e.suspendAfterDays?.message}>
            <TextInput
              aria-label="Suspender após"
              type="number"
              min={1}
              max={90}
              disabled={ro}
              {...form.register('suspendAfterDays')}
            />
          </Field>
          <Field label="Cancelar após (dias, 0 = nunca)" error={e.cancelAfterDays?.message}>
            <TextInput
              aria-label="Cancelar após"
              type="number"
              min={0}
              disabled={ro}
              {...form.register('cancelAfterDays')}
            />
          </Field>
        </div>
        <Controller
          control={form.control}
          name="notifyAllAdmins"
          render={({ field }) => (
            <Switch
              checked={!!field.value}
              disabled={ro}
              onChange={field.onChange}
              label="Notificar todos os administradores do escritório (desligado, só o titular)"
            />
          )}
        />
        <Controller
          control={form.control}
          name="skipComplimentary"
          render={({ field }) => (
            <Switch
              checked={!!field.value}
              disabled={ro}
              onChange={field.onChange}
              label="Ignorar cortesias"
            />
          )}
        />
        {!ro && (
          <div className="form-actions">
            <Button
              variant="cancel"
              disabled={m.isPending}
              onClick={() =>
                editor.close(() => {
                  editor.hydrate();
                  form.reset(q.data);
                  setAfter(q.data!.overdueNoticeDays.join(', '));
                })
              }
            >
              Cancelar
            </Button>
            <Button type="submit" loading={m.isPending}>
              Salvar regras
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

/** Dias de atraso de cada aviso, um por linha (campo curto, unidade e remover), com o botão de acrescentar no fim. */
function DaySchedule({
  label,
  hint,
  values,
  suffix,
  max,
  disabled,
  error,
  onChange,
}: {
  label: string;
  hint?: string;
  values: number[];
  suffix: string;
  max: number;
  disabled: boolean;
  error?: string;
  onChange: (values: number[]) => void;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="flex flex-col items-start gap-2">
        {values.map((value, i) => (
          <div className="flex flex-wrap items-center gap-2" key={i}>
            <TextInput
              aria-label={`${label} ${i + 1}`}
              type="number"
              min={0}
              max={90}
              className="w-24"
              disabled={disabled}
              value={String(value)}
              onChange={(e) =>
                onChange(values.map((current, j) => (j === i ? Number(e.target.value) : current)))
              }
            />
            <span className="text-sm text-muted-foreground">{suffix}</span>
            {!disabled && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remover o ${i + 1}º aviso`}
                onClick={() => onChange(values.filter((_, j) => i !== j))}
              >
                Remover
              </Button>
            )}
          </div>
        ))}
        {!disabled && values.length < max && (
          <Button
            variant="link"
            size="sm"
            onClick={() => onChange([...values, Math.min(90, (values.length ? Math.max(...values) : 0) + 1)])}
          >
            Adicionar aviso
          </Button>
        )}
      </div>
    </Field>
  );
}
