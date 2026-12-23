import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import {
  ACTIVITY_TYPE_LABEL,
  activityTitleItemSchema,
  type ActivityTitleItem,
  type ActivityTitleType,
} from '@orvya/shared';
import { Button } from '@/components/Button';
import { PickerField, SearchField, TextArea, TextField } from '@/components/Field';
import { useForm } from '@/components/FormScreen';
import { SkeletonRows } from '@/components/Loading';
import { OptionRow } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirmDiscard } from '@/lib/dialogs';
import { normalizeText } from '@/lib/text';
import { space } from '@/theme';
import { addActivityTitle, useActivityTitles } from './queries';

/** Título escolhido na tabela do tipo. O que falta é cadastrado ali mesmo e já volta escolhido. */
export function TitleField({
  label,
  type,
  value,
  selectedId,
  suggestedName,
  error,
  onSelect,
}: {
  label: string;
  type: ActivityTitleType;
  /** Título à vista; o de uma atividade antiga pode não estar na tabela. */
  value: string;
  selectedId: string | null;
  /** Nome proposto por quem abriu o formulário e que ainda não está na tabela. */
  suggestedName?: string | null;
  error?: string;
  onSelect: (item: ActivityTitleItem) => void;
}) {
  const perms = usePerms();
  const titles = useActivityTitles(type);
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  /** Nome com que o cadastro abre; `null` fechado. */
  const [registering, setRegistering] = useState<string | null>(null);
  const [registrations, setRegistrations] = useState(0);
  const canRegister = perms.can('admin.access') || perms.canCreateActivity(type);
  const wanted = normalizeText(term);
  const items = (titles.data ?? []).filter((item) => normalizeText(item.name).includes(wanted));

  const register = (name: string) => {
    setRegistrations((current) => current + 1);
    setRegistering(name);
  };
  const choose = (item: ActivityTitleItem) => {
    setOpen(false);
    setTerm('');
    onSelect(item);
  };
  const legacy = !!value && !selectedId;
  return (
    <>
      <PickerField
        label={label}
        required
        value={legacy ? `${value} (título atual)` : value}
        placeholder="Selecione um título"
        error={error}
        hint={!value && suggestedName ? `Título sugerido: ${suggestedName}.` : undefined}
        onPress={() => setOpen(true)}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        tall
        footer={
          canRegister &&
          !!titles.data?.length && (
            <Button
              title="Cadastrar título"
              icon="plus"
              variant="neutral"
              size="lg"
              style={styles.fill}
              onPress={() => register(term || suggestedName || '')}
            />
          )
        }
      >
        {!!titles.data?.length && (
          <SearchField value={term} onSearch={setTerm} placeholder="Pesquisar" style={styles.search} />
        )}
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => (
            <OptionRow label={item.name} selected={item.id === selectedId} onPress={() => choose(item)} />
          )}
          ListEmptyComponent={
            titles.data === undefined ? (
              titles.error ? (
                <ErrorState
                  compact
                  error={titles.error}
                  title="Não foi possível carregar os títulos."
                  onRetry={() => void titles.refetch()}
                />
              ) : (
                <SkeletonRows rows={6} />
              )
            ) : wanted ? (
              <View style={styles.none}>
                <Text tone="muted" align="center">
                  Nenhum resultado encontrado
                </Text>
                {canRegister && (
                  <Button
                    title={`Cadastrar “${term}”`}
                    icon="plus"
                    variant="link"
                    onPress={() => register(term)}
                  />
                )}
              </View>
            ) : (
              <EmptyState
                compact
                illustration="tasks"
                title="Nenhum título cadastrado"
                description="Os títulos dão nome às atividades e ficam disponíveis para todo o escritório."
                action={
                  canRegister
                    ? { label: 'Cadastrar título', onPress: () => register(suggestedName ?? '') }
                    : undefined
                }
              />
            )
          }
        />
        <TitleItemSheet
          key={registrations}
          open={registering !== null}
          type={type}
          initialName={registering ?? ''}
          onClose={() => setRegistering(null)}
          onSaved={(item) => {
            setRegistering(null);
            choose(item);
          }}
        />
      </Sheet>
    </>
  );
}

/** "Cadastrar item — Prazo": o título e, se quiser, a observação que ele traz para as atividades novas. */
function TitleItemSheet({
  open,
  type,
  initialName,
  onClose,
  onSaved,
}: {
  open: boolean;
  type: ActivityTitleType;
  initialName: string;
  onClose: () => void;
  onSaved: (item: ActivityTitleItem) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const { values, set, errors, submit, submitting, dirty } = useForm({
    name: initialName,
    defaultDescription: '',
  });
  const dismiss = async () => {
    if (dirty && !(await confirmDiscard())) return;
    onClose();
  };
  const save = () =>
    submit(
      () => {
        const result = activityTitleItemSchema.safeParse(values);
        return result.success
          ? {}
          : Object.fromEntries(result.error.issues.map((issue) => [String(issue.path[0]), issue.message]));
      },
      async () => {
        const item = await api.post<ActivityTitleItem>(`/activity-title-items/${type}`, {
          name: values.name.trim(),
          defaultDescription: values.defaultDescription.trim() || null,
        });
        addActivityTitle(client, item);
        toast.success('Item cadastrado.');
        onSaved(item);
      },
    );
  return (
    <Sheet
      open={open}
      onClose={() => void dismiss()}
      title={`Cadastrar item — ${ACTIVITY_TYPE_LABEL[type]}`}
      locked={submitting}
      footer={
        <>
          <Button
            title="Cancelar"
            variant="neutral"
            size="lg"
            style={styles.fill}
            disabled={submitting}
            onPress={() => void dismiss()}
          />
          <Button
            title="Salvar"
            size="lg"
            style={styles.fill}
            loading={submitting}
            onPress={() => void save()}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
        <TextField
          label="Título"
          required
          value={values.name}
          onChangeText={(name) => set({ name })}
          error={errors.name}
          maxLength={500}
          autoFocus
          disabled={submitting}
        />
        <TextArea
          label="Observação padrão"
          hint="Preenchida nas novas atividades deste título."
          value={values.defaultDescription}
          onChangeText={(defaultDescription) => set({ defaultDescription })}
          error={errors.defaultDescription}
          maxLength={10_000}
          disabled={submitting}
        />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { marginHorizontal: space.lg, marginBottom: space.sm },
  none: { alignItems: 'center', gap: space.sm, padding: space.xxl },
  form: { gap: space.lg, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
