import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MODALITIES, MODALITY_LABEL } from '@orvya/shared';
import { AddFileButton, AttachmentRow, PickedFiles } from '@/components/Attachments';
import { Button } from '@/components/Button';
import { Field, PickerField, TextField } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { LookupField, SelectField, type LookupItem } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { Block } from '@/components/Surface';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { suggest, useMembers } from '@/features/comum/lookups';
import { DocumentPicker, type PickedDocument } from '@/features/documentos/DocumentPicker';
import { api } from '@/lib/api';
import type { PickedFile } from '@/lib/files';
import { colors, radius, space } from '@/theme';
import { linkedDocumentDetail } from './ActivityAttachments';
import type { ActivityValues, RecordLink } from './form';
import { useTaskLists } from './queries';
import { ResponsibleSheet, type Responsible } from './ResponsibleSheet';
import { alertUnitLabel, isOnline } from './rules';
import type { AlertUnit } from './types';

const MATTERS = suggest('matter');
const CONSULTATIONS = suggest('consultation');
/** A pesquisa conjunta do servidor corta no limite, e os processos escondem os atendimentos: aqui vêm os dois. */
const MATTERS_AND_CONSULTATIONS = {
  queryKey: ['suggest', 'matters-and-consultations'],
  load: async (term: string, signal: AbortSignal) =>
    (await Promise.all([MATTERS.load(term, signal), CONSULTATIONS.load(term, signal)])).flat(),
};

/** "Processo ou atendimento" nas tarefas e nos eventos; só processo nos prazos e nas audiências. */
export function RecordLinkField({
  label,
  required,
  consultations,
  value,
  error,
  onChange,
}: {
  label: string;
  required?: boolean;
  consultations: boolean;
  value: RecordLink | null;
  error?: string;
  onChange: (record: RecordLink | null) => void;
}) {
  return (
    <LookupField
      {...(consultations ? MATTERS_AND_CONSULTATIONS : MATTERS)}
      label={label}
      required={required}
      value={value}
      error={error}
      placeholder={consultations ? 'Encontre um processo ou atendimento' : 'Encontre um processo'}
      leading={(item: LookupItem & { kind?: string }) => (
        <Icon name={item.kind === 'CONSULTATION' ? 'user-sound' : 'folder'} color={colors.muted} />
      )}
      onChange={(item: (LookupItem & { kind?: string }) | null) =>
        onChange(
          item && {
            id: item.id,
            label: item.label,
            kind: item.kind === 'CONSULTATION' ? 'CONSULTATION' : 'MATTER',
          },
        )
      }
    />
  );
}

/** Pessoa ou equipe que responde pela atividade. */
export function ResponsibleField({
  value,
  error,
  onChange,
}: {
  value: Responsible | null;
  error?: string;
  onChange: (responsible: Responsible) => void;
}) {
  const [open, setOpen] = useState(false);
  const { nameOf } = useMembers();
  // O nome vem da lista de pessoas; o informado na abertura vale enquanto ela não chega.
  const known = value?.kind === 'USER' ? nameOf(value.id) : '—';
  return (
    <>
      <PickerField
        label="Responsável"
        required
        value={known === '—' ? value?.name : known}
        placeholder="Pessoa ou equipe"
        leadingIcon={value?.kind === 'TEAM' ? 'users' : 'user'}
        error={error}
        onPress={() => setOpen(true)}
      />
      <ResponsibleSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Responsável"
        value={value}
        onSelect={onChange}
      />
    </>
  );
}

/** Lista de tarefas da pessoa ou fila da equipe, com "Criar nova lista". */
export function TaskListField({
  value,
  error,
  onChange,
}: {
  value: string | null;
  error?: string;
  onChange: (taskListId: string) => void;
}) {
  const lists = useTaskLists();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const known = lists.data?.find((list) => list.id === value);
  /** Sem as listas não há o que escolher, e a tarefa não pode ser salva. */
  const failed = !lists.data && lists.isError;
  const create = async () => {
    setSaving(true);
    try {
      const list = await api.post<{ id: string }>('/task-lists', { name: name.trim() });
      await lists.refetch();
      onChange(list.id);
      setCreating(false);
      setName('');
    } catch (failure) {
      toast.error(failure);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <SelectField
        label="Lista de tarefas"
        required
        value={value}
        error={failed ? 'Não foi possível carregar as listas.' : error}
        placeholder={lists.isPending ? 'Carregando…' : 'Selecione'}
        hint={known?.isQueue ? 'Fila da equipe: a tarefa entra sem responsável até alguém pegar.' : undefined}
        extra={
          failed ? (
            <Button
              title="Tentar novamente"
              variant="neutral"
              size="sm"
              onPress={() => void lists.refetch()}
            />
          ) : (
            <Button title="Criar nova lista" variant="neutral" size="sm" onPress={() => setCreating(true)} />
          )
        }
        options={[
          ...(lists.data ?? []).map((list) => ({
            value: list.id,
            label: list.isQueue ? `Fila: ${list.name}` : list.name,
          })),
          // Tarefa que está na lista de outra pessoa: continua nela até alguém escolher outra.
          ...(value && lists.data && !known ? [{ value, label: 'Lista atual' }] : []),
        ]}
        onChange={(id) => id && onChange(id)}
      />
      <Sheet
        open={creating}
        onClose={() => setCreating(false)}
        title="Criar nova lista"
        locked={saving}
        footer={
          <Button
            title="Criar"
            size="lg"
            style={styles.fill}
            loading={saving}
            disabled={!name.trim()}
            onPress={() => void create()}
          />
        }
      >
        <View style={styles.sheet}>
          <TextField
            label="Nome da lista"
            value={name}
            onChangeText={setName}
            maxLength={60}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => name.trim() && void create()}
          />
        </View>
      </Sheet>
    </>
  );
}

