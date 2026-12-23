import { DEMAND_CHARGE_TYPE_LABEL } from '@orvya/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { DateField } from '@/components/DateFields';
import { MoneyField, TextField } from '@/components/Field';
import { FormScreen, FormSection, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { unconfirmed } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import type { DemandRow, Demands } from '../types';
import { FieldPair } from '@/components/FieldPair';
import { PendingForm } from '@/features/comum/PendingForm';
import { useFormBase } from '@/features/comum/useFormBase';

/** Valor em edição, com sobre o que incidem os juros e a multa. */
type EditableDemand = DemandRow & { interestType: number | null; penaltyType: number | null };

/** GET /reference/demand-types */
interface DemandOptions {
  economicIndexes: { value: string; label: string; hasSeries: boolean; lastMonth: string | null }[];
  riskTypes: { value: number; label: string }[];
}

/** Percentual da API ("1.5") no campo ("1,5"). O servidor aceita os dois. */
const percentText = (value: string | null | undefined) =>
  value ? String(Number(value)).replace('.', ',') : '';
const percentInput = (text: string) => text.replace(/[^\d.,]/g, '');

const valuesOf = (demand?: EditableDemand) => ({
  subject: demand?.subject ?? '',
  originalValue: demand?.originalValue ?? null,
  baseDate: demand?.baseDate.slice(0, 10) ?? null,
  indexCode: demand?.indexCode ?? null,
  interestPct: percentText(demand?.interestPct),
  interestType: String(demand?.interestType ?? 1),
  penaltyPct: percentText(demand?.penaltyPct),
  penaltyType: String(demand?.penaltyType ?? 1),
  risk: demand?.risk ? String(demand.risk) : null,
  provisionPct: percentText(demand?.provisionPct),
});

const LABELS: Record<string, string> = {
  subject: 'Matéria',
  originalValue: 'Valor original',
  baseDate: 'Data base',
  indexCode: 'Índice de correção',
  interestPct: 'Juros',
  penaltyPct: 'Multa',
  risk: 'Risco',
  provisionPct: 'Provisão',
};

/** Matéria do processo com valor, correção, juros, multa e risco. `?demanda=<id>` edita uma que já existe. */
export function DemandFormScreen() {
  const { id, demanda } = useLocalSearchParams<{ id: string; demanda?: string }>();
  const options = useQuery({
    queryKey: ['lookups', 'demand-types'],
    queryFn: ({ signal }) => api.get<DemandOptions>('/reference/demand-types', undefined, { signal }),
    staleTime: 300_000,
  });
  const demands = useFormBase<Demands>(`/matters/${id}/demands`, !!demanda);
  const title = demanda ? 'Editar valor' : 'Adicionar valor';
  if (!options.data) return <PendingForm title={title} query={options} />;
  if (demanda && !demands.data) return <PendingForm title={title} query={demands} />;
  const demand = demands.data?.items.find((item) => item.id === demanda) as EditableDemand | undefined;
  if (demanda && !demand)
    return (
      <PendingForm
        title={title}
        query={{ ...demands, error: new ApiError(404, 'NOT_FOUND', 'Valor não encontrado.') }}
      />
    );
  return <DemandForm title={title} matterId={id} demand={demand} options={options.data} />;
}

function DemandForm({
  title,
  matterId,
  demand,
  options,
}: {
  title: string;
  matterId: string;
  demand?: EditableDemand;
  options: DemandOptions;
}) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const form = useForm(valuesOf(demand));
  const { values, errors, set } = form;
  const index = options.economicIndexes.find((item) => item.value === values.indexCode);
  const chargeTypes = Object.entries(DEMAND_CHARGE_TYPE_LABEL).map(([value, label]) => ({
    value,
    label: `Sobre o valor ${label.toLowerCase()}`,
  }));

  const validate = () => {
    const found: Record<string, string> = {};
    if (!values.subject.trim()) found.subject = 'Obrigatório';
    if (!values.originalValue) found.originalValue = 'Obrigatório';
    if (!values.baseDate) found.baseDate = 'Obrigatório';
    return found;
  };

  const save = async () => {
    const body = {
      ...values,
      interestPct: values.interestPct || null,
      penaltyPct: values.penaltyPct || null,
      provisionPct: values.provisionPct || null,
    };
    const path = `/matters/${matterId}/demands`;
    try {
      if (demand) await api.put(`${path}/${demand.id}`, body);
      else await api.post(path, body);
    } catch (error) {
      throw demand ? error : unconfirmed(error);
    } finally {
      // Também sem resposta: é na lista que a pessoa confere se entrou.
      void refresh('matters');
    }
    toast.success(demand ? 'Valor atualizado.' : 'Valor adicionado.');
  };

  return (
    <FormScreen
      title={title}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={Object.keys(errors).map((field) => LABELS[field] ?? errors[field])}
      onSubmit={() => form.submit(validate, save)}
    >
      <FormSection>
        <TextField
          label="Matéria"
          required
          placeholder="Ex.: Danos morais"
          maxLength={300}
          value={values.subject}
          onChangeText={(subject) => set({ subject })}
          error={errors.subject}
        />
        <FieldPair>
          <MoneyField
            label="Valor original"
            required
            value={values.originalValue}
            onChangeValue={(originalValue) => set({ originalValue })}
            error={errors.originalValue}
          />
          <DateField
            label="Data base"
            required
            value={values.baseDate}
            onChange={(baseDate) => set({ baseDate })}
            error={errors.baseDate}
          />
        </FieldPair>
      </FormSection>
      <FormSection title="Correção, juros e multa">
        <SelectField
          label="Índice de correção"
          clearLabel="Sem correção"
          value={values.indexCode}
          options={options.economicIndexes.map((item) => ({
            value: item.value,
            label: item.hasSeries
              ? `${item.label} (até ${item.lastMonth?.split('-').reverse().join('/')})`
              : item.label,
          }))}
          onChange={(indexCode) => set({ indexCode })}
          error={errors.indexCode}
          hint={
            index && !index.hasSeries
              ? 'Índice sem dados para o período: o valor original será mantido.'
              : undefined
          }
        />
        <TextField
          label="Juros (% ao mês)"
          placeholder="0"
          keyboardType="decimal-pad"
          value={values.interestPct}
          onChangeText={(text) => set({ interestPct: percentInput(text) })}
          error={errors.interestPct}
        />
        {!!values.interestPct && (
          <SelectField
            label="Juros incidem"
            value={values.interestType}
            options={chargeTypes}
            onChange={(interestType) => interestType && set({ interestType })}
          />
        )}
        <TextField
          label="Multa (%)"
          placeholder="0"
          keyboardType="decimal-pad"
          value={values.penaltyPct}
          onChangeText={(text) => set({ penaltyPct: percentInput(text) })}
          error={errors.penaltyPct}
        />
        {!!values.penaltyPct && (
          <SelectField
            label="Multa incide"
            value={values.penaltyType}
            options={chargeTypes}
            onChange={(penaltyType) => penaltyType && set({ penaltyType })}
          />
        )}
      </FormSection>
      <FormSection title="Risco e provisão">
        <FieldPair>
          <SelectField
            label="Risco"
            clearLabel="Não informado"
            value={values.risk}
            options={options.riskTypes.map((risk) => ({ value: String(risk.value), label: risk.label }))}
            onChange={(risk) => set({ risk })}
            error={errors.risk}
          />
          <TextField
            label="Provisão (%)"
            placeholder="0"
            keyboardType="decimal-pad"
            value={values.provisionPct}
            onChangeText={(text) => set({ provisionPct: percentInput(text) })}
            error={errors.provisionPct}
          />
        </FieldPair>
      </FormSection>
    </FormScreen>
  );
}
