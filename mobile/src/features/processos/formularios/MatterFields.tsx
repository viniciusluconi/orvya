import { INSTANCE_LABEL, INSTANCES, MATTER_TYPE_LABEL, MATTER_TYPES } from '@orvya/shared';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { DateField } from '@/components/DateFields';
import { Checkbox, Field, MoneyField, RadioGroup, TextArea, TextField } from '@/components/Field';
import { LookupField, SelectField } from '@/components/Select';
import { Banner } from '@/components/States';
import { RecordField } from '@/features/comum/fields';
import { suggest, useMembers, type Suggestion } from '@/features/comum/lookups';
import { space } from '@/theme';
import type { MatterDetail, MatterType } from '../types';
import { CnjField } from './CnjField';
import { FieldPair } from '@/components/FieldPair';
import type { MatterValues } from './matterForm';

/** O que os campos precisam do formulário (`useForm`). */
export interface MatterFormState {
  values: MatterValues;
  errors: Record<string, string>;
  set: (patch: Partial<MatterValues>) => void;
}

/** Nome de cada campo, para o aviso dos que precisam de revisão. */
const LABELS: Record<string, string> = {
  type: 'Tipo de processo',
  cnjNumber: 'Número do processo',
  instance: 'Instância',
  distributedAt: 'Distribuído em',
  court: 'Tribunal',
  courtDivision: 'Juízo',
  actionType: 'Classe',
  claimValue: 'Valor da causa',
  convictionValue: 'Valor da condenação',
  tribunalUrl: 'Link no tribunal',
  parties: 'Partes',
  subject: 'Assunto',
  notes: 'Observações',
  responsible: 'Responsável',
  visibility: 'Acesso',
  team: 'Equipe',
  fromConsultationId: 'Atendimento',
};

/**
 * Campos com erro, pelo nome. Um campo que não está nesta tela (o responsável que saiu do escritório, na edição das
 * partes) leva a mensagem junto: sem isso, a pessoa não saberia o que corrigir.
 */
export function invalidFields(errors: Record<string, string>, visible: readonly string[]): string[] {
  const names = Object.entries(errors).map(([path, message]) => {
    const field = path.split('.')[0];
    const label = LABELS[field] ?? field;
    return visible.includes(field) ? label : `${label}: ${message}`;
  });
  return [...new Set(names)];
}

const TYPES = MATTER_TYPES.map((value) => ({ value, label: MATTER_TYPE_LABEL[value] }));
const INSTANCE_OPTIONS = INSTANCES.map((value) => ({ value, label: INSTANCE_LABEL[value] }));
const VISIBILITIES: { value: MatterValues['visibility']; label: string }[] = [
  { value: 'PUBLIC', label: 'Todos do escritório' },
  { value: 'PRIVATE', label: 'Acesso privado' },
  { value: 'TEAM', label: 'Equipe selecionada' },
];

