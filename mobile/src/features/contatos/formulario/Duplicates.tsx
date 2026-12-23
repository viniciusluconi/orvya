import { isValidEmail, onlyDigits } from '@orvya/shared';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Details } from '@/components/Card';
import { SkeletonCards } from '@/components/Loading';
import { Sheet } from '@/components/Sheet';
import { Banner, QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/useDebounced';
import { space } from '@/theme';
import { documentLabel, KIND_LABEL, matchText } from '../labels';
import { useContact } from '../queries';
import type { DuplicateMatch } from '../types';
import type { ContactValues } from './values';

export type Duplicates = DuplicateMatch[];

/**
 * Contatos que já têm o CPF ou CNPJ, o primeiro e-mail ou o primeiro telefone do formulário. Consulta depois de uma
 * pequena espera, e só com valores completos: antes disso, o servidor não compara.
 */
export function useDuplicates(values: ContactValues, excludeId?: string): Duplicates {
  const { documents, emails, phones } = values;
  const document = (values.kind === 'PERSON' && documents.cpf) || documents.cnpj;
  const email = emails.find(({ address }) => address.trim())?.address.trim() ?? '';
  const phone = phones.find(({ number }) => number.trim())?.number ?? '';
  const wanted = useDebounced(
    JSON.stringify({
      document: onlyDigits(document).length >= 11 ? document : undefined,
      email: isValidEmail(email) ? email : undefined,
      phone: onlyDigits(phone).length >= 8 ? phone : undefined,
    }),
    500,
  );
  const search = JSON.parse(wanted) as Record<string, string>;
  const query = useQuery({
    queryKey: ['contacts', 'duplicates', wanted, excludeId ?? null],
    queryFn: ({ signal }) =>
      api.get<Duplicates>('/contacts/duplicates', { ...search, excludeId }, { signal }),
    enabled: Object.keys(search).length > 0,
    staleTime: 30_000,
  });
  return query.data ?? [];
}

const ORDER = ['document', 'phone', 'email'] as const;

/**
 * Aviso, sem impedir de salvar, embaixo do campo que se repete. Um contato com mais de um dado igual aparece uma vez só, no
 * primeiro deles. O toque mostra quem é, sem perder o que foi digitado.
 */
export function DuplicateWarning({
  duplicates,
  by,
}: {
  duplicates: Duplicates;
  by: DuplicateMatch['matches'][number];
}) {
  const [shown, setShown] = useState<DuplicateMatch | null>(null);
  const [open, setOpen] = useState(false);
  const found = duplicates.filter(({ matches }) => ORDER.find((kind) => matches.includes(kind)) === by);
  return (
    <>
      {found.length > 0 && (
        <Banner tone="warning" title="Pode ser um contato repetido">
          {found.map((match) => (
            <Text
              key={match.id}
              accessibilityRole="button"
              accessibilityHint="Mostra este contato"
              onPress={() => {
                setShown(match);
                setOpen(true);
              }}
            >
              <Text variant="medium" tone="primary">
                {match.name}
              </Text>
              {` já tem ${matchText(match.matches)}. Você pode salvar mesmo assim.`}
            </Text>
          ))}
        </Banner>
      )}
      {shown && <DuplicateSheet match={shown} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

function DuplicateSheet({
  match,
  open,
  onClose,
}: {
  match: DuplicateMatch;
  open: boolean;
  onClose: () => void;
}) {
  const contact = useContact(match.id);
  const leaving = useRef(false);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={match.name}
      // Sair do formulário pergunta antes se há algo digitado, e a pergunta só aparece com a folha já fechada.
      onClosed={() => {
        if (leaving.current) router.replace(`/contatos/${match.id}` as Href);
        leaving.current = false;
      }}
      footer={
        <Button
          title="Abrir este contato"
          variant="neutral"
          size="lg"
          style={styles.fill}
          onPress={() => {
            leaving.current = true;
            onClose();
          }}
        />
      }
    >
      <ScrollView contentContainerStyle={styles.content}>
        <QueryView query={contact} compact loading={<SkeletonCards cards={1} />}>
          {({ kind, isClient, documents, phones, emails, addresses }) => (
            <>
              <View style={styles.line}>
                <Badge tone={isClient ? 'info' : 'neutral'}>{isClient ? 'Cliente' : 'Contato'}</Badge>
                <Text tone="muted">{KIND_LABEL[kind]}</Text>
              </View>
              <Details
                items={[
                  { label: kind === 'PERSON' ? 'CPF' : 'CNPJ', value: documentLabel(documents) },
                  { label: 'Telefone', value: phones.map(({ number }) => number).join('\n') },
                  { label: 'Email', value: emails.map(({ address }) => address).join('\n') },
                  {
                    label: 'Cidade',
                    value: addresses.map(({ city, state }) => `${city}/${state}`).join('\n'),
                  },
                ]}
              />
            </>
          )}
        </QueryView>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { gap: space.lg, paddingHorizontal: space.lg },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
