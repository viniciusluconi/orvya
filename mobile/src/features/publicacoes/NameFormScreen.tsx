import { PUBLICATION_SCOPE_LABEL, PUBLICATION_SCOPES, publicationSearchSchema, UFS } from '@orvya/shared';
import { masks } from '@orvya/ui/masks';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Field, MaskField, RadioGroup, TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { MembersField } from '@/features/comum/fields';
import { useMembers } from '@/features/comum/lookups';
import { PendingForm } from '@/features/comum/PendingForm';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { unconfirmed } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, radius, space } from '@/theme';
import { ClosedForm, PublicationsFormGate } from './access';
import { useSearches } from './queries';
import type { PublicationSearch } from './types';

/** Nome novo ou, com o identificador no endereço, a edição de um. */
export function NameFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const title = id ? 'Editar nome' : 'Cadastrar nome';
  return (
    <PublicationsFormGate title={title}>
      <Loader id={id} title={title} />
    </PublicationsFormGate>
  );
}

function Loader({ id, title }: { id?: string; title: string }) {
  const perms = usePerms();
  const query = useSearches();
  if (perms.readOnly)
    return (
      <PendingForm
        title={title}
        query={query}
        denied="O escritório está em modo somente leitura. No momento, só é possível consultar."
      />
    );
  if (!id) return <NameForm title={title} />;
  const initial = query.data?.items.find((search) => search.id === id);
  if (initial) return <NameForm title={title} initial={initial} />;
  if (!query.data) return <PendingForm title={title} query={query} />;
  return (
    <ClosedForm
      form={title}
      illustration="not-found"
      title="Nome não encontrado"
      description="Ele pode ter sido excluído."
      action={{ label: 'Ver os nomes atuais', onPress: () => router.dismissTo('/publicacoes/nomes' as Href) }}
    />
  );
}

interface NameValues {
  personKind: PublicationSearch['personKind'];
  name: string;
  homonymRisk: 'sim' | 'nao' | null;
  oabNumber: string;
  oabUf: string | null;
  cpf: string;
  scope: PublicationSearch['scope'];
  states: string[];
  recipientIds: string[];
}

/** Valores quaisquer que passam na conferência. */
const FILLED = { name: 'Nome', homonymRisk: false, cpf: null, recipientIds: ['pessoa'] };

/** Na ordem da tela, que é a do aviso de campos com erro. */
const LABELS = {
  name: 'Nome para pesquisar',
  homonymRisk: 'O nome tem homônimos?',
  oabNumber: 'OAB (número)',
  oabUf: 'UF da OAB',
  cpf: 'CPF',
  states: 'Estados',
  recipientIds: 'Quem recebe',
};