/** Tipo, número e dados do tribunal. No extrajudicial, só o tipo. */
export function ProcessFields({
  form: { values, errors, set },
  matter,
  onChangeType,
  search,
  money,
}: {
  form: MatterFormState;
  /** Processo em edição: o vínculo com o tribunal trava o tipo, o número e o tribunal, como no servidor. */
  matter?: MatterDetail;
  onChangeType: (type: MatterType) => void;
  /** "Buscar dados", embaixo do número. */
  search?: ReactNode;
  /** No cadastro, os valores entram aqui, antes do link; na edição, têm o grupo deles. */
  money?: ReactNode;
}) {
  const linked = !!matter?.isMonitored;
  const judicialOnly = linked || !!matter?.instances.length;
  return (
    <>
      <Field
        label="Tipo de processo"
        required
        error={errors.type}
        hint={
          judicialOnly
            ? 'Processos com acompanhamento automático, recursos ou desdobramentos continuam como judiciais.'
            : undefined
        }
      >
        <RadioGroup
          inline
          value={values.type}
          options={TYPES}
          disabled={judicialOnly}
          onChange={onChangeType}
        />
      </Field>
      {values.type === 'LAWSUIT' && (
        <>
          {linked && (
            <Banner tone="gray">
              Desvincule o processo do tribunal antes de alterar o número CNJ ou o tribunal.
            </Banner>
          )}
          <View style={styles.number}>
            <CnjField
              label="Número do processo"
              placeholder="0000000-00.0000.0.00.0000"
              value={values.cnjNumber}
              onChangeText={(cnjNumber) => set({ cnjNumber })}
              error={errors.cnjNumber}
              disabled={linked}
            />
            {search}
          </View>
          <FieldPair>
            <SelectField
              label="Instância"
              value={values.instance}
              options={INSTANCE_OPTIONS}
              onChange={(instance) => instance && set({ instance })}
              error={errors.instance}
            />
            <DateField
              label="Distribuído em"
              clearable
              value={values.distributedAt}
              onChange={(distributedAt) => set({ distributedAt })}
              error={errors.distributedAt}
            />
          </FieldPair>
          <RecordField
            type="court"
            label="Tribunal"
            placeholder="Selecione o tribunal"
            value={values.court}
            onChange={(court) => set({ court })}
            error={errors.court}
            disabled={linked}
          />
          <TextField
            label="Juízo"
            placeholder="Ex.: 5ª Vara Cível de Cascavel/PR"
            value={values.courtDivision}
            onChangeText={(courtDivision) => set({ courtDivision })}
            error={errors.courtDivision}
          />
          <LookupField
            {...suggest('action-type')}
            label="Classe"
            placeholder="Classe processual"
            value={values.actionType ? { id: values.actionType, label: values.actionType } : null}
            onChange={(item) => set({ actionType: item?.label ?? null })}
            onCreate={async (term) => ({ id: term, label: term })}
            error={errors.actionType}
          />
          {money}
          <TextField
            label="Link no tribunal"
            placeholder="https://"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            value={values.tribunalUrl}
            onChangeText={(tribunalUrl) => set({ tribunalUrl })}
            error={errors.tribunalUrl}
          />
        </>
      )}
    </>
  );
}

export function ValuesFields({ form: { values, errors, set } }: { form: MatterFormState }) {
  return (
    <FieldPair>
      <MoneyField
        label="Valor da causa"
        value={values.claimValue}
        onChangeValue={(claimValue) => set({ claimValue })}
        error={errors.claimValue}
      />
      <MoneyField
        label="Valor da condenação"
        value={values.convictionValue}
        onChangeValue={(convictionValue) => set({ convictionValue })}
        error={errors.convictionValue}
      />
    </FieldPair>
  );
}

export function NotesFields({ form: { values, errors, set } }: { form: MatterFormState }) {
  const lawsuit = values.type === 'LAWSUIT';
  return (
    <>
      <TextArea
        label={lawsuit ? 'Assunto' : 'Descrição'}
        placeholder={lawsuit ? 'Descreva o assunto do processo' : 'Descreva o processo extrajudicial'}
        value={values.subject}
        onChangeText={(subject) => set({ subject })}
        error={errors.subject}
      />
      <TextArea
        label="Observações"
        value={values.notes}
        onChangeText={(notes) => set({ notes })}
        error={errors.notes}
      />
    </>
  );
}

export function AccessFields({ form: { values, errors, set } }: { form: MatterFormState }) {
  const members = useMembers();
  const { responsible, visibility, team } = values;
  return (
    <>
      <RecordField
        type="responsible"
        label="Responsável"
        required
        clearable={false}
        placeholder="Usuário ou equipe"
        // De um atendimento, o responsável vem só com o identificador; o nome está na lista de pessoas.
        value={responsible && { ...responsible, label: responsible.label || members.nameOf(responsible.id) }}
        onChange={(item) => {
          const chosen = item as Suggestion | null;
          set({
            responsible: chosen && {
              id: chosen.id,
              label: chosen.label,
              kind: chosen.kind === 'TEAM' ? 'TEAM' : 'USER',
            },
          });
        }}
        error={errors.responsible}
      />
      <Field label="Acesso" error={errors.visibility}>
        <RadioGroup
          value={visibility}
          options={VISIBILITIES}
          onChange={(next) => set({ visibility: next })}
        />
      </Field>
      {visibility === 'TEAM' && (
        <RecordField
          type="team"
          label="Equipe"
          required
          clearable={false}
          placeholder="Selecione a equipe"
          value={team}
          onChange={(next) => set({ team: next })}
          error={errors.team}
        />
      )}
      <Checkbox
        label="Processo em segredo de justiça"
        checked={values.judicialSecrecy}
        onChange={(judicialSecrecy) => set({ judicialSecrecy })}
      />
    </>
  );
}

const styles = StyleSheet.create({ number: { gap: space.md } });
