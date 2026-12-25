import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FormScreen, FormSection, useForm, type FormScrollRef } from '@/components/FormScreen';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useRecordContext, type RecordContext } from '@/features/comum/context';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { unconfirmed } from '@/lib/errors';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, space } from '@/theme';
import type { MatterType } from '../types';
import {
  checkNewMatter,
  cnjOrEmpty,
  newMatterValues,
  partyErrors,
  withFormFields,
  type MatterValues,
} from './matterForm';
import { AccessFields, invalidFields, NotesFields, ProcessFields, ValuesFields } from './MatterFields';
import { clientParty, type PartyDraft } from './parties';
import { PartiesField } from './PartiesField';
import { PendingForm } from '@/features/comum/PendingForm';
import { useCourtSearch } from './useCourtSearch';

const TITLE = 'Adicionar processo';

/** POST /consultations/{id}/convert: não grava nada, só devolve o que o cadastro aproveita do atendimento. */
interface Conversion {
  responsibleId: string;
  clients: { id: string; name: string }[];
  notes: string | null;
}

/** O que o cadastro aproveita da tela de onde a pessoa veio. */
async function prefillFrom(
  { consultation, contact, publication }: RecordContext,
  type: MatterType,
  signal: AbortSignal,
): Promise<Partial<MatterValues>> {
  if (consultation) {
    const found = await api.post<Conversion>(
      `/consultations/${consultation.id}/convert`,
      { type },
      { signal },
    );
    return {
      parties: found.clients.map((client, index) => clientParty(client, index === 0)),
      responsible: { id: found.responsibleId, label: '', kind: 'USER' },
      notes: found.notes ?? '',
    };
  }
  if (contact) {
    const { name } = await api.get<{ name: string }>(`/contacts/${contact.id}`, undefined, { signal });
    return { parties: [clientParty({ id: contact.id, name }, true)] };
  }
  if (publication) {
    const { cnjNumber } = await api.get<{ cnjNumber: string | null }>(
      `/publications/${publication.id}`,
      undefined,
      { signal },
    );
    return { cnjNumber: cnjOrEmpty(cnjNumber) };
  }
  return {};
}

/**
 * Cadastro de processo, judicial ou extrajudicial, em branco ou a partir de um atendimento, de um contato ou de uma
 * publicação. `?cnj=` traz o número já conhecido e `?tipo=CASE` abre no extrajudicial.
 */
export function NewMatterScreen() {
  const me = useMe();
  const context = useRecordContext();
  const { cnj, tipo } = useLocalSearchParams<{ cnj?: string; tipo?: string }>();
  const { consultation, contact, publication } = context;
  const type: MatterType = tipo === 'CASE' ? 'CASE' : 'LAWSUIT';
  // Com o nome do contato ou o número da publicação em mãos, o formulário abre sem esperar o servidor.
  const known: Partial<MatterValues> | null = consultation
    ? null
    : contact
      ? contact.label
        ? { parties: [clientParty({ id: contact.id, name: contact.label }, true)] }
        : null
      : publication && !cnj
        ? null
        : { cnjNumber: cnjOrEmpty(cnj) };
  const prefill = useQuery({
    // Fora das áreas do app: a base de um formulário aberto não muda por baixo do que a pessoa está preenchendo.
    queryKey: ['form', 'matters', consultation?.id, contact?.id, publication?.id],
    queryFn: ({ signal }) => prefillFrom(context, type, signal),
    enabled: !known,
    staleTime: Infinity,
    gcTime: 0,
  });
  const found = known ?? prefill.data;
  if (!found) return <PendingForm title={TITLE} query={prefill} />;
  return (
    <NewMatterForm
      initial={newMatterValues(me.user, { type, ...found })}
      consultationId={consultation?.id}
      fromPublication={!!publication}
    />
  );
}

