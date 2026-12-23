import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DOCUMENT_KIND_LABEL, DOCUMENT_KINDS, type DocumentKind } from '@orvya/shared';
import { Button, IconButton } from '@/components/Button';
import { ListHeader, PagedList } from '@/components/Screen';
import { OptionSheet } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { SearchToolbar } from '@/components/Toolbar';
import { openForm, type RecordRef } from '@/features/comum/context';
import { useRefetchOnFocus } from '@/features/processos/queries';
import { usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { space } from '@/theme';
import { DocumentRow } from './DocumentRow';
import { useDocumentList } from './queries';
import { useDocumentActions } from './useDocumentActions';

const KIND_OPTIONS = DOCUMENT_KINDS.map((kind) => ({ value: kind, label: DOCUMENT_KIND_LABEL[kind] }));

/** Documentos de um processo, contato ou atendimento, com pesquisa e "Adicionar". Ocupa a área que recebe e rola sozinho. */
export function DocumentsPanel({
  matter,
  contact,
  consultation,
}: {
  matter?: RecordRef;
  contact?: RecordRef;
  consultation?: RecordRef;
}) {
  const perms = usePerms();
  const actions = useDocumentActions();
  const [term, setTerm] = useState('');
  const [kind, setKind] = useState<DocumentKind | null>(null);
  const [choosing, setChoosing] = useState(false);
  const list = useDocumentList({
    matterId: matter?.id,
    contactId: contact?.id,
    consultationId: consultation?.id,
    q: term,
    kind,
  });
  useRefetchOnFocus(list.query);
  const filtered = !!(term || kind);
  const add = () => openForm('/documentos/novo', { matter, contact, consultation });
  const clear = () => {
    setTerm('');
    setKind(null);
  };
  // Sem nenhum documento, a pesquisa não teria o que procurar.
  const blank = !filtered && list.total === 0;
  return (
    <>
      <PagedList
        testID="documentos"
        list={list}
        header={
          blank ? undefined : (
            <ListHeader>
              <SearchToolbar term={term} onSearch={setTerm} placeholder="Pesquisar documentos">
                {!perms.readOnly && (
                  <IconButton icon="plus" label="Adicionar documento" variant="primary" onPress={add} />
                )}
              </SearchToolbar>
              <View style={styles.summary}>
                <Button
                  title={kind ? DOCUMENT_KIND_LABEL[kind] : 'Todos os tipos'}
                  accessibilityLabel={`Tipo de documento: ${kind ? DOCUMENT_KIND_LABEL[kind] : 'todos'}`}
                  variant="neutral"
                  size="sm"
                  menu
                  onPress={() => setChoosing(true)}
                />
                {!!list.total && <Text tone="muted">{plural(list.total, 'documento', 'documentos')}</Text>}
              </View>
            </ListHeader>
          )
        }
        renderItem={(document) => (
          <DocumentRow
            document={document}
            actions={actions}
            hideRecord={!!(matter || consultation)}
            hideContact={!!contact}
          />
        )}
        empty={
          <EmptyState
            illustration="documents"
            title="Nenhum documento encontrado"
            description={filtered ? 'Verifique os filtros selecionados.' : undefined}
            action={
              filtered
                ? { label: 'Limpar filtros', onPress: clear }
                : perms.readOnly
                  ? undefined
                  : { label: 'Adicionar documento', onPress: add }
            }
          />
        }
      />
      <OptionSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Tipo de documento"
        options={KIND_OPTIONS}
        value={kind}
        onSelect={setKind}
        clearLabel="Todos os tipos"
      />
    </>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
});