function NameForm({ title, initial }: { title: string; initial?: PublicationSearch }) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const members = useMembers();
  const form = useForm<NameValues>({
    personKind: initial?.personKind ?? 'PF',
    name: initial?.name ?? '',
    homonymRisk: initial ? (initial.homonymRisk ? 'sim' : 'nao') : null,
    oabNumber: initial?.oabNumber ?? '',
    oabUf: initial?.oabUf ?? null,
    cpf: masks.cpf(initial?.cpf ?? ''),
    scope: initial?.scope ?? 'ALL',
    states: initial?.states ?? [],
    recipientIds: initial?.recipientIds ?? [],
  });
  const { values, errors, set } = form;
  const person = values.personKind === 'PF';
  const restarts =
    !!initial &&
    (values.name.trim() !== initial.name ||
      values.oabNumber !== (initial.oabNumber ?? '') ||
      values.oabUf !== initial.oabUf);
  const receiving = members.active.filter(({ userId }) => values.recipientIds.includes(userId));

  const input = {
    ...values,
    homonymRisk: values.homonymRisk === null ? undefined : values.homonymRisk === 'sim',
    oabUf: values.oabUf ?? '',
    cpf: person ? values.cpf : null,
    states: values.scope === 'ALL' ? [] : values.states,
    // Quem saiu do escritório seria recusado pelo servidor, e não há como desmarcar: deixa de receber ao salvar.
    recipientIds: members.query.isSuccess ? receiving.map(({ userId }) => userId) : values.recipientIds,
    // Nenhuma tela liga ou desliga um nome: vale o que já estava.
    isActive: initial?.isActive ?? true,
  };

  /** Erro de cada campo. A primeira mensagem de cada um é a que vale, como no web. */
  const check = () => {
    // As regras da OAB e dos estados só rodam com o resto certo: preenchido por um instante, tudo aparece de uma vez.
    const dependent = publicationSearchSchema.safeParse({ ...input, ...FILLED });
    const issues = [
      ...(publicationSearchSchema.safeParse(input).error?.issues ?? []),
      ...(dependent.error?.issues ?? []),
    ];
    return Object.fromEntries(issues.reverse().map(({ path, message }) => [String(path[0]), message]));
  };

  const save = async () => {
    const data = publicationSearchSchema.parse(input);
    try {
      if (initial) await api.put(`/publication-searches/${initial.id}`, data);
      else await api.post('/publication-searches', data);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'PLAN_LIMIT_REACHED'))
        throw initial ? error : unconfirmed(error);
      toast.error('O escritório já usa todos os nomes disponíveis.');
      return false;
    } finally {
      // Também sem resposta: é na lista que a pessoa confere se entrou.
      void refresh('publications');
    }
    toast.success(
      initial
        ? 'Pesquisa atualizada.'
        : 'Pesquisa cadastrada. Você começará a receber publicações em até 48h.',
    );
  };

  return (
    <FormScreen
      title={title}
      dirty={form.dirty}
      submitting={form.submitting}
      invalid={Object.entries(LABELS).flatMap(([field, label]) => (errors[field] ? [label] : []))}
      onSubmit={() => form.submit(check, save)}
    >
      <Segmented
        items={[
          { value: 'PF', label: 'Pessoa física' },
          { value: 'PJ', label: 'Pessoa jurídica' },
        ]}
        value={values.personKind}
        onChange={(personKind) => set({ personKind })}
        accessibilityLabel="Tipo de pessoa"
      />
      <TextField
        label={LABELS.name}
        required
        value={values.name}
        onChangeText={(name) => set({ name })}
        placeholder="Nome completo"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={200}
        error={errors.name}
        hint={restarts ? 'Ao mudar o nome ou a OAB, as publicações voltam a chegar em até 48h.' : undefined}
      />
      <Field label={LABELS.homonymRisk} required error={errors.homonymRisk}>
        <RadioGroup
          inline
          value={values.homonymRisk}
          onChange={(homonymRisk) => set({ homonymRisk })}
          options={[
            { value: 'sim', label: 'Sim' },
            { value: 'nao', label: 'Não' },
          ]}
        />
      </Field>
      <View style={styles.oab}>
        <TextField
          label={LABELS.oabNumber}
          required={person}
          value={values.oabNumber}
          onChangeText={(text) => set({ oabNumber: text.replace(/\D/g, '') })}
          placeholder="Só números"
          keyboardType="number-pad"
          error={errors.oabNumber}
          style={styles.half}
        />
        <SelectField
          label={LABELS.oabUf}
          required={person}
          clearable={!person}
          value={values.oabUf}
          onChange={(oabUf) => set({ oabUf })}
          options={UFS.map((uf) => ({ value: uf as string, label: uf }))}
          error={errors.oabUf}
          style={styles.half}
        />
      </View>
      {person && (
        <MaskField
          mask="cpf"
          label={LABELS.cpf}
          value={values.cpf}
          onChangeText={(cpf) => set({ cpf })}
          placeholder="000.000.000-00"
          error={errors.cpf}
        />
      )}
      <Field label="Abrangência da busca" required hint="Inclui sempre os tribunais superiores.">
        <RadioGroup
          value={values.scope}
          // Um estado e vários não se aproveitam: a escolha recomeça.
          onChange={(scope) => set({ scope, states: [] })}
          options={PUBLICATION_SCOPES.map((scope) => ({
            value: scope,
            label: PUBLICATION_SCOPE_LABEL[scope],
          }))}
        />
      </Field>
      {values.scope !== 'ALL' && (
        <StatesField
          single={values.scope === 'ONE_STATE'}
          value={values.states}
          onChange={(states) => set({ states })}
          error={errors.states}
        />
      )}
      <MembersField
        label={LABELS.recipientIds}
        required
        value={values.recipientIds}
        onChange={(recipientIds) => set({ recipientIds })}
        placeholder="Selecione"
        hint={receiving.length > 1 ? receiving.map(({ name }) => name).join(', ') : undefined}
        error={errors.recipientIds}
      />
    </FormScreen>
  );
}

/** Estados em botões, um ou vários: mais rápido que uma lista de 27 linhas. */
function StatesField({
  single,
  value,
  onChange,
  error,
}: {
  single: boolean;
  value: string[];
  onChange: (states: string[]) => void;
  error?: string;
}) {
  return (
    <Field label={single ? 'Estado' : 'Estados'} required error={error}>
      <View style={styles.states} accessibilityRole={single ? 'radiogroup' : undefined}>
        {UFS.map((uf) => {
          const checked = value.includes(uf);
          return (
            <Pressable
              key={uf}
              accessibilityRole={single ? 'radio' : 'checkbox'}
              accessibilityLabel={uf}
              accessibilityState={{ checked }}
              hitSlop={3}
              onPress={() => {
                haptics.selection();
                if (single) onChange([uf]);
                else onChange(checked ? value.filter((other) => other !== uf) : [...value, uf]);
              }}
              style={[styles.state, checked && styles.stateChecked]}
            >
              <Text variant={checked ? 'strong' : 'body'} tone={checked ? 'primary' : 'default'}>
                {uf}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Field>
  );
}

const styles = StyleSheet.create({
  oab: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  half: { flexGrow: 1, flexBasis: 140 },
  states: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  state: {
    minWidth: 48,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.control,
    backgroundColor: colors.field,
  },
  stateChecked: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
});
