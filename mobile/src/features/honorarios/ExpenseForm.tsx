import { AddFileButton, PickedFiles } from '@/components/Attachments';
import { Button } from '@/components/Button';
import { useToday } from '@/components/Calendar';
import { DateField } from '@/components/DateFields';
import { MoneyField, TextField } from '@/components/Field';
import { FieldPair } from '@/components/FieldPair';
import { FormScreen } from '@/components/FormScreen';
import { Segmented } from '@/components/Tabs';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { appendFile, takePhoto, totalBytes, validateFiles, type PickedFile } from '@/lib/files';
import { LineCard } from './LineCard';
import { LinksFields } from './LinksFields';
import {
  changesOf,
  expenseBody,
  expenseProblems,
  expenseValuesOf,
  MAX_LINES,
  problemLabels,
  type ExpenseLine,
  type ExpenseValues,
} from './rules';
import type { Expense } from './types';
import { useFeeForm, useOpeningLinks, useSaveFee } from './useFeeForm';

/** Sem comprovantes vai como JSON; com eles, os arquivos de cada linha levam o número dela no nome do campo. */
function createExpense(values: ExpenseValues) {
  const body = expenseBody(values);
  const files = values.items.flatMap((line) => line.files);
  if (!files.length) return api.post('/expenses', body);
  const form = new FormData();
  form.append('data', JSON.stringify(body));
  values.items.forEach((line, index) => {
    for (const file of line.files) appendFile(form, `files.${index}`, file);
  });
  return api.upload('/expenses', form, totalBytes(files));
}

/** Adicionar ou editar despesa do cliente ou adiantamento, com o comprovante fotografado na hora. */
export function ExpenseForm({ expense }: { expense?: Expense }) {
  const today = useToday();
  const toast = useToast();
  const links = useOpeningLinks();
  const save = useSaveFee(!expense);
  const blank: ExpenseLine = { date: today, value: null, description: '', files: [] };
  const form = useFeeForm<ExpenseLine, ExpenseValues>(
    expense ? expenseValuesOf(expense) : { ...links, kind: 'CLIENT_EXPENSE', items: [blank] },
  );
  const { values, errors, set, setLine, errorOf } = form;
  const advance = values.kind === 'ADVANCE';
  const single = values.items.length === 1;
  const files = values.items.flatMap((line) => line.files);

  const attach = (index: number, picked: PickedFile[]) =>
    setLine(index, { files: [...values.items[index].files, ...picked] });
  const photograph = async () => {
    try {
      const { accepted, messages } = validateFiles(await takePhoto(), { current: files });
      if (messages.length) toast.error(messages.join(' '));
      if (accepted.length) attach(values.items.length - 1, accepted);
    } catch {
      toast.error('Não foi possível usar a câmera. Tente de novo.');
    }
  };

  const submit = () =>
    form.submit(
      () => expenseProblems(values),
      () =>
        save(
          () =>
            expense
              ? api.put(`/expenses/${expense.id}`, changesOf(expenseBody(form.opened), expenseBody(values)))
              : createExpense(values),
          advance ? 'O adiantamento foi salvo.' : 'A despesa foi salva.',
        ),
    );

  return (
    <FormScreen
      title={expense ? 'Editar despesa' : 'Adicionar despesa'}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={problemLabels(errors)}
    >
      {!expense && (
        <Button
          title="Fotografar comprovante"
          icon="camera"
          variant="neutral"
          size="lg"
          disabled={form.submitting}
          onPress={() => void photograph()}
        />
      )}
      <Segmented
        accessibilityLabel="Tipo de despesa"
        value={values.kind}
        onChange={(kind) => set({ kind })}
        items={[
          { value: 'CLIENT_EXPENSE', label: 'Despesa' },
          { value: 'ADVANCE', label: 'Adiantamento' },
        ]}
      />
      <LinksFields values={values} errors={errors} onChange={form.setLinks} />
      {values.items.map((line, index) => (
        <LineCard
          key={index}
          title={`${advance ? 'Adiantamento' : 'Despesa'} ${index + 1}`}
          single={single}
          onRemove={() => form.removeLine(index)}
        >
          <FieldPair>
            <DateField
              label="Data"
              required
              value={line.date}
              error={errorOf(index, 'date')}
              onChange={(date) => setLine(index, { date })}
            />
            <MoneyField
              label="Valor"
              required
              value={line.value}
              error={errorOf(index, 'value')}
              onChangeValue={(value) => setLine(index, { value })}
            />
          </FieldPair>
          <TextField
            label="Descrição"
            required
            placeholder={advance ? 'Ex.: Adiantamento para custas' : 'Ex.: Custas iniciais'}
            maxLength={1000}
            value={line.description}
            error={errorOf(index, 'description')}
            onChangeText={(description) => setLine(index, { description })}
          />
          {!expense && (
            <>
              <PickedFiles
                files={line.files}
                disabled={form.submitting}
                onRemove={(gone) => setLine(index, { files: line.files.filter((file) => file !== gone) })}
              />
              <AddFileButton
                label="Carregar documento (comprovante)"
                // No botão largo, o texto não caberia num iPhone estreito.
                variant="small"
                // Os limites valem para o envio inteiro, que leva os arquivos de todas as linhas.
                current={files}
                disabled={form.submitting}
                onPick={(picked) => attach(index, picked)}
              />
            </>
          )}
        </LineCard>
      ))}
      {!expense && values.items.length < MAX_LINES && (
        <Button
          title={advance ? 'Adicionar outro adiantamento' : 'Adicionar outra despesa'}
          icon="plus"
          variant="neutral"
          style={{ alignSelf: 'flex-start' }}
          onPress={() => set({ items: [...values.items, blank] })}
        />
      )}
    </FormScreen>
  );
}