/** "Avisar com antecedência": quantidade e unidade. Vazio, sem aviso. O prazo só avisa em dias. */
export function AlertField({
  amount,
  unit,
  onlyDays,
  error,
  onChange,
}: {
  amount: string;
  unit: AlertUnit;
  onlyDays?: boolean;
  error?: string;
  onChange: (patch: { alertAmount?: string; alertUnit?: AlertUnit }) => void;
}) {
  const count = Number(amount) || 0;
  return (
    <Field label="Avisar com antecedência" error={error}>
      <View style={styles.alert}>
        <TextField
          value={amount}
          onChangeText={(text) => onChange({ alertAmount: text.replace(/\D/g, '') })}
          accessibilityLabel="Antecedência do aviso"
          placeholder="Sem aviso"
          keyboardType="number-pad"
          maxLength={3}
          style={styles.amount}
        />
        {onlyDays ? (
          <Text tone="muted">{alertUnitLabel('DAYS', count)}</Text>
        ) : (
          <Segmented
            accessibilityLabel="Unidade da antecedência"
            value={unit}
            items={[
              { value: 'HOURS', label: alertUnitLabel('HOURS', count) },
              { value: 'DAYS', label: alertUnitLabel('DAYS', count) },
            ]}
            onChange={(alertUnit) => onChange({ alertUnit })}
            style={styles.unit}
          />
        )}
      </View>
    </Field>
  );
}

/** Modalidade do evento ou da audiência e, conforme ela, o link da reunião ou o endereço. */
export function PlaceFields({
  values,
  errors,
  onChange,
}: {
  values: Pick<ActivityValues, 'modality' | 'meetingUrl' | 'location'>;
  errors: Record<string, string>;
  onChange: (patch: Partial<ActivityValues>) => void;
}) {
  return (
    <>
      <SelectField
        label="Modalidade"
        value={values.modality}
        onChange={(modality) => onChange({ modality })}
        options={MODALITIES.map((modality) => ({ value: modality, label: MODALITY_LABEL[modality] }))}
        clearable
        error={errors.modality}
      />
      {isOnline(values.modality) ? (
        <TextField
          label="Link"
          value={values.meetingUrl}
          onChangeText={(meetingUrl) => onChange({ meetingUrl })}
          placeholder="https://"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={500}
          error={errors.meetingUrl}
        />
      ) : (
        <TextField
          label="Endereço ou local"
          value={values.location}
          onChangeText={(location) => onChange({ location })}
          placeholder="Digite o endereço ou local"
          maxLength={300}
          error={errors.location}
        />
      )}
    </>
  );
}

/** Anexos de uma atividade nova: ficam no aparelho até ela ser salva. */
export function PendingAttachments({
  files,
  documents,
  disabled,
  onFiles,
  onDocuments,
}: {
  files: PickedFile[];
  documents: PickedDocument[];
  disabled?: boolean;
  onFiles: (files: PickedFile[]) => void;
  onDocuments: (documents: PickedDocument[]) => void;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <Field label="Anexos">
      <PickedFiles
        files={files}
        disabled={disabled}
        onRemove={(file) => onFiles(files.filter((other) => other !== file))}
      />
      {documents.map((document) => (
        <Block key={document.id} style={styles.document}>
          <AttachmentRow
            name={document.description}
            mime={document.mimeType}
            description={linkedDocumentDetail(document)}
            onRemove={
              disabled ? undefined : () => onDocuments(documents.filter((other) => other.id !== document.id))
            }
          />
        </Block>
      ))}
      <AddFileButton
        label="Adicionar arquivos"
        current={files}
        disabled={disabled}
        onPick={(picked) => onFiles([...files, ...picked])}
      />
      <Button
        title="Escolher dos documentos do Orvya"
        variant="neutral"
        disabled={disabled}
        onPress={() => setPicking(true)}
        style={styles.pick}
      />
      <DocumentPicker
        open={picking}
        onClose={() => setPicking(false)}
        excludeIds={documents.map((document) => document.id)}
        onPick={(picked) =>
          onDocuments([
            ...documents,
            ...picked.filter((document) => !documents.some((other) => other.id === document.id)),
          ])
        }
      />
    </Field>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.sm },
  // Na tela estreita a unidade passa para a linha de baixo.
  alert: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
  unit: { flex: 1, minWidth: 208 },
  amount: { width: 116 },
  document: { paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.control },
  pick: { alignSelf: 'flex-start' },
});