const FIELDS = [
  'type',
  'cnjNumber',
  'instance',
  'distributedAt',
  'court',
  'courtDivision',
  'actionType',
  'claimValue',
  'convictionValue',
  'tribunalUrl',
  'parties',
  'subject',
  'notes',
  'responsible',
  'visibility',
  'team',
];

function NewMatterForm({
  initial,
  consultationId,
  fromPublication,
}: {
  initial: MatterValues;
  consultationId?: string;
  fromPublication: boolean;
}) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const form = useForm(initial);
  const { values, errors, set, setErrors } = form;
  const [tried, setTried] = useState(false);
  const scroll: FormScrollRef = useRef(null);
  const partiesTop = useRef(0);

  const changeParties = (parties: PartyDraft[]) => {
    set({ parties });
    // Depois de um envio recusado, cada linha mostra na hora o que ainda falta, como no web.
    if (tried) setErrors((current) => ({ ...current, ...partyErrors({ ...values, parties }) }));
  };

  const court = useCourtSearch(
    values,
    (patch) => {
      set(patch);
      // O tribunal não diz quem é o cliente: a tela segue para as partes, que é o que falta conferir. A espera é para os
      // campos preenchidos ocuparem o lugar deles.
      if (patch.parties)
        setTimeout(() => scroll.current?.scrollTo({ y: partiesTop.current - space.lg, animated: true }), 100);
    },
    (cnjNumber) => setErrors((current) => ({ ...current, cnjNumber })),
  );

  const save = async () => {
    const { body } = checkNewMatter(values, consultationId);
    const saved = await api
      .post<{ id: string }>('/matters', body)
      .catch((error) => {
        throw withFormFields(unconfirmed(error), values.parties);
      })
      // Também sem resposta: é na lista, ou na publicação de origem, que a pessoa confere se entrou.
      .finally(() => void refresh('matters'));
    toast.success('O processo foi adicionado.');
    // De uma publicação, a pessoa volta para ela, que o servidor já ligou ao processo pelo número.
    if (!fromPublication) return () => router.replace(`/processos/${saved.id}` as Href);
  };

  return (
    <FormScreen
      title={TITLE}
      scrollRef={scroll}
      dirty={form.dirty}
      submitting={form.submitting}
      disabled={court.searching}
      invalid={invalidFields(errors, FIELDS)}
      onSubmit={() => {
        setTried(true);
        return form.submit(() => checkNewMatter(values, consultationId).errors, save);
      }}
    >
      <FormSection title="Dados do processo">
        <ProcessFields
          form={form}
          onChangeType={(type) => set({ type })}
          search={court.available && <CourtSearch court={court} disabled={!values.cnjNumber} />}
          money={<ValuesFields form={form} />}
        />
      </FormSection>
      <View
        onLayout={(event) => {
          partiesTop.current = event.nativeEvent.layout.y;
        }}
      >
        <FormSection title="Partes" required>
          <PartiesField parties={values.parties} errors={errors} onChange={changeParties} />
        </FormSection>
      </View>
      <FormSection title={values.type === 'LAWSUIT' ? 'Assunto e observações' : 'Descrição e observações'}>
        <NotesFields form={form} />
      </FormSection>
      <FormSection title="Responsável e acesso">
        <AccessFields form={form} />
      </FormSection>
    </FormScreen>
  );
}

function CourtSearch({ court, disabled }: { court: ReturnType<typeof useCourtSearch>; disabled: boolean }) {
  if (!court.searching)
    return (
      <Button
        title="Buscar dados"
        icon="sparkles"
        variant="neutral"
        block
        disabled={disabled}
        onPress={court.search}
      />
    );
  return (
    <View style={styles.searching}>
      <ActivityIndicator size="small" color={colors.muted} />
      <Text tone="muted" style={styles.searchingText} accessibilityLiveRegion="polite">
        Buscando dados do processo…
      </Text>
      <Button title="Cancelar" variant="neutral" size="sm" onPress={court.cancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  searching: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 38 },
  searchingText: { flex: 1 },
});
