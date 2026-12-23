import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { MoneyField, TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { useToast } from '@/components/Toast';
import { MemberField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { useRefreshAreas } from '@/lib/refresh';
import { accountOptions, type Account } from './accounts';
import { creationError } from './charges';
import {
  invalidLabels,
  TRANSFER_LABELS,
  transferBody,
  transferProblems,
  type TransferValues,
} from './entryForm';

/** Transferência entre contas do escritório: já nasce realizada e não muda o resultado do mês. */
export function TransferForm({ accounts }: { accounts: Account[] }) {
  const me = useMe();
  const today = useToday();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const blank: TransferValues = {
    fromAccountId: null,
    toAccountId: null,
    date: today,
    value: null,
    description: '',
    documentNumber: '',
    responsibleId: me.user.id,
  };
  const form = useForm(blank);
  const { values, errors, set } = form;
  const options = accountOptions(accounts);

  const submit = () =>
    form.submit(
      () => transferProblems(values),
      async () => {
        try {
          await api.post('/financial/transfers', transferBody(values));
        } catch (error) {
          void refresh('financial');
          throw creationError(error);
        }
        void refresh('financial');
        toast.success('A transferência foi registrada.');
      },
    );
  // As contas ficam: quem adiciona outra costuma repetir a origem e o destino.
  const submitAndRestart = async () => {
    if (await submit())
      form.reset({ ...blank, fromAccountId: values.fromAccountId, toAccountId: values.toAccountId });
    return false;
  };

  return (
    <FormScreen
      title="Adicionar transferência"
      submitLabel="Confirmar"
      onSubmit={submit}
      alternative={{ title: 'Salvar e adicionar outra', onSubmit: submitAndRestart }}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={invalidLabels(TRANSFER_LABELS, errors)}
    >
      <SelectField
        label={TRANSFER_LABELS.fromAccountId}
        required
        value={values.fromAccountId}
        error={errors.fromAccountId}
        options={options}
        onChange={(fromAccountId) => set({ fromAccountId })}
      />
      <SelectField
        label={TRANSFER_LABELS.toAccountId}
        required
        value={values.toAccountId}
        error={errors.toAccountId}
        options={options}
        onChange={(toAccountId) => set({ toAccountId })}
      />
      <DateField
        label={TRANSFER_LABELS.date}
        required
        value={values.date}
        error={errors.date}
        onChange={(date) => set({ date })}
      />
      <MoneyField
        label={TRANSFER_LABELS.value}
        required
        value={values.value}
        error={errors.value}
        onChangeValue={(value) => set({ value })}
      />
      <TextField
        label={TRANSFER_LABELS.description}
        required
        placeholder="Ex.: Reforço de caixa"
        maxLength={500}
        value={values.description}
        error={errors.description}
        onChangeText={(description) => set({ description })}
      />
      <TextField
        label={TRANSFER_LABELS.documentNumber}
        maxLength={60}
        value={values.documentNumber}
        error={errors.documentNumber}
        onChangeText={(documentNumber) => set({ documentNumber })}
      />
      <MemberField
        label={TRANSFER_LABELS.responsibleId}
        required
        value={values.responsibleId}
        error={errors.responsibleId}
        onChange={(responsibleId) => set({ responsibleId })}
      />
    </FormScreen>
  );
}
