import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AddFileButton, PickedFiles } from '@/components/Attachments';
import { DateField } from '@/components/DateFields';
import { Checkbox, Field, MoneyField, RadioGroup, TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { Icon } from '@/components/Icon';
import { SelectField } from '@/components/Select';
import { Banner } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { RecordField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, hairline, size, space } from '@/theme';
import { accountOptions, categoryOptions, costCenterOptions, type FormLists } from './accounts';
import { issueCharge } from './ChargeSection';
import { creationError, hasActiveCharge, isPaidByCharge, neutralError } from './charges';
import { entryKey, kindLabels, type Direction, type EntryDetail } from './entries';
import { EntryAttachments, uploadEntryFiles } from './EntryAttachments';
import {
  CATEGORY_FOR,
  changeProblems,
  entryChanges,
  entryLabels,
  invalidLabels,
  newEntryBody,
  newEntryProblems,
  seriesData,
  type EntryValues,
} from './form';
import { wayOut } from './useFinancialAction';

/** Campos guardados em "Mais detalhes". */
const DETAILS = ['matterId', 'costCenterId', 'documentNumber'] as const;

/** Adicionar ou editar uma entrada ou saída. */
export function EntryForm({
  direction,
  entry,
  initial,
  lists,
}: {
  direction: Direction;
  /** Lançamento em edição. */
  entry?: EntryDetail;
  initial: EntryValues;
  lists: FormLists;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const form = useForm(initial);
  const [opened] = useState(initial);
  const { values, errors, set } = form;
  const incoming = direction === 'IN';
  const labels = entryLabels(direction);
  const charged = !!entry && hasActiveCharge(entry);
  const billed = !!entry?.billId;
  const [expanded, setExpanded] = useState(DETAILS.some((field) => !!initial[field]));
  const showDetails = expanded || DETAILS.some((field) => errors[field]);
  const account = lists.accounts.find(({ id }) => id === values.accountId);
  const canCharge = !entry && incoming && !values.settled && !!account?.chargeEnabled;

  const changeKind = (kind: string) => {
    const preset = lists.categories
      .flatMap((category) => [category, ...(category.children ?? [])])
      .find((category) => category.defaultFor && category.defaultFor === CATEGORY_FOR[kind]);
    set({ kind, ...(preset && !entry && { categoryId: preset.id }) });
  };

  const create = async (charge: boolean) => {
    let saved: EntryDetail;
    try {
      saved = await api.post<EntryDetail>('/financial/entries', newEntryBody(direction, values));
    } catch (error) {
      void refresh('financial');
      throw creationError(error);
    }
    const attached = values.files.length
      ? await uploadEntryFiles(saved.id, values.files).then(
          () => true,
          () => false,
        )
      : true;
    if (!attached)
      toast.warning('Lançamento salvo, mas o anexo não foi enviado.', {
        description: 'Abra o lançamento para enviar de novo.',
      });
    if (!charge) {
      if (attached)
        toast.success(
          values.recurringMonthly ? 'Os lançamentos mensais foram criados.' : 'O lançamento foi salvo.',
        );
      void refresh('financial');
      return;
    }
    const id = toast.loading('Lançamento salvo. Emitindo cobrança…');
    try {
      await issueCharge(`/financial/entries/${saved.id}`);
      toast.success('Lançamento salvo e cobrança emitida.', { id });
    } catch (error) {
      toast.warning('Lançamento salvo, mas a cobrança não foi emitida.', {
        id,
        description: errorMessage(neutralError(error)),
        action: wayOut(error),
      });
    }
    void refresh('financial');
    // Na tela do lançamento estão os dados da cobrança e, se ela falhou, o botão para emitir de novo.
    return () => router.replace(`/financeiro/lancamentos/${saved.id}` as Href);
  };

  const changesOf = (record: EntryDetail) => {
    const changes = entryChanges(opened, values);
    return Object.keys(changes).length || values.scope === 'this' ? changes : seriesData(record, values);
  };
  const update = async (record: EntryDetail) => {
    const changes = changesOf(record);
    if (!Object.keys(changes).length) return;
    try {
      const saved = await api.put<EntryDetail>(`/financial/entries/${record.id}`, {
        ...changes,
        scope: values.scope,
      });
      // A folha fecha já com o lançamento novo por baixo.
      client.setQueryData(entryKey(record.id), saved);
    } catch (error) {
      throw neutralError(error);
    }
    void refresh('financial');
    toast.success('O lançamento foi alterado.');
  };

  const submit = (charge: boolean) =>
    form.submit(
      () => (entry ? changeProblems(changesOf(entry)) : newEntryProblems(direction, values)),
      () => (entry ? update(entry) : create(charge)),
    );

  return (
    <FormScreen
      title={`${entry ? 'Editar' : 'Adicionar'} ${incoming ? 'entrada' : 'saída'}`}
      onSubmit={() => submit(false)}
      submitting={form.submitting}
      dirty={form.dirty}
      invalid={invalidLabels(labels, errors)}
      alternative={
        canCharge ? { title: 'Salvar e emitir cobrança', onSubmit: () => submit(true) } : undefined
      }
    >
      {billed && (
        <Banner tone="gray">
          {`Lançamento gerado pela fatura nº ${entry?.bill?.number ?? ''}. Valor e contato seguem a fatura.`}
        </Banner>
      )}
      {charged && (
        <Banner tone="gray">
          {isPaidByCharge(entry)
            ? 'O pagamento veio da cobrança: valor, vencimento, conta, contato e situação não mudam mais.'
            : 'Este lançamento tem uma cobrança em aberto. Para alterar valor, vencimento, conta, contato ou situação, cancele a cobrança antes.'}
        </Banner>
      )}
      {!charged && !billed && (
        <Segmented
          accessibilityLabel="Situação"
          value={values.settled ? 'settled' : 'open'}
          onChange={(next) => set({ settled: next === 'settled' })}
          items={[
            { value: 'open', label: incoming ? 'A receber' : 'A pagar' },
            { value: 'settled', label: incoming ? 'Recebida' : 'Paga' },
          ]}
        />
      )}
      <MoneyField
        label={labels.value}
        required
        autoFocus={!entry}
        disabled={billed || charged}
        value={values.value}
        error={errors.value}
        onChangeValue={(value) => set({ value })}
      />
      <TextField
        label={labels.description}
        required
        placeholder={incoming ? 'Ex.: Honorários de outubro' : 'Ex.: Aluguel do escritório'}
        maxLength={500}
        value={values.description}
        error={errors.description}
        onChangeText={(description) => set({ description })}
      />
      <RecordField
        type="contact"
        label={labels.counterpartId}
        required
        placeholder="Cliente, fornecedor, parceiro, etc."
        disabled={billed || charged}
        value={values.counterpartId}
        error={errors.counterpartId}
        onChange={(counterpartId) => set({ counterpartId })}
      />
      <DateField
        label={labels.dueDate}
        required
        shortcuts="due"
        disabled={charged}
        value={values.dueDate}
        error={errors.dueDate}
        onChange={(dueDate) => set({ dueDate })}
      />
      {values.settled && (
        <DateField
          label={labels.settledAt}
          value={values.settledAt}
          error={errors.settledAt}
          onChange={(settledAt) => set({ settledAt })}
        />
      )}
      <Field label={labels.kind} required error={errors.kind}>
        <RadioGroup
          value={values.kind}
          disabled={billed}
          options={Object.entries(kindLabels(direction)).map(([value, label]) => ({ value, label }))}
          onChange={changeKind}
        />
      </Field>
      <SelectField
        label={labels.categoryId}
        required
        value={values.categoryId}
        error={errors.categoryId}
        options={categoryOptions(lists.categories, entry?.categoryId)}
        onChange={(categoryId) => set({ categoryId })}
      />
      <SelectField
        label={labels.accountId}
        required
        disabled={charged}
        value={values.accountId}
        error={errors.accountId}
        options={accountOptions(lists.accounts, entry?.accountId)}
        onChange={(accountId) => set({ accountId })}
      />
      <MoreDetails open={showDetails} onToggle={() => setExpanded(!showDetails)}>
        <RecordField
          type="matter"
          label={labels.matterId}
          placeholder="Opcional"
          value={values.matterId}
          error={errors.matterId}
          onChange={(matterId) => set({ matterId })}
        />
        <SelectField
          label={labels.costCenterId}
          clearLabel="Nenhum"
          value={values.costCenterId}
          error={errors.costCenterId}
          options={costCenterOptions(lists.costCenters, entry?.costCenterId)}
          onChange={(costCenterId) => set({ costCenterId })}
        />
        <TextField
          label={labels.documentNumber}
          placeholder="NF, recibo ou comprovante"
          maxLength={60}
          value={values.documentNumber}
          error={errors.documentNumber}
          onChangeText={(documentNumber) => set({ documentNumber })}
        />
        {!entry && (
          <Checkbox
            label="Repetir lançamento mensalmente"
            description={
              values.recurringMonthly
                ? 'Serão criadas 12 ocorrências mensais; as próximas são geradas automaticamente.'
                : undefined
            }
            checked={values.recurringMonthly}
            onChange={(recurringMonthly) => set({ recurringMonthly })}
          />
        )}
      </MoreDetails>
      {entry?.recurrenceGroupId && (
        <Field label="Aplicar alteração a">
          <RadioGroup
            value={values.scope}
            options={[
              { value: 'this', label: 'Somente este lançamento' },
              { value: 'following', label: 'Este e os próximos em aberto' },
            ]}
            onChange={(scope) => set({ scope })}
          />
        </Field>
      )}
      {entry ? (
        <Field label="Anexos do lançamento" hint="Os anexos são salvos na hora.">
          <EntryAttachments entryId={entry.id} files={entry.attachments} canEdit />
        </Field>
      ) : (
        <Field label="Comprovante">
          <View style={styles.files}>
            <PickedFiles
              files={values.files}
              disabled={form.submitting}
              onRemove={(file) => set({ files: values.files.filter((other) => other !== file) })}
            />
            <AddFileButton
              label="Adicionar comprovante"
              current={values.files}
              disabled={form.submitting}
              onPick={(files) => set({ files: [...values.files, ...files] })}
            />
          </View>
        </Field>
      )}
    </FormScreen>
  );
}

function MoreDetails({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.more}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [styles.moreTitle, pressed && styles.pressed]}
      >
        <Text variant="heading">Mais detalhes</Text>
        <Icon name={open ? 'angle-up' : 'angle-down'} size={18} color={colors.muted} />
      </Pressable>
      {open && children}
    </View>
  );
}

const styles = StyleSheet.create({
  files: { gap: space.sm },
  more: { gap: space.lg },
  moreTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: size.touch,
    borderBottomWidth: hairline,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
});
